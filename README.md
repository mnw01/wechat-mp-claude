# wechat-mp-claude

公众号内容自动化的 Claude Code 实现：**判断交给 Claude（skill 编排），执行留在脚本（Node）**。

当前运行方式是**云端写稿、本机推送**的混合模式：GitHub Actions 抓候选，云端 Claude 定时任务写稿并提交到本仓库 `outbox/`，本机计划任务拉取后推到公众号草稿箱，同时用本机浏览器抓 X 点赞图给图文卡片用。**只推草稿，不群发**，发布前在公众号后台人工核对。

从旧版 `微信公众号文章推送.tar.gz`（Hermes 导出包）重构而来，主要变化见文末对照表。

## 三条链路

| Skill | 内容 | 节奏（云端写稿时间，北京） |
|---|---|---|
| `/wechat-daily` | GitHub 热榜日更：读 Actions 抓好的候选 → 选 1 个项目深写 → 交付 outbox | 每天 06:37 |
| `/wechat-weekly` | AI Agent 周刊：Claude 自己搜本周实战文章 → 选材写稿 → 交付 outbox | 每周日 06:13 |
| `/wechat-photo-card` | 图文卡片：图片**自动来自 X 点赞**（本机抓、云端筛）→ 挑 3-6 张看图写卡片 → 交付 outbox | 每天 06:52，图池合格图不足 3 张就不写 |

三条链路写好的稿件都由本机当天 07:40（UTC+7）统一推草稿箱。

## 每日时间表

本机时区是 UTC+7（07:40 本机 = 北京 08:40）；文件名里的日期一律按北京时间。

| 时间 | 在哪 | 做什么 |
|---|---|---|
| 05:17 北京 | GitHub Actions `fetch-trending` | 抓 Trending → 提交 `data/candidates-<日期>.json`。schedule 经常不触发，日更写稿任务发现没有候选会自己 `workflow_dispatch` 兜底 |
| 06:37 北京 | 云端「日更·写稿」 | 读候选 → 写稿 → 提交 `outbox/<日期>-daily.md` + `.job.json` |
| 06:52 北京 | 云端「图文卡片·写稿」 | 从筛过的 X 点赞图池挑图 → 写稿 → 提交 `outbox/<日期>-card-x.*` 并更新 `data/x-likes-review.json` |
| 每周日 06:13 北京 | 云端「周刊·写稿」 | 搜集 + 写稿 → 提交 `outbox/<日期>-weekly.*` |
| 07:40 UTC+7 | 本机计划任务 `scripts\run-push.cmd` | git pull → `push-outbox.js` 推草稿 → `fetch-x-likes.js` 用本机 Chrome 抓 X 点赞新图进 `inbox/x-likes/<日期>/` → git push 结果 |
| 08:07 UTC+7 | 云端「推送结果核对」 | 读 `outbox/*.result.json`、`data/push-status-latest.json`，汇报推没推、推的什么 |
| 08:23 UTC+7 | 云端「X 点赞图·筛图」 | 看本机刚抓的新图，只保留女性人物；非人物、男性的图直接删，疑似未成年、露点的记 rejected 不用 |

分工的理由：云端出网连不上 github.com/trending，所以抓取放 Actions；公众号 IP 白名单只认家宽 IP、凭证不出本机，所以推送放本机；X 会拦无头浏览器和云端 IP，所以抓图也放本机。完整手册（交付格式、筛图口径、汇报格式）见 [`docs/cloud-mode.md`](docs/cloud-mode.md)。

## 图文卡片：X 点赞图（自动）

不再需要手动提供图片。

1. **抓**：本机每天推送完，`scripts/fetch-x-likes.js` 用专用浏览器配置（登录态存本机，不进仓库）在屏幕外开真实窗口打开你的 X 点赞页，慢速滚动，把新点赞里的照片存进 `inbox/x-likes/<日期>/`（附 `manifest.json`：作者、推文链接、文字）。带敏感内容遮罩的帖子整条跳过，同一张图按 sha256 只存一次，已见过的推文和图记在 `data/x-likes-state.json`。默认每次最多 60 条新点赞；`--deep --rounds=N` 一次性补抓更早的点赞。失败时提交 `data/x-likes-failed-<日期>.txt`（多半是登录失效）
2. **筛**：云端筛图任务用 `scripts/screen-x-likes.js` 列出待筛图，Claude 逐张看图判定 `keep` / `no-person` / `male` / `minor` / `porn`，再 `--apply` 落地：非人物、男性的图从 `inbox/x-likes/` 删掉，未成年和露点记 rejected（底线，不论口径怎么放宽都不用），合格的记进 `data/x-likes-screened.json`
3. **写**：次日 06:52 写稿任务从图池（`inbox/x-likes/` 减去 review.json 里已用/已拒的）挑 3-6 张风格能串起来的，写拍照姿势、构图、光线、穿搭角度的卡片，结尾带 `图源：X @作者`；正文用 `![](photo:<日期>/<文件名>.jpg)` 占位，本机推送时上传为微信素材并替换，第一张做封面
4. **推**：本机 07:40 推进草稿箱，你在公众号后台核对后自己发布

