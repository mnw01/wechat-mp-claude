#!/usr/bin/env node
'use strict';

/**
 * 公众号图文卡片 Markdown → HTML 转换器（photo-card 排版模板）
 *
 * 用于：拍照技巧、穿搭、探店、家居等图文卡片类文章
 *
 * 用法：
 *   node scripts/build-card-html.js --markdown=article.md [--output=out.html]
 *
 * Markdown 格式约定：
 *   # 主标题
 *   副标题（紧跟标题后的普通文本，居中灰色小字）
 *
 *   ---
 *
 *   ## 🌸 卡片标题
 *   ![](微信图片URL)
 *   **动作指令加粗文本**
 *   ✨ 效果描述
 *   正文细节段落
 *
 *   ---
 *
 *   > 📸 结尾金句标题
 *   > 结尾正文
 *
 * 排版规则（从已发布文章提取，焊死不动）：
 * - body: 无 background-color
 * - 主标题: 20px 居中加粗；副标题: 14px #888 居中
 * - 卡片用 <section> 包裹；卡片标题: 18px 紫色 #6a5acd 加粗，无背景无边框
 * - 图片: width:100%; border-radius:8px; data-src
 * - 动作指令: 15px 紫色加粗；✨描述: 14px #999；正文细节: 15px #444
 * - 结尾金句: 16px 紫色居中加粗；结尾正文: 15px #444 居中
 * - 分隔线: 2px dashed #e8e4f0
 */

const fs = require('fs');
const path = require('path');

// ===== 样式定义（从已发布文章提取，焊死不动） =====
const S = {
  body: 'font-family:-apple-system,PingFang SC,Helvetica Neue,Arial,sans-serif;font-size:17px;line-height:1.8;color:#333;padding:16px 12px;',
  mainTitle: 'font-size:20px;font-weight:bold;color:#1a1a1a;text-align:center;padding:20px 0 8px;line-height:1.4;',
  subtitle: 'font-size:14px;color:#888;text-align:center;padding:0 0 20px;line-height:1.6;',
  hr: 'border:none;border-top:2px dashed #e8e4f0;margin:24px 0;',
  section: 'margin:0 0 24px;',
  cardTitle: 'font-size:18px;font-weight:bold;color:#6a5acd;margin:0 0 6px;padding:0;',
  imgWrap: 'text-align:center;margin:0 0 12px;',
  img: 'width:100%;border-radius:8px;display:block;margin:0px auto 12px;height:auto !important;',
  action: 'font-size:15px;color:#6a5acd;font-weight:bold;margin:0 0 8px;',
  sparkle: 'font-size:14px;color:#999;margin:0 0 8px;',
  detail: 'font-size:15px;color:#444;line-height:1.9;margin:0 0 4px;',
  endTitle: 'font-size:16px;font-weight:bold;color:#6a5acd;text-align:center;margin:0 0 8px;',
  endText: 'font-size:15px;color:#444;text-align:center;line-height:1.8;margin:0 0 4px;',
};

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function mdToHtml(md) {
  const lines = md.trim().split('\n');
  const parts = [];
  let inSection = false;
  let gotTitle = false;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trimEnd();

    if (!line.trim()) { i++; continue; }

    // # 主标题（紧跟的普通行 = 副标题）
    if (!gotTitle && line.startsWith('# ') && !line.startsWith('## ')) {
      parts.push(`<p style="${S.mainTitle}">${esc(line.slice(2).trim())}</p>`);
      gotTitle = true;
      i++;
      const subLines = [];
      while (i < lines.length) {
        const nl = lines[i].trimEnd();
        if (!nl.trim() || nl.startsWith('#') || nl.trim() === '---' || /^>\s?/.test(nl)) break;
        subLines.push(esc(nl));
        i++;
      }
      if (subLines.length) parts.push(`<p style="${S.subtitle}">${subLines.join('<br  />')}</p>`);
      continue;
    }

    if (line.trim() === '---') {
      if (inSection) { parts.push('</section>'); inSection = false; }
      parts.push(`<hr style="${S.hr}"  />`);
      i++;
      continue;
    }

    // > 引用 = 结尾金句（第一行标题，其余正文）
    if (/^>\s?/.test(line)) {
      if (inSection) { parts.push('</section>'); inSection = false; }
      const bqLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trimEnd())) {
        bqLines.push(lines[i].trimEnd().replace(/^>\s?/, '').trim());
        i++;
      }
      if (bqLines.length > 0) {
        parts.push(`<p style="${S.endTitle}">${esc(bqLines[0])}</p>`);
        if (bqLines.length > 1) {
          parts.push(`<p style="${S.endText}">${bqLines.slice(1).map(l => esc(l)).join('<br  />')}</p>`);
        }
      }
      continue;
    }

    // ## 卡片标题 → 开始新 section
    if (line.startsWith('## ')) {
      if (inSection) parts.push('</section>');
      inSection = true;
      parts.push(`<section style="${S.section}">`);
      parts.push(`<p style="${S.cardTitle}">${esc(line.slice(3).trim())}</p>`);
      i++;
      continue;
    }

    // ![](url) 图片
    const imgMatch = line.match(/^!\[.*?\]\((.+?)\)$/);
    if (imgMatch) {
      parts.push(`<p style="${S.imgWrap}"><img data-src="${imgMatch[1]}" style="${S.img}"></p>`);
      i++;
      continue;
    }

    // **加粗整行** = 动作指令
    const boldMatch = line.match(/^\*\*(.+)\*\*$/);
    if (boldMatch) {
      parts.push(`<p style="${S.action}">${esc(boldMatch[1])}</p>`);
      i++;
      continue;
    }

    // ✨ 开头 = 效果描述
    if (line.startsWith('✨')) {
      parts.push(`<p style="${S.sparkle}">${esc(line)}</p>`);
      i++;
      continue;
    }

    // 普通段落 = 正文细节
    const paraLines = [line];
    i++;
    while (i < lines.length) {
      const nl = lines[i].trimEnd();
      if (!nl.trim() || nl.startsWith('#') || nl.trim() === '---' || nl.startsWith('- ') || /^>\s?/.test(nl) || /^!\[/.test(nl) || /^\*\*/.test(nl) || nl.startsWith('✨')) break;
      paraLines.push(nl);
      i++;
    }
    parts.push(`<p style="${S.detail}">${paraLines.map(l => esc(l)).join('<br>')}</p>`);
  }

  if (inSection) parts.push('</section>');

  return `<div style="${S.body}">\n${parts.join('\n')}\n</div>`;
}

module.exports = { mdToHtml };

// ===== CLI =====
if (require.main === module) {
  const argOf = (name, fallback) => {
    const hit = process.argv.find(v => v.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : fallback;
  };
  const markdownPath = argOf('markdown');
  const outputPath = argOf('output', path.join(process.cwd(), 'article-card.html'));

  if (!markdownPath) {
    console.error('用法: node scripts/build-card-html.js --markdown=article.md [--output=out.html]');
    process.exit(1);
  }
  const html = mdToHtml(fs.readFileSync(markdownPath, 'utf8'));
  fs.writeFileSync(outputPath, html);
  console.log(JSON.stringify({ ok: true, output: outputPath, length: html.length }));
}
