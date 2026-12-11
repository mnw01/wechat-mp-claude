#!/usr/bin/env node
'use strict';

/**
 * 用本机浏览器（Playwright + Edge）打开你自己的 X 点赞页，抓新点赞里的照片存进仓库，给「图文卡片」写稿用。
 * 本机 run-push.cmd 每天推送完顺带跑一次；抓到的图第二天 06:52 写稿时进图池。
 *
 * 用法：
 *   node scripts/fetch-x-likes.js --login      首次：弹出浏览器窗口，你手动登录 X，登录好后关掉窗口
 *   node scripts/fetch-x-likes.js              日常：在屏幕外开一个真实窗口打开点赞页，慢速滚动，抓新图（X 会拦无头浏览器）
 *   node scripts/fetch-x-likes.js --headed     日常抓取但窗口正常显示（排查用）
 *   X_HANDLE=用户名                            可选；不设则从导航自动识别并记在配置目录的 handle.txt
 *   node scripts/fetch-x-likes.js --max=60     最多处理多少条新点赞（默认 60）
 *   node scripts/fetch-x-likes.js --deep --rounds=80   碰到看过的也继续往下翻，补抓更早的点赞（一次性用，别天天跑）
 *   node scripts/fetch-x-likes.js --dry-run    只列出将要下载的图，不下载不写状态
 *
 * 登录态：存在专用浏览器配置目录 %USERPROFILE%\.wechat-mp\x-profile（可用 X_PROFILE_DIR 改），
 * 不碰你平时用的 Chrome/Edge 配置，也不进仓库。
 * 浏览器：默认用系统自带的 Edge（channel=msedge），可用 X_BROWSER_CHANNEL=chrome 改。
 *
 * 降低风控：每天只跑一次；开跑前随机等 0-3 分钟；只看最近一屏一屏的点赞，碰到连续已见过的就停；
 * 每次滚动距离和间隔都随机（3-8 秒）；图片用同一浏览器会话按普通请求下载，间隔 1-3 秒。
 *
 * 输出：
 *   inbox/x-likes/<北京日期>/<推文id>-<序号>.jpg + manifest.json
 *   data/x-likes-state.json   已见过的推文 id + 图片 sha256（去重，含跨推文的同图）
 *   最后一行 stdout 是 JSON 结果（ok/error），失败时 run-push.cmd 会写 data/x-likes-failed-<日期>.txt
 *
 * 自动过滤（抓取阶段）：带敏感内容遮罩的帖子整条跳过；只要 pbs.twimg.com/media 的照片（不要视频封面、头像）。
 * 看图筛选紧接着由云端「X 点赞图·筛图」任务做（scripts/screen-x-likes.js）：非女性人物图直接从 inbox/x-likes/ 删掉，
 * 未成年、露点记账不用（见 docs/cloud-mode.md「存图即筛」）。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { localDate, readJson, writeJson, PROJECT_ROOT, DATA_DIR } = require('../lib/env');

const STATE_FILE = path.join(DATA_DIR, 'x-likes-state.json');
const INBOX = path.join(PROJECT_ROOT, 'inbox', 'x-likes');
const PROFILE_DIR = process.env.X_PROFILE_DIR || path.join(os.homedir(), '.wechat-mp', 'x-profile');
const CHANNEL = process.env.X_BROWSER_CHANNEL || 'msedge';
const MAX_SEEN = 5000;
const STOP_AFTER_SEEN = 8; // 连续碰到这么多条已见过的点赞就停

function arg(name, fallback) {
  const hit = process.argv.find(v => v.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}
const flag = name => process.argv.includes(`--${name}`);
const DRY_RUN = flag('dry-run');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

function loadPlaywright() {
  for (const name of ['playwright-core', 'playwright']) {
    try { return require(name); } catch {}
  }
  throw new Error('没装 Playwright：在仓库目录运行 npm install');
}

// mode: visible（正常窗口）| offscreen（真实窗口但放到屏幕外，日常默认；X 会拦无头浏览器）| headless
async function openContext(mode) {
  const { chromium } = loadPlaywright();
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  const args = ['--disable-blink-features=AutomationControlled'];
  if (mode === 'offscreen') args.push('--window-position=-32000,-32000', '--start-minimized');
  const opts = {
    headless: mode === 'headless',
    viewport: { width: rand(1240, 1400), height: rand(820, 960) },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    args,
  };
  if (process.env.X_BROWSER_PATH) opts.executablePath = process.env.X_BROWSER_PATH;
  else if (CHANNEL !== 'bundled') opts.channel = CHANNEL;
  return chromium.launchPersistentContext(PROFILE_DIR, opts);
}

// 在页面里执行：把当前已渲染的推文卡片解析成结构化数据。
// X 2026-12 起页面上几乎没有 data-testid 了，只靠 article、/status/ 链接、time、pbs 图片地址、lang 属性这些稳定结构。
function extractArticles() {
  const out = [];
  for (const art of document.querySelectorAll('article')) {
    const timeLink = art.querySelector('a[href*="/status/"] time');
    const link = timeLink ? timeLink.closest('a')
      : [...art.querySelectorAll('a[href*="/status/"]')].find(a => !/\/(photo|video|analytics|retweets|likes|quotes)\b/.test(a.getAttribute('href')));
    if (!link) continue;
    const m = link.getAttribute('href').match(/^\/([^/]+)\/status\/(\d+)/);
    if (!m) continue;
    const textEl = art.querySelector('[data-testid="tweetText"]') || art.querySelector('div[lang]');
    const photos = [...art.querySelectorAll('img[src*="pbs.twimg.com/media/"]')]
      .map(img => img.getAttribute('src') || '')
      .filter(src => src.includes('pbs.twimg.com/media/'));
    const userName = art.querySelector('[data-testid="User-Name"]');
    const all = art.innerText || '';
    // 敏感内容遮罩：X 会把媒体换成警告层，文字随语言变化，多种写法一起判断
    const sensitive = /Content warning|内容警告|敏感内容|sensitive content|may contain sensitive/i.test(all)
      || !!art.querySelector('[data-testid="sensitiveMediaWarning"], [data-testid="mediaSensitive"]');
    out.push({
      tweetId: m[2],
      author: m[1],
      authorName: userName ? (userName.innerText.split('\n')[0] || '') : '',
      text: textEl ? textEl.innerText.slice(0, 280) : '',
      createdAt: timeLink ? timeLink.getAttribute('datetime') || '' : '',
      photos: [...new Set(photos)],
      sensitive,
    });
  }
  return out;
}

// pbs.twimg.com/media/XXX?format=jpg&name=small → 统一取 jpg、medium（长边约 1200px）
function mediumUrl(src) {
  const u = new URL(src);
  const base = `${u.origin}${u.pathname.replace(/\.(jpe?g|png|webp)$/i, '')}`;
  return `${base}?format=jpg&name=medium`;
}

const HANDLE_FILE = path.join(PROFILE_DIR, 'handle.txt');
const RESERVED = new Set(['home', 'explore', 'notifications', 'messages', 'i', 'settings', 'compose', 'search',
  'jobs', 'communities', 'premium', 'verified-choose', 'login', 'logout', 'tos', 'privacy', 'hashtag', 'grok']);

async function isLoggedIn(ctx) {
  const cookies = await ctx.cookies('https://x.com').catch(() => []);
  return cookies.some(c => c.name === 'auth_token' && c.value);
}

// 从首页左侧导航找自己的用户名：aria-label 是「个人资料/Profile」的链接；找不到再取导航里唯一的单段路径链接
async function detectHandle(page) {
  return page.evaluate(reserved => {
    const clean = a => (a && a.getAttribute('href') || '').replace(/^\//, '');
    const byLabel = document.querySelector('a[data-testid="AppTabBar_Profile_Link"], nav a[aria-label="个人资料"], nav a[aria-label="Profile"], nav a[aria-label="個人資料"]');
    if (byLabel && /^[A-Za-z0-9_]{1,15}$/.test(clean(byLabel))) return clean(byLabel);
    const cands = [...document.querySelectorAll('nav a[href^="/"]')].map(clean)
      .filter(h => /^[A-Za-z0-9_]{1,15}$/.test(h) && !reserved.includes(h.toLowerCase()));
    return [...new Set(cands)].length === 1 ? cands[0] : '';
  }, [...RESERVED]).catch(() => '');
}

async function login() {
  const ctx = await openContext('visible');
  const page = ctx.pages()[0] || await ctx.newPage();
  await page.goto('https://x.com/login');
  console.error('请在弹出的浏览器里用 X 账号密码登录（不要用「用 Google 登录」，Google 会拦自动化浏览器），看到首页时间线后关掉窗口。');
  // 窗口关掉前一直检查有没有登上：能看到左侧「个人资料」入口才算
  let handle = '';
  let closed = false;
  ctx.on('close', () => { closed = true; });
  let loggedIn = false;
  while (!closed) {
    loggedIn = loggedIn || await isLoggedIn(ctx);
    for (const p of ctx.pages()) {
      const h = await detectHandle(p);
      if (h) handle = h;
    }
    await sleep(1500);
  }
  if (handle) fs.writeFileSync(HANDLE_FILE, handle);
  if (!loggedIn) {
    throw new Error('窗口关掉时还没检测到登录成功（没看到首页时间线）。重新运行 --login，用 X 账号密码登录，等首页出来再关窗口');
  }
  console.log(JSON.stringify({ ok: true, login: true, handle, profileDir: PROFILE_DIR }));
}

async function fetchLikes() {
  const max = Math.max(5, parseInt(arg('max', '60'), 10) || 60);
  const DEEP = flag('deep');
  const rounds = Math.min(150, Math.max(5, parseInt(arg('rounds', DEEP ? '80' : '30'), 10) || 30));
  if (!flag('no-jitter') && !DRY_RUN) await sleep(rand(0, 180) * 1000);

  const mode = flag('headed') ? 'visible' : flag('headless') ? 'headless' : 'offscreen';
  const ctx = await openContext(mode);
  try {
    if (!await isLoggedIn(ctx)) {
      throw new Error('X 登录已失效（没有登录 cookie）：在本机仓库目录运行 node scripts/fetch-x-likes.js --login 重新登录');
    }
    const page = ctx.pages()[0] || await ctx.newPage();
    await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 60000 });
    if (/\/(login|i\/flow)/.test(page.url())) {
      throw new Error('X 登录已失效（被跳转到登录页）：在本机仓库目录运行 node scripts/fetch-x-likes.js --login 重新登录');
    }
    await page.waitForSelector('nav a[href^="/"]', { timeout: 30000 }).catch(() => {});
    await sleep(rand(2000, 5000));
    let handle = (process.env.X_HANDLE || '').trim().replace(/^@/, '') || await detectHandle(page);
    if (!handle && fs.existsSync(HANDLE_FILE)) handle = fs.readFileSync(HANDLE_FILE, 'utf8').trim();
    if (!handle) throw new Error('找不到你的 X 用户名：设环境变量 X_HANDLE=你的用户名（不带 @）');
    fs.writeFileSync(HANDLE_FILE, handle);
    await page.goto(`https://x.com/${handle}/likes`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('article a[href*="/status/"]', { timeout: 30000 }).catch(() => {
      throw new Error('点赞页没有加载出帖子（页面改版、限流或网络问题），稍后再试');
    });
    await sleep(rand(2500, 5000));

    const state = readJson(STATE_FILE, { seenTweetIds: [], hashes: {} });
    const seen = new Set(state.seenTweetIds);
    const collected = new Map(); // 按页面顺序（新→旧）
    let seenStreak = 0;
    let newCount = 0;
    let stale = 0; // 连续几轮没有新内容出现 = 到底了或被限流
    for (let round = 0; round < rounds; round++) {
      let grew = false;
      for (const a of await page.evaluate(extractArticles)) {
        if (collected.has(a.tweetId)) continue;
        grew = true;
        collected.set(a.tweetId, a);
        if (seen.has(a.tweetId)) seenStreak++;
        else { seenStreak = 0; newCount++; }
      }
      stale = grew ? 0 : stale + 1;
      if (newCount >= max || stale >= 4 || (!DEEP && seenStreak >= STOP_AFTER_SEEN)) break;
      // 深翻时每 15 轮多歇一会儿，像人在停下来看
      if (DEEP && round > 0 && round % 15 === 0) await sleep(rand(15000, 30000));
      await page.mouse.wheel(0, rand(450, 900));
      await sleep(rand(3000, 8000));
    }

    const date = localDate();
    const dir = path.join(INBOX, date);
    const manifestFile = path.join(dir, 'manifest.json');
    const manifest = readJson(manifestFile, { date, images: [] });
    const stats = { handle, likesRead: collected.size, newTweets: 0, skippedSensitive: 0, skippedNoPhoto: 0, duplicates: 0, saved: 0 };

    for (const t of collected.values()) {
      if (stats.newTweets >= max) break;
      if (seen.has(t.tweetId)) continue;
      stats.newTweets++;
      seen.add(t.tweetId);
      if (t.sensitive) { stats.skippedSensitive++; continue; }
      if (!t.photos.length) { stats.skippedNoPhoto++; continue; }
      for (let i = 0; i < t.photos.length; i++) {
        const src = mediumUrl(t.photos[i]);
        const file = `${t.tweetId}-${i + 1}.jpg`;
        if (DRY_RUN) { console.error(`[dry-run] @${t.author} ${src} -> ${file}`); continue; }
        await sleep(rand(1000, 3000));
        let buf;
        try {
          const res = await ctx.request.get(src, { timeout: 30000 });
          if (!res.ok()) throw new Error(`HTTP ${res.status()}`);
          buf = await res.body();
        } catch (err) {
          stats.downloadErrors = (stats.downloadErrors || 0) + 1;
          console.error(`下载失败 ${src}: ${String(err.message || err).split('\n')[0]}`);
          continue;
        }
        const sha = crypto.createHash('sha256').update(buf).digest('hex');
        if (state.hashes[sha]) { stats.duplicates++; continue; }
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, file), buf);
        state.hashes[sha] = `${date}/${file}`;
        manifest.images.push({
          file, sha256: sha, tweetId: t.tweetId,
          tweetUrl: `https://x.com/${t.author}/status/${t.tweetId}`,
          author: t.author, authorName: t.authorName, text: t.text, createdAt: t.createdAt,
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
    console.log(JSON.stringify({ ok: true, date, dryRun: DRY_RUN, ...stats }));
  } finally {
    await ctx.close().catch(() => {});
  }
}

module.exports = { extractArticles, mediumUrl };

if (require.main === module) {
  (flag('login') ? login() : fetchLikes()).catch(err => {
    console.error(err.stack || String(err));
    console.log(JSON.stringify({ ok: false, date: localDate(), error: err.message || String(err) }));
    process.exitCode = 1;
  });
}
