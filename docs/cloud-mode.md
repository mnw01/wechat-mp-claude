# 混合模式运行手册（云端写稿 + 本机推送，GitHub 私有仓库中转）

本文件给 Claude 定时任务（云端会话）读。云端会话在本仓库的工作副本里干活，用 git 提交交付；本机只负责推送。

## 分工与时间表（北京时间）

| 时间 | 在哪 | 做什么 |
|---|---|---|
| 每天 05:17（Actions 常延迟几十分钟） | GitHub Actions `fetch-trending` | 抓 Trending → 提交 `data/candidates-YYYY-MM-DD.json`；失败则提交 `data/fetch-failed-YYYY-MM-DD.txt` |
| 每天 06:37 | 云端「公众号日更·写稿」 | 读候选 → 按 wechat-daily 写稿 → 提交到 `outbox/` |
| 每周日 06:13 | 云端「公众号周刊·写稿」 | 按 wechat-weekly 搜集+写稿 → 提交到 `outbox/` |
| 每天 06:52 | 云端「公众号图文卡片·写稿」 | Google Drive 的 `inbox/photo-card/` 有新批次才写 |
| 每天 07:40 | 本机计划任务 `wechat-daily` | `scripts\run-push.cmd`：git pull → `push-outbox.js` 推草稿 → 提交 `outbox/<id>.result.json` 并 git push |
| 每天 08:07 | 云端「公众号·推送结果核对」 | git pull，读当天 result，汇报推没推、推的什么 |

- 抓取放在 Actions：云端会话出网代理不放行 github.com/trending；raw.githubusercontent.com 可用。
- 推送放在本机：公众号 IP 白名单只认家宽 IP；凭证只在本机 `%USERPROFILE%\.wechat-mp\`，**从不进仓库**。

**红线：只推草稿，绝不群发。云端不碰任何凭证；不运行 push-draft.js / upload-image.js / notify.js。**

## 交付格式（三条流程共用）

在仓库 `outbox/` 下放两个文件，**一次 commit 一起提交**，然后 `git pull --rebase && git push` 到默认分支（失败重试最多 3 次）：

1. `<id>.md`：完整 Markdown 稿件
2. `<id>.job.json`：推送参数

`id` 规则（日期 = 北京时间当天）：`YYYY-MM-DD-daily`、`YYYY-MM-DD-weekly`、`YYYY-MM-DD-card-<批次名>`。

```json
{
  "id": "2026-12-08-daily",
  "type": "daily",
  "date": "2026-12-08",
  "markdown": "2026-12-08-daily.md",
  "target": "github-trending-2026-12-08.md",
  "title": "（冗余记录，推送以 md 一级标题为准）",
  "digest": "60 字以内摘要",
  "repo": "owner/repo",
  "cover": "",
  "author": "",
  "photosDir": ""
}
```

- daily：`target` = `github-trending-YYYY-MM-DD.md`，`repo` 必填
- weekly：`target` = `weekly-YYYY-MM-DD.md`，`cover` 可填 og:image 的 jpg/png URL
- card：`target` = `photo-card-YYYY-MM-DD-<批次名>.md`，`photosDir` = `inbox/photo-card/<批次名>`（相对 Google Drive 上的项目文件夹），`author` = `小P`；正文图片写占位符 `![](photo:文件名.jpg)`，本机推送时上传替换，第一张做封面

重跑保护：outbox 已有同 id 的 job 就不要再交付；有 `<id>.result.json` 且 status 为 pushed/skipped 说明已推过，直接汇报。

本机推送后会把稿件复制到 `articles/<target>`、在 `data/published.json` 记一笔，供次日去重。

## 与 SKILL.md 的差异

三份 `.claude/skills/*/SKILL.md` 是写稿标准，照做。云端只改这几步：

- **daily 抓取**：不跑 fetch-trending.js。`git pull` 后读 `data/candidates-<今天>.json`。没有就看 `data/fetch-failed-<今天>.txt`；两个都没有 = Actions 还没跑完或没跑，如实汇报后结束，不要编候选。
  - 完整 README：`curl -sL https://raw.githubusercontent.com/<owner>/<repo>/HEAD/README.md`
- **推送**：不跑 push-draft.js，改为按上面的格式提交 outbox。
- **汇报**：改为本次运行的最终消息（见下）。
- **图文卡片**：图片在 Google Drive（项目文件夹 id `1QjXKEwb8FTaDyHSZktMhPAmpQ2mf_by7` 下的 `inbox/photo-card/<批次名>/`），用 Google Drive 连接器的 search_files / download_file_content 只读访问，不往 Drive 写任何东西。

## 最终输出（用户在定时任务运行记录里看）

写稿任务：

```
【公众号日更 2026-12-08】已写好，等本机 07:40 推送
标题：……
项目：owner/repo（https://github.com/owner/repo），今日 ⭐+N
选题理由：一句话
摘要：……
交付：outbox/2026-12-08-daily.md（commit 短哈希）
推送结果：08:07「推送结果核对」汇报
```

失败时第一行写 `【公众号日更 2026-12-08】没写成：原因`，再附原始报错。

推送结果核对：

```
【公众号推送 2026-12-08】✅ 1 篇已进草稿箱 / ❌ 1 篇失败 / ⏳ 1 篇还没推
✅ 日更「标题」 media_id=…（核对：链接被微信过滤，已知问题）
❌ 周刊「标题」 错误：……
⏳ 卡片 xxx：本机推送没有运行（data/push-status-latest.json 的 runAt 不是今天）
提醒：只是草稿箱，群发需到公众号后台手动确认。
```
