#!/usr/bin/env node
'use strict';

/**
 * 用本机浏览器（Playwright + Edge）打开你自己的 X 点赞页，抓新点赞里的照片存进仓库，给「图文卡片」写稿用。
 * 本机 run-push.cmd 每天推送完顺带跑一次；抓到的图第二天 06:52 写稿时进图池。
 *
 * 用法：
 *   node scripts/fetch-x-likes.js --login      首次：弹出浏览器窗口，你手动登录 X，登录好后关掉窗口
 *   node scripts/fetch-x-likes.js              日常：无头打开点赞页，慢速滚动，抓新图
 *   node scripts/fetch-x-likes.js --headed     日常抓取但显示窗口（排查用）
 *   node scripts/fetch-x-likes.js --max=40     最多看多少条点赞（默认 40）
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
 * 人物年龄、裸露等看图判断由写稿环节做（见 docs/cloud-mode.md「图文卡片：X 点赞图」）。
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

async function openContext(headless) {
  const { chromium } = loadPlaywright();
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  const opts = {
    headless,
    viewport: { width: rand(1240, 1400), height: rand(820, 960) },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    args: ['--disable-blink-features=AutomationControlled'],
  };
  if (process.env.X_BROWSER_PATH) opts.executablePath = process.env.X_BROWSER_PATH;
  else if (CHANNEL !== 'bundled') opts.channel = CHANNEL;
  return chromium.launchPersistentContext(PROFILE_DIR, opts);
}

// 在页面里执行：把当前已渲染的推文卡片解析成结构化数据（选择器基于 data-testid，不依赖界面语言）
function extractArticles() {
  const out = [];
  for (const art of document.querySelectorAll('article[data-testid="tweet"]')) {
    const timeLink = art.querySelector('a[href*="/status/"] time');
    const link = timeLink ? timeLink.closest('a') : art.querySelector('a[href*="/status/"]');
    if (!link) continue;
    const m = link.getAttribute('href').match(/^\/([^/]+)\/status\/(\d+)/);
    if (!m) continue;
    const textEl = art.querySelector('[data-testid="tweetText"]');
    const photos = [...art.querySelectorAll('[data-testid="tweetPhoto"] img, img[src*="pbs.twimg.com/media/"]')]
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

async function login() {
  const ctx = await openContext(false);
  const page = ctx.pages()[0] || await ctx.newPage();
  await page.goto('https://x.com/login');
  console.error('请在弹出的浏览器里用 X 账号密码登录（不要用「用 Google 登录」，Google 会拦自动化浏览器），看到首页时间线后关掉窗口。');
  // 窗口关掉前一直检查有没有登上：能看到左侧「个人资料」入口才算
  let handle = '';
  let closed = false;
  ctx.on('close', () => { closed = true; });
  while (!closed) {
    for (const p of ctx.pages()) {
      const href = await p.locator('a[data-testid="AppTabBar_Profile_Link"]').first()
        .getAttribute('href', { timeout: 500 }).catch(() => null);
      if (href) handle = href.replace(/^\//, '');
    }
    await sleep(1500);
  }
  if (!handle) {
    throw new Error('窗口关掉时还没检测到登录成功（没看到首页时间线）。重新运行 --login，用 X 账号密码登录，等首页出来再关窗口');
  }
  console.log(JSON.stringify({ ok: true, login: true, handle, profileDir: PROFILE_DIR }));
}

async function fetchLikes() {
  const max = Math.max(5, parseInt(arg('max', '40'), 10) || 40);
  if (!flag('no-jitter') && !DRY_RUN) await sleep(rand(0, 180) * 1000);

  const ctx = await openContext(!flag('headed'));
  try {
    const page = ctx.pages()[0] || await ctx.newPage();
    await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 60000 });
    const profileLink = await page.waitForSelector('a[data-testid="AppTabBar_Profile_Link"]', { timeout: 30000 })
      .catch(() => null);
    if (!profileLink || /\/(login|i\/flow)/.test(page.url())) {
      throw new Error('X 登录已失效：在本机仓库目录运行 node scripts/fetch-x-likes.js --login 重新登录');
    }
    const handle = (await profileLink.getAttribute('href')).replace(/^\//, '');
    await sleep(rand(2000, 5000));
    await page.goto(`https://x.com/${handle}/likes`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('article[data-testid="tweet"]', { timeout: 30000 }).catch(() => {
      throw new Error('点赞页没有加载出帖子（页面改版、限流或网络问题），稍后再试');
    });
    await sleep(rand(2500, 5000));

    const state = readJson(STATE_FILE, { seenTweetIds: [], hashes: {} });
    const seen = new Set(state.seenTweetIds);
    const collected = new Map(); // 按页面顺序（新→旧）
    let seenStreak = 0;
    for (let round = 0; round < 25; round++) {
      for (const a of await page.evaluate(extractArticles)) {
        if (collected.has(a.tweetId)) continue;
        collected.set(a.tweetId, a);
        seenStreak = seen.has(a.tweetId) ? seenStreak + 1 : 0;
      }
      if (collected.size >= max || seenStreak >= STOP_AFTER_SEEN) break;
      await page.mouse.wheel(0, rand(450, 900));
      await sleep(rand(3000, 8000));
    }

    const date = localDate();
    const dir = path.join(INBOX, date);
    const manifestFile = path.join(dir, 'manifest.json');
    const manifest = readJson(manifestFile, { date, images: [] });
    const stats = { handle, likesRead: collected.size, newTweets: 0, skippedSensitive: 0, skippedNoPhoto: 0, duplicates: 0, saved: 0 };

    for (const t of [...collected.values()].slice(0, max)) {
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