本机一次性配置（装 playwright-core、登录 X）见 [`docs/x-likes-setup.md`](docs/x-likes-setup.md)。风险已知并接受：浏览器自动化违反 X 服务条款，有限流或封号可能；图片涉及版权和肖像权，所以只进草稿箱，人工核对后才发。

手动供图的旧方式（Google Drive `inbox/photo-card/<批次名>/`，或本地直接跑 `/wechat-photo-card` 带图片目录）仍可用，作备用。

## 目录

```text
wechat-mp-claude/
├── .claude/skills/
│   ├── wechat-daily/SKILL.md       # 日更写稿标准
│   ├── wechat-weekly/SKILL.md      # 周刊写稿标准（选材靠 Claude 的 WebSearch/WebFetch）
│   └── wechat-photo-card/SKILL.md  # 图文卡片写稿标准（Claude 看图写稿）
├── .github/workflows/
│   └── fetch-trending.yml   # 每天抓 Trending 候选（schedule + workflow_dispatch）
├── lib/
│   ├── http.js          # 统一 fetch：超时 + 重试
│   ├── env.js           # 凭证加载（跨平台）+ JSON 读写 + 北京日期
│   ├── wechat.js        # stable_token、素材上传（hash 缓存）、草稿推送/验证、分类重试
│   └── notify.js        # 失败通知（Server酱 / 企业微信 webhook）
├── scripts/
│   ├── run-push.cmd          # 本机计划任务入口：pull → 推 outbox → 抓 X 点赞图 → push
│   ├── push-outbox.js        # 本机推送器：处理 outbox/ 里还没成功的 job，写回 result.json
│   ├── fetch-x-likes.js      # 本机浏览器抓 X 点赞图进 inbox/x-likes/
│   ├── screen-x-likes.js     # 筛图落地：列待筛图、按判定删图/记账
│   ├── fetch-trending.js     # 抓候选（Actions 里跑；Trending 页面为主，OSS Insight 兜底）
│   ├── build-weekly-html.js  # Markdown → 微信 HTML（weekly 模板，焊死）
│   ├── build-card-html.js    # Markdown → 微信 HTML（图文卡片模板，焊死）
│   ├── upload-image.js       # 批量上传图片素材，输出 media_id + mmbiz URL
│   ├── push-draft.js         # 推单篇草稿：幂等 + 推送后验证 + 失败通知 + published.json
│   ├── notify.js             # 手动触发通知（--test 验证配置）
│   ├── check-wechat-token.js # 健康检查（凭证 + IP 白名单）
│   ├── run-daily.cmd         # 旧的全本机模式（本机调 claude 写稿+推送），手动备用
│   └── run-fetch.cmd         # 本机抓候选，手动备用
├── outbox/              # 云端交付的稿件 <id>.md + <id>.job.json，本机回写 <id>.result.json
├── inbox/x-likes/       # 本机抓的 X 点赞图（按北京日期分目录，含 manifest.json）
├── articles/            # 已推送的文章 Markdown（选题去重依据）
├── data/                # 候选快照、published.json、push-status-latest.json、x-likes-*.json
├── assets/default-cover.jpg
├── config/wechat-mp.env.example
└── docs/
    ├── cloud-mode.md         # 混合模式运行手册（云端定时任务读这个）
    ├── x-likes-setup.md      # X 点赞抓图的本机配置
    ├── style-guide.md        # 写作风格指南（skill 会引用）
    ├── troubleshooting.md    # 常见错误排查
    └── examples/             # 已发范文（写稿时的风格锚点）
```

## 本机安装

需要 Node 18+、git，以及本机 Chrome 或 Edge（抓 X 点赞图用）。在本机仓库目录：

