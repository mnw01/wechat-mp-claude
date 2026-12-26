#!/usr/bin/env node
'use strict';

/**
 * 本机推送器：处理云端写好放进 outbox/ 的稿件，推到公众号草稿箱，并把结果写回 outbox/。
 *
 * 混合模式分工（中转 = 私有 GitHub 仓库）：
 *   - GitHub Actions：每天抓 Trending 候选，提交 data/candidates-<日期>.json
 *   - 云端（Claude 定时任务）：写稿，提交 outbox/<id>.md + outbox/<id>.job.json
 *   - 本机（Windows 计划任务 run-push.cmd）：git pull → 本脚本 → git push；不调用 claude，凭证和 IP 白名单只在本机
 *   - 结果写到 outbox/<id>.result.json，随 git push 回到仓库，「推送结果核对」任务读它汇报
 *
 * 用法：
 *   node scripts/push-outbox.js            处理所有还没成功的 job
 *   node scripts/push-outbox.js --dry-run  只渲染不推送（不写 result）
 *   node scripts/push-outbox.js --id=2026-12-08-daily  只处理指定 job
 *   node scripts/push-outbox.js --id=... --force       已推过也重推（改版后用）
 *
 * job.json 字段：
 *   id, type(daily|weekly|card|science), markdown(outbox 内的文件名), target(articles/ 下的目标文件名),
 *   digest, repo, cover, author, photosDir(card 用), photosBase(card 用：repo=相对仓库根，默认相对 PHOTO_ROOT)
 *
 * 只推草稿，绝不群发。成败一律看子脚本输出的 JSON，不看退出码
 * （Windows 上 Node v24 退出时会崩，退出码不可信）。
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { localDate, readJson, writeJson, PROJECT_ROOT, DATA_DIR, ARTICLES_DIR } = require('../lib/env');

const OUTBOX = path.join(PROJECT_ROOT, 'outbox');
// 图文卡片图片根目录：Google Drive 同步盘里的项目文件夹（inbox/photo-card/<批次>/ 在它下面）
const PHOTO_ROOT = process.env.PHOTO_ROOT || 'H:\\我的云端硬盘\\开发\\公众号文章推送-claude';
const LOG_DIR = path.join(PROJECT_ROOT, 'logs');
const DONE_STATUSES = new Set(['pushed', 'skipped']);
const MAX_ATTEMPTS = 3;
// 微信对未认证号会过滤正文外链，link_count 核对必然不过，只作提示不算失败
const KNOWN_SOFT_CHECKS = new Set(['link_count']);

function arg(name, fallback) {
  const hit = process.argv.find(v => v.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}
const DRY_RUN = process.argv.includes('--dry-run');
// --force：忽略已有 result 和同标题草稿，重新推一份（改版后重推用，需配合 --id）
const FORCE = process.argv.includes('--force');

function log(line) {
  const text = `[${new Date().toISOString()}] ${line}`;
  console.error(text);
  // run-push.cmd 已把 stderr 重定向进 push.log 并占着文件；直接运行时才自己写，写不进就忽略
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(path.join(LOG_DIR, 'push.log'), text + '\n');
  } catch {}
}

// 从子进程输出里找最后一个完整 JSON 对象（stdout 优先，其次 stderr 最后一行 JSON）
function parseJsonOutput(stdout, stderr) {
  const out = String(stdout || '').trim();
  if (out) {
    try { return JSON.parse(out); } catch {}
    const start = out.lastIndexOf('\n{');
    if (start !== -1) { try { return JSON.parse(out.slice(start + 1)); } catch {} }
  }
  const errLines = String(stderr || '').trim().split(/\r?\n/).reverse();
  for (const line of errLines) {
    const t = line.trim();
    if (t.startsWith('{') && t.endsWith('}')) { try { return JSON.parse(t); } catch {} }
  }
  return null;
}

function runNode(script, args) {
  const res = spawnSync(process.execPath, [path.join(PROJECT_ROOT, 'scripts', script), ...args], {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
    env: process.env,
    timeout: 10 * 60 * 1000,
    maxBuffer: 20 * 1024 * 1024,
  });
  const json = parseJsonOutput(res.stdout, res.stderr);
  return { json, stdout: res.stdout || '', stderr: res.stderr || '', exitCode: res.status, spawnError: res.error && res.error.message };
}

// 图文卡片：把 ![](photo:文件名) 占位符换成上传后的微信图片 URL
function resolveCardMarkdown(md, job) {
  const placeholders = [...md.matchAll(/!\[[^\]]*\]\(photo:([^)]+)\)/g)].map(m => m[1].trim());
  if (!placeholders.length) throw new Error('卡片稿里没有 ![](photo:文件名) 图片占位符');
  if (!job.photosDir) throw new Error('卡片 job 缺少 photosDir');
  // 图片来源两种：photosBase=repo → 仓库内（X 点赞图，Actions 抓进 inbox/x-likes/），
  // 否则在 Google Drive（云端只读 Drive，本机从同步盘取）
  const dir = job.photosBase === 'repo'
    ? path.resolve(PROJECT_ROOT, job.photosDir)
    : path.resolve(PHOTO_ROOT, job.photosDir);
  const files = placeholders.map(name => path.join(dir, name));
  const missing = files.filter(f => !fs.existsSync(f));
  if (missing.length) throw new Error(`图片还没同步到本机或不存在: ${missing.map(f => path.basename(f)).join(', ')}`);

  const up = runNode('upload-image.js', files.map(f => `--image=${f}`));
  if (!up.json || !up.json.ok) {
    throw new Error(`图片上传失败: ${(up.json && up.json.error) || up.stderr.slice(-500) || up.spawnError || '无输出'}`);
  }
  const byName = new Map(up.json.images.map(img => [path.basename(img.source), img]));
  let i = 0;
  const resolved = md.replace(/!\[([^\]]*)\]\(photo:([^)]+)\)/g, (_, alt, name) => {
    const img = byName.get(path.basename(name.trim()));
    i++;
    return `![${alt}](${img.url})`;
  });
  const first = byName.get(path.basename(placeholders[0]));
  return { md: resolved, thumbMediaId: first.mediaId, imageCount: i };
}

// 科普栏目：![](science:文件名.png) 指向 outbox/<id>/ 里云端画好的图，上传后替换成微信图片 URL；
// 封面 = 同目录 cover.jpg / cover.png（900×383 大图，用户 2026-12-16 定，替代 12-15 的 1:1 小图；job.cover 可另指定，相对仓库根）
function resolveScienceMarkdown(md, job) {
  const dir = path.resolve(PROJECT_ROOT, job.assetsDir || path.join('outbox', job.id));
  const names = [...new Set([...md.matchAll(/!\[[^\]]*\]\(science:([^)]+)\)/g)].map(m => m[1].trim()))];
  let cover = path.resolve(PROJECT_ROOT, job.cover || path.join(path.relative(PROJECT_ROOT, dir), 'cover.jpg'));
  // 公众号封面一律用大图：照片封面 cover.jpg 优先（用户 2026-12-26 定），没有再用旧的 cover.png；
  // job.cover 写成方图或旧扩展名时也在这里纠正
  if (/^cover(-square)?\.(jpg|png)$/.test(path.basename(cover))) {
    const big = ['cover.jpg', 'cover.png'].map(n => path.join(path.dirname(cover), n)).find(f => fs.existsSync(f));
    if (big) cover = big;
  }
  const files = names.map(n => path.join(dir, n));
  const missing = [...files, cover].filter(f => !fs.existsSync(f));
  if (missing.length) throw new Error(`科普稿图片不存在: ${missing.map(f => path.relative(PROJECT_ROOT, f)).join(', ')}`);
  const up = runNode('upload-image.js', [...files, cover].map(f => `--image=${f}`));
  if (!up.json || !up.json.ok) {
    throw new Error(`图片上传失败: ${(up.json && up.json.error) || up.stderr.slice(-500) || up.spawnError || '无输出'}`);
  }
  const bySource = new Map(up.json.images.map(img => [path.resolve(img.source), img]));
  const resolved = md.replace(/!\[([^\]]*)\]\(science:([^)]+)\)/g, (_, alt, name) => `![${alt}](${bySource.get(path.join(dir, name.trim())).url})`);
  return { md: resolved, thumbMediaId: bySource.get(cover).mediaId, imageCount: names.length };
}

function processJob(jobFile) {
  const job = readJson(jobFile, null);
  if (!job || !job.id || !job.type || !job.markdown) {
    return { id: path.basename(jobFile), status: 'failed', error: 'job.json 格式不对（缺 id/type/markdown）' };
  }
  const resultFile = path.join(OUTBOX, `${job.id}.result.json`);
  const prev = readJson(resultFile, null);
  if (!FORCE && prev && DONE_STATUSES.has(prev.status)) return null; // 已处理过
  const attempts = (prev && prev.attempts) || 0;
  if (attempts >= MAX_ATTEMPTS) return null; // 连续失败到上限，等人处理（删掉 result 文件即可重试）

  const base = { id: job.id, type: job.type, date: job.date || '', repo: job.repo || '', attempts: attempts + 1, host: require('os').hostname() };
  const srcMd = path.join(OUTBOX, job.markdown);
  if (!fs.existsSync(srcMd)) {
    return { ...base, status: 'waiting', error: `稿件 ${job.markdown} 还没同步到本机` };
  }

  try {
    let md = fs.readFileSync(srcMd, 'utf8');
    const target = job.target || job.markdown;
    const pushArgs = [];
    let imageCount;

    if (job.type === 'card') {
      if (DRY_RUN) {
        md = md.replace(/\(photo:[^)]+\)/g, '(https://mmbiz.qpic.cn/placeholder.jpg)');
      } else {
        const card = resolveCardMarkdown(md, job);
        md = card.md;
        imageCount = card.imageCount;
        pushArgs.push(`--thumb-media-id=${card.thumbMediaId}`);
      }
      pushArgs.push('--template=card');
    } else if (job.type === 'science') {
      if (DRY_RUN) {
        md = md.replace(/\(science:[^)]+\)/g, '(https://mmbiz.qpic.cn/placeholder.png)');
      } else {
        const sci = resolveScienceMarkdown(md, job);
        md = sci.md;
        imageCount = sci.imageCount;
        pushArgs.push(`--thumb-media-id=${sci.thumbMediaId}`);
      }
      pushArgs.push('--template=science');
    } else if (job.cover) {
      pushArgs.push(`--cover=${job.cover}`);
    }

    // 落到 articles/，供 fetch-trending 次日做去重和开头比对
    fs.mkdirSync(ARTICLES_DIR, { recursive: true });
    const articlePath = path.join(ARTICLES_DIR, target);
    fs.writeFileSync(articlePath, md);

    if (job.digest) pushArgs.push(`--digest=${job.digest}`);
    if (job.repo) pushArgs.push(`--repo=${job.repo}`);
    if (job.author) pushArgs.push(`--author=${job.author}`);
    if (DRY_RUN) pushArgs.push('--dry-run');
    if (FORCE) pushArgs.push('--force');

    log(`推送 ${job.id}（${target}）...`);
    const r = runNode('push-draft.js', [`--markdown=${path.relative(PROJECT_ROOT, articlePath)}`, ...pushArgs]);
    const out = r.json;

    if (!out) {
      return { ...base, status: 'failed', error: `push-draft 没有输出可解析的 JSON（退出码 ${r.exitCode}）：${(r.stderr || r.spawnError || '').slice(-800)}` };
    }
    if (out.dryRun) return { ...base, status: 'dry-run', title: out.title, htmlLength: out.htmlLength };
    if (out.ok === false && !out.media_id) {
      return { ...base, status: 'failed', error: out.error || '未知错误' };
    }
    if (out.skipped) {
      return { ...base, status: 'skipped', title: out.title, media_id: out.media_id, note: out.reason };
    }
    const failedChecks = ((out.verify && out.verify.checks) || []).filter(c => !c.ok);
    const hardFails = failedChecks.filter(c => !KNOWN_SOFT_CHECKS.has(c.name));
    return {
      ...base,
      status: 'pushed',
      title: out.title,
      digest: out.digest,
      media_id: out.media_id,
      imageCount,
      verifyOk: hardFails.length === 0,
      verifyIssues: failedChecks.map(c => ({ name: c.name, note: c.note, known: KNOWN_SOFT_CHECKS.has(c.name) })),
    };
  } catch (err) {
    return { ...base, status: 'failed', error: err.message || String(err) };
  }
}

function main() {
  fs.mkdirSync(OUTBOX, { recursive: true });
  const only = arg('id', '');
  const jobs = fs.readdirSync(OUTBOX)
    .filter(f => f.endsWith('.job.json'))
    .filter(f => !only || f === `${only}.job.json`)
    .sort();

  log(`===== push-outbox 开始，${DRY_RUN ? 'dry-run，' : ''}发现 ${jobs.length} 个 job =====`);
  const summary = [];
  for (const f of jobs) {
    const result = processJob(path.join(OUTBOX, f));
    if (!result) continue;
    result.finishedAt = new Date().toISOString();
    result.localDate = localDate();
    if (!DRY_RUN) writeJson(path.join(OUTBOX, `${result.id}.result.json`), result);
    log(`${result.id}: ${result.status}${result.title ? ` 「${result.title}」` : ''}${result.error ? ` 错误: ${result.error}` : ''}`);
    summary.push(result);
  }
  if (!summary.length) log('没有待推送的 job');

  const status = { ok: summary.every(s => s.status !== 'failed'), runAt: new Date().toISOString(), localDate: localDate(), dryRun: DRY_RUN, results: summary };
  if (!DRY_RUN) writeJson(path.join(DATA_DIR, 'push-status-latest.json'), status);
  console.log(JSON.stringify(status, null, 2));
}

try {
  main();
} catch (err) {
  log(`push-outbox 崩溃: ${err.stack || err}`);
  console.log(JSON.stringify({ ok: false, error: err.message || String(err) }));
}
