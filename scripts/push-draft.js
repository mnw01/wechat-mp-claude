#!/usr/bin/env node
'use strict';

/**
 * 把 Markdown 文章推送到微信公众号草稿箱（含幂等保护 + 推送后验证）
 *
 * 用法：
 *   node scripts/push-draft.js --markdown=articles/xxx.md \
 *     [--title="标题"] [--digest="摘要"] [--cover=path_or_url] \
 *     [--template=weekly|card|science] [--thumb-media-id=已上传素材ID] \
 *     [--repo=owner/repo] [--author=""] [--force] [--dry-run]
 *
 * 行为：
 *   1. 标题默认取 Markdown 第一个 # 一级标题；超过 64 字符报错（微信硬限制）
 *   2. 摘要默认取标题后的第一段，裁到 120 字符
 *   3. 封面默认 assets/default-cover.jpg，按内容 hash 缓存 media_id，不重复上传；
 *      图文卡片流程可用 --thumb-media-id 直接指定已上传图片做封面（跳过封面上传，正文不插首图）
 *   4. --template=card 时用图文卡片排版模板（build-card-html），默认 weekly 模板
 *   5. 推送前先查最近 20 条草稿，同标题已存在则跳过（--force 强制再推）
 *   6. 推送后用 draft/get 拉回草稿，核对标题/正文长度/图片数/链接数
 *   7. 成功后把记录追加到 data/published.json（供次日选题去重）
 *   8. 任何失败自动发通知（需配置 NOTIFY_SERVERCHAN_KEY 或 NOTIFY_WEBHOOK_URL）
 */

const fs = require('fs');
const path = require('path');
const { loadWechatEnv, localDate, readJson, writeJson, PROJECT_ROOT, DATA_DIR } = require('../lib/env');
const wechat = require('../lib/wechat');
const { notifyFailure } = require('../lib/notify');
const { mdToHtml } = require('./build-weekly-html');
const { mdToHtml: cardMdToHtml } = require('./build-card-html');
const { render: scienceRender } = require('./build-science-html');

const PUBLISHED_FILE = path.join(DATA_DIR, 'published.json');
const DEFAULT_COVER = path.join(PROJECT_ROOT, 'assets', 'default-cover.jpg');

function arg(name, fallback) {
  const hit = process.argv.find(v => v.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}
function flag(name) {
  return process.argv.includes(`--${name}`);
}

function extractTitle(md) {
  const m = md.match(/^#\s+(.+)$/m);
  return m ? m[1].trim() : '';
}

function extractDigest(md) {
  const lines = md.split(/\r?\n/);
  let sawTitle = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!sawTitle) {
      if (/^#\s+/.test(line)) sawTitle = true;
      continue;
    }
    if (!line || line === '---' || /^[#>!]/.test(line)) continue;
    return line.replace(/[*_`>#]/g, '').replace(/\s+/g, ' ').trim();
  }
  return '';
}

async function main() {
  const envFile = loadWechatEnv();
  const markdownPath = arg('markdown');
  if (!markdownPath) {
    console.error('用法: node scripts/push-draft.js --markdown=articles/xxx.md [--title=...] [--digest=...]');
    process.exit(1);
  }

  const template = arg('template', 'weekly');
  if (!['weekly', 'card', 'science'].includes(template)) throw new Error(`未知模板: ${template}（支持 weekly / card / science）`);

  const md = fs.readFileSync(markdownPath, 'utf8');
  // 图文卡片天然短（每图 80-150 字），下限放宽；长文链路维持 500
  const minLength = template === 'card' ? 200 : 500;
  if (md.trim().length < minLength) throw new Error(`文章内容过短(${md.trim().length} 字符，${template} 模板下限 ${minLength})，不推送`);

  const title = (arg('title') || extractTitle(md)).trim();
  if (!title) throw new Error('缺少标题：Markdown 没有一级标题，也没有 --title 参数');
  // 微信标题硬限制 64 字符；不自动截断，让上游（Claude/人）改出有信息量的短标题
  if (Array.from(title).length > 64) throw new Error(`标题超过微信 64 字符限制(当前 ${Array.from(title).length})，请缩短: ${title}`);

  let digest = (arg('digest') || extractDigest(md) || title).trim();
  if (Array.from(digest).length > 120) digest = Array.from(digest).slice(0, 117).join('') + '...';

  const coverRef = arg('cover', DEFAULT_COVER);
  const thumbMediaId = arg('thumb-media-id', '');
  const dryRun = flag('dry-run');

  const renderHtml = coverUrl => {
    if (template === 'card') return cardMdToHtml(md);
    if (template === 'science') return scienceRender(md).html; // 科普栏目：封面只做缩略图，正文不插首图
    return mdToHtml(md, coverUrl);
  };

  if (dryRun) {
    const html = renderHtml('https://mmbiz.qpic.cn/placeholder-cover.jpg');
    const outPath = path.join(DATA_DIR, 'dry-run-preview.html');
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(outPath, html);
    console.log(JSON.stringify({ ok: true, dryRun: true, template, title, digest, htmlLength: html.length, preview: outPath }, null, 2));
    return;
  }

  if (!envFile) throw new Error('找不到公众号凭证文件（config/wechat-mp.env 或 WECHAT_MP_ENV）');

  // 幂等保护：同标题草稿已存在就不重复推
  if (!flag('force')) {
    const existing = await wechat.findDraftByTitle(title);
    if (existing) {
      console.log(JSON.stringify({ ok: true, skipped: true, reason: '同标题草稿已存在（--force 可强制再推）', title, media_id: existing }, null, 2));
      return;
    }
  }

  let thumb = thumbMediaId;
  let coverUrl = '';
  if (!thumb) {
    console.error('📤 上传封面...');
    const cover = await wechat.uploadCover(coverRef);
    console.error(cover.cached ? '   封面命中缓存，跳过上传' : '   封面上传完成');
    thumb = cover.mediaId;
    coverUrl = cover.url;
  }

  const html = renderHtml(coverUrl);

  console.error('📬 推送草稿箱...');
  const result = await wechat.addDraft({
    title,
    author: arg('author', ''),
    digest,
    content: html,
    thumb_media_id: thumb,
    content_source_url: '',
    need_open_comment: 0,
    only_fans_can_comment: 0,
  });

  console.error('🔍 拉回草稿验证...');
  const verify = await wechat.verifyDraft(result.media_id, { title, html });

  // 记录到 published.json 供选题去重
  const published = readJson(PUBLISHED_FILE, []);
  published.push({
    date: localDate(),
    title,
    repo: arg('repo', ''),
    media_id: result.media_id,
    markdown: path.relative(PROJECT_ROOT, path.resolve(markdownPath)),
  });
  writeJson(PUBLISHED_FILE, published);

  console.log(JSON.stringify({ ok: verify.ok, title, digest, media_id: result.media_id, verify }, null, 2));
  if (!verify.ok) {
    await notifyFailure('公众号草稿验证未通过', `标题「${title}」已推送但拉回核对有项目没过：\n${verify.checks.filter(c => !c.ok).map(c => `- ${c.name}: ${c.note}`).join('\n')}\n请到公众号后台草稿箱人工确认。`);
    process.exit(2); // 推送成功但验证不过，用退出码区分
  }
}

main().catch(async err => {
  const message = err.message || String(err);
  console.error(JSON.stringify({ ok: false, error: message }));
  try {
    await notifyFailure('公众号推送失败', `push-draft.js 报错：\n${message}`);
  } catch {}
  process.exit(1);
});
