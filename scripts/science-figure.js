#!/usr/bin/env node
'use strict';

/**
 * 科普栏目出图：按 spec 画正文配图和封面（Playwright 截图成 PNG，配色读 config/science.json）。
 *
 * 用法：
 *   node scripts/science-figure.js --spec=/tmp/spec.json
 *
 * spec 格式：
 * {
 *   "outDir": "outbox/2026-12-16-science",
 *   "figures": [
 *     { "name": "fig1", "title": "图内标题", "subtitle": "一句说明", "foot": "数据来源 · 作图",
 *       "type": "bars",  "data": { "series": ["实际", "自估"], "groups": [{ "label": "A", "values": [12, 58] }], "max": 100, "unit": "" } },
 *     { "name": "fig2", "type": "lines", "data": { "series": [{ "name": "真实", "values": [13, 37, 62, 87] }], "labels": ["一", "二", "三", "四"], "max": 100 } },
 *     { "name": "fig3", "type": "html",  "html": "<svg width=\"640\" height=\"400\">…</svg>" }
 *   ],
 *   "cover": {
 *     "kicker": "心理学 · No.001",
 *     "title": ["越无知", "越自信？"],          // 每行 ≤ 5 个字最好看
 *     "subtitle": ["被转烂的「达克效应」", "可能有一半是统计错觉"],
 *     "motif": { "type": "lines", "data": { … } }   // 或 { "type": "html", "html": "<svg width=\"380\" height=\"290\">…</svg>" }
 *   }
 * }
 *
 * 照片封面（默认用这个，用户 2026-12-26 定）：cover 里写 photo，不写 motif：
 *   "cover": { "kicker", "title", "subtitle" 同上,
 *     "photo": "outbox/<id>/cover-photo.jpg",     // fetch-image.js 下载的照片，--width=1800
 *     "focus": "60% 40%", "zoom": 1.2, "flip": false,        // 取景：主体放右半边，左半边压暗放字
 *     "overlay": "<svg width=\"900\" height=\"383\">…</svg>",      // 叠在照片上、点出原理的标记
 *     "square": { "focus": "50% 50%", "zoom": 1, "overlay": "<svg width=\"500\" height=\"500\">…</svg>" } }
 *
 * 输出：<outDir>/<name>.png（1080 宽），cover.png（1800×766，即 900×383 的 2 倍），cover-square.png（1000×1000）；
 * 照片封面输出 cover.jpg、cover-square.jpg。
 * type=html 时内容区宽 640px、按 1.5 倍截图；自己画 SVG 时用 palette 里的颜色，字号 ≥ 16px。
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CONFIG = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'science.json'), 'utf8')); } catch { return {}; }
})();
const P = { ink: '#1F2328', mute: '#8C877F', accent: '#C2553A', secondary: '#2E4A5C', paper: '#F7F4EE', grid: '#E3DDD2', ...(CONFIG.palette || {}) };
const SERIES = [P.secondary, P.accent, '#B8A68C', '#7A8F6B'];
const FONT = `font-family:'Noto Sans CJK SC','PingFang SC','DejaVu Sans','WenQuanYi Zen Hei','Microsoft YaHei',sans-serif;`;
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function legend(names, W) {
  let x = W, s = '';
  for (let i = names.length - 1; i >= 0; i--) {
    const w = 26 + names[i].length * 18 + 22;
    x -= w;
    s += `<rect x="${x}" y="4" width="18" height="18" rx="4" fill="${SERIES[i]}"/><text x="${x + 26}" y="19" font-size="18" fill="${P.ink}">${esc(names[i])}</text>`;
  }
  return s;
}

function bars(d, W = 640, H = 420) {
  const max = d.max || Math.max(...d.groups.flatMap(g => g.values)) * 1.15;
  const top = 60, bot = 70, left = 60, ch = H - top - bot, n = d.series.length;
  const gw = (W - left) / d.groups.length, bw = Math.min(70, (gw * 0.7) / n);
  const y = v => top + ch - (ch * v) / max;
  let s = `<svg width="${W}" height="${H}" style="${FONT}">`;
  for (let i = 0; i <= 4; i++) {
    const v = (max * i) / 4;
    s += `<line x1="${left}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="${P.grid}" stroke-width="2"/><text x="${left - 12}" y="${y(v) + 6}" font-size="16" fill="${P.mute}" text-anchor="end">${+v.toFixed(1)}</text>`;
  }
  d.groups.forEach((g, gi) => {
    const cx = left + gw * gi + gw / 2, start = cx - (n * bw + (n - 1) * 10) / 2;
    g.values.forEach((v, j) => {
      const x = start + j * (bw + 10), c = SERIES[j];
      s += `<rect x="${x}" y="${y(v)}" width="${bw}" height="${y(0) - y(v)}" rx="5" fill="${c}"/><text x="${x + bw / 2}" y="${y(v) - 12}" font-size="24" font-weight="bold" fill="${c}" text-anchor="middle">${esc(v)}${esc(d.unit || '')}</text>`;
    });
    s += `<text x="${cx}" y="${H - bot + 36}" font-size="20" text-anchor="middle" fill="${P.ink}">${esc(g.label)}</text>`;
  });
  return s + legend(d.series, W) + '</svg>';
}

function lines(d, W = 640, H = 440, opts = {}) {
  const all = d.series.flatMap(x => x.values);
  const max = d.max || Math.max(...all) * 1.15, min = d.min || 0;
  const top = opts.bare ? 24 : 60, bot = opts.bare ? 24 : 70, left = opts.bare ? 24 : 60, n = d.labels ? d.labels.length : d.series[0].values.length;
  const ch = H - top - bot, pad = opts.bare ? 0 : 56;
  const x = i => left + pad + (i * (W - left - pad * 2 - (opts.bare ? 24 : 0))) / Math.max(1, n - 1);
  const y = v => top + ch - (ch * (v - min)) / (max - min);
  let s = `<svg width="${W}" height="${H}" style="${FONT}">`;
  for (let i = 0; i <= 4; i++) {
    const v = min + ((max - min) * i) / 4;
    s += `<line x1="${left}" x2="${W - (opts.bare ? 24 : 0)}" y1="${y(v)}" y2="${y(v)}" stroke="${P.grid}" stroke-width="${opts.bare ? 1.5 : 2}"/>`;
    if (!opts.bare) s += `<text x="${left - 12}" y="${y(v) + 6}" font-size="16" fill="${P.mute}" text-anchor="end">${+v.toFixed(1)}</text>`;
  }
  if (opts.bare && d.series.length >= 2) {
    const a = d.series[0].values, b = d.series[1].values;
    s += `<polygon fill="${P.accent}" opacity="0.10" points="${a.map((v, i) => x(i) + ',' + y(v)).join(' ')} ${b.map((v, i) => x(i) + ',' + y(v)).reverse().join(' ')}"/>`;
  }
  // 数值标签：比其他线高的点标在上方，低的标在下方，避免交叉处重叠
  const above = (si, i) => d.series.every((o, oi) => oi === si || d.series[si].values[i] >= o.values[i]);
  d.series.forEach((ser, si) => {
    const c = SERIES[si];
    s += `<polyline fill="none" stroke="${c}" stroke-width="${opts.bare ? 5 : 4}" stroke-linecap="round" stroke-linejoin="round" points="${ser.values.map((v, i) => x(i) + ',' + y(v)).join(' ')}"/>`;
    ser.values.forEach((v, i) => {
      s += opts.bare
        ? `<circle cx="${x(i)}" cy="${y(v)}" r="7" fill="${P.paper}" stroke="${c}" stroke-width="4"/>`
        : `<circle cx="${x(i)}" cy="${y(v)}" r="7" fill="${c}"/><text x="${x(i)}" y="${y(v) + (above(si, i) ? -16 : 34)}" font-size="20" font-weight="bold" fill="${c}" text-anchor="middle">${esc(Math.round(v * 10) / 10)}</text>`;
    });
  });
  if (!opts.bare) {
    (d.labels || []).forEach((t, i) => { s += `<text x="${x(i)}" y="${H - bot + 36}" font-size="19" text-anchor="middle" fill="${P.ink}">${esc(t)}</text>`; });
    s += legend(d.series.map(x => x.name), W);
  }
  return s + '</svg>';
}

function body(fig, W, H, opts) {
  if (fig.type === 'bars') return bars(fig.data, W, H);
  if (fig.type === 'lines') return lines(fig.data, W, H, opts);
  if (fig.type === 'html') return fig.html;
  throw new Error(`未知图表类型: ${fig.type}（支持 bars / lines / html）`);
}

function figurePage(fig) {
  return `<body style="margin:0"><div id="c" style="width:720px;padding:40px 40px 32px;box-sizing:border-box;background:${P.paper};${FONT}color:${P.ink}">
<div style="width:48px;height:5px;background:${P.accent};margin-bottom:26px"></div>
${fig.title ? `<div style="font-size:30px;font-weight:bold;line-height:1.35;letter-spacing:1px;-webkit-text-stroke:0.6px ${P.ink}">${esc(fig.title)}</div>` : ''}
${fig.subtitle ? `<div style="font-size:19px;color:${P.mute};margin:10px 0 22px;letter-spacing:1px">${esc(fig.subtitle)}</div>` : ''}
${body(fig, 640)}
${fig.foot ? `<div style="border-top:2px solid ${P.grid};margin-top:18px;padding-top:14px;font-size:15px;color:${P.mute};line-height:1.6;letter-spacing:0.5px">${esc(fig.foot)}</div>` : ''}
</div></body>`;
}

const lineBreaks = arr => (Array.isArray(arr) ? arr : [arr]).filter(Boolean).map(esc).join('<br>');
const strong = `-webkit-text-stroke:1.2px ${P.ink};`;

function coverPages(cv) {
  const column = esc(CONFIG.column || '科普');
  const motif = m => (m ? (m.type === 'html' ? m.html : body(m, m.w, m.h, { bare: true })) : '');
  const wide = `<body style="margin:0"><div id="c" style="width:900px;height:383px;background:${P.paper};${FONT}position:relative;overflow:hidden;color:${P.ink}">
 <div style="position:absolute;left:56px;top:52px;font-size:15px;letter-spacing:4px;color:${P.accent};font-weight:bold">${column}${cv.kicker ? ` <span style="color:${P.grid}">|</span> <span style="color:${P.mute};font-weight:normal">${esc(cv.kicker)}</span>` : ''}</div>
 <div style="position:absolute;left:56px;top:100px;width:46px;height:4px;background:${P.accent}"></div>
 <div style="position:absolute;left:56px;top:128px;font-size:54px;font-weight:bold;letter-spacing:3px;line-height:1.22;${strong}">${lineBreaks(cv.title)}</div>
 <div style="position:absolute;left:58px;top:282px;width:420px;font-size:18px;color:${P.mute};letter-spacing:1.5px;line-height:1.6">${lineBreaks(cv.subtitle)}</div>
 <div style="position:absolute;right:36px;top:44px;width:380px;height:290px;">${motif(cv.motif && { ...cv.motif, w: 380, h: 290 })}</div>
</div></body>`;
  const square = `<body style="margin:0"><div id="c" style="width:500px;height:500px;background:${P.paper};${FONT}position:relative;overflow:hidden;color:${P.ink}">
 <div style="position:absolute;left:44px;top:44px;font-size:14px;letter-spacing:4px;color:${P.accent};font-weight:bold">${column}</div>
 <div style="position:absolute;left:44px;top:80px;width:40px;height:4px;background:${P.accent}"></div>
 <div style="position:absolute;left:44px;top:104px;font-size:48px;font-weight:bold;letter-spacing:3px;line-height:1.22;${strong}">${lineBreaks(cv.title)}</div>
 <div style="position:absolute;left:20px;bottom:30px;width:460px;height:240px;">${motif(cv.motif && { ...cv.motif, w: 460, h: 240 })}</div>
</div></body>`;
  return { wide, square };
}

// 照片封面：整张照片铺底，统一压一点饱和度，放字的一侧叠深色渐变，再叠点题的标记
function photoCoverPages(cv) {
  const file = path.resolve(ROOT, cv.photo);
  const mime = /\.png$/i.test(file) ? 'png' : 'jpeg';
  const src = `data:image/${mime};base64,${fs.readFileSync(file).toString('base64')}`;
  const column = esc(CONFIG.column || '科普');
  const page = (w, h, view, shade, text) => {
    const focus = esc(view.focus || '50% 50%');
    return `<body style="margin:0"><div id="c" style="width:${w}px;height:${h}px;${FONT}position:relative;overflow:hidden;background:${P.ink};color:#fff">
 <img src="${src}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:${focus};transform-origin:${focus};transform:scale(${Number(view.zoom) || 1})${view.flip ? ' scaleX(-1)' : ''};filter:saturate(.88) contrast(1.03)">
 <div style="position:absolute;inset:0;background:${shade}"></div>
 <div style="position:absolute;inset:0">${view.overlay || ''}</div>
 ${text}
</div></body>`;
  };
  const shadow = 'text-shadow:0 2px 14px rgba(0,0,0,.45);';
  const wide = page(900, 383, cv, 'linear-gradient(90deg,rgba(24,28,33,.9) 0%,rgba(24,28,33,.78) 34%,rgba(24,28,33,.22) 62%,rgba(24,28,33,.05) 100%)', `
 <div style="position:absolute;left:56px;top:52px;font-size:15px;letter-spacing:4px;font-weight:bold;${shadow}">${column}${cv.kicker ? ` <span style="font-weight:normal;opacity:.75">| ${esc(cv.kicker)}</span>` : ''}</div>
 <div style="position:absolute;left:56px;top:100px;width:46px;height:4px;background:${P.accent}"></div>
 <div style="position:absolute;left:56px;top:124px;font-size:60px;font-weight:bold;letter-spacing:3px;line-height:1.2;-webkit-text-stroke:1.2px #fff;${shadow}">${lineBreaks(cv.title)}</div>
 <div style="position:absolute;left:58px;top:286px;width:420px;font-size:18px;letter-spacing:1.5px;line-height:1.6;opacity:.88;${shadow}">${lineBreaks(cv.subtitle)}</div>`);
  const sq = { focus: cv.focus, zoom: cv.zoom, flip: cv.flip, ...(cv.square || {}) };
  const square = page(500, 500, sq, 'linear-gradient(180deg,rgba(24,28,33,.88) 0%,rgba(24,28,33,.66) 40%,rgba(24,28,33,.05) 75%)', `
 <div style="position:absolute;left:44px;top:44px;font-size:14px;letter-spacing:4px;font-weight:bold;${shadow}">${column}</div>
 <div style="position:absolute;left:44px;top:78px;width:40px;height:4px;background:${P.accent}"></div>
 <div style="position:absolute;left:44px;top:98px;font-size:56px;font-weight:bold;letter-spacing:3px;line-height:1.2;-webkit-text-stroke:1.2px #fff;${shadow}">${lineBreaks(cv.title)}</div>`);
  return { wide, square };
}

async function main() {
  const specArg = (process.argv.find(v => v.startsWith('--spec=')) || '').slice(7);
  if (!specArg) { console.error('用法: node scripts/science-figure.js --spec=spec.json'); process.exit(1); }
  const spec = JSON.parse(fs.readFileSync(specArg, 'utf8'));
  if (!spec.outDir) throw new Error('spec 缺 outDir');
  const outDir = path.resolve(ROOT, spec.outDir);
  fs.mkdirSync(outDir, { recursive: true });

  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const out = [];
  try {
    const fig = await browser.newPage({ deviceScaleFactor: 1.5, viewport: { width: 720, height: 800 } });
    for (const f of spec.figures || []) {
      if (!/^[\w-]+$/.test(f.name || '')) throw new Error(`图名只能用字母数字-_: ${f.name}`);
      await fig.setContent(figurePage(f));
      const file = path.join(outDir, `${f.name}.png`);
      await fig.locator('#c').screenshot({ path: file });
      out.push(path.relative(ROOT, file));
    }
    if (spec.cover) {
      const { wide, square } = spec.cover.photo ? photoCoverPages(spec.cover) : coverPages(spec.cover);
      // 照片存成 PNG 会有几 MB，改用 jpg
      const ext = spec.cover.photo ? 'jpg' : 'png';
      const opts = ext === 'jpg' ? { type: 'jpeg', quality: 88 } : {};
      const cp = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 1000, height: 600 } });
      await cp.setContent(wide);
      await cp.locator('#c').screenshot({ ...opts, path: path.join(outDir, `cover.${ext}`) });
      await cp.setContent(square);
      await cp.locator('#c').screenshot({ ...opts, path: path.join(outDir, `cover-square.${ext}`) });
      out.push(path.relative(ROOT, path.join(outDir, `cover.${ext}`)), path.relative(ROOT, path.join(outDir, `cover-square.${ext}`)));
    }
  } finally {
    await browser.close();
  }
  const sizes = out.map(f => ({ file: f, kb: Math.round(fs.statSync(path.join(ROOT, f)).size / 1024) }));
  console.log(JSON.stringify({ ok: true, files: sizes }, null, 2));
}

main().catch(err => { console.log(JSON.stringify({ ok: false, error: err.message || String(err) })); process.exit(1); });
