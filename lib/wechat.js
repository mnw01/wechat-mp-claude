'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { fetchWithRetry, sleep } = require('./http');
const { readJson, writeJson, DATA_DIR } = require('./env');

const API_BASE = 'https://api.weixin.qq.com/cgi-bin';
const MEDIA_CACHE_FILE = path.join(DATA_DIR, 'media-cache.json');

// 错误分类：-1 系统繁忙可重试；40001/42001 token 失效需刷新后重试；其余直接失败
const RETRYABLE = new Set([-1]);
const TOKEN_EXPIRED = new Set([40001, 42001]);

class WechatError extends Error {
  constructor(errcode, errmsg) {
    super(`微信接口错误 ${errcode}: ${errmsg}`);
    this.errcode = errcode;
  }
}

async function rawWechatFetch(url, options = {}) {
  const res = await fetchWithRetry(url, options, { attempts: 3 });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`微信接口返回非 JSON: ${text.slice(0, 200)}`);
  }
  if (data.errcode && data.errcode !== 0) throw new WechatError(data.errcode, data.errmsg);
  return data;
}

let cachedToken = null;

// stable_token：不会挤掉线上其他服务的 token，限流更宽松
async function getAccessToken() {
  if (cachedToken) return cachedToken;
  const appid = process.env.WECHAT_MP_APPID;
  const secret = process.env.WECHAT_MP_APPSECRET;
  if (!appid || !secret) throw new Error('缺少 WECHAT_MP_APPID / WECHAT_MP_APPSECRET');
  try {
    const data = await rawWechatFetch(`${API_BASE}/stable_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant_type: 'client_credential', appid, secret }),
    });
    cachedToken = data.access_token;
    return cachedToken;
  } catch (err) {
    if (err instanceof WechatError && err.errcode === 40164) {
      // IP 不在白名单：把当前出口 IP 带进报错，方便直接去后台添加
      try {
        const ip = await (await fetchWithRetry('https://api.ipify.org', {}, { attempts: 1, timeoutMs: 8000 })).text();
        err.message += `（当前出口 IP: ${ip.trim()}，请添加到 公众号后台→设置与开发→基本配置→IP白名单）`;
      } catch {}
    }
    throw err;
  }
}

// 统一 API 入口：自动拼 token，token 失效自动刷新重试一次，系统繁忙自动重试
async function api(apiPath, { method = 'GET', json, form } = {}) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const token = await getAccessToken();
    const sep = apiPath.includes('?') ? '&' : '?';
    const url = `${API_BASE}/${apiPath}${sep}access_token=${token}`;
    const options = { method };
    if (json !== undefined) {
      options.method = 'POST';
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(json);
    } else if (form !== undefined) {
      options.method = 'POST';
      options.body = form;
    }
    try {
      return await rawWechatFetch(url, options);
    } catch (err) {
      if (!(err instanceof WechatError) || attempt === 3) throw err;
      if (TOKEN_EXPIRED.has(err.errcode)) {
        cachedToken = null;
        continue;
      }
      if (RETRYABLE.has(err.errcode)) {
        await sleep(1500 * attempt);
        continue;
      }
      throw err;
    }
  }
}

const MIME_BY_EXT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp' };

// 读本地路径或 URL，返回 { buffer, filename, mime }
async function readImage(imageRef) {
  const ref = String(imageRef);
  let buffer;
  let filename;
  if (/^https?:\/\//i.test(ref)) {
    const res = await fetchWithRetry(ref, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!res.ok) throw new Error(`下载图片失败 ${res.status}: ${ref}`);
    buffer = Buffer.from(await res.arrayBuffer());
    filename = path.basename(new URL(ref).pathname) || 'image.jpg';
  } else {
    buffer = fs.readFileSync(ref);
    filename = path.basename(ref);
  }
  const ext = filename.toLowerCase().split('.').pop();
  const mime = MIME_BY_EXT[ext];
  // 微信素材接口只认 bmp/png/jpeg/jpg/gif，webp 等直接报清楚，不要静默透传
  if (!mime) throw new Error(`微信素材不支持该图片格式: ${filename}（仅支持 jpg/png/gif/bmp）`);
  return { buffer, filename, mime };
}

// 封面图：永久素材（draft 的 thumb_media_id 必须用它）。
// 按文件内容 hash 缓存 media_id，同一张图只上传一次，不重复灌素材库。
async function uploadCover(imageRef) {
  const { buffer, filename, mime } = await readImage(imageRef);
  const hash = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 16);
  const cache = readJson(MEDIA_CACHE_FILE, {});
  if (cache[hash] && cache[hash].mediaId) return { ...cache[hash], cached: true };

  const form = new FormData();
  form.append('media', new Blob([buffer], { type: mime }), filename);
  const data = await api('material/add_material?type=image', { form });
  cache[hash] = { mediaId: data.media_id, url: data.url };
  writeJson(MEDIA_CACHE_FILE, cache);
  return { ...cache[hash], cached: false };
}

// 正文插图：media/uploadimg，不占永久素材配额（仅支持 jpg/png，且需 <1MB）
async function uploadArticleImage(imageRef) {
  const { buffer, filename, mime } = await readImage(imageRef);
  if (!/jpeg|png/.test(mime)) throw new Error(`正文图仅支持 jpg/png: ${filename}`);
  if (buffer.length > 1024 * 1024) throw new Error(`正文图超过 1MB 限制(${Math.round(buffer.length / 1024)}KB)，请先压缩: ${filename}`);
  const form = new FormData();
  form.append('media', new Blob([buffer], { type: mime }), filename);
  const data = await api('media/uploadimg', { form });
  return data.url;
}

async function addDraft(article) {
  return api('draft/add', { json: { articles: [article] } });
}

async function getDraft(mediaId) {
  return api('draft/get', { json: { media_id: mediaId } });
}

// 幂等保护：查最近草稿里有没有同标题的，避免失败重跑推两份
async function findDraftByTitle(title) {
  const data = await api('draft/batchget', { json: { offset: 0, count: 20, no_content: 1 } });
  for (const item of data.item || []) {
    const news = item.content && item.content.news_item;
    if (news && news[0] && news[0].title === title) return item.media_id;
  }
  return null;
}

// 推送后拉回草稿，验证微信没有静默过滤掉内容
async function verifyDraft(mediaId, submitted) {
  const data = await getDraft(mediaId);
  const item = data.news_item && data.news_item[0];
  if (!item) return { ok: false, checks: [{ name: 'exists', ok: false, note: '拉回草稿为空' }] };

  const countOf = (html, re) => (String(html).match(re) || []).length;
  const checks = [
    { name: 'title', ok: item.title === submitted.title, note: `提交「${submitted.title}」/ 实际「${item.title}」` },
    {
      name: 'content_length',
      ok: item.content.length >= submitted.html.length * 0.8,
      note: `提交 ${submitted.html.length} 字符 / 拉回 ${item.content.length} 字符`,
    },
    {
      name: 'image_count',
      ok: countOf(item.content, /<img/gi) >= countOf(submitted.html, /<img/gi),
      note: `提交 ${countOf(submitted.html, /<img/gi)} 图 / 拉回 ${countOf(item.content, /<img/gi)} 图`,
    },
    {
      name: 'link_count',
      ok: countOf(item.content, /<a\s/gi) >= countOf(submitted.html, /<a\s/gi),
      note: `提交 ${countOf(submitted.html, /<a\s/gi)} 链接 / 拉回 ${countOf(item.content, /<a\s/gi)} 链接`,
    },
    { name: 'thumb', ok: !!item.thumb_media_id, note: item.thumb_media_id ? '封面在' : '封面丢失' },
  ];
  return { ok: checks.every(c => c.ok), checks };
}

module.exports = {
  WechatError,
  getAccessToken,
  api,
  uploadCover,
  uploadArticleImage,
  addDraft,
  getDraft,
  findDraftByTitle,
  verifyDraft,
};
