# wechat-mp-claude

公众号内容自动化的 Claude Code 实现：**判断交给 Claude（skill 编排），执行留在脚本（零依赖 Node）**。

从旧版 `微信公众号文章推送.tar.gz`（Hermes 导出包）重构而来，三条链路已全部迁移，主要变化见文末对照表。

## 三条链路

| Skill | 内容 | 建议节奏 |
|---|---|---|
| `/wechat-daily` | GitHub 热榜日更：抓候选 → 选 1 个项目深写 → 推草稿 | 每天 07:00 |
| `/wechat-weekly` | AI Agent 周刊：Claude 自己搜本周实战文章 → 选材写稿 → 推草稿 | 每周日 07:00 |
| `/wechat-photo-card` | 图文卡片：上传图片 → 看图写卡片文案 → 推草稿 | 手动，有图就发 |

## 目录

```text
wechat-mp-claude/
├── .claude/skills/
│   ├── wechat-daily/SKILL.md       # 日更编排
│   ├── wechat-weekly/SKILL.md      # 周刊编排（选材靠 Claude 的 WebSearch/WebFetch）
│   └── wechat-photo-card/SKILL.md  # 图文卡片编排（Claude 看图写稿）
├── lib/
│   ├── http.js          # 统一 fetch：超时 + 重试
│   ├── env.js           # 凭证加载（跨平台）+ JSON 读写
│   ├── wechat.js        # stable_token、素材上传（hash 缓存）、草稿推送/验证、分类重试
│   └── notify.js        # 失败通知（Server酱 / 企业微信 webhook）
├── scripts/
│   ├── fetch-trending.js     # 抓候选：Trending 页面为主，OSS Insight 兜底
│   ├── build-weekly-html.js  # Markdown → 微信 HTML（weekly 模板，焊死）
│   ├── build-card-html.js    # Markdown → 微信 HTML（图文卡片模板，焊死）
│   ├── upload-image.js       # 批量上传图片素材，输出 media_id + mmbiz URL
│   ├── push-draft.js         # 推草稿：幂等 + 推送后验证 + 失败通知 + published.json
│   ├── notify.js             # 手动/skill 触发通知（--test 验证配置）
│   └── check-wechat-token.js # 健康检查（凭证 + IP 白名单）
├── articles/            # 生成的文章 Markdown（同时是选题去重的依据）
├── data/                # published.json、media-cache.json、每日候选快照
├── assets/default-cover.jpg
├── config/wechat-mp.env.example
└── docs/
    ├── style-guide.md        # 写作风格指南（skill 会引用）
    ├── troubleshooting.md    # 常见错误排查
    └── examples/             # 已发范文（skill 写稿时的风格锚点）
```

## 安装

无 npm 依赖，只需要 Node 18+ 和 Claude Code：

```bash
# 1. 填公众号凭证
cp config/wechat-mp.env.example config/wechat-mp.env
# 编辑填入 WECHAT_MP_APPID / WECHAT_MP_APPSECRET
# 建议顺手配 NOTIFY_SERVERCHAN_KEY 或 NOTIFY_WEBHOOK_URL（定时任务失败时通知你）

# 2. 健康检查（验证凭证 + IP 白名单）
node scripts/check-wechat-token.js
# 若报 40164，错误信息里已带当前出口 IP，去公众号后台加白名单即可

# 3. 验证失败通知通道（可选）
node scripts/notify.js --test

# 4.（可选）提升 GitHub API 限流
# 在 config/wechat-mp.env 里加一行 GITHUB_TOKEN=ghp_xxx
```

## 运行

在本目录打开 Claude Code：

```text
/wechat-daily          # 日更
/wechat-weekly         # 周刊
/wechat-photo-card     # 图文卡片（在消息里带上图片目录）
```

非交互（定时任务用）：

```bash
claude -p "/wechat-daily" --allowedTools "Bash(node *) Read Write Edit Glob Grep"
claude -p "/wechat-weekly" --allowedTools "Bash(node *) Read Write Edit Glob Grep WebSearch WebFetch"
```

