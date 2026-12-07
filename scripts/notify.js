#!/usr/bin/env node
'use strict';

/**
 * 手动/skill 触发失败通知的 CLI（通道配置见 lib/notify.js）
 *
 * 用法：
 *   node scripts/notify.js --title="wechat-daily 失败" --message="错误详情..."
 *   node scripts/notify.js --test          # 发一条测试通知验证配置
 */

const { loadWechatEnv } = require('../lib/env');
const { notifyFailure, notifyConfigured } = require('../lib/notify');

function arg(name, fallback) {
  const hit = process.argv.find(v => v.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

async function main() {
  loadWechatEnv();

  if (!notifyConfigured()) {
    console.log(JSON.stringify({ ok: false, sent: [], reason: '未配置通知通道（NOTIFY_SERVERCHAN_KEY 或 NOTIFY_WEBHOOK_URL）' }));
    return;
  }

  const isTest = process.argv.includes('--test');
  const title = isTest ? '公众号工作流通知测试' : arg('title', '公众号任务失败');
  const message = isTest
    ? `这是一条测试通知，发送时间 ${new Date().toISOString()}。收到即配置成功。`
    : arg('message', '（无详情）');

  const sent = await notifyFailure(title, message);
  console.log(JSON.stringify({ ok: sent.length > 0, sent }));
}

main().catch(err => {
  console.error(JSON.stringify({ ok: false, error: err.message || String(err) }));
  process.exit(1);
});
