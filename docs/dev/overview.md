# 全景技能（anbot-overview）

- 状态：生效（#185）
- 代码：`ds-bot/src/features/skills/host/overview-skills.js`、`ds-bot/src/features/skills/host/skills/anbot-overview/SKILL.md`
- 相关：[Bot 运行契约](../design/bot-operations.md)、[Superagent 骨架](../plans/2026-12-05-superagent-base.md)、[词表](../../GLOSSARY.md)

## 它是什么

一份按需加载的内部说明，主 Bot、负责人和专业 Bot 都能读。它回答：Anbot 是什么、三层各是谁和边界在哪、现在团队里有谁、开着哪些能力、数据从哪里进、哪些还没接。

它不是一个每轮都进上下文的提示段，也不是一个新工具。它是 `ds-bot-manual` 那种 bundled 只读技能：Bot 需要时调用 `skill` 加载，不加载就不花 token。

## 怎么实现

- `overviewProvider(rt)` 注册一个 `source: 'bundled'`、`modelInvocable: true` 的技能，对所有 Bot 都列出；正文取 `SKILL.md`，`get()` 每次现查宿主状态，在正文后追加 `## Current team (generated when you loaded this)`。
- 快照按七节生成：① 我（层级、角色、模型与思考级别、目录名、记忆条数）② 团队（Bot 名单、层级、角色、归属、模型、技能清单、正在做什么、群与管理员）③ 我的装备（工具、技能清单与目录、能力、连接器、密钥名、审批策略、开着的模块、数据入口）④ 进行中的工作（Goal、工单、待决策、未读 inbox）⑤ 记忆（各域条数、上次 tidy、待批提案）⑥ 没接的或不知道的（每条附怎么确认、找谁）⑦ 时间戳、名册签名和「超过 10 分钟先重读」。
- 快照只读现有状态，不新建状态：`state.bots`、`state.mainBotIds`、`state.rooms`、`state.capabilities.items`、`state.modules`、`state.works`、`state.questions`、`state.views`、`state.skillLedger` 的读侧能力、`inbox.unreadCount`、`memoryEndpoint('memory-view')`、`learningView()`、`connectorsView()`、`secretsView()`。层级判定用 `shared/left-column.js` 的 `tierOf`，不新增 `tier` 字段；`state.mainBotIds[0]` 是 Anbot，`mainBotIds[1..]` 是负责人，其余是专业 Bot。
- 快照不写 instructions 正文、聊天内容、密钥值或完整路径；工作目录只取最后一段，自由文字里的任何绝对路径、主目录路径或盘符路径也都压成最后一段。
- 预算是整节 ≤ 6000 字符且 ≤ 60 行（任务书原定 60 行，调研报告补充 6000 字符）。Bot 多时按层级和名字排序，截断后写明还有几个、用 `list_bots`。
- `capabilities.js` 的短名单遮罩把 `anbot-overview` 加进「不隐藏」集合，因此有 shortlist 的 Bot 也能列出并加载它，且它不占五个名额。
- `prompt.js` 的 team 规则在 `ds-bot-manual` 之后加了一行指针：拿不准 Anbot/团队能做什么、找不到 Bot/能力/数据、不知道找谁时先加载；主 Bot 接新目标时也加载。

## 怎么验证

```sh
(cd ds-bot && DSH_HARNESS="$PWD/dev/harness" node --import ./test/harness-resolve.mjs --import ./test/drain.mjs --test test/overview-skills.test.js)
(cd ds-bot && DSH_HARNESS="$PWD/dev/harness" node --import ./test/harness-resolve.mjs --import ./test/drain.mjs --test test/prompt.test.js)
```

台架上让新建的普通 Bot 问「团队里谁能做 X」「知识库在哪」「你不能做什么」，它会先加载 `anbot-overview`，再按快照回答；控制台应无报错。

## 已知限制

- 快照是加载那一刻的事实，不随团队变化推送；超过 10 分钟要求重读。
- 在预算内（≤ 6000 字符且 ≤ 60 行）完整列出；字段一长、Bot 一多，超出预算就按层级和名字顺序截断，详情用 `list_bots`。
- 本版没有每轮常驻的 charter，也没有高风险动作的「本会话读过全景」门禁；两者是以后可以做的方向，不在 #185。
