'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const PROJECT_ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(PROJECT_ROOT, 'data');
const ARTICLES_DIR = path.join(PROJECT_ROOT, 'articles');

function loadEnvFile(file) {
  if (!file || !fs.existsSync(file)) return false;
  for (const rawLine of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    // 已存在的环境变量优先，方便临时覆盖
    if (!(key in process.env)) process.env[key] = value;
  }
  return true;
}

// 按优先级查找公众号凭证文件：显式指定 > 项目 config/ > 旧 Hermes 路径
function loadWechatEnv() {
  const candidates = [
    process.env.WECHAT_MP_ENV,
    path.join(PROJECT_ROOT, 'config', 'wechat-mp.env'),
    path.join(os.homedir(), '.hermes', 'secrets', 'wechat-mp.env'),
  ].filter(Boolean);
  for (const file of candidates) {
    if (loadEnvFile(file)) return file;
  }
  return null;
}

// 业务日期一律按北京时间算（Windows 计划任务在早上 7 点前跑时，UTC 还是前一天）
function localDate(d = new Date()) {
  return d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

module.exports = { loadEnvFile, loadWechatEnv, localDate, readJson, writeJson, PROJECT_ROOT, DATA_DIR, ARTICLES_DIR };
