#!/usr/bin/env node
'use strict';
/**
 * 科普栏目排版（杂志风，全内联样式，兼容公众号编辑器）。
 *
 * Markdown 约定：
 *   <!-- category: 心理学 | no: 001 | minutes: 8 -->  可选元信息（column 不写就用 config/science.json）
 *   # 标题                 → 只做公众号标题，正文不重复显示
 *   开头段落（第一个 ## 之前）= 导语
 *   ## 30 秒读懂          → 要点卡片（里面用 - 列表）
 *   ## 一、小标题          → 大号序号 01 + 小标题
 *   ### 小节
 *   ![图注](地址)          → 图 + 「图 N ｜ 图注」
 *   > 金句                 → 居中金句
 *   注：……                 → 小字注释
 *   ## 参考资料            → 小字编号参考文献（条目一行，链接单独一行）
 * 图片地址：https 直接用；science:文件名 由推送脚本上传后替换，预览时传 resolveImage。
 */
const fs = require('fs');
const path = require('path');

// 栏目名、标语、配色都在 config/science.json，改名只改那里
const CONFIG = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'science.json'), 'utf8')); } catch { return {}; }
})();
const T = {
  ...{ ink: '#1F2328', body: '#3B3B3B', mute: '#8C877F', accent: '#C2553A', accentSoft: '#F3D5CB', numeral: '#E6B8A9', paper: '#F7F4EE', line: '#E8E3DA' },
  ...(CONFIG.palette || {}),
  font: "-apple-system,BlinkMacSystemFont,'PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif",
  serif: "Georgia,'Times New Roman','Songti SC','STSong',serif",
};
// 加粗样式：config/science.json 的 boldStyle 选一种
const BOLD = {
  color: `color:${T.accent};font-weight:bold;`,
  highlight: `color:${T.ink};font-weight:bold;background:linear-gradient(transparent 62%,${T.accentSoft} 62%);`,
  highlightImage: `color:${T.ink};font-weight:bold;background-image:linear-gradient(transparent 62%,${T.accentSoft} 62%);background-color:transparent;`,
  underline: `color:${T.ink};font-weight:bold;border-bottom:3px solid ${T.accentSoft};padding-bottom:1px;`,
  shadow: `color:${T.ink};font-weight:bold;box-shadow:inset 0 -0.42em 0 ${T.accentSoft};`,
  // 半透明砖红：浅色模式下是浅粉荧光笔，深色模式下透出深底变成暗红，微信不改 box-shadow 颜色也能看
  shadowAlpha: `color:${T.ink};font-weight:bold;box-shadow:inset 0 -0.42em 0 rgba(194,85,58,0.28);`,
  shadowAlpha2: `color:${T.ink};font-weight:bold;box-shadow:inset 0 -0.42em 0 rgba(194,85,58,0.38);`,
  // 不写字色，跟随正文（深色模式下微信会把正文一起反白；单独给加粗写深色会被压成暗灰）
  shadowInherit: `font-weight:bold;box-shadow:inset 0 -0.42em 0 rgba(194,85,58,0.38);`,
  shadowBody: `color:${T.body};font-weight:bold;box-shadow:inset 0 -0.42em 0 rgba(194,85,58,0.38);`,
  shadowAlpha3: `color:${T.ink};font-weight:bold;box-shadow:inset 0 -0.32em 0 rgba(194,85,58,0.5);`,
};
const boldStyle = name => BOLD[name] || BOLD[CONFIG.boldStyle] || BOLD.highlight;
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function inline(s) {
  return esc(s)
    .replace(/\{\{bold:(\w+)\}\}(.+?)\{\{\/bold\}\}/g, (_, n, t) => `<strong style="${boldStyle(n)}">${t}</strong>`)
    .replace(/\*\*([^*]+)\*\*/g, `<strong style="${boldStyle()}">$1</strong>`)
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
}
const P = (txt, extra = '') => `<p style="margin:0 0 20px;font-size:15.5px;line-height:1.95;letter-spacing:0.5px;color:${T.body};text-align:justify;${extra}">${txt}</p>`;
const zh = ['一','二','三','四','五','六','七','八','九','十'];

