#!/usr/bin/env node
'use strict';

/**
 * 抓取 GitHub Trending 候选项目，输出 JSON（给 /wechat-daily skill 或人工使用）
 *
 * 数据源：
 *   1. 主通道：github.com/trending 页面解析（有真实的「今日涨星」数据）
 *   2. 兜底：OSS Insight 公开 API（页面结构变化/被墙时使用，注意其榜单偏新小仓库）
 *
 * 用法：
 *   node scripts/fetch-trending.js [--since=daily|weekly] [--out=file.json]
 *
 * 可选环境变量：
 *   GITHUB_TOKEN   提升 GitHub API 限流（60/h → 5000/h），用于抓 README 和仓库元数据
 */

const fs = require('fs');
const path = require('path');
const { fetchWithRetry } = require('../lib/http');
const { readJson, localDate, DATA_DIR, ARTICLES_DIR } = require('../lib/env');

const PUBLISHED_FILE = path.join(DATA_DIR, 'published.json');

function arg(name, fallback) {
  const hit = process.argv.find(v => v.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

// ===== 数据源 1：GitHub Trending 页面 =====
async function fetchTrendingHtml(since) {
  const res = await fetchWithRetry(`https://github.com/trending?since=${encodeURIComponent(since)}`, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  if (!res.ok) throw new Error(`GitHub Trending 页面返回 ${res.status}`);
  const html = await res.text();

  const articles = [...html.matchAll(/<article class="Box-row">([\s\S]*?)<\/article>/gi)];
  // 结构断言：页面拉回来了但解析不出项目 = GitHub 改版了，和网络错误区分开
  if (!articles.length) {
    throw new Error('GitHub Trending 页面结构解析失败（可能已改版，需要更新解析代码）');
  }

  const repos = [];
  for (const [, art] of articles.slice(0, 25)) {
    // 只认标题里的仓库链接，避免 sponsor/头像链接干扰去重
    const repoMatch = art.match(/<h2[\s\S]*?<a\s+[^>]*href="\/([^/]+\/[^/"]+)"/i);
    if (!repoMatch) continue;
    const descMatch = art.match(/<p class="col-9[^"]*">([\s\S]*?)<\/p>/);
    const langMatch = art.match(/itemprop="programmingLanguage">([\s\S]*?)<\//);
    const totalMatch = art.match(/href="\/[^/]+\/[^/]+\/stargazers[^"]*"[^>]*>\s*([\d,]+)\s*</);
    const todayMatch = art.match(/([\d,]+)\s*stars?\s*(?:today|this\s*week)/i);
    repos.push({
      repo: repoMatch[1].trim(),
      desc: descMatch ? descMatch[1].replace(/<[^>]+>/g, '').trim() : '',
      lang: langMatch ? langMatch[1].trim() : '',
      totalStars: totalMatch ? parseInt(totalMatch[1].replace(/,/g, ''), 10) : 0,
      starsToday: todayMatch ? parseInt(todayMatch[1].replace(/,/g, ''), 10) : 0,
    });
  }
  if (repos.length < 5) throw new Error(`Trending 解析结果过少: ${repos.length} 个`);
  return repos;
}

// ===== 数据源 2：OSS Insight 兜底 =====
async function fetchTrendingOssInsight(since) {
  const period = since === 'weekly' ? 'past_week' : 'past_24_hours';
  const res = await fetchWithRetry(`https://api.ossinsight.io/v1/trends/repos/?period=${period}`);
  if (!res.ok) throw new Error(`OSS Insight API 返回 ${res.status}`);
  const body = await res.json();
  const rows = (body.data && body.data.rows) || [];
  return rows
    .map(r => ({
      repo: r.repo_name,
      desc: r.description || '',
      lang: r.primary_language || '',
      totalStars: 0, // 后面 enrich 阶段从 GitHub API 补
      starsToday: parseInt(r.stars, 10) || 0,
    }))
    .filter(r => r.repo)
    .sort((a, b) => b.starsToday - a.starsToday)
    .slice(0, 25);
}

// ===== 按星期轮换的选题主题（沿用原有编辑偏好） =====
function getDailyTheme(date = new Date()) {
  const themes = {
    1: {
      name: '个人提效 / 自动化工具',
      keywords: ['seo', 'marketing', 'automation', 'content', 'workflow', 'scraper', 'email', 'analytics', 'newsletter', 'crm'],
      description: '优先挑普通人自己能上手、能省时间、能改善内容产出或日常工作的项目。',
    },
    2: {
      name: 'AI 应用 / 自动化工具',
      keywords: ['automation', 'workflow', 'browser', 'memory', 'assistant', 'ocr', 'search', 'data', 'integration', 'llm'],
      description: '优先挑普通人能直接用来自动化、整理资料、搜索、处理数据的 AI 应用工具；不默认偏向 Claude Code 生态。',
    },
    3: {
      name: '开发提效 / 编程工具',
      keywords: ['developer', 'debug', 'code', 'test', 'review', 'cli', 'sdk', 'terminal', 'editor', 'git'],
      description: '优先挑通用开发提效工具，避免连续写同一类 AI 编码助手生态。',
    },
    4: {
      name: '内容生产 / 媒体工具',
      keywords: ['video', 'screen', 'record', 'audio', 'podcast', 'markdown', 'document', 'pdf', 'image', 'design'],
      description: '优先挑录屏、视频、文档、图片、音频等内容生产相关项目。',
    },
    5: {
      name: '个人效率 / 小团队基础设施',
      keywords: ['knowledge', 'search', 'productivity', 'notes', 'calendar', 'task', 'collaboration', 'dashboard', 'workspace'],
      description: '优先挑个人效率、知识管理、协作和轻量基础设施相关项目。',
    },
    6: {
      name: '混合精选',
      keywords: ['automation', 'workflow', 'productivity', 'content', 'tool', 'platform', 'search', 'data', 'media'],
      description: '不强卡单一主题，优先挑当天榜单里最值得发、最有实用性的项目，并主动避开近期连续出现的同类 AI 编码助手。',
    },
  };
  themes[0] = themes[6];
  return themes[date.getDay()] || themes[6];
}

// 主题匹配打分——只作为候选排序参考，最终由 Claude 判断选哪一个
function scoreRepoForTheme(repo, theme) {
  const text = `${repo.repo}\n${repo.desc}\n${repo.readme || ''}`.toLowerCase();
  let score = 0;
  for (const kw of theme.keywords) if (text.includes(kw)) score += 3;
  if (/framework|benchmark|paper|survey|awesome-|course|tutorial|arxiv|dataset|leaderboard/.test(text)) score -= 7;
  if (/automation|workflow|productivity|search|media|markdown|browser|desktop|cli|dashboard|extension|pdf|video|crawler/.test(text)) score += 3;
  if (/claude code|\.claude\b|anthropic/.test(text)) score -= 8; // 近期同类题材已多，主动降权
  return score;
}

// ===== 历史去重：published.json + articles/ 目录里的旧文双保险 =====
function extractGithubRepos(text) {
  const repos = new Set();
  for (const m of String(text || '').matchAll(/https?:\/\/github\.com\/([^\s/)]+\/[^\s/)]+)/g)) {
    const repo = m[1].replace(/\/$/, '').toLowerCase();
    if (!repo.startsWith('sponsors/')) repos.add(repo);
  }
  return repos;
}

function getRecentPublished(days = 30) {
  const cutoff = Date.now() - days * 24 * 3600 * 1000;
  const repos = new Set();
  const titles = [];

  for (const entry of readJson(PUBLISHED_FILE, [])) {
    const ts = Date.parse(entry.date || '');
    if (!Number.isFinite(ts) || ts < cutoff) continue;
    if (entry.repo) repos.add(String(entry.repo).toLowerCase());
    if (entry.title) titles.push(entry.title);
  }

  if (fs.existsSync(ARTICLES_DIR)) {
    for (const file of fs.readdirSync(ARTICLES_DIR)) {
      const dateMatch = file.match(/(\d{4}-\d{2}-\d{2})\.md$/);
      if (!dateMatch) continue;
      const ts = Date.parse(`${dateMatch[1]}T00:00:00`);
      if (!Number.isFinite(ts) || ts < cutoff) continue;
      for (const repo of extractGithubRepos(fs.readFileSync(path.join(ARTICLES_DIR, file), 'utf8'))) {
        repos.add(repo);
      }
    }
  }

  const owners = new Set([...repos].map(r => r.split('/')[0]).filter(Boolean));
  return { repos, owners, titles: titles.slice(-7) };
}

// 最近文章的开头段落，供写稿时避免复用句式
function getRecentOpenings(limit = 5) {
  if (!fs.existsSync(ARTICLES_DIR)) return [];
  const files = fs.readdirSync(ARTICLES_DIR)
    .filter(f => /\d{4}-\d{2}-\d{2}\.md$/.test(f))
    .sort()
    .reverse()
    .slice(0, limit);
  const openings = [];
  for (const file of files) {
    const lines = fs.readFileSync(path.join(ARTICLES_DIR, file), 'utf8')
      .split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const body = lines.filter(l => !/^#/.test(l) && l !== '---').slice(0, 2).join(' ');
    if (body) openings.push(`${file}: ${body.slice(0, 200)}`);
  }
  return openings;
}

// ===== GitHub API：补仓库元数据 + README =====
async function enrichRepo(repo) {
  const headers = { 'User-Agent': 'wechat-mp-claude', Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

  try {
    const metaRes = await fetchWithRetry(`https://api.github.com/repos/${repo.repo}`, { headers });
    if (metaRes.ok) {
      const meta = await metaRes.json();
      repo.totalStars = meta.stargazers_count || repo.totalStars;
      repo.desc = repo.desc || meta.description || '';
      repo.homepage = meta.homepage || '';
      repo.pushedAt = meta.pushed_at || '';
      repo.license = (meta.license && meta.license.spdx_id) || '';
    }
  } catch (err) {
    console.error(`⚠️ ${repo.repo} 元数据获取失败: ${err.message}`);
  }

  try {
    const readmeRes = await fetchWithRetry(`https://api.github.com/repos/${repo.repo}/readme`, {
      headers: { ...headers, Accept: 'application/vnd.github.raw' },
    });
    // 必须检查状态码：404/限流时的 JSON 错误体不能当 README 用
    repo.readme = readmeRes.ok ? (await readmeRes.text()).slice(0, 1500) : '';
  } catch {
    repo.readme = '';
  }
  return repo;
}

async function main() {
  const since = arg('since', 'daily');
  const outFile = arg('out', '');
  const today = localDate();

  let repos;
  let source = 'github-trending';
  try {
    repos = await fetchTrendingHtml(since);
  } catch (err) {
    console.error(`⚠️ GitHub Trending 抓取失败，切换 OSS Insight 兜底: ${err.message}`);
    source = 'ossinsight-fallback';
    repos = await fetchTrendingOssInsight(since);
  }
  if (!repos.length) throw new Error('两个数据源都没有拿到候选项目');

  const theme = getDailyTheme();
  const recent = getRecentPublished(30);

  // 去重：30 天内写过的 repo 和同 owner 都排除
  const fresh = repos.filter(r => {
    const name = r.repo.toLowerCase();
    return !recent.repos.has(name) && !recent.owners.has(name.split('/')[0]);
  });
  const excludedRepos = repos.filter(r => !fresh.includes(r)).map(r => r.repo);
  const excludedCount = excludedRepos.length;
  if (!fresh.length) throw new Error(`去重后没有可用候选（排除了 ${excludedCount} 个近期已写项目）`);

  // 主题打分排序，取前 8 个做深度候选，前 6 个补 README/元数据
  const ranked = fresh
    .map(r => ({ ...r, themeScore: scoreRepoForTheme(r, theme) }))
    .sort((a, b) => (b.themeScore - a.themeScore) || (b.starsToday - a.starsToday))
    .slice(0, 8);

  for (const repo of ranked.slice(0, 6)) await enrichRepo(repo);

  const output = {
    ok: true,
    date: today,
    source,
    since,
    theme,
    excludedCount,
    excludedRepos, // 本次榜单里因近期写过被排除的仓库
    recentRepos: [...recent.repos], // 近 30 天已写过的仓库（published.json + articles/），正文不要再引用
    candidates: ranked,
    recentTitles: recent.titles,
    recentOpenings: getRecentOpenings(5),
  };

  const json = JSON.stringify(output, null, 2);
  // 留一份到 data/ 方便排查当天选题
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(path.join(DATA_DIR, `candidates-${today}.json`), json);
  if (outFile) fs.writeFileSync(outFile, json);
  else console.log(json);
}

main().catch(err => {
  console.error(JSON.stringify({ ok: false, error: err.message || String(err) }));
  process.exit(1);
});
