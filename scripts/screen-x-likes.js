#!/usr/bin/env node
'use strict';

/**
 * X 点赞图「存图即筛」：抓进 inbox/x-likes/ 的图，由云端「X 点赞图·筛图」任务（每天本机抓取后）用 Read 看图分类，
 * 本脚本负责列出待看的图、落地判定结果：不是人物、或人物不是女性的图直接从 inbox/x-likes/ 删掉，不再留在图池文件夹里。
 *
 * 用法：
 *   node scripts/screen-x-likes.js                    列出待筛图（JSON），不改任何文件
 *   node scripts/screen-x-likes.js --apply=判定.json   落地判定，并顺带清理旧账本里 no-person 但文件还在的图
 *   node scripts/screen-x-likes.js --purge            只做清理，不需要判定文件
 *
 * 判定文件格式（键 = 相对 inbox/x-likes 的路径，值 = 判定）：
 *   { "2026-12-11/123-1.jpg": "keep", "2026-12-11/124-1.jpg": "no-person", "2026-12-11/125-1.jpg": "minor" }
 *   判定只能是 keep / no-person / male / minor / porn（口径见 docs/cloud-mode.md「图文卡片：X 点赞图」）
 *
 * 落地规则：
 *   keep       主体是成年女性：记进 data/x-likes-screened.json（已筛、合格，留在图池等写稿挑）
 *   no-person / male  没有人物 / 人物是男性：删掉图片文件、从当天 manifest.json 去掉，review.json 记 rejected/<判定>
 *   minor/porn 文件保留（与原流程一致），review.json 记 rejected，写稿不再看到
 *   旧口径条目（not-photo / explicit / low-quality，review.json 已有记录但从没按新口径看过）也会列为待筛（legacy=true），
 *   这类只决定删不删：判 no-person / male 就删，其他判定只记 screened，不改原来的 rejected 记录。
 *
 * 去重不受影响：data/x-likes-state.json 里的推文 id 和图片 sha256 都保留，删掉的图不会被重新下载。
 */

const fs = require('fs');
const path = require('path');
const { localDate, readJson, writeJson, PROJECT_ROOT, DATA_DIR } = require('../lib/env');

const INBOX = path.join(PROJECT_ROOT, 'inbox', 'x-likes');
const REVIEW_FILE = path.join(DATA_DIR, 'x-likes-review.json');
const SCREENED_FILE = path.join(DATA_DIR, 'x-likes-screened.json');
const VERDICTS = new Set(['keep', 'no-person', 'male', 'minor', 'porn']);
const LEGACY_REASONS = new Set(['not-photo', 'explicit', 'low-quality']);
const DELETE_REASONS = new Set(['no-person', 'male']); // 这两类直接从 inbox/x-likes/ 删掉

function arg(name) {
  const hit = process.argv.find(v => v.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}
const flag = name => process.argv.includes(`--${name}`);

function listImages() {
  if (!fs.existsSync(INBOX)) return [];
  const out = [];
  for (const d of fs.readdirSync(INBOX).sort()) {
    const dir = path.join(INBOX, d);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const f of fs.readdirSync(dir).sort()) {
      if (/\.(jpe?g|png)$/i.test(f)) out.push(`${d}/${f}`);
    }
  }
  return out;
}

function pending(review, screened) {
  const out = [];
  for (const rel of listImages()) {
    if (screened[rel]) continue;
    const r = review[rel];
    if (!r) out.push({ file: `inbox/x-likes/${rel}`, key: rel, legacy: false });
    else if (r.status === 'rejected' && LEGACY_REASONS.has(r.reason)) out.push({ file: `inbox/x-likes/${rel}`, key: rel, legacy: true, oldReason: r.reason });
  }
  return out;
}

function removeImage(rel) {
  const file = path.join(INBOX, rel);
  if (fs.existsSync(file)) fs.unlinkSync(file);
  const [date, name] = rel.split('/');
  const dir = path.join(INBOX, date);
  const manifestFile = path.join(dir, 'manifest.json');
  const manifest = readJson(manifestFile, null);
  if (manifest && Array.isArray(manifest.images)) {
    manifest.images = manifest.images.filter(i => i.file !== name);
    if (manifest.images.length) writeJson(manifestFile, manifest);
    else fs.unlinkSync(manifestFile);
  }
  if (fs.existsSync(dir) && !fs.readdirSync(dir).length) fs.rmdirSync(dir);
}

function main() {
  const review = readJson(REVIEW_FILE, {});
  const screened = readJson(SCREENED_FILE, {});
  const applyFile = arg('apply');

  if (!applyFile && !flag('purge')) {
    const list = pending(review, screened);
    console.log(JSON.stringify({ ok: true, pending: list.length, images: list }, null, 2));
    return;
  }

  const today = localDate();
  const stats = { keep: 0, 'no-person': 0, male: 0, minor: 0, porn: 0, legacyKept: 0, removed: 0 };

  if (applyFile) {
    const decisions = readJson(path.resolve(applyFile), null);
    if (!decisions || typeof decisions !== 'object') throw new Error(`判定文件读不出来：${applyFile}`);
    const pend = new Map(pending(review, screened).map(p => [p.key, p]));
    for (const [rawKey, verdict] of Object.entries(decisions)) {
      const key = rawKey.replace(/^inbox\/x-likes\//, '');
      if (!VERDICTS.has(verdict)) throw new Error(`${key} 的判定「${verdict}」不认识，只能是 ${[...VERDICTS].join(' / ')}`);
      const p = pend.get(key);
      if (!p) { console.error(`跳过 ${key}：不在待筛列表（已筛过或文件不存在）`); continue; }
      if (p.legacy) {
        if (DELETE_REASONS.has(verdict)) { review[key] = { ...review[key], reason: verdict, was: review[key].reason, at: today }; }
        else { screened[key] = { verdict, at: today }; stats.legacyKept++; continue; }
      } else if (verdict === 'keep') {
        screened[key] = { verdict, at: today };
      } else {
        review[key] = { status: 'rejected', reason: verdict, at: today };
      }
      stats[verdict]++;
    }
  }

  // 账本里判了 no-person / male 但文件还在的（含本次和历史），统一清出 inbox/x-likes/
  for (const [key, r] of Object.entries(review)) {
    if (r.status !== 'rejected' || !DELETE_REASONS.has(r.reason)) continue;
    if (!fs.existsSync(path.join(INBOX, key))) continue;
    removeImage(key);
    stats.removed++;
  }

  writeJson(REVIEW_FILE, review);
  writeJson(SCREENED_FILE, screened);
  const poolLeft = listImages().filter(k => !review[k]).length;
  console.log(JSON.stringify({ ok: true, ...stats, poolLeft }));
}

try { main(); } catch (err) {
  console.log(JSON.stringify({ ok: false, error: String(err.message || err) }));
  process.exit(1);
}
