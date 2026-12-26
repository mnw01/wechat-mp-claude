# 混合模式运行手册（云端写稿 + 本机推送，GitHub 私有仓库中转）

本文件给 Claude 定时任务（云端会话）读。云端会话在本仓库的工作副本里干活，用 git 提交交付；本机只负责推送。

## 分工与时间表

注意：用户电脑时区是 UTC+7，本机计划任务按 UTC+7 计时（07:40 = 北京 08:40）。云端任务按下表标注的时区。业务日期（文件名里的日期）一律按北京时间。

| 时间 | 在哪 | 做什么 |
|---|---|---|
| 每天 05:17 北京（定时触发不可靠，新仓库常漏跑） | GitHub Actions `fetch-trending` | 抓 Trending → 提交 `data/candidates-YYYY-MM-DD.json`；失败则提交 `data/fetch-failed-YYYY-MM-DD.txt` |
| 每天 06:07 | 云端「科普·原理理论篇」 | 按 wechat-theory 写当天第二篇（不写科技和 AI）→ 提交到 `outbox/`。比科技/AI 篇早半小时，避免两篇抢同一个编号 |
| 每天 06:37 | 云端「科普·拆开世界的螺丝刀」 | 按 wechat-science 选题、写稿、从免费图库找配图、用照片加工封面 → 提交到 `outbox/` |
| ~~每天 06:37 / 周日 06:13~~ | ~~日更 / 周刊写稿~~ | 2026-12-15 起停用（定时任务已关，流程文件保留） |
| 每天 06:52 | 云端「公众号图文卡片·写稿」 | 从 X 点赞图池挑图写卡片（见下文「图文卡片：X 点赞图」）；池里合格图不足 3 张就不写 |
| 每天 07:40 UTC+7（= 北京 08:40） | 本机计划任务 `wechat-daily` | `scripts\run-push.cmd`：git pull → `push-outbox.js` 推草稿 → `fetch-x-likes.js` 用本机浏览器抓 X 点赞新图进 `inbox/x-likes/<日期>/`（失败写 `data/x-likes-failed-<日期>.txt`）→ 提交并 git push |
| 每天 08:07 UTC+7（= 北京 09:07） | 云端「公众号·推送结果核对」 | git pull，读当天 result，汇报推没推、推的什么 |
| 每天 08:23 UTC+7（= 北京 09:23） | 云端「公众号·X 点赞图筛图」 | git pull，用 Read 看本机刚抓的新图，非女性人物图直接从 `inbox/x-likes/` 删掉，minor/porn 记账，见下文「存图即筛」 |