function parse(md) {
  const meta = {};
  md = md.replace(/<!--([\s\S]*?)-->/g, (_, body) => {
    body.split('|').forEach(kv => { const m = kv.match(/^\s*(\w+)\s*:\s*(.+?)\s*$/); if (m) meta[m[1]] = m[2]; });
    return '';
  });
  const lines = md.split(/\r?\n/);
  let title = '';
  const blocks = []; // {type, ...}
  let para = [];
  const flush = () => { if (para.length) { blocks.push({ type: 'p', text: para.join('') }); para = []; } };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    let m;
    if ((m = line.match(/^#\s+(.+)/)) && !title) { flush(); title = m[1]; continue; }
    if ((m = line.match(/^##\s+(.+)/))) { flush(); blocks.push({ type: 'h2', text: m[1] }); continue; }
    if ((m = line.match(/^###\s+(.+)/))) { flush(); blocks.push({ type: 'h3', text: m[1] }); continue; }
    if ((m = line.match(/^!\[([^\]]*)\]\(([^)]+)\)$/))) { flush(); blocks.push({ type: 'img', alt: m[1], src: m[2] }); continue; }
    if ((m = line.match(/^>\s?(.*)/))) { flush(); blocks.push({ type: 'quote', text: m[1] }); continue; }
    if ((m = line.match(/^(?:[-*]|\d+\.)\s+(.+)/))) { flush(); blocks.push({ type: 'li', text: m[1], ordered: /^\d/.test(line) }); continue; }
    if (/^https?:\/\/\S+$/.test(line)) { flush(); blocks.push({ type: 'url', text: line }); continue; }
    para.push(line);
  }
  flush();
  return { meta, title, blocks };
}

function render(md, opts = {}) {
  const { meta, title, blocks } = parse(md);
  const resolveImage = opts.resolveImage || (s => s);
  const column = meta.column || CONFIG.column || '科普';
  const tagline = CONFIG.tagline || '';
  const out = [];
  // 头部：一行「No.001｜心理学　·　阅读约 8 分钟」+ 短色条（栏目名和标题都不在正文重复）
  const head = [
    meta.no ? `<span style="color:${T.accent};font-weight:bold;letter-spacing:1px;">No.${esc(meta.no)}</span>` : '',
    meta.category ? `${meta.no ? `<span style="color:${T.line};">｜</span>` : ''}${esc(meta.category)}` : '',
    meta.minutes ? `　·　阅读约 ${esc(meta.minutes)} 分钟` : '',
  ].join('');
  out.push(`<section style="margin:8px 0 30px;">`);
  if (head) out.push(`<p style="margin:0 0 12px;font-size:13px;color:${T.mute};letter-spacing:1px;">${head}</p>`);
  out.push(`<section style="width:36px;height:3px;background-color:${T.accent};"></section>`);
  out.push(`</section>`);

  let section = 'lead', figNo = 0, sectionNo = 0, refNo = 0, li = [];
  const flushList = () => {
    if (!li.length) return;
    if (section === 'tldr') {
      out.push(li.map(t => `<p style="margin:0 0 10px;font-size:15px;line-height:1.8;color:${T.body};padding-left:16px;text-indent:-16px;"><span style="color:${T.accent};font-weight:bold;">—&nbsp;</span>${inline(t)}</p>`).join(''));
    } else if (section === 'refs') {
      // 由 li/url 共同处理，见下
    } else {
      out.push(`<section style="margin:0 0 20px;">` + li.map((t, i) => `<p style="margin:0 0 12px;font-size:15.5px;line-height:1.9;letter-spacing:0.5px;color:${T.body};padding-left:22px;text-indent:-22px;text-align:justify;"><span style="display:inline-block;width:22px;text-indent:0;color:${T.accent};font-weight:bold;font-family:${T.serif};">${li.ordered ? (i + 1) + '.' : '●'}</span>${inline(t)}</p>`).join('').replace(/>●</g, ' style="font-size:8px;vertical-align:3px;">●<') + `</section>`);
    }
    li = [];
  };
  const closeBox = () => { if (section === 'tldr') out.push(`</section>`); if (section === 'refs') out.push(`</section>`); };

  for (const b of blocks) {
    if (b.type !== 'li') flushList();
    if (b.type === 'h2') {
      closeBox();
      const t = b.text.replace(/^[一二三四五六七八九十]+、\s*/, '');
      if (/^30\s*秒读懂|^要点/.test(t)) {
        section = 'tldr';
        out.push(`<section style="margin:4px 0 36px;padding:20px 20px 12px;background:${T.paper};border-radius:4px;">`);
        out.push(`<p style="margin:0 0 14px;font-size:13px;letter-spacing:2px;color:${T.accent};font-weight:bold;">${esc(t)}</p>`);
      } else if (/^参考资料|^参考文献/.test(t)) {
        section = 'refs';
        out.push(`<section style="margin:40px 0 0;padding-top:18px;border-top:1px solid ${T.line};">`);
        out.push(`<p style="margin:0 0 12px;font-size:12px;letter-spacing:2px;color:${T.mute};font-weight:bold;">参考资料</p>`);
      } else {
        section = 'body'; sectionNo++;
        out.push(`<section style="margin:44px 0 22px;">`);
        out.push(`<p style="margin:0;font-size:40px;line-height:1;font-family:${T.serif};color:${T.numeral};font-style:italic;">${String(sectionNo).padStart(2, '0')}</p>`);
        out.push(`<p style="margin:8px 0 0;font-size:19px;line-height:1.5;font-weight:bold;color:${T.ink};letter-spacing:0.5px;">${inline(t)}</p>`);
        out.push(`</section>`);
      }
    } else if (b.type === 'h3') {
      out.push(`<p style="margin:28px 0 14px;font-size:16px;font-weight:bold;color:${T.ink};padding-left:10px;border-left:3px solid ${T.accent};line-height:1.4;">${inline(b.text)}</p>`);
    } else if (b.type === 'p') {
      if (section === 'refs') continue;
      if (/^注[:：]/.test(b.text)) { out.push(`<p style="margin:24px 0 0;font-size:12px;line-height:1.8;color:${T.mute};">${inline(b.text)}</p>`); continue; }
      if (section === 'lead') out.push(P(inline(b.text), `font-size:16px;color:${T.ink};`));
      else out.push(P(inline(b.text)));
    } else if (b.type === 'li') {
      if (section === 'refs') {
        refNo++;
        out.push(`<p style="margin:0 0 2px;font-size:12px;line-height:1.7;color:${T.mute};padding-left:22px;text-indent:-22px;"><span style="display:inline-block;width:22px;text-indent:0;">[${refNo}]</span>${inline(b.text)}</p>`);
        continue;
      }
      if (!li.length) li.ordered = b.ordered;
      li.push(b.text);
    } else if (b.type === 'url') {
      if (section === 'refs') out.push(`<p style="margin:0 0 10px;padding-left:22px;font-size:11px;line-height:1.6;color:#B3ADA4;word-break:break-all;">${esc(b.text)}</p>`);
      else out.push(P(esc(b.text), 'font-size:12px;color:#B3ADA4;word-break:break-all;'));
    } else if (b.type === 'img') {
      figNo++;
      out.push(`<section style="margin:28px 0 30px;text-align:center;">`);
      out.push(`<img src="${esc(resolveImage(b.src))}" data-src="${esc(resolveImage(b.src))}" style="width:100%;display:block;border-radius:4px;">`);
      if (b.alt) out.push(`<p style="margin:10px 0 0;font-size:12px;line-height:1.6;color:${T.mute};text-align:center;">图 ${figNo}<span style="color:${T.line};">&nbsp;|&nbsp;</span>${inline(b.alt)}</p>`);
      out.push(`</section>`);
    } else if (b.type === 'quote') {
      out.push(`<section style="margin:36px 12px;text-align:center;">`);
      out.push(`<p style="margin:0 0 14px;font-size:22px;line-height:1;color:${T.accent};font-family:${T.serif};">“</p>`);
      out.push(`<p style="margin:0;font-size:17px;line-height:1.8;color:${T.ink};font-weight:bold;letter-spacing:1px;">${inline(b.text)}</p>`);
      out.push(`<section style="width:24px;height:2px;background:${T.accent};margin:16px auto 0;"></section>`);
      out.push(`</section>`);
    }
  }
  flushList();
  closeBox();
  out.push(`<section style="margin:40px 0 8px;text-align:center;"><p style="margin:0;font-size:11px;letter-spacing:4px;color:${T.mute};">— END —</p><p style="margin:8px 0 0;font-size:12px;color:${T.mute};letter-spacing:1px;">${esc(column)}${tagline ? `　·　${esc(tagline)}` : ''}</p></section>`);
  return { title, meta, html: `<section style="font-family:${T.font};padding:0 4px;">${out.join('\n')}</section>` };
}

module.exports = { render, parse };

if (require.main === module) {
  const a = n => (process.argv.find(v => v.startsWith(`--${n}=`)) || '').slice(n.length + 3);
  const mdPath = a('markdown');
  if (!mdPath) { console.error('用法: node build-science-html.js --markdown=article.md [--output=out.html] [--embed-dir=图片目录]'); process.exit(1); }
  const dir = a('embed-dir');
  const resolveImage = dir ? s => s.startsWith('science:') ? `data:image/png;base64,${fs.readFileSync(path.join(dir, s.slice(8))).toString('base64')}` : s : undefined;
  const { html } = render(fs.readFileSync(mdPath, 'utf8'), { resolveImage });
  const out = a('output');
  if (out) fs.writeFileSync(out, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;background:#fff;"><div style="max-width:620px;margin:0 auto;padding:20px 16px;">${html}</div></body>`);
  else process.stdout.write(html);
}
