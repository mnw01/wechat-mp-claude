#!/usr/bin/env node
'use strict';

/**
 * 公众号文章 Markdown → HTML 转换器（weekly 排版模板）
 *
 * 用法：
 *   node build-weekly-html.js --markdown=article.md [--image=URL] [--output=out.html]
 *
 * 排版规则（从已发布文章提取，焊死不动）：
 * - body: 无 background-color
 * - 正文 p: font-size:15px; margin:0 0 12px; padding:0;
 * - 板块标题 ##: <p> 标签 + 灰底 #f5f5f5 + 紫色左边框 4px #6a5acd
 * - 小标题 ###: 紫色 #6a5acd 无背景
 * - 加粗: <strong> 紫色 #6a5acd
 * - 列表: <p> + padding-left:20px + · 前缀（不用 ul/li）
 * - 链接汇总: font-size:14px; color:#555; padding-left:14px
 * - 分隔线: 2px dashed #e8e4f0
 * - 图片: data-src + max-width:100%
 * - 首图后不加虚线，直接跟正文
 */

const fs = require('fs');
const path = require('path');

// ===== 样式定义（从已发布文章提取，焊死不动） =====
const S = {
  body: 'font-family:-apple-system,PingFang SC,Helvetica Neue,Arial,sans-serif;font-size:17px;line-height:1.8;color:#333;padding:16px 12px;',
  h2: 'font-size:18px;font-weight:bold;color:#1a1a1a;background-color:#f5f5f5;padding:10px 14px;margin:20px 0 10px;border-left:4px solid #6a5acd;border-radius:6px;line-height:1.4;',
  h3: 'font-size:16px;font-weight:bold;color:#6a5acd;margin:16px 0 8px;padding:0;',
  p: 'font-size:15px;color:#444;line-height:1.9;margin:0 0 12px;padding:0;',
  li: 'font-size:15px;color:#444;line-height:1.9;margin:0 0 4px;padding:0 0 0 20px;',
  hr: 'border:none;border-top:2px dashed #e8e4f0;margin:24px 0;',
  bq: 'font-size:15px;color:#444;line-height:1.9;margin:16px 0;padding:12px 16px;background-color:#f9f8fc;border-left:4px solid #6a5acd;border-radius:6px;',
  linkSummary: 'font-size:14px;color:#555;line-height:1.8;margin:0 0 4px;padding:0 0 0 14px;',
  img: 'max-width:100%;border-radius:8px;',
  code: 'background:#f5f3ff;color:#6a5acd;padding:2px 6px;border-radius:4px;font-size:14px;',
};

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function inline(text) {
  text = esc(text);
  text = text.replace(/\*\*(.+?)\*\*/g, `<strong style="color:#6a5acd;font-weight:bold;">$1</strong>`);
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, `<a href="$2" style="color:#6a5acd;text-decoration:underline;">$1</a>`);
  text = text.replace(/(?<!href=")(https?:\/\/[^\s<"']+)/g, `<a href="$1" style="color:#6a5acd;text-decoration:underline;">$1</a>`);
  text = text.replace(/`([^`]+)`/g, `<code style="${S.code}">$1</code>`);
  return text;
}

function mdToHtml(md, coverImgUrl) {
  // 去掉第一个一级标题（微信草稿有独立 title 字段）
  md = md.replace(/^#\s+.+\n?/, '');
  const lines = md.trim().split('\n');
  const parts = [];
  let inLinkSummary = false;

  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trimEnd();

    if (!line.trim()) { i++; continue; }

    // Markdown 图片（必须是已上传微信素材的 URL）
    const imgMatch = line.trim().match(/^!\[[^\]]*\]\((https?:\/\/[^)]+)\)$/);
    if (imgMatch) {
      parts.push(`<p style="text-align:center;margin:16px 0 20px;"><img data-src="${imgMatch[1]}" style="${S.img}"></p>`);
      i++; continue;
    }

    // blockquote
    if (/^>\s?/.test(line)) {
      const bqLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trimEnd())) {
        bqLines.push(lines[i].trimEnd().replace(/^>\s?/, '').trim());
        i++;
      }
      parts.push(`<p style="${S.bq}">${bqLines.map(l => inline(l)).join('<br>')}</p>`);
      continue;
    }

    if (line.trim() === '---') {
      parts.push(`<hr style="${S.hr}"  />`);
      i++; continue;
    }

    if (line.startsWith('## ')) {
      inLinkSummary = line.includes('链接');
      parts.push(`<p style="${S.h2}">${inline(line.slice(3).trim())}</p>`);
      i++; continue;
    }

    if (line.startsWith('### ')) {
      parts.push(`<p style="${S.h3}">${inline(line.slice(4).trim())}</p>`);
      i++; continue;
    }

    if (line.startsWith('- ')) {
      const style = inLinkSummary ? S.linkSummary : S.li;
      parts.push(`<p style="${style}">· ${inline(line.slice(2).trim())}</p>`);
      i++; continue;
    }

    // 普通段落 — 收集连续行
    const paraLines = [line];
    i++;
    while (i < lines.length) {
      const nl = lines[i].trimEnd();
      if (!nl.trim() || nl.startsWith('#') || nl.trim() === '---' || nl.startsWith('- ') || /^>\s?/.test(nl)) break;
      paraLines.push(nl);
      i++;
    }
    const style = inLinkSummary ? S.linkSummary : S.p;
    parts.push(`<p style="${style}">${paraLines.map(l => inline(l)).join('<br>')}</p>`);
  }

  let html = `<div style="${S.body}">\n`;
  if (coverImgUrl) {
    html += `<p style="text-align:center;margin:0 0 20px;"><img data-src="${coverImgUrl}" style="${S.img}"></p>\n`;
  }
  html += parts.join('\n');
  html += '\n</div>';
  return html;
}

module.exports = { mdToHtml };

// ===== CLI =====
if (require.main === module) {
  const argOf = (name, fallback) => {
    const hit = process.argv.find(v => v.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : fallback;
  };
  const markdownPath = argOf('markdown');
  const imageUrl = argOf('image');
  const outputPath = argOf('output', path.join(process.cwd(), 'article-final.html'));

  if (!markdownPath) {
    console.error('用法: node build-weekly-html.js --markdown=article.md [--image=URL] [--output=out.html]');
    process.exit(1);
  }
  const html = mdToHtml(fs.readFileSync(markdownPath, 'utf8'), imageUrl);
  fs.writeFileSync(outputPath, html);
  console.log(JSON.stringify({ ok: true, output: outputPath, length: html.length }));
}