```bash
# 1. 装依赖（只有 playwright-core，不下载浏览器，直接用系统的 Chrome/Edge）
npm install

# 2. 填公众号凭证：放在用户目录，不进仓库（.gitignore 挡掉所有 *.env）
#    %USERPROFILE%\.wechat-mp\wechat-mp.env，格式见 config/wechat-mp.env.example
#    run-push.cmd 会自动用 WECHAT_MP_ENV 指过去
#    建议顺手配 NOTIFY_SERVERCHAN_KEY 或 NOTIFY_WEBHOOK_URL（推送失败时通知你）

# 3. 健康检查（验证凭证 + IP 白名单）
node scripts/check-wechat-token.js
# 若报 40164，错误信息里已带当前出口 IP，去公众号后台加白名单即可（家宽 IP 会漂移）

# 4. 登录 X（一次性；用 X 账号密码登录，不要用 Google 登录）
node scripts/fetch-x-likes.js --login
# 默认用 Edge；要用 Chrome 就设环境变量 X_BROWSER_CHANNEL=chrome

# 5. 建 Windows 计划任务：每天 07:40 运行 scripts\run-push.cmd
```

日志在本机 `logs/push.log`（不进仓库）。Windows 上 Node v24 退出时可能崩溃导致退出码 127，判断成败请看日志和 result JSON，不要只看退出码。

## 云端定时任务

在 Claude 里建定时任务，工作目录是本仓库，prompt 里让它按 `docs/cloud-mode.md` 跑对应流程（日更 / 周刊 / 图文卡片写稿、推送结果核对、X 点赞图筛图）。红线写在手册里：云端不碰任何凭证，不运行 `push-draft.js` / `upload-image.js` / `notify.js`，只通过 `outbox/` 交付。每次运行的汇报在定时任务的运行记录里看。

## 手动运行

在本仓库目录打开 Claude Code，也可以直接走 skill（本机有凭证时会直接推草稿）：

```text
/wechat-daily          # 日更
/wechat-weekly         # 周刊
/wechat-photo-card     # 图文卡片（在消息里带上图片目录）
```

各脚本单独跑：

```bash
node scripts/push-outbox.js --dry-run          # 只渲染 outbox 里待推的稿，不推送
node scripts/fetch-x-likes.js --headed --dry-run --no-jitter   # 显示窗口试抓，只列不下
node scripts/screen-x-likes.js                 # 列出待筛的 X 点赞图
node scripts/fetch-trending.js                 # 只看今天的候选（云端出网不通，本机或 Actions 跑）
node scripts/push-draft.js --markdown=articles/xxx.md --dry-run                  # weekly 模板预览
node scripts/push-draft.js --markdown=articles/xxx.md --template=card --dry-run  # 卡片模板预览
node scripts/upload-image.js --dir=photos      # 批量传图，拿 media_id + URL
```

## 与旧版（tar.gz）的主要差异

| 旧版 | 本版 |
|---|---|
| `execSync("cat … \| claude -p")` 写稿，Linux 专用 | skill 编排，Claude 在会话内写稿自查，跨平台 |
| 选题靠硬编码关键词打分 | 打分只做排序参考，最终由 Claude 判断 |
| 周刊素材源硬编码 5 个 RSS（4 个是安全厂商博客，和 AI Agent 定位错位） | Claude 用 WebSearch/WebFetch 自己找本周实战文章，起点源只是起点 |
| 周刊用独立旧版 `mdToHtml()`（与焊死模板样式不一致）+ 双取 token + 无重试 | 统一走 `build-weekly-html.js` + `lib/wechat.js`（stable_token、缓存、重试） |
| 图文卡片依赖 `hermes -t image_gen` 生图 | 自动抓 X 点赞图 + Claude 看图筛图、写稿（Read 直接看原图） |
| 校验失败整条链路挂掉 | 自查不合格自己改稿（最多两轮） |
| 每天重复上传同一张封面进永久素材库 | 按内容 hash 缓存 media_id，只传一次 |
| 失败只写日志，断更没人知道 | 失败自动通知（Server酱 / 企业微信 webhook） |
| 失败重跑会推重复草稿 | 推送前查同标题草稿，幂等 |
| README 说要 batchget 验证但没实现 | 推送后 `draft/get` 拉回核对标题/长度/图片/链接 |
| 去重靠扫描 md 文件名 | `data/published.json` + 扫描 articles/ 双保险 |
| Mermaid 配图（依赖 mmdc，效果一般） | 移除；周刊封面可选用主打文章 og:image |

排版模板（`build-weekly-html.js` / `build-card-html.js`）的样式与旧版已发文章完全一致，观感不变。
