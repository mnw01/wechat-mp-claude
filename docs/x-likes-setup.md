# X 点赞图 → 图文卡片：一次性配置

## 你需要准备的

| 项 | 在哪弄 | 说明 |
|---|---|---|
| X 开发者账号 + 一个 App | https://console.x.com | 用你自己的 X 账号登录开通 |
| 按量付费额度 | console.x.com → Billing | 读自己的点赞属于 Owned Reads，$0.001/条；每天读 30 条 ≈ $0.9/月 |
| App 权限 | App → User authentication settings | 至少 Read |
| 4 个密钥 | App → Keys and tokens | Consumer Key/Secret（API Key/Secret）+ 你自己的 Access Token/Secret（点 Generate；改权限后要重新生成） |

Access Token 是「App 所有者本人」的 OAuth 1.0a 令牌，不会过期，Actions 里直接用，不需要刷新。

## 放进 GitHub（不要发到对话里）

仓库 → Settings → Secrets and variables → Actions → New repository secret，建 4 个：

- `X_API_KEY`
- `X_API_SECRET`
- `X_ACCESS_TOKEN`
- `X_ACCESS_SECRET`

`X_USER_ID` 可选，不填就从 Access Token 的数字前缀取。

## 验证

Actions → fetch-x-likes → Run workflow。成功会提交 `inbox/x-likes/<今天>/` 和 `data/x-likes-state.json`；失败会提交 `data/x-likes-failed-<今天>.txt`，里面有原始报错（401 = 密钥不对，402/403 = 没额度或权限不够）。

第一次只看最近 30 条点赞，不回溯更早的。想一次多抓点可以本地跑 `node scripts/fetch-x-likes.js --max=100`（要先在环境变量里设好 4 个密钥）。

## 流程

1. 05:47 Actions 抓新点赞里的照片（X 标记敏感的帖子整条跳过；同图去重）
2. 06:52 云端写稿：看图过滤（疑似未成年、裸露露骨、非真人照片一律不用），挑 3-6 张写一篇，不足 3 张就攒到明天
3. 07:40 本机推草稿箱（图片从仓库里取，上传为微信素材）
4. 你在公众号后台核对后自己发布

细节见 `docs/cloud-mode.md`「图文卡片：X 点赞图」。
