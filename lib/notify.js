'use strict';

const { fetchWithRetry } = require('./http');

/**
 * 失败通知：定时任务挂了不能只写日志，要主动推给人。
 *
 * 支持两种通道（配一种即可，都配则都发），在 config/wechat-mp.env 里设置：
 *   NOTIFY_SERVERCHAN_KEY   Server酱 SendKey（https://sct.ftqq.com，微信接收）
 *   NOTIFY_WEBHOOK_URL      企业微信群机器人 webhook 地址
 *
 * 全程 best-effort：通知本身失败只打日志，绝不抛错影响主流程。
 * 返回实际送达的通道名数组；空数组 = 未配置或全部发送失败。
 */
async function notifyFailure(title, message) {
  const sent = [];
  const shortTitle = String(title || '公众号任务失败').slice(0, 32);
  const text = String(message || '').slice(0, 1800);

  const scKey = process.env.NOTIFY_SERVERCHAN_KEY;
  if (scKey) {
    try {
      await fetchWithRetry(`https://sctapi.ftqq.com/${encodeURIComponent(scKey)}.send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ title: shortTitle, desp: text }).toString(),
      }, { attempts: 2, timeoutMs: 10000 });
      sent.push('serverchan');
    } catch (err) {
      console.error(`⚠️ Server酱通知发送失败: ${err.message || err}`);
    }
  }

  const webhook = process.env.NOTIFY_WEBHOOK_URL;
  if (webhook) {
    try {
      await fetchWithRetry(webhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ msgtype: 'text', text: { content: `${shortTitle}\n${text}`.slice(0, 2000) } }),
      }, { attempts: 2, timeoutMs: 10000 });
      sent.push('webhook');
    } catch (err) {
      console.error(`⚠️ webhook 通知发送失败: ${err.message || err}`);
    }
  }

  return sent;
}

function notifyConfigured() {
  return Boolean(process.env.NOTIFY_SERVERCHAN_KEY || process.env.NOTIFY_WEBHOOK_URL);
}

module.exports = { notifyFailure, notifyConfigured };
