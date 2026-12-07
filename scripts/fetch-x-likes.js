#!/usr/bin/env node
'use strict';

/**
 * 抓取自己 X 账号最近点赞的帖子里的照片，存进仓库给「图文卡片」写稿用。
 * 由 GitHub Actions（.github/workflows/fetch-x-likes.yml）每天跑一次。
 *
 * 用法：
 *   node scripts/fetch-x-likes.js              抓最近点赞（默认 30 条）
 *   node scripts/fetch-x-likes.js --max=50     一次最多看多少条点赞（5-100）
 *   node scripts/fetch-x-likes.js --dry-run    只打印将要下载的图，不下载不写状态
 *
 * 凭证（环境变量，来自 Actions secrets，绝不进仓库）：
 *   X_API_KEY / X_API_SECRET           应用的 Consumer Key / Secret
 *   X_ACCESS_TOKEN / X_ACCESS_SECRET   你自己账号的 Access Token / Secret（开发者后台直接生成，不会过期）
 *   X_USER_ID                          可选；不填则从 Access Token 的「数字-」前缀取
 *
 * 用 OAuth 1.0a 用户上下文调 GET /2/users/:id/liked_tweets。按量计费下读自己的数据属于
 * Owned Reads（$0.001/条，2026-12 核实），每天 30 条约 $0.03。
 *
 * 输出：
 *   inbox/x-likes/<北京日期>/<推文id>-<序号>.jpg
 *   inbox/x-likes/<北京日期>/manifest.json   每张图的来源（作者、推文链接、文字、sensitive 标记）
 *   data/x-likes-state.json                  已见过的推文 id + 图片 sha256（去重，含跨推文的同图）
 *
 * 自动过滤（抓取阶段能做的部分）：X 标记 possibly_sensitive 的帖子整条不抓；只要 type=photo。
 * 人物年龄、裸露等看图判断由写稿环节做（见 docs/cloud-mode.md「图文卡片」）。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { localDate, readJson, writeJson, PROJECT_ROOT, DATA_DIR } = require('../lib/env');

const STATE_FILE = path.join(DATA_DIR, 'x-likes-state.json');
const INBOX = path.join(PROJECT_ROOT, 'inbox', 'x-likes');
const MAX_SEEN = 5000;

function arg(name, fallback) {
  const hit = process.argv.find(v => v.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}
const DRY_RUN = process.argv.includes('--dry-run');

function requireEnv(name) {
  const v = (process.env[name] || '').trim();
  if (!v) throw new Error(`缺少环境变量 ${name}（在仓库 Settings → Secrets and variables → Actions 里配置）`);
  return v;
}

// RFC 3986 编码（OAuth 1.0a 要求）
function pct(s) {
  return encodeURIComponent(String(s)).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function oauthHeader(method, url, query, creds) {
  const oauth = {
    oauth_consumer_key: creds.apiKey,
    oauth_nonce: crypto.randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_token: creds.accessToken,
    oauth_version: '1.0',
  };
  const all = { ...query, ...oauth };
  const paramStr = Object.keys(all).sort().map(k => `${pct(k)}=${pct(all[k])}`).join('&');
  const base = [method.toUpperCase(), pct(url), pct(paramStr)].join('&');
  const key = `${pct(creds.apiSecret)}&${pct(creds.accessSecret)}`;
  oauth.oauth_signature = crypto.createHmac('sha1', key).update(base).digest('base64');
  return 'OAuth ' + Object.keys(oauth).sort().map(k => `${pct(k)}="${pct(oauth[k])}"`).join(', ');
}

async function xGet(endpoint, query, creds) {
  const url = `https://api.x.com${endpoint}`;
  const qs = Object.keys(query).map(k => `${pct(k)}=${pct(query[k])}`).join('&');
  const res = await fetch(`${url}?${qs}`, { headers: { Authorization: oauthHeader('GET', url, query, creds) } });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 500) }; }
  if (!res.ok) {
    const hint = res.status === 401 ? '（凭证不对或已重置）'
      : res.status === 402 || res.status === 403 ? '（账户额度不足、没开通按量付费，或应用权限不够）'
      : res.status === 429 ? '（限流，明天再试）' : '';
    throw new Error(`X API ${res.status}${hint}: ${JSON.stringify(body).slice(0, 500)}`);
  }
  return body;
}

async function download(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      if (i === 2) throw err;
      await new Promise(r => setTimeout(r, 2000));
    }
  }
}

async function main() {
  const creds = {
    apiKey: requireEnv('X_API_KEY'),
    apiSecret: requireEnv('X_API_SECRET'),
    accessToken: requireEnv('X_ACCESS_TOKEN'),
    accessSecret: requireEnv('X_ACCESS_SECRET'),
  };
  const userId = (process.env.X_USER_ID || '').trim() || creds.accessToken.split('-')[0];
  if (!/^\d+$/.test(userId)) throw new Error('取不到 X 用户 id：请配置 X_USER_ID');

  const max = Math.min(100, Math.max(5, parseInt(arg('max', '30'), 10) || 30));
  const state = readJson(STATE_FILE, { seenTweetIds: [], hashes: {} });
  const seen = new Set(state.seenTweetIds);

  const body = await xGet(`/2/users/${userId}/liked_tweets`, {
    max_results: String(max),
    expansions: 'attachments.media_keys,author_id',
    'tweet.fields': 'possibly_sensitive,created_at,attachments,author_id',
    'media.fields': 'type,url,width,height,alt_text',
    'user.fields': 'username,name',
  }, creds);

  const tweets = body.data || [];
  const media = new Map(((body.includes && body.includes.media) || []).map(m => [m.media_key, m]));
  const users = new Map(((body.includes && body.includes.users) || []).map(u => [u.id, u]));

  const date = localDate();
  const dir = path.join(INBOX, date);
  const manifestFile = path.join(dir, 'manifest.json');
  const manifest = readJson(manifestFile, { date, images: [] });

  const stats = { likesRead: tweets.length, newTweets: 0, skippedSensitive: 0, skippedNoPhoto: 0, duplicates: 0, saved: 0 };
  for (const t of tweets) {
    if (seen.has(t.id)) continue;
    stats.newTweets++;
    seen.add(t.id);
    if (t.possibly_sensitive) { stats.skippedSensitive++; continue; }
    const photos = ((t.attachments && t.attachments.media_keys) || [])
      .map(k => media.get(k))
      .filter(m => m && m.type === 'photo' && m.url);
    if (!photos.length) { stats.skippedNoPhoto++; continue; }
    const author = users.get(t.author_id) || {};

    for (let i = 0; i < photos.length; i++) {
      const p = photos[i];
      // pbs.twimg.com 支持 format/name 参数：统一取 jpg、medium（长边约 1200px），控制仓库体积
      const src = `${p.url.replace(/\.(jpe?g|png|webp)$/i, '')}?format=jpg&name=medium`;
      const file = `${t.id}-${i + 1}.jpg`;
      if (DRY_RUN) { console.error(`[dry-run] ${src} -> ${file}`); continue; }
      const buf = await download(src);
      const sha = crypto.createHash('sha256').update(buf).digest('hex');
      if (state.hashes[sha]) { stats.duplicates++; continue; }
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, file), buf);
      state.hashes[sha] = `${date}/${file}`;
      manifest.images.push({
        file,
        sha256: sha,
        tweetId: t.id,
        tweetUrl: `https://x.com/${author.username || 'i'}/status/${t.id}`,
        author: author.username || '',
        authorName: author.name || '',
        text: (t.text || '').slice(0, 280),
        altText: p.alt_text || '',
        width: p.width, height: p.height,
        createdAt: t.created_at || '',
      });
      stats.saved++;
    }
  }

  if (!DRY_RUN) {
    if (manifest.images.length) writeJson(manifestFile, manifest);
    state.seenTweetIds = [...seen].slice(-MAX_SEEN);
    state.lastRunAt = new Date().toISOString();
    writeJson(STATE_FILE, state);
  }
  console.log(JSON.stringify({ ok: true, date, dryRun: DRY_RUN, ...stats }, null, 2));
}

main().catch(err => {
  console.error(err.stack || String(err));
  console.log(JSON.stringify({ ok: false, error: err.message || String(err) }));
  process.exit(1);
});