- 抓取放在 Actions：云端会话出网代理不放行 github.com/trending；raw.githubusercontent.com 可用。
- 推送放在本机：公众号 IP 白名单只认家宽 IP；凭证只在本机 `%USERPROFILE%\.wechat-mp\`，**从不进仓库**。

**红线：只推草稿，绝不群发。云端不碰任何凭证；不运行 push-draft.js / upload-image.js / notify.js。**

## 交付格式（三条流程共用）

在仓库 `outbox/` 下放两个文件，**一次 commit 一起提交**，然后 `git pull --rebase && git push` 到默认分支（失败重试最多 3 次）：

1. `<id>.md`：完整 Markdown 稿件
2. `<id>.job.json`：推送参数

`id` 规则（日期 = 北京时间当天）：`YYYY-MM-DD-science`、`YYYY-MM-DD-theory`、`YYYY-MM-DD-daily`、`YYYY-MM-DD-weekly`、`YYYY-MM-DD-card-<批次名>`。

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

- science：见 `.claude/skills/wechat-science/SKILL.md`「交付」。图片和封面放 `outbox/<id>/`（`assetsDir`），正文占位符 `![图注](science:文件名.jpg)`；正文图来源记在同目录 `images.json`；本机推送时上传成永久素材、替换 URL，`cover` 做封面，用 science 模板排版
- theory：`id` 用 `-theory`，但 `type` 仍填 `science`（共用排版和传图），`target` = `theory-YYYY-MM-DD.md`，见 `.claude/skills/wechat-theory/SKILL.md`
- daily：`target` = `github-trending-YYYY-MM-DD.md`，`repo` 必填
- weekly：`target` = `weekly-YYYY-MM-DD.md`，`cover` 可填 og:image 的 jpg/png URL
- card（X 点赞图）：见下文「图文卡片：X 点赞图」
- card（Drive 手动放图）：`target` = `photo-card-YYYY-MM-DD-<批次名>.md`，`photosDir` = `inbox/photo-card/<批次名>`（相对 Google Drive 上的项目文件夹），`author` = `小P`；正文图片写占位符 `![](photo:文件名.jpg)`，本机推送时上传替换，第一张做封面

重跑保护：outbox 已有同 id 的 job 就不要再交付；有 `<id>.result.json` 且 status 为 pushed/skipped 说明已推过，直接汇报。

本机推送后会把稿件复制到 `articles/<target>`、在 `data/published.json` 记一笔，供次日去重。

## 与 SKILL.md 的差异

三份 `.claude/skills/*/SKILL.md` 是写稿标准，照做。云端只改这几步：

- **daily 抓取**：不跑 fetch-trending.js。`git pull` 后读 `data/candidates-<今天>.json`。没有就主动触发 Actions：`gh api -X POST repos/mnw01/wechat-mp-claude/actions/workflows/fetch-trending.yml/dispatches -f ref=main`，然后每 30 秒 `gh api "repos/mnw01/wechat-mp-claude/actions/runs?per_page=1"` 看最新一次运行，完成后 `git pull --rebase`，最多等 10 分钟。仍然没有候选就看 `data/fetch-failed-<今天>.txt`，如实汇报后结束，不要编候选。
  - 完整 README：`curl -sL https://raw.githubusercontent.com/<owner>/<repo>/HEAD/README.md`
- **推送**：不跑 push-draft.js，改为按上面的格式提交 outbox。
- **汇报**：改为本次运行的最终消息（见下）。
- **图文卡片**：默认来源是 X 点赞图（下一节）。旧来源（手动放图）仍可用：图片在 Google Drive（项目文件夹 id `1QjXKEwb8FTaDyHSZktMhPAmpQ2mf_by7` 下的 `inbox/photo-card/<批次名>/`），用 Google Drive 连接器的 search_files / download_file_content 只读访问，不往 Drive 写任何东西。

## 图文卡片：X 点赞图

图片由本机每天 07:40 推送后用浏览器抓进仓库 `inbox/x-likes/<日期>/`（所以当天抓的图次日写稿才用上），每个日期目录有 `manifest.json`（作者、推文链接、文字）。X 加了敏感内容遮罩的帖子抓取时已整条丢掉，同一张图（sha256 相同）只会存一次。图池空了且最近有 `data/x-likes-failed-*.txt`，在汇报里带上那份报错（多半是 X 登录失效，要用户在本机重新登录）。

**图池** = `inbox/x-likes/*/` 下所有 jpg，减去 `data/x-likes-review.json` 里已有记录的（used = 用过，rejected = 被过滤）。

**存图即筛（2026-12-11 起）**：本机抓完图后，云端「X 点赞图·筛图」任务（08:23 UTC+7）马上看图，不等写稿。口径（用户 2026-12-11 改）：**只保留女性人物**，男性人物的图和没有人物的图一样直接删；女性人物的 AI 图、插画沿用 12-07 口径照样保留。

1. `node scripts/screen-x-likes.js` 列出待筛图（新抓的，以及旧口径 not-photo/explicit/low-quality 但文件还在的，`legacy=true`）
2. 用 Read 逐张看，按下面的口径判 `keep`（主体是成年女性）/ `no-person` / `male`（人物是男性，男女同框但女性是主体的算 keep）/ `minor` / `porn`，写成判定文件 `{"2026-12-11/123-1.jpg": "keep", ...}`（放 /tmp，不进仓库）
3. `node scripts/screen-x-likes.js --apply=/tmp/判定.json`：no-person / male 的图从 `inbox/x-likes/` 删掉并从 manifest 去掉（review.json 记 rejected/<判定>）；minor/porn 记 rejected；keep 记进 `data/x-likes-screened.json`。账本里早就判了 no-person 但文件还在的也一并清掉
4. 提交 `inbox/x-likes data/x-likes-review.json data/x-likes-screened.json` 并 push

删掉的图 sha256 和推文 id 仍在 `data/x-likes-state.json`，不会被重新下载。所以写稿时图池里基本只剩女性人物图；写稿时遇到男性人物图（筛图漏跑或旧图）记 rejected/male，不用；写稿环节照样再看一遍（minor/porn 是底线，双保险），筛图任务漏跑时写稿照原规则自己过滤。

**挑图和过滤（2026-12-07 用户定的口径）**：用 Read 逐张看图池里的图。只要画面主体是人物就可以用，真人照、AI 图、插画都行；性感、泳装、内衣、身材照都放行。只有下面三种记 rejected：

1. minor：人物可能未满 18 岁。拿不准一律当未成年（校服、童颜、体型稚嫩、学校背景等）。这条是底线，不论用户怎么说都不放
2. porn：真正的色情，即露出乳头、生殖器或臀部私密部位，或有性行为。不是替用户把关，而是公众号平台硬性禁止，推进草稿箱都可能触发违规处理甚至封号
3. no-person：画面里没有人物（UI 设计稿、截图、美食、风景、文字海报等）

reason 只写类别，不描述人物。从合格图里挑 3-6 张风格能串成一篇的（优先最早进池的），少于 3 张合格就不写，等明天攒够。旧记录里的 explicit / not-photo / low-quality 是旧口径，不用回头改。

**写稿**：照 `.claude/skills/wechat-photo-card/SKILL.md`，角度是拍照姿势、构图、光线、穿搭这类读者能照着学的东西。不写人物身份、不猜是谁；AI 图或插画就按画面写，不要假装是真人实拍。结尾 `>` 引用块最后加一行 `图源：X @作者1 @作者2`（从 manifest 取，按出现顺序去重）。

**交付**：`id` = `YYYY-MM-DD-card-x`，job 里 `type=card`、`photosBase=repo`、`photosDir=inbox/x-likes`、`author=小P`、`target=photo-card-YYYY-MM-DD-x.md`；正文占位符写相对 photosDir 的路径：`![](photo:2026-12-08/1234567890-1.jpg)`，第一张做封面。

同一次 commit 里更新 `data/x-likes-review.json`（不存在就新建），格式：

```json
{
  "2026-12-08/1234567890-1.jpg": { "status": "used", "job": "2026-12-08-card-x", "at": "2026-12-08" },
  "2026-12-08/1234567891-1.jpg": { "status": "rejected", "reason": "explicit", "at": "2026-12-08" }
}
```

今天写了也好、没写也好，看过的图都要记进去（合格但这次没选上的不记，留给下次）。今天不写时只提交 review.json。

## 最终输出（用户在定时任务运行记录里看）

写稿任务：

```
【公众号日更 2026-12-08】已写好，等本机 07:40 推送
标题：……
项目：owner/repo（https://github.com/owner/repo），今日 ⭐+N
选题理由：一句话
摘要：……
交付：outbox/2026-12-08-daily.md（commit 短哈希）
推送结果：本机 07:40（UTC+7）推送，08:07（UTC+7）「推送结果核对」汇报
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
