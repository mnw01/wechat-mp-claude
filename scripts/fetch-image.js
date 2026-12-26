#!/usr/bin/env node
'use strict';

/**
 * 科普配图：从免费图库找图、下图（正文配图不再自己画，用户 2026-12-25 定）。
 *
 * 用法：
 *   node scripts/fetch-image.js search "goose bumps skin" [--limit=12]
 *     搜 Wikimedia Commons（常被限流，作备选），打印候选（授权、作者、尺寸、说明）。Pexels / Unsplash 用 WebFetch 读搜索页
 *   node scripts/fetch-image.js get "File:Gaensehaut.jpg" --out=outbox/<id>/fig1-skin.jpg
 *   node scripts/fetch-image.js get "https://images.pexels.com/photos/…jpeg" --out=… \
 *        --author=作者 --page=图片页地址
 *     下载并缩到 1280px 宽（封面照片加 --width=1800），并把来源记进同目录 images.json
 *
 * 只允许 Wikimedia Commons / Pexels / Unsplash（云端网络只放行了这几家，授权也清楚）。
 * 用 curl 而不是 fetch：云端会话出网走代理，Node 自带 fetch 不认代理环境变量。
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const { chromium } = require('playwright');

const UA = 'wechat-mp-article/1.0 (image lookup)';
const API = 'https://commons.wikimedia.org/w/api.php';
const WIDTH = Number((process.argv.find(v => v.startsWith('--width=')) || '').slice(8)) || 1280;
const MAX_BYTES = 40 * 1024 * 1024;
const STOCK = {
  'images.pexels.com': { source: 'Pexels', license: 'Pexels License' },
  'images.unsplash.com': { source: 'Unsplash', license: 'Unsplash License' },
};
// 非商用、禁止改动、授权不明的都不要
const OK_LICENSE = /^(cc0|public domain|pd\b|cc by(-sa)? \d|cc-by(-sa)?-\d|no restrictions|attribution$)/i;

const arg = n => (process.argv.find(v => v.startsWith(`--${n}=`)) || '').slice(n.length + 3);
const sleep = s => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, s * 1000);
const strip = s => String(s || '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

// Commons 对云端共用出口限流很紧（429）：等两次还不行就放弃，改用 Pexels / Unsplash
function curl(url, outFile) {
  const tmp = `${outFile}.part`;
  let code = '';
  for (let i = 0; i < 3; i++) {
    const out = execFileSync('curl', ['-sSL', '-m', '60', '-A', UA, '-o', tmp, '-w', '%{http_code} %header{retry-after}', url], { encoding: 'utf8' });
    const [status, retry] = out.trim().split(/\s+/);
    code = status;
    if (code === '200') { fs.renameSync(tmp, outFile); return; }
    if (code !== '429' && !/^5/.test(code)) break;
    if (i === 2) break;
    const wait = Math.min(Number(retry) || 10 * (i + 1), 60) + 1;
    console.error(`HTTP ${code}，${wait} 秒后重试`);
    sleep(wait);
  }
  fs.rmSync(tmp, { force: true });
  throw new Error(`下载失败 HTTP ${code}: ${url}`);
}

function commons(params) {
  const q = new URLSearchParams({
    action: 'query', format: 'json', prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', ...params,
  });
  const file = path.join(require('os').tmpdir(), `commons-${process.pid}.json`);
  curl(`${API}?${q}`, file);
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.rmSync(file, { force: true });
  const pages = Object.values((json.query && json.query.pages) || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
  return pages.filter(p => p.imageinfo).map(p => {
    const i = p.imageinfo[0];
    const m = i.extmetadata || {};
    const v = k => strip(m[k] && m[k].value);
    return {
      title: p.title, source: 'Wikimedia Commons', author: v('Artist') || '未署名', license: v('LicenseShortName'),
      description: v('ImageDescription').slice(0, 200), width: i.width, height: i.height, mime: i.mime,
      page: i.descriptionurl, url: i.url,
    };
  });
}

// 统一重新出图：Commons 只能下到原图（缩略图域名没放行，常有几千像素，还有 SVG），微信只收 jpg/png
async function resize(src, out) {
  if (fs.statSync(src).size > MAX_BYTES) throw new Error('原图超过 40MB，换一张');
  const head = fs.readFileSync(src).subarray(0, 300);
  const mime = head[0] === 0xff && head[1] === 0xd8 ? 'image/jpeg'
    : head.subarray(1, 4).toString() === 'PNG' ? 'image/png'
      : head.subarray(8, 12).toString() === 'WEBP' ? 'image/webp'
        : /<svg|<\?xml/i.test(head.toString()) ? 'image/svg+xml' : '';
  if (!mime) throw new Error('不是 jpg/png/webp/svg，换一张');
  const png = /\.png$/i.test(out);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: 800 } });
    await page.setContent(`<body style="margin:0;background:#fff"><img id="i" style="display:block;max-width:${WIDTH}px${mime === 'image/svg+xml' ? `;width:${WIDTH}px` : ''}" src="data:${mime};base64,${fs.readFileSync(src).toString('base64')}">`);
    await page.locator('#i').evaluate(img => img.decode());
    await page.locator('#i').screenshot(png ? { path: out } : { path: out, type: 'jpeg', quality: 85 });
  } finally {
    await browser.close();
  }
}

function search(query) {
  const found = commons({ generator: 'search', gsrsearch: `${query} filetype:bitmap|drawing`, gsrnamespace: '6', gsrlimit: arg('limit') || '12' });
  const usable = found.filter(f => OK_LICENSE.test(f.license) && f.width >= 600);
  console.log(JSON.stringify({ ok: true, query, dropped: found.length - usable.length, results: usable.map(({ url, ...f }) => f) }, null, 2));
}

async function get(ref) {
  const out = arg('out');
  if (!/\.(jpg|png)$/i.test(out)) throw new Error('--out 要写成 .jpg（照片）或 .png（示意图）');
  let info;
  if (/^File:/i.test(ref)) {
    info = commons({ titles: ref })[0];
    if (!info) throw new Error(`Commons 上没有 ${ref}`);
    if (!OK_LICENSE.test(info.license)) throw new Error(`授权不能用: ${info.license || '不明'}`);
  } else {
    const u = new URL(ref);
    const stock = STOCK[u.hostname];
    if (!stock) throw new Error(`只允许 Commons / Pexels / Unsplash，不能用 ${u.hostname}`);
    if (!arg('author') || !arg('page')) throw new Error('Pexels / Unsplash 要带 --author 和 --page');
    u.search = u.hostname === 'images.pexels.com' ? `?auto=compress&cs=tinysrgb&fm=jpg&w=${WIDTH}` : `?fm=jpg&q=80&w=${WIDTH}`;
    info = { title: path.basename(u.pathname), ...stock, author: arg('author'), page: arg('page'), url: u.href };
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const raw = path.join(require('os').tmpdir(), `image-${process.pid}`);
  curl(info.url, raw);
  await resize(raw, out);
  fs.rmSync(raw, { force: true });

  const listFile = path.join(path.dirname(out), 'images.json');
  const list = fs.existsSync(listFile) ? JSON.parse(fs.readFileSync(listFile, 'utf8')) : [];
  const entry = { file: path.basename(out), title: info.title, author: info.author, source: info.source, license: info.license, page: info.page };
  fs.writeFileSync(listFile, JSON.stringify([...list.filter(e => e.file !== entry.file), entry], null, 2) + '\n');
  console.log(JSON.stringify({ ok: true, ...entry, kb: Math.round(fs.statSync(out).size / 1024), credit: `图：${info.author} / ${info.source}，${info.license}` }, null, 2));
}

async function main() {
  const [cmd, ref] = process.argv.slice(2);
  if (cmd === 'search' && ref) search(ref);
  else if (cmd === 'get' && ref) await get(ref);
  else throw new Error('用法见脚本头部：search <关键词> 或 get <File:… | 图片直链> --out=…');
}

main().catch(err => {
  console.log(JSON.stringify({ ok: false, error: err.message || String(err) }));
  process.exit(1);
});