### 定时任务（当前用法：混合模式）

2026-12 起改为**云端写稿、本机推送**，中转是这个私有 GitHub 仓库，详见 `docs/cloud-mode.md`：

- GitHub Actions `fetch-trending`（每天 05:17）：抓 Trending 候选并提交 `data/candidates-<日期>.json`
- 云端 Claude 定时任务：日更 / 周刊 / 图文卡片写稿，提交到 `outbox/`
- 本机计划任务 `wechat-daily`（每天 07:40）：`scripts\run-push.cmd` = git pull → `scripts/push-outbox.js`（只推草稿）→ git push 结果（`outbox/<id>.result.json`、`data/push-status-latest.json`）
- 云端「推送结果核对」（每天 08:07）汇报推没推
- 凭证只放本机 `%USERPROFILE%\.wechat-mp\wechat-mp.env`，`run-push.cmd` 自动用 `WECHAT_MP_ENV` 指过去；`.gitignore` 挡掉所有 `*.env`
- 图文卡片：默认每天自动从你 X 账号的点赞里抓照片（本机 07:40 推送后用浏览器抓），抓完云端马上看图，非女性人物图直接从 `inbox/x-likes/` 删掉（`scripts/screen-x-likes.js`），攒够 3 张合格图就写一篇，配置见 `docs/x-likes-setup.md`。手动放图到 Google Drive 的 `inbox/photo-card/<批次名>/` 的旧方式仍可用

旧的全本机模式（`scripts/run-daily.cmd`，本机调 claude 写稿+推送）和 `scripts/run-fetch.cmd`（本机抓取）保留作手动备用。

Windows 上 Node v24 退出时可能崩溃导致退出码 127，判断成败请看日志和 result JSON，不要只看退出码。

### 各脚本也可以单独跑

```bash
node scripts/fetch-trending.js                 # 只看今天的候选
node scripts/push-draft.js --markdown=articles/xxx.md --dry-run              # weekly 模板预览
node scripts/push-draft.js --markdown=articles/xxx.md --template=card --dry-run   # 卡片模板预览
node scripts/upload-image.js --dir=photos      # 批量传图，拿 media_id + URL
node scripts/push-draft.js --markdown=articles/xxx.md --digest="..." --repo=owner/repo
```

## 与旧版（tar.gz）的主要差异

| 旧版 | 本版 |
|---|---|
| `execSync("cat … \| claude -p")` 写稿，Linux 专用 | skill 编排，Claude 在会话内写稿自查，跨平台 |
| 选题靠硬编码关键词打分 | 打分只做排序参考，最终由 Claude 判断 |
| 周刊素材源硬编码 5 个 RSS（4 个是安全厂商博客，和 AI Agent 定位错位） | Claude 用 WebSearch/WebFetch 自己找本周实战文章，起点源只是起点 |
| 周刊用独立旧版 `mdToHtml()`（与焊死模板样式不一致）+ 双取 token + 无重试 | 统一走 `build-weekly-html.js` + `lib/wechat.js`（stable_token、缓存、重试） |
| 图文卡片依赖 `hermes -t image_gen` 生图 | 用户供图 + Claude 看图写稿（Read 直接看原图） |
| 校验失败整条链路挂掉 | 自查不合格自己改稿（最多两轮） |
| 每天重复上传同一张封面进永久素材库 | 按内容 hash 缓存 media_id，只传一次 |
| 失败只写日志，断更没人知道 | 失败自动通知（Server酱 / 企业微信 webhook） |
| 失败重跑会推重复草稿 | 推送前查同标题草稿，幂等 |
| README 说要 batchget 验证但没实现 | 推送后 `draft/get` 拉回核对标题/长度/图片/链接 |
| 去重靠扫描 md 文件名 | `data/published.json` + 扫描 articles/ 双保险 |
| Mermaid 配图（依赖 mmdc，效果一般） | 移除；周刊封面可选用主打文章 og:image |

排版模板（`build-weekly-html.js` / `build-card-html.js`）的样式与旧版已发文章完全一致，观感不变。
