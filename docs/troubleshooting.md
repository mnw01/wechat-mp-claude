# 常见错误排查

## 微信 40164：IP 不在白名单

现象：`微信接口错误 40164: invalid ip x.x.x.x ... not in whitelist`

本项目的报错信息里已自动带上当前出口 IP，直接把它加到：

```text
公众号后台 → 设置与开发 → 基本配置 → 公众号开发信息 → IP 白名单
```

验证是否生效：

```bash
node scripts/check-wechat-token.js
```

注意：定时任务必须跑在出口 IP 固定的机器上，家宽 IP 变化会反复触发 40164。

## 微信 45003：字段超长

标题超 64 字符或摘要超 120 字符。`push-draft.js` 已在本地先校验标题长度并报错，让 Claude/人改出有信息量的短标题，而不是机械截断。

## 微信 40007 / thumb_media_id 相关

`draft/add` 的 `thumb_media_id` 必须是**永久素材**的 media_id（`material/add_material` 返回的），不能用临时素材。图文卡片流程用 `upload-image.js` 的输出即可。另外 `draft/update` 的 `media_id` 是草稿本身的 media_id，别和图片素材搞混。

## 图片格式不支持

微信素材接口只认 jpg/png/gif/bmp。webp 会被 `lib/wechat.js` 明确拒绝（不静默透传），先转格式再上传。正文插图（`media/uploadimg`）额外限制：仅 jpg/png 且小于 1MB。

## Claude Code 认证失败

现象：`Failed to authenticate. API Error: 401`

```bash
claude login
claude -p "只回复OK"
```

返回 `OK` 才能跑定时任务。建议 cron 任务前置这条健康检查，失败就不要继续生成文章。

## 推送成功但 verify.ok = false

微信可能静默过滤了部分内容（外链、图片）。`push-draft.js` 会列出没过的核对项并自动发通知，人工到公众号后台草稿箱确认即可，通常不需要重推。

## 失败通知没收到

先测通道配置：

```bash
node scripts/notify.js --test
```

输出 `sent: []` 表示 `config/wechat-mp.env` 里没配 `NOTIFY_SERVERCHAN_KEY` 或 `NOTIFY_WEBHOOK_URL`，或发送失败（看 stderr）。
