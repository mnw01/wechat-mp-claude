# 公众号排版与写作风格指南

## 一、总原则

- Claude 只写 Markdown，不手写 HTML。
- HTML 样式由脚本焊死，避免每篇漂移。
- 标题和开头要有明确钩子，但不能夸大事实。
- 面向普通读者：先讲能学什么、能用在哪、能省什么时间、少踩什么坑。
- 少黑话；出现专业词要先用白话解释。
- 不要每天都写「客户、外包、接单、报价、私有化交付」。除非明确指定商业化角度。
- GitHub Trending 日更只深写 1 个项目。
- 日更正文不默认插 AI 生成配图；保留封面/头图即可。

## 二、GitHub Trending 日更风格

### 选题偏好

优先：

- 实用工具
- 普通人 / 开发者自己能上手
- 自动化、提效、内容生产、个人工作流
- 读完知道「我能拿它做什么」

避免：

- 连续写 Claude Code / Agent Skills / MCP 同类题材
- 纯基础设施、纯企业服务、读者难以感知的底层项目
- 只靠星数，没有真实使用场景的项目

### 标题

标题要清楚表达：

```text
谁 / 什么场景 + 遇到什么问题 / 反差 + 这个项目带来的判断
```

可长一点，约 40-48 个汉字内通常可接受；不要为了短而不明不白。

不要连续使用：

```text
一个 xxx 项目，一周涨星 xxx
这个 xxx 仓库火了
```

### 正文结构

推荐：

```markdown
# 标题

开头 2-3 段：直接切读者痛点 / 反差 / 为什么值得看。

## 📡 项目名 —— 一句话讲清它干什么

**项目亮点：** xxx

**今日数据：** ⭐+799

正文：讲原理、场景、为什么现在值得关注。

🔗 https://github.com/owner/repo

### 🧑‍💻 谁适合点开，谁别硬上

- **人群 A**：为什么适合，最小动作是什么。
- **人群 B**：为什么适合，最小动作是什么。

### 🛠️ 最小上手路径

1. 第一步
2. 第二步
3. 第三步

### ⚠️ 别踩的坑

- 坑点 1
- 坑点 2

结尾：给判断，不要空泛总结。

## 🔗 项目链接汇总
· 项目名 · 一句话标签 · ⭐ +799
· https://github.com/owner/repo
```

注意：链接汇总偏好是两行：第一行项目名/标签/星数，第二行单独链接。

## 三、weekly 模板 Markdown 规范

用于周刊、观点、工具推荐、热点技术文章。

```markdown
# 标题
开头正文

---

## 1. 📡 板块标题 —— 一句话亮点
**项目亮点：** xxx
**今日数据：** ⭐+4,409
正文段落...
**谁适合用：** xxx
🔗 https://github.com/xxx

---

> 引用块用于结尾金句

---

## 🔗 链接汇总
- 项目名 · 标签 · ⭐ 数字
- https://链接
```

排版脚本规则：

- `#` 一级标题会被去掉，因为微信草稿有独立 title 字段。
- `##` 转灰底紫色左边框板块标题。
- `###` 转紫色小标题。
- `---` 转 2px 虚线。
- `**加粗**` 转紫色加粗。
- `- 列表` 转带 `·` 的段落。
- 裸链接和 Markdown 链接都会变成紫色下划线链接。
- 图片必须是微信素材 URL，格式：`![](http://mmbiz.qpic.cn/...)`。
- 不要使用 `####`，脚本不会正确转换四级标题。

## 四、card 图文卡片模板规范

用于拍照、穿搭、探店、家居等图文卡片。

```markdown
# 主标题
副标题文本（居中灰色小字）

---

## 🌸 卡片标题（emoji 按语义选，不要固定复用，不要用 1/2/3/4 编号）
![](微信图片URL)
**动作指令加粗文本**
✨ 效果描述
正文细节段落

---

> 📸 结尾金句标题
> 结尾正文
```

风格要求：

- 每段标题前都加语义 emoji，但不要固定死一组。
- 标题不要老用「直接抄」。
- 正文不要反复套「最值得抄」「普通人也能」「很出片」这类固定话术。
- 每篇根据画面独立判断，写新鲜表达。

## 五、weekly HTML 样式固定值

来自 `build-weekly-html.js`：

```js
body: font-family:-apple-system,PingFang SC,Helvetica Neue,Arial,sans-serif;font-size:17px;line-height:1.8;color:#333;padding:16px 12px;
h2: font-size:18px;font-weight:bold;color:#1a1a1a;background-color:#f5f5f5;padding:10px 14px;margin:20px 0 10px;border-left:4px solid #6a5acd;border-radius:6px;line-height:1.4;
h3: font-size:16px;font-weight:bold;color:#6a5acd;margin:16px 0 8px;padding:0;
p: font-size:15px;color:#444;line-height:1.9;margin:0 0 12px;padding:0;
hr: border:none;border-top:2px dashed #e8e4f0;margin:24px 0;
blockquote: background-color:#f9f8fc;border-left:4px solid #6a5acd;border-radius:6px;
strong: color:#6a5acd;font-weight:bold;
img: max-width:100%;border-radius:8px;
```

## 六、card HTML 样式固定值

来自 `build-card-html.js`：

```js
mainTitle: 20px 居中加粗
subtitle: 14px #888 居中
cardTitle: 18px #6a5acd 加粗，无背景无边框
img: width:100%;border-radius:8px;display:block
动作指令: 15px #6a5acd 加粗
✨描述: 14px #999
正文细节: 15px #444 line-height:1.9
结尾金句: 16px #6a5acd 居中加粗
分隔线: 2px dashed #e8e4f0
```
