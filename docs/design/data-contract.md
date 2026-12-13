# 桌面端数据契约

界面只读契约；简单逻辑实现的是同一份契约，换真实现时界面不动；不写假数据。

- 状态只有三个。**已有**：`main` 上已有代码，给文件和标识符。**这次做**：本程序按最简单的真实逻辑建，给 issue。**还没接**：没有真实来源，界面留空或写明「还没接」。
- 字段名和 [GLOSSARY.md](../../GLOSSARY.md) 一致；一个概念一个名字。
- 设计说明给了类型的字段照设计说明；没给的照代码的惯例：记录自己的时间戳（`createdAt`、`endedAt`、`at` 这一类）是 Unix 毫秒的 `number`；按 DSH 的定时任务服务原样透传的字段（`scheduledAt`、`time`）是 `string`。
- 名册通过 `useRoster` 读（`ds-bot/src/client/index.js` 的 `face().hooks.roster`，索引在 `ds-bot/src/features/reply-view/client/sources.js` 的 `indexRoster`）；工作流、定义和定时任务走 `POST /api/bot`（`ds-bot/src/host/channel.js`）。
- 原型里的演示数据只用于看界面，不是来源。图鉴第一版在 PR #108 的演示数据源上，不按它合；见 ADR-024。原型（`docs/design/desktop-prototype/`）2026-12-10 已从仓库清掉，文中「原型」指那份确认过的可点原型，路径不再有效。

## Bot（名册条目）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `state.bots[id]`（`ds-bot/src/features/team/host/roster.js` `buildBot`）；`bots[].id`（`ds-bot/src/host/channel.js` `view`） | 已有（`roster.js`） |
| `name` | `string` | `buildBot` 的 `cleanName` | 已有（`roster.js`） |
| `role` | `string` | `buildBot` 的 `role` | 已有（`roster.js`） |
| `color` | `string?` | `buildBot` 的 `color`（只存用户选过的） | 已有（`roster.js`） |
| `avatar` | `object?` | `buildBot` 的 `avatar`；`cleanAvatar` | 已有（`roster.js`） |
| `model` | `string?` | `buildBot` 的 `model` | 已有（`roster.js`） |
| `effort` | `string?` | `buildBot` 的 `effort` | 已有（`roster.js`） |
| `workDir` | `string?` | `buildBot` 的 `workDir` | 已有（`roster.js`） |
| `extraDirs` | `string[]?` | `buildBot` 的 `extraDirs` | 已有（`roster.js`） |
| `sectionId` | `string?` | `buildBot` 的 `sectionId`；`state.sections` | 已有（`roster.js`） |
| `instructions` | `string` | `buildBot` 的 `instructions` | 已有（`roster.js`） |
| `createdAt` | `number` | `buildBot` 的 `createdAt` | 已有（`roster.js`） |
| `createdBy` | `string \| null` | `buildBot` 的 `createdBy` | 已有（`roster.js`） |
| `createdVia` | `'proposal'?` | `buildBot` 的 `createdVia`；只有同意草案卡建出来的 Bot 才有 | 这次做（#98） |
| `isNew` | `boolean?` | `view` 的 `isNew: rt.isNewBot(bot.id)`（`ds-bot/src/features/proposals/host/proposals.js`）：来自草案且还没有 Goal 给过它任务 | 这次做（#98） |
| `capabilities` | `string[]` | `buildBot` 的 `capabilities`；`capabilities.js` 按名字增删 | 已有（`roster.js`） |
| `packs` | `string[]` | `buildBot` 的 `packs`；`store.js` 把名字去重 | 已有（`roster.js`） |
| `workflowMounts` | `object[]?` | `bot.workflowMounts`；`mountWorkflow` / `unmountWorkflow`（`ds-bot/src/features/workflow/host/workflow-runs.js`），字段见 Workflow mount | 这次做（#71） |
| `workflowBudget` | `number?` | `bot.workflowBudget`；`updateBot` 的 `workflowBudget`，大于零的整数 Token，`null` 清掉（`ds-bot/src/features/team/host/roster.js`） | 已有（#74） |
| `preset` | `string?` | `buildBot` 的 `preset`（专业预设 id），只有专业 Bot 有；`workflowPresetMounts` 按它挂上随产品的配方 | 这次做（#73） |
| `presetId` | `string?` | 建这个 Bot 的库条目 id，内置的或用户自己的；`create_bot` 的 `preset` 和表单的 `preset` | 这次做（#188） |
| `state.library` | `object` | 用户自己的库条目，键是 `user-<uuid>`；字段 `name`、`role`、`instructions`、`skills`、`presetId?`、`avatar?`、`createdAt`，不存聊天、记忆或工作目录 | 这次做（#188） |
| `agentPreset` | `string?` | `buildBot` 的 `agentPreset` | 已有（`roster.js`） |
| `presetBinding` | `object?` | `buildBot` 的 `presetBinding` | 已有（`roster.js`） |
| `skillShortlist` | `string[]?` | `buildBot` 的 `skillShortlist`；`readSkillShortlist`（`ds-bot/src/features/skills/host/skill-shortlist.js`） | 已有（`roster.js`） |
| `spec` | `object?` | `buildBot` 的 `spec`；`SPEC_FIELDS`（`ds-bot/src/features/bot-spec/host/bot-contract.js`） | 已有（`bot-contract.js`） |
| `sessionId` | `string` | `view` 的 `sessionId: rt.chatOf(bot.id)` | 已有（`channel.js`） |
| `parts` | `string[]` | `view` 的 `parts`（`segments`） | 已有（`channel.js`） |
| `tasks` | `object[]?` | `view` 的 `taskViewOf`；`ds-bot/src/features/tasks/host/bot-tasks.js` | 已有（`channel.js`） |
| `waiting` | `boolean?` | `view` 的 `kickoff` | 已有（`channel.js`） |
| `engine` | `string?` | `view` 的 `localAgentBadge`；`ds-bot/src/features/local-agents/host/local-agents/index.js` 返回 provider id，`agent-cards.js` 按字符串比 | 已有（`channel.js`） |
| `lastAt` | `number?` | `view` 的 `chatTail` | 已有（`channel.js`） |
| `preview` | `string?` | `view` 的 `chatTail` | 已有（`channel.js`） |
| `main` | `boolean` | `isMainOf(roster, id)`（`ds-bot/src/features/reply-view/client/sources.js`） | 已有（`sources.js`） |
| `managers` | `string[]?` | 设计说明 §10.1；第一个是所属负责人 | 这次做（#94） |
| `dexNo` | `number?` | 设计说明 §6；创建顺序，不回收 | 已有（`roster.js` 建 Bot 时写；`store.js` 给旧名册补号）（#93） |
| `remark` | `string?` | 设计说明 §6；用户唯一能改的字段 | 已有（`growth-dex.js` 的 `dex-remark`；`store.js` 丢弃非字符串）（#93） |
| `archived` | `boolean?` | 设计说明「左栏的顺序」；原型里 Bot 记录的 `archived` | 这次做（#96） |

品级不在 Bot 上：原型里的 `bot.grade` 是演示值，页面读下面的 Grade 记录。负责人没有单独的记录，就是 `mainBotIds` 里的一个 Bot 条目。

## Bot proposal（建 Bot 草案）

Anbot 在自己的聊天里把用户一句话整理成的一份草案；名册在它被同意之前不变（设计说明 §12.3、#98）。

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `state.proposals` | `Record<string, BotProposal>` | `state.proposals`（`ds-bot/src/features/proposals/host/proposals.js`）；`cleanProposals` 只留完整记录，最多 200 条 | 这次做（#98） |
| `id` | `string` | `proposal-<uuid>`；`proposals.js` 的 `proposeBot` | 这次做（#98） |
| `state` | `'proposed' \| 'created' \| 'dropped'` | 草案在等用户、已建出 Bot、被用户放弃 | 这次做（#98） |
| `name` | `string` | `propose_bot` 的 `name`；没给时按界面语言取默认名，重名编号 | 这次做（#98） |
| `role` | `string?` | `propose_bot` 的 `role` | 这次做（#98） |
| `leads` | `string[]` | `propose_bot` 的 `leads`，第一个拥有它；每个都是现有主 Bot | 这次做（#98） |
| `spec` | `object` | `propose_bot` 的 `spec`；七个字段同 Bot 的 `spec`，其中 `domain`、`notResponsible`、`dod` 必填 | 这次做（#98） |
| `why` | `string?` | `propose_bot` 的 `why`，卡片上「为什么」那一行 | 这次做（#98） |
| `firstTasks` | `{ task, done, evidence }[]` | `propose_bot` 的 `first_tasks`，恰好两条 | 这次做（#98） |
| `skills` | `{ name, purpose }[]` | `propose_bot` 的 `skills`，最多 5 个；没给时是空列表 | 这次做（#98） |
| `model` | `string?` | `propose_bot` 的 `model`；没给时同意后跟第一个负责人跑的模型 | 这次做（#98） |
| `workDir` | `string?` | `propose_bot` 的 `work_dir`，一个存在的文件夹；卡上列为用户自己定的事 | 这次做（#98） |
| `ask` | `{ what, value }?` | `propose_bot` 的 `ask`，最多一问：本地 agent、新负责人、花钱或外部账号 | 这次做（#98） |
| `category` | `'research' \| 'thinking' \| 'industry'?` | Anbot 直属的固定类别；直属只收 research 和 thinking，最多 3 个 | 这次做（#98） |
| `changes` | `{ field, from, to }[]` | `revise_bot_proposal` 留下的最后一次改动；`field` 是卡片的英文键 | 这次做（#98） |
| `from` | `string` | 用户的原话，从会话里最后一条用户消息读 | 这次做（#98） |
| `by` | `string` | 提案的主 Bot id；只有 Anbot（`mainBotIds[0]`）能提 | 这次做（#98） |
| `sessionId` | `string` | Anbot 自己的聊天；草案只在这个聊天里等用户 | 这次做（#98） |
| `callId` | `string?` | `propose_bot` 的调用 id；卡片先按它找记录 | 这次做（#98） |
| `createdAt` / `updatedAt` | `number` | Unix 毫秒 | 这次做（#98） |
| `conflict` | `'name'?` | 同意时名字已被占，卡片据此等用户改名 | 这次做（#98） |
| `botId` | `string?` | 同意建出的 Bot id；只有 `state: 'created'` 有 | 这次做（#98） |

界面读 `state` 返回的 `proposals`（`rt.proposalsView()`，只含完整记录）；同意和拒绝只走用户通道 `proposal-agree` / `proposal-drop`。两个工具 `propose_bot`、`revise_bot_proposal` 只在 Anbot 自己的聊天里出现。

## Agent preset copy（Agent 预设副本）

用户给 Bot 明确选了 Agent 预设时，这个 Bot 有一份自己的副本。副本的内容不进 `state.json`，存在数据目录里的单独文件；`presetBinding` 是它的索引。

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `presetBinding` | `object?` | `buildBot` 的 `presetBinding`（`ds-bot/src/features/team/host/roster.js`） | 已有（`roster.js`） |
| `presetBinding.id` | `string` | `anbot-preset-<uuid>`；DSH 注册的副本 id | 已有（`bot-presets.js`） |
| `presetBinding.base` | `string` | 选中的 DSH Agent 预设 id（`standard`、`ptc`、`cordis`） | 已有（`bot-presets.js`） |
| `presetBinding.revision` | `string?` | 只在升级前的老副本上：基线文档的 SHA-256；新副本没有 | 已有（`bot-presets.js`） |
| `preset-copies/<id>.yml` | `object` | `<Anbot 数据目录>/preset-copies/<presetBinding.id>.yml` | 已有（`bot-presets.js`） |
| `base` | `string` | 副本文件的键；与 `presetBinding.base` 相同 | 已有（`bot-presets.js`） |
| `revision` | `string` | 上次同步的基线文档 SHA-256 | 已有（`bot-presets.js`） |
| `plugins` | `object[]` | 记住的行表；`standard` 不含引擎行，`ptc`、`cordis` 是整份基线 | 已有（`bot-presets.js`） |
| `presetNotice` | `object?` | `bot-runtime` 视图的 `presetNotice`；`state` 是 `changed` 或 `updated`，`base` 是预设 id | 已有（`bot-runtime-view.js`） |

副本随 Bot 一起删：`dropBotPreset` 删掉文件并卸载。老副本在只换了引擎行时按 `<DSH_HOME>/profiles/engine-row.yml`（`base`、`group`、`index`、`row`）还原换之前的基线去对 `revision`，对得上就迁移成上面的文件。

## Lead（负责人）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `mainBotIds` | `string[]` | `state.mainBotIds`（`ds-bot/src/host/store.js`） | 已有（`store.js`） |
| `mainBotId` | `string \| null` | `view` 的 `mainBotIds[0] ?? null`（`ds-bot/src/host/channel.js`） | 已有（`channel.js`） |
| `isMain` | `boolean` | `isMainOf`（`ds-bot/src/features/reply-view/client/sources.js`） | 已有（`sources.js`） |
| `routes` | `Route[]` | `rt.routesOf(leadId)`（`ds-bot/src/features/star-map/host/routes.js`）；`routeOf`（`ds-bot/src/shared/left-column.js`）；设计说明 §10.3 | 这次做（#95） |
| `goal` | `Route?` | 负责人自己的 Goal：`bot.goal`，形状和群 Goal 一样；写入口 `lead_goal`（`ds-bot/src/features/lead/host/lead-goal.js`） | 这次做（#112） |
| `leadAccepted` | `boolean` | `rt.leadAcceptanceOf(id).accepted`（`ds-bot/src/features/lead/host/lead-acceptance.js`）；随 `state` 的 `bots[]` 下发 | 这次做（#112） |

`state.mainBotIds[0]` 是 Anbot，其余是负责人。群 Goal 存在 `room.goal`，页面用 `room.admin` 找到它；负责人自己的 Goal 存在负责人自己的名册条目上，字段名 `goal`，和 `bot.tasks[]` 同一层，形状和群 Goal 一样。这个字段的写入口是 `lead_goal`，一个负责人同时一条；终态的条目进 `bot.pastGoals`（#112）。

## Lead acceptance（负责人验收）

`lead-acceptance { botId }` 的返回值；全部从记录推，没有单独的通过标记。

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `botId` | `string` | 请求里的 Bot id | 这次做（#112） |
| `lead` | `boolean` | `rt.isLead(botId)`（`ds-bot/src/host/store.js`） | 这次做（#112） |
| `accepted` | `boolean` | `items` 六项都有凭据 | 这次做（#112） |
| `missing` | `string[]` | 六项里没有凭据的名字 | 这次做（#112） |
| `items.takeGoal` | `{ met, evidence }` | 负责人自己的 Goal 存在，或它当管理员的群 Goal 启动了；`evidence` 带 `goal.id` | 这次做（#112） |
| `items.split` | `{ met, evidence }` | Goal 至少两个阶段、每阶段至少一个任务；`evidence` 带阶段数和任务数 | 这次做（#112） |
| `items.assign` | `{ met, evidence }` | 任务的 `botId` 是专业 Bot，或负责人给专业 Bot 开过工单；`evidence` 带 `task.id` 或工单 id | 这次做（#112） |
| `items.watch` | `{ met, evidence }` | 派出之后读过现状：Goal 事件 `watch` / `task` / `pass` / `rework` 的时间不早于派出 | 这次做（#112） |
| `items.review` | `{ met, evidence }` | 带证据过了一个阶段，或一张工单的验证结果是 `verified` | 这次做（#112） |
| `items.report` | `{ met, evidence }` | 验收之后有给第一个主 Bot（Anbot）的工单 | 这次做（#112） |

## Route（路径 / Goal）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `newGoal` 的 `id`；`goalId()`（`ds-bot/src/features/goals/host/goals.js`） | 已有（`goals.js`） |
| `revision` | `number` | `newGoal` 的 `revision`；`touchGoal` | 已有（`goals.js`） |
| `status` | `'drafting' \| 'active' \| 'paused' \| 'complete' \| 'stopped' \| 'needs-review'` | `newGoal`、`startGoal`、`passGoal`、`stopGoal`（`goals.js`） | 已有（`goals.js`） |
| `title` | `string` | `newGoal` / `startGoal` 的 `title` | 已有（`goals.js`） |
| `brief` | `string?` | `newGoal` 的 `brief` | 已有（`goals.js`） |
| `objective` | `string` | `startGoal` 的 `objective` | 已有（`goals.js`） |
| `acceptance` | `string` | `startGoal` 的 `acceptance` | 已有（`goals.js`） |
| `constraints` | `string[]` | `startGoal` 的 `constraints` | 已有（`goals.js`） |
| `stages` | `Stage[]` | `startGoal` 的 `stages`；`buildStage` | 已有（`goals.js`） |
| `current` | `number` | `startGoal` 的 `current`；`passGoal` 推进 | 已有（`goals.js`） |
| `checks` | `object[]?` | `cleanChecks`；`normalizeAcceptanceChecks`（`ds-bot/src/features/tasks/host/task-evidence.js`） | 已有（`task-evidence.js`） |
| `verification` | `object?` | `verifyAcceptance`（`task-evidence.js`） | 已有（`task-evidence.js`） |
| `by` | `string` | `newGoal` 的 `by`（`'user'` 或 Bot id） | 已有（`goals.js`） |
| `createdAt` | `number` | `newGoal` 的 `createdAt` | 已有（`goals.js`） |
| `updatedAt` | `number` | `newGoal` 的 `updatedAt`；`touchGoal` | 已有（`goals.js`） |
| `startedAt` | `number?` | `startGoal` 的 `startedAt` | 已有（`goals.js`） |
| `endedAt` | `number?` | `completeGoal` / `stopGoal` 的 `endedAt` | 已有（`goals.js`） |
| `summary` | `string?` | `completeGoal` 的 `summary` | 已有（`goals.js`） |
| `evidence` | `string?` | `completeGoal` 的 `evidence` | 已有（`goals.js`） |
| `reason` | `string?` | `stopGoal` 的 `reason` | 已有（`goals.js`） |
| `pausedBy` | `string?` | `pauseGoal` 的 `pausedBy` | 已有（`goals.js`） |
| `nudges` | `number` | `newGoal` 的 `nudges` | 已有（`goals.js`） |
| `idle` | `boolean?` | 自动推进没有进展时写的 `idle`（`goals.js`） | 已有（`goals.js`） |
| `events` | `object[]` | `touchGoal` 的 `events` | 已有（`goals.js`） |
| `counter` | `object` | `newGoal` 的 `counter`（`stage`、`task`） | 已有（`goals.js`） |
| `leadId` | `string` | 设计说明 §10.3；群 Goal 取 `room.admin`，负责人自己的 Goal 取条目 id；`routesOf`（`ds-bot/src/features/star-map/host/routes.js`） | 这次做（#95） |

## Stage（阶段）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `buildStage` 的 `id`（`s…`） | 已有（`goals.js`） |
| `title` | `string` | `buildStage` 的 `title` | 已有（`goals.js`） |
| `acceptance` | `string` | `buildStage` 的 `acceptance` | 已有（`goals.js`） |
| `status` | `'pending' \| 'active' \| 'passed'` | `buildStage`、`passGoal`（`goals.js`） | 已有（`goals.js`） |
| `tasks` | `Task[]` | `buildStage` 的 `tasks` | 已有（`goals.js`） |
| `reworks` | `number` | `buildStage` 的 `reworks`；`reworkGoal` | 已有（`goals.js`） |
| `feedback` | `string?` | `reworkGoal` 的 `feedback` | 已有（`goals.js`） |
| `checks` | `object[]?` | `buildStage` 的 `checks` | 已有（`goals.js`） |
| `verification` | `object` | `buildStage` 的 `verification`；`verifyStage` | 已有（`goals.js`） |
| `evidence` | `string?` | `passGoal` 的 `stage.evidence` | 已有（`goals.js`） |
| `passedAt` | `number?` | `passGoal` 的 `passedAt` | 已有（`goals.js`） |
| `state` | `'done' \| 'working' \| 'review' \| 'blocked' \| 'next'` | `stageStateOf`（`ds-bot/src/shared/left-column.js`）；原型 `stageState`；设计说明 §10.3；`evolve` 等进化邀请（#87） | 这次做（#95） |

负责人页不直接画 Stage，画 `routes.js` 的 `nodeOf()` 节点：`label`（阶段标题）、`state`（上表的推导值）、`how`（`acceptance`）、`by`（任务上的 `botId` 去重）、`note`（`stage.note`；宿主现在不写这个字段，只有原型演示数据有，还没接）、`reworks`、`passed`（`stage.evidence`）、`evidence`（任务证据按时间倒序）。除 `note` 外，这些节点的字段是页面形状，由 `ds-bot/src/shared/left-column.js` 的 `nodeOf` 产出、`ds-bot/src/features/star-map/host/routes.js` 的 `routesOf` 返回，这次做（#95）。节点也透传 `verification`，`evidence[]` 的每行带 `role`：`passed`（命中已验证的验收项）、`failed`（绑在待复核或返工的单元）、`said`（Bot 自己的发言）、`none`（其余工具记录）；页面只用 `passed` 画 ✓、`failed` 画 ✕，`said` 标「说了」且不计数。

## Task（任务）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `buildStage` 的 `tasks[].id`（`t…`） | 已有（`goals.js`） |
| `botId` | `string` | `cleanStages` 的 `botId` | 已有（`goals.js`） |
| `task` | `string` | `cleanStages` 的 `task` | 已有（`goals.js`） |
| `status` | `'pending' \| 'working' \| 'reported' \| 'done' \| 'needs-review'` | `TASK_LABEL`（`goals.js`）；`taskGoal` | 已有（`goals.js`） |
| `checks` | `object[]?` | `cleanStages` 的任务级 `checks` | 已有（`goals.js`） |
| `verification` | `object` | `buildStage` 的 `verification`；`verifyStage` | 已有（`goals.js`） |
| `evidence` | `Evidence[]` | `evidenceFromEvents`（`task-evidence.js`）；`addEvidence` / `reconcileEvidence` 把它追加到 `task.evidence[]`（`goals.js`） | 已有（`goals.js`） |
| `note` | `string?` | `taskGoal` 的 `note` | 已有（`goals.js`） |
| `report` | `object?` | 任务绑定的工单的六态汇报，`workReportOf` / `reportOf`（`work-report.js`）；`taskViewOf`、`routesOf`、`taskPage` 带上；没有工单的任务没有这个字段 | 已有（#81） |

`verification` 的字段：`state`、`status`、`manual`、`checkEvidence`、`evidenceIds`、`checks`、`missing`、`reason`、`verifiedAt`、`artifactDigests`、`diffDigests`（`verifyAcceptance`，`task-evidence.js`）。`checks[]` 的 `kind` 只有 `command`、`artifact`、`diff` 三种，`required` 默认真（`normalizeAcceptanceChecks`）。

## Ticket（工单）

`state.works[id]` 的一条派活记录，或关闭后的 `state.closedWorks[id]`。字段是工单；汇报从工单已有的事实读，不另存一份。

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `goal` | `string` | `openWork` 的 `goal`；`delegate_work` 的 `goal` | 已有 |
| `acceptance` | `string?` | `openWork` / `setWorkAcceptance` 的 `acceptance`；`delegate_work` 的 `acceptance` | 已有（#81） |
| `evidenceRequired` | `string?` | `openWork` / `setWorkAcceptance` 的 `evidenceRequired`；`delegate_work` 的 `evidence_required` | 已有（#81） |
| `scope` | `string?` | `openWork` / `setWorkAcceptance` 的 `scope`；`delegate_work` 的 `scope` | 已有（#81） |
| `budget` | `string?` | `openWork` / `setWorkAcceptance` 的 `budget`；`delegate_work` 的 `budget`；只记录 | 已有（#81） |
| `checks` | `object[]?` | `openWork` 的 `checks`；`delegate_work` 的 `checks` | 已有 |
| `report` | `object` | `reportOf`（`work-report.js`）从 `state` / `verification` / `attempt` / `evidence` 推；关闭时 `closeWork` / `dropWork` 把它存进 `closedWorks[id].report` | 已有（#81） |

`report` 的字段：`state`（`progress`、`waiting`、`ready`、`blocked`、`failed`、`dropped`）、`at`、`summary`（progress 有 checkpoint 时）、`evidenceIds`（ready 带）、`reason`、`manual`（没有要求证据的人工验收）、`verified`、`by`（谁放弃或停了）。`ready` 的证据只认当前 attempt 的 `executed` / `verified` 记录；Bot 自己的文字（`reported`）不算。旧状态到六态的对应见 `docs/dev/tickets.md`。

## Trusted folders（受信任的文件夹）

记录在 `<Anbot 数据目录>/projects.json`，不在项目文件夹里；团队工作区及其内部不需要记录。

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `version` | `1` | `trusted-folders.js` 的 `readProjects` / `write` | 已有（#81） |
| `migratedAt` | `number?` | 旧团队第一次读到信任时写入，之后不再迁移 | 已有（#81） |
| `projects[].id` | `string` | 由文件夹真实路径的哈希生成 | 已有（#81） |
| `projects[].folders[].path` | `string` | 真实路径；符号链接和它指向的文件夹是同一条 | 已有（#81） |
| `projects[].folders[].trust` | `'trusted'` | 用户批准或设置文件夹时写入 | 已有（#81） |
| `projects[].folders[].at` / `by` | `number` / `string` | 信任的时间与来源（`user` / `migration`） | 已有（#81） |

`delegate_work` 在发活之前查接收 Bot 的工作文件夹与 extra 文件夹（群里的活查群文件夹）；有一个不在受信任集合里就拒绝并点名。

## Skill ledger（技能台账）

`state.skillLedger` 按工单存行；`skill-ledger { botId }` 按时间倒序读这个 Bot 的行，最多 200 行。一行只记事实：`expectSkills` 为空时 `missed` 一定为空。

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `ticketId` | `string` | 工单 id，即 `state.works` 的键；Goal 任务挂了工单的用 `task:<id>` | 已有（#84） |
| `at` | `number` | `openWork` 的 `at`，工单打开那一刻 | 已有（#84） |
| `given` | `string[]` | 打开时 `bot.skillShortlist` 的名字快照；没有短名单就是空 | 已有（#84） |
| `loaded` | `string[]` | 这张工单的会话里 `skill` 工具成功加载过的名字；`loadedSkillsFromEvents` 从会话事件取，配对照任务证据 | 已有（#84） |
| `expectSkills` | `string[]` | `delegate_work` 的 `expect_skills` → `openWork` 的 `expectSkills`；没给就是空 | 已有（#84） |
| `missed` | `string[]` | `missedSkills(row)`：`expectSkills` 里有、`loaded` 里没有的名字 | 已有（#84） |
| `outcome` | `'open' \| 'paused' \| 'need_input' \| 'answered' \| 'abandoned' \| 'dropped'` | 工单还开着时取 `state.works[ticketId].state`，关掉或丢掉后取落库的结束状态 | 已有（#84） |

### Skill ledger turns（轮次文件与页面读模型）

事实来源是 `<Anbot 数据目录>/ledger/skills-<YYYY-MM-DD>.jsonl`，只追加；一轮结束写一行，事后到的判定（验收、返工）为同一轮再追加一行，读时以最后一行为准。`state.skillLedger` 的工单行保留给旧用法，不删。字段是设计说明 §5 的三态台账。

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `at` | `string` | `turn/end` 的 `event.time`，ISO 8601 | 已有（#84） |
| `botId` | `string` | `rt.selfOf(sessionId)`，这一轮属于哪个 Bot | 已有（#84） |
| `sessionId` | `string` | DSH Session id | 已有（#84） |
| `turn` | `number` | `turn/start` 的 `event.data.turn` | 已有（#84） |
| `offered` | `string[] \| null` | 有短名单时是短名单的名字；否则是这一轮 Session 自己的目录名（`rt.sessionSkillCatalog`）。目录没读到就是 `null`，不据此判「没给」 | 已有（#84） |
| `loaded` | `string[]` | 这一轮 `skill` 工具成功加载过的名字；失败的调用不算 | 已有（#84） |
| `outcome` | `'pass' \| 'fail' \| 'unjudged'` | 工单验收为 `verified` 记 `pass`；`needs-review` 或返工记 `fail`；其余 `unjudged` | 已有（#84） |
| `needed` | `'yes' \| 'no' \| 'unknown'` | 派活人给了 `expect_skills` 就是 `yes`，否则 `unknown`；`no` 还没有写入者 | 已有（#84） |
| `basis` | `'rule' \| 'judge' \| 'user' \| null` | 现在只有 `rule`（`expect_skills` 由派活人写）；judge 和用户标注还没接 | 已有（#84） |
| `ticketId` | `string \| null` | 这一轮做的工单；没有就是 `null` | 已有（#84） |
| `expectSkills` | `string[]` | 工单的 `expectSkills` 快照 | 已有（#84） |

`skill-ledger-view { botId }` 只读（`READS`），返回 `botId`、`turns`、`missed`、`since`、`min`、`rows`（最新 100 轮）、`missedRows`（最新 100 个漏触发轮）、`skills[]`（`name`、`offered`、`used`、`expected`、`missed`、`notOffered`、`samples`、`successes`、`lower`）。每行另带 `missed`、`notOffered`、`workRef`（工单编号 `#W3`，没有就是 `null`）。

## Evidence（证据）

### 任务证据（已有）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `evidenceFromEvents` 的 `ev:assistant:…`、`ev:tool-result:…`、`ev:artifact:…` | 已有（`task-evidence.js`） |
| `state` | `'reported' \| 'executed'` | `evidenceFromEvents` | 已有（`task-evidence.js`） |
| `trust` | `'reported' \| 'executed' \| 'verified'` | `evidenceFromEvents`；`completeGoal` 标 `verified` | 已有（`task-evidence.js`） |
| `kind` | `'reported' \| 'executed' \| 'verified'` | 同上 | 已有（`task-evidence.js`） |
| `source` | `'assistant' \| 'tool-result' \| 'deliverable'` | `evidenceFromEvents` | 已有（`task-evidence.js`） |
| `at` | `number \| null` | `event.time` | 已有（`task-evidence.js`） |
| `actor` | `{ botId?: string, sessionId: string }?` | 调用方传入的 `actor`；`goals.js` 的 `addEvidence` 传 `{ sessionId }`，`reconcileEvidence` 传 `{ botId, sessionId }`，`workflow-runs.js` 不传 | 已有（`task-evidence.js`） |
| `summary` | `string` | `contentText` / `file.path` | 已有（`task-evidence.js`） |
| `record` | `object` | `{ sessionId, seq, callId?, tool?, path? }` | 已有（`task-evidence.js`） |
| `command` | `object?` | `{ text, exitCode?, outputDigest? }`（`toolResultFacts`） | 已有（`task-evidence.js`） |
| `diff` | `object?` | `{ paths, digest? }`（`toolResultFacts`） | 已有（`task-evidence.js`） |
| `artifact` | `object?` | `{ path, digest }`（`evidenceFromEvents`） | 已有（`task-evidence.js`） |

### 成长证据（这次做）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | 设计说明 §2；`来源:单元编号` | 已有（`growth-evidence.js`）（#93） |
| `botId` | `string` | 设计说明 §2 | 已有（`growth-evidence.js`）（#93） |
| `at` | `string` | 设计说明 §6 的 `Evidence` 类型（ISO 8601 时间） | 已有（`growth-evidence.js`）（#93） |
| `source` | `'handoff' \| 'goal' \| 'run' \| 'blind' \| 'eval'` | 设计说明 §6 的 `Evidence` 类型；§2 的来源表还列了用户评价，§6 的类型没有 `user`，用户评价另存，不混进这个字段 | 已有：派活、群 Goal、工作流运行（`growth-evidence.js`）；盲测和出厂评测等产生者（#93） |
| `ref` | `{ type: string, id: string }` | 设计说明 §2 的 `ref` | 已有（`growth-evidence.js`）（#93） |
| `outcome` | `'done' \| 'failed' \| 'dropped' \| 'unjudged'` | 设计说明 §2 | 已有（`growth-evidence.js`）（#93） |
| `completion` | `boolean \| null` | 设计说明 §2 | 已有（`growth-evidence.js`）（#93） |
| `fit` | `object` | `{ rework, corrections, violations, overBudget, overTime, ok }`；设计说明 §2 | 已有（`growth-evidence.js`）（#93） |
| `fitItems` | `object[]` | `{ key: 'firstPass' \| 'noCorrection' \| 'inScope' \| 'inBudget', ok, ref? }`；设计说明 §2 | 已有 `firstPass` 与 `noCorrection`；`inScope`、`inBudget` 待 #81、#74（`growth-evidence.js`）（#93） |
| `blind` | `boolean` | 设计说明 §2 | 已有（`growth-evidence.js`；v1 恒为 `false`）（#93） |
| `difficulty` | `1 \| 2 \| 3` | 设计说明 §2；v1 只记录，不进公式 | 已有（`growth-evidence.js`；记录没有难度时写 1）（#93） |
| `predict` | `object?` | `{ info, success, by, at }`；设计说明 §2 | 已有形状（`growth-evidence.js` 只在单元记录带预判时写；派活还没有这个字段）（#93） |
| `model` | `string` | 设计说明 §2 | 已有（`growth-evidence.js`；宿主字段，`dex-evidence` 不返回） |

成长证据按天只追加，放 `ledger/evidence-<日期>.jsonl`（设计说明 §8）：`growth-evidence.js` 写与读，同一个 `来源:单元编号` 只写一次。任务证据在 `task.evidence[]` 里，属于工作记录，不是成长证据的替身。

## Grade（品级）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `letter` | `'F' \| 'E' \| 'D' \| 'C' \| 'B' \| 'A'` | 设计说明 §3、§6 的 `Grade` | 已有（`growth-grade.js`、`growth-dex.js`）（#93） |
| `start` | `Grade` | 设计说明 §3、§6；起点 | 已有（`growth-grade.js`；适配器声明在 `local-agents/engines.js`，没有声明是 F）（#93） |
| `cappedBy` | `'completion' \| 'fit' \| null` | 设计说明 §6；短板定级时是弱的那个维度 | 已有（`growth-grade.js`）（#93） |

`Grade` 只有这三项；`dims`、`evidence`、`windowDays` 在 DexEntry 上，和 `grade` 同层（设计说明 §6）。品级是证据推出来的状态，不是存起来给人改的字段（设计说明 §1、§3）。`next` 在 BotDetail 上。

品级只算 180 天窗口内、且 `model` 等于这个 Bot 当前模型的成长证据；`bot.modelChangedAt` 之前的旧模型证据留在账本、`dex-evidence` 还能看到，但不进 `dims` 和 `grade`。适配器声明了起点就用（Claude Code、Codex 是 B），没声明是 F。

## Bot card（专业 Bot 的卡片，这次做 #96）

只读接口 `bot-card {id}`（`POST /api/bot`）：一个专业 Bot 的近况。名字、角色、`managers`、`archived` 界面从名册读，不在这里重复。

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `tasks` | `{ key, route, stage, task, state }[]` | `botCardOf`（`ds-bot/src/features/star-map/host/routes.js`）：每个管理者当管理员的群 `goal`，加上管理者自己的 `bot.goal`；按 `createdAt`、阶段、任务排。`route` 是 Goal 标题，`stage` 是阶段标题，`task` 是任务文字，`state` 是 `task.status`（`goals.js`） | 这次做（#96） |
| `evidence` | `{ id, at, summary, role }[]` | `botCardOf`：这些任务上的 `task.evidence[]`，按 `at` 倒序。每行的 `role` 由 `evidenceRoleOf(row, task, stage)`（`ds-bot/src/shared/left-column.js`）给出，和负责人页同一条规矩：`passed`（阶段验收点名的记录，对勾）、`said`（Bot 自己的发言，标「说了」，列出但不计数）、`failed`（待复核的任务，或被退回返工的阶段上的记录，叉）、`none`（其余，不画图标）；`at` 缺失时排最后 | 这次做（#96）；`role` 改于 2026-12-06（评审 #132） |
| `skills` | `string[]` | `bot.skillShortlist` 的 `name`，按原顺序（`skill-shortlist.js`） | 这次做（#96） |
| `said` | `string \| null` | `rt.chatTail(rt.chatOf(id))?.preview`（`ds-bot/src/features/checkpoints/host/parts.js`）；尾部还没读出来时为 `null`，界面不出这一块 | 这次做（#96） |
| `grade` | `Grade \| null` | 图鉴读模型（#93）的 `growthDex.detail(id).grade`；读模型不在时是 `null`，界面不画圈 | 这次做（#93、#96） |

归档和恢复走 `set-flags { id, archived }`（`ds-bot/src/features/team/host/roster.js` 的 `setFlags`）；只有专业 Bot 能归档，主 Bot 会被拒绝，带着一群的管理者也会被拒绝（提示先换管理者）。归档的 Bot 不接新活：群聊回合不叫它，它排队中的发言作废，@ 它只留一条提示（`reason: 'archived'`），`delegate_work` 和 `note_bot` 会拒绝，Goal 阶段不把任务派给它；它也不会被设为主 Bot 或群管理者（改已有的群、新建群都不行），右键菜单和新建群聊的列表不给这两项，先恢复才行；恢复后照常被叫（2026-12-06 定，评审 #132，补于评审 #141）。卡片不带图鉴入口；「告诉{负责人}」在客户端 `tellAbout`（`ds-bot/src/client/index.js`）里打开第一个管理者的对话，并把 `About {name}:` 放进草稿。

## Dex（图鉴）

### DexEntry（卡片）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `no` | `number` | 设计说明 §6；`bot.dexNo` | 已有（`growth-dex.js`；`roster.js` 写、`store.js` 迁移）（#93） |
| `id` | `string` | `state.bots[id]`（`roster.js`） | 已有（`roster.js`） |
| `name` | `string` | `buildBot` 的 `name` | 已有（`roster.js`） |
| `title` | `string` | 设计说明 §6；称号来自名称库 | 还没接；读模型返回 `''` |
| `tier` | `'anbot' \| 'main' \| 'pro'` | 从 `state.mainBotIds` 推（设计说明 §10.1） | 已有（`growth-dex.js`）（#93） |
| `origin` | `'builtin' \| 'native' \| 'market' \| 'custom'` | 设计说明 §6 | 已有原生接入和自定义（`dex-detail.js` 的 `originOf` 读 `rt.localAgentBadge`）；内置和市场没有记录可依据，还没接 |
| `role` | `string` | `buildBot` 的 `role` | 已有（`roster.js`） |
| `status` | `'working' \| 'idle'` | 从 `botState`（`ds-bot/src/client/mark.js`）和 `activity`（`ds-bot/src/client/index.js` 的 source）推；设计说明 §6 | 已有（`growth-dex.js` 读 `activityView` / `workView`）（#93） |
| `tags` | `{ kind: 'fixed' \| 'earned' \| 'remark', text: string }[]` | 设计说明 §6；名册现在只有 `sectionId` | 已有固定分类（`category`）、备注和挣来的标签（`dex-detail.js` 的 `earnedTagsOf`：连续一次过满 3 个）（#93、#157） |
| `avatar.shape` | `string?` | `avatar.shape`（`roster.js`） | 已有（`roster.js`）；原生引擎的默认徽标 Bot 不带上默认外形（`growth-dex.js` 的 `avatarOf`），选定的外形照常 |
| `avatar.image` | `string?` | `avatar.image`（`roster.js`） | 已有（`roster.js`）；原生引擎的默认徽标不算照片，读模型不带上（`growth-dex.js` 的 `avatarOf`） |
| `avatar.persona` | `string?` | 设计说明 §7 | 已有（`dex-detail.js` 读 `rt.enginePersona`，适配器在 `local-agents/engines.js` 声明）；客户端按它画头像（`dex-parts.js` 的 `Face`，在既没有照片也没有选定的外形时） |
| `figure` | `object?` | 设计说明 §6、§7；`{ frames, sizes, layers, model, paletteSeed }` | 还没接；读模型返回 `null` |
| `grade` | `Grade` | 本文件的 Grade | 已有（`growth-dex.js`）（#93） |
| `dims` | `object[]` | `{ key: 'completion' \| 'fit', lower, upper, samples, passed }[]`；设计说明 §6 | 已有（`growth-dex.js`）（#93） |
| `evidence` | `number` | 证据条数；设计说明 §6 | 已有（`growth-dex.js`；180 天窗口内的条数）（#93） |
| `windowDays` | `number` | 默认 180 天窗口；设计说明 §3、§6 | 已有（`growth-dex.js`） |
| `form` | `{ id, kind, name }` | 设计说明 §4、§6 的 `FormRecord` | 已有基础形态（`dex-detail.js` 的 `formOf` 从名册推出）；进化的形态记录还没接 |
| `shiny` | `boolean` | 设计说明 §4、§6 | 还没接；读模型返回 `false` |
| `offers` | `Offer[]` | 设计说明 §6；非空就是可进化 | 还没接；宿主不产生邀请，读模型返回 `[]` |
| `quote` | `string?` | 设计说明 §5 | 已有（`dex-detail.js` 的 `quoteOf` 取 Bot 自己聊天里最新一条回答的第一句）；没有回答时不返回 |

### BotDetail（详情）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `remark` | `string` | 设计说明 §6；`bot.remark` | 已有（`growth-dex.js`；为空时是 `''`）（#93） |
| `lineage` | `FormRecord[]` | 设计说明 §4、§6 | 已有基础形态一条（`dex-detail.js` 的 `lineageOf`）；建它的人和它建的人由客户端读名册的 `createdBy`；进化的形态记录还没接 |
| `loadout` | `string[]` | 设计说明 §6；从 `skillShortlist`、`packs`、`capabilities` 读 | 已有（`growth-dex.js`）（#93） |
| `quotes` | `Quote[]` | 设计说明 §5 | 已有（`dex-detail.js` 的 `quoteOf`，最新一条回答按 `complete` 列一条）；内置库、用户写的和Bot待确认的名言库还没接 |
| `entry` | `string` | 设计说明 §6；图鉴词条 | 已有（`dex-detail.js` 的 `entryOf`；英文源模板，客户端按角色、品级和证据数填值并翻译） |
| `next` | `{ letter: Grade, need: Need[] }` | 设计说明 §6；离下一档还差什么 | 已有（`growth-grade.js`、`growth-dex.js`）（#93） |

`Need` 有三种：`{ kind: 'samples', dim, left }`、`{ kind: 'bound', dim, lower, line }`、`{ kind: 'closed' }`（设计说明 §6）。A 档的下一档未开放，`next` 是 `{ letter: 'A', need: [{ kind: 'closed' }] }`。

图鉴接口走 `POST /api/bot`（`channel.js` 分派，`growth-dex.js` 算）：

| 接口 | payload | 返回 |
|---|---|---|
| `dex-list` | `{ grade?: Grade, evolvable?: boolean, search?: string }` | `DexEntry[]`，按 `no` 升序 |
| `dex-detail` | `{ id: string }` | `BotDetail` |
| `dex-evidence` | `{ id: string, page?: number, pageSize?: number }` | `Evidence[]`，最新在前；`page` 从 0 起，默认每页 20、最多 100 |
| `dex-remark` | `{ id: string, text: string }` | `null`（`text` 为空即清除备注；最多 200 字） |

`dex-list`、`dex-detail`、`dex-evidence` 是读接口，在只读窗口里照常工作；`dex-remark` 是写接口，只读窗口拒绝。不是本团队的 `id` 得到 `bot/not-found`。`dex-evidence` 不返回证据记录里的宿主字段 `model`。

## Offer（进化邀请）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | 设计说明 §4、§6 的 `Offer` | 还没接 |
| `kind` | `'enhanced' \| 'variant'` | 设计说明 §4、§6 | 还没接 |
| `at` | `string` | 设计说明 §4、§6 | 还没接 |
| `branches` | `Branch[]` | 设计说明 §4、§6 | 还没接 |

`Branch`：`id`、`title`、`changes: string[]`、`name?`、`shape?`、`gatedBy?`（`{ dim: 'completion' \| 'fit', minGrade: Grade }` 或 `{ pack: string }`），全部还没接（设计说明 §4、§6）。设计说明 §4 的叙述还提过邀请的 `botId` 和 `state`；§6 的接口类型没有这两个字段，本契约按 §6 的接口类型，`botId` 归 DexEntry，`state` 还没接。宿主现在不产生邀请；客户端能列出宿主给的邀请、不能接受或拒绝（#157）。

## Module（模块声明）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `MODULES[].id`（`ds-bot/src/features/workbench/host/modules.js`） | 这次做（#97） |
| `plugin` | `string \| null` | `MODULES[].plugin`；`null` 是没有工具，不能启用 | 这次做（#97） |
| `on` | `boolean` | `state.modules[id].on`；没有记录就是 `false` | 这次做（#97） |
| `bots` | `{ id, name, avatar?, color? }[]` | `state.modules[id].bots` 里的 Bot id，用名册补全名字和头像；没有记录就是空 | 这次做（#97） |
| `line` | `{ kind: 'sites', online: number } \| { kind: 'knowledge', count: number } \| null` | 提供者从宿主已有的数据算；`null` 是现在没有话说。`sites` 来自 `siteDirectoryView`，`knowledge` 是 `dataSource.list('anbot', { type: 'knowledge' })` 的条数（`ds-bot/src/features/workbench/host/modules.js`） | 已有（#97、#160） |

模块的显示文字不在宿主：名字、一句话和「它会有」列表由客户端按 id 查 `MODULE_TEXT`（`ds-bot/src/features/workbench/client/workbench.js`），英文是源，中文和其他语言在 `i18n.js` 与 `locales/`。`line` 的句子也由客户端按 `kind` 格式化，例如 `{n} sites online` / `{n} 个站在线`、`{n} notes` / `{n} 条笔记`。原型里的 `name`、`what`、`by`、`line` 是演示数据，不是宿主字段；`page` 也不存在。模块页的「Bot 做了什么」和「设置记录」两组行（`[when, botId, text, ok]`、`[when, who, text, ok|null]`）只有原型演示数据，没有真实来源，还没接。

## Knowledge record（知识记录）

一条知识是统一数据源里 `type: 'knowledge'`、`scope: 'anbot'` 的记录（`ds-bot/src/host/data-source/library.js` 的 `put` / `get` / `list` / `search`；前端读模型见 `knowledge-list`、`knowledge-read`、`knowledge-search`，`ds-bot/src/features/workbench/host/knowledge.js`）。

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | 记录 frontmatter 的 `id`；随产品的一条由 `recordIdFor(name)` 生成，合并后不变 | 已有（#160） |
| `type` | `'knowledge' \| 'doc' \| 'term'` | 记录 frontmatter 的 `type`；知识库只读写 `knowledge` | 已有（#82） |
| `scope` | `'anbot' \| 'shared' \| 'project:<id>'` | 记录 frontmatter 的 `scope`；知识库页面只读 `anbot` | 已有（#82、#160） |
| `title` | `string` | `normalizeRecord` 的 `title`，最多 200 字 | 已有（#82） |
| `summary` | `string` | `summarize(body)` 或记录自己给的摘要，最多 200 字 | 已有（#82） |
| `createdAt` | `number` | `metaOf(record).createdAt`，Unix 毫秒 | 已有（#82） |
| `updatedAt` | `number` | `metaOf(record).updatedAt`，字段级时间戳里最新的一个，Unix 毫秒 | 已有（#82） |
| `sources` | `{ kind, ref }[]` | 记录 frontmatter 的 `sources`；知识库按第一项的 `kind` 分成 `manual` 与 `tech-doc` | 已有（#160） |
| `deleted` | `boolean` | 墓碑：`deleted: true` 时 `list` 不返回它，`list(scope, { deleted: true })` 才返回 | 已有（#82） |
| `path` | `string` | `metaOf` 加的 `path`，相对数据目录，例如 `library/scopes/anbot/knowledge/<id>-<slug>.md` | 已有（#82） |
| `contentHash` | `string` | `contentHashOf(record)`；索引和同步用它跳过没变的记录 | 已有（#82） |
| `body` | `string` | 只有 `knowledge-read` 和 `get` 返回；`knowledge-list` 与 `knowledge-search` 不返回 | 已有（#160） |
| `score` | `number?` | `knowledge-search` 每条命中带的排序分 | 已有（#160） |

`knowledge-list` 另返回 `kinds: { kind, count }[]`，计数是整个知识库的，不随 `kind` 过滤变化。

## Workflow run（工作流运行）

### 索引条目（`state.workflow.runs`）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `open` 的 `id`；`ds-bot/src/features/workflow/host/workflow-runs.js` | 已有（`workflow-runs.js`） |
| `status` | `'running' \| 'completed' \| 'cancelled' \| 'failed' \| 'interrupted'` | `open`、`settle`、`OUTCOME`（`workflow-runs.js`） | 已有（`workflow-runs.js`） |
| `by` | `'model' \| 'user'` | `open` 的 `by`；工具结果事件把用户发起的改成 `user` | 已有（`workflow-runs.js`） |
| `botId` | `string` | `open` / 工具结果事件的 `ownerOf` | 已有（`workflow-runs.js`） |
| `sessionId` | `string` | `open` / 工具结果事件 | 已有（`workflow-runs.js`） |
| `at` | `number` | `open` 的 `at` | 已有（`workflow-runs.js`） |
| `jobId` | `string?` | 工具结果事件的 `result.value.jobId` | 已有（`workflow-runs.js`） |
| `callId` | `string?` | 工具结果事件 / `callOf` | 已有（`workflow-runs.js`） |
| `definitionId` | `string?` | 工具结果事件的 `askedFor.definitionId`；`saveFromRun` | 已有（`workflow-runs.js`） |
| `definitionSource` | `'product' \| 'project' \| 'global'`? | 按名字运行时的挂载来源；`startRun` 写入 | 这次做（#71） |
| `definitionPreset` | `string?` | 随产品定义的预设；`startRun` 写入 | 这次做（#71） |
| `definitionHash` | `string?` | 启动时定义文件的 sha256 | 这次做（#71） |
| `args` | `object?` | 按名字运行时的实际输入（含默认值）；`startRun` 写入 | 这次做（#71） |
| `name` | `string?` | `describe` 的 `meta.name` | 已有（`workflow-runs.js`） |
| `description` | `string?` | `describe` 的 `meta.description` | 已有（`workflow-runs.js`） |
| `whenToUse` | `string?` | `describe` 的 `meta.whenToUse` | 已有（`workflow-runs.js`） |
| `phases` | `string[]?` | `describe` 的 `titlesOf(meta)` | 已有（`workflow-runs.js`） |
| `agents` | `number?` | `settle` 的 `record.members.size` | 已有（`workflow-runs.js`） |
| `endedAt` | `number?` | `settle` 的 `endedAt` | 已有（`workflow-runs.js`） |
| `reason` | `string?` | `settle` 的 `reason` | 已有（`workflow-runs.js`） |
| `tokens` | `number?` | `tokensOfRun` | 已有（`workflow-runs.js`） |
| `resumedFrom`、`resumedStep`、`resumedBy`、`resumedTo`、`reusedSeqs` | 同运行详情 | `workflow-journal.js` 的续跑注解；存在索引里，重启后还在 | 已有（`workflow-journal.js`，#68） |
| `dismissed` | `boolean?` | `dismiss` | 已有（`workflow-runs.js`） |

### 运行详情（`workflowRunView` / `runView`）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `description`、`whenToUse`、`definitionId`、`dismissed` | 同上 | `view`（`workflow-runs.js`） | 已有（`workflow-runs.js`） |
| `definitionSource`、`definitionPreset`、`definitionHash` | 同上 | `summaryOf` / `startRun`（`workflow-runs.js`） | 这次做（#71） |
| `script` | `string?` | `record.script`；`callOf` / `restore` | 已有（`workflow-runs.js`） |
| `args` | `object?` | `entry.args ?? record.args`；按名字运行是启动时的实际参数 | 已有（`workflow-runs.js`），按名字的输入这次做（#71） |
| `phase` | `{ index: number, total: number } \| null` | `runView` 的 `phase` | 已有（`workflow-runs.js`） |
| `phases` | `object[]` | `runView` 的 `phases` | 已有（`workflow-runs.js`） |
| `agents` | `{ started, settled, failed }` | `runView` 的 `agents` | 已有（`workflow-runs.js`） |
| `ms` | `number` | `runView` 的 `ms` | 已有（`workflow-runs.js`） |
| `log` | `{ at, text }[]` | `record.log`；DSH 的 workflow/log 事件 | 已有（`workflow-runs.js`） |
| `artifacts` | `string[]` | `record.members` 的 `paths` | 已有（`workflow-runs.js`） |
| `resumedFrom` | `string?` | 这次运行继续的那次运行；`workflow-journal.js` 的 `resume` 写入 | 已有（`workflow-journal.js`，#68） |
| `resumedStep` | `number?` | 续跑从第几个子代理接上；`reusePlan` 的 `step` | 已有（`workflow-journal.js`，#68） |
| `resumedBy` | `'model' \| 'user'?` | 谁发起的续跑；模型过确认卡的记为 `model`，界面点的记为 `user` | 已有（`workflow-journal.js`，#68） |
| `resumedTo` | `string?` | 被续跑的那次运行指向新运行，原记录保留 | 已有（`workflow-journal.js`，#68） |
| `reusedSeqs` | `number[]?` | 这次运行从日志复用的子代理序号；来自 `anbot-workflow/reuse` | 已有（`workflow-journal.js`，#68） |
| `resumable` | `{ ok: boolean, reason?: string, step?: number, reused?: number }?` | 只在完整视图里读日志：能不能续跑、从第几步、复用几个，或为什么不能（`engine-off` / `running` / `resumed` / `local-agent` / `limit` / `corrupt` / `missing` / `completed` / `script-missing` / `script-changed`） | 已有（`workflow-journal.js`，#68） |
| `questions` | `object[]?` | 运行中与结束后的问题：`questionId`、`seq?`、`label?`、`question`、`evidence`、`state`（`waiting \| answered \| timeout \| cancelled`）、`answer?` | 已有（`workflow-escalate.js`，#69） |
| `holes` | `object[]?` | 运行中与结束后的洞：`name`、`prompt`、`state`（`waiting \| filled \| cancelled`） | 已有（`workflow-escalate.js`，#69） |
| `budget` | `number?` | 运行开始时定下的预算（定义头、Bot 默认或这次运行指定）；`entry.budget`（`workflow-runs.js`） | 已有（#74） |
| `limit` | `number?` | 当前在用的上限；继续后变大；`entry.limit`（`workflow-runs.js`） | 已有（#74） |
| `used` | `number?` | 已结束子代理的实测 Token 合计；结束的运行等于 `tokens`；`budgetView`（`workflow-budget.js`） | 已有（#74） |
| `asking` | `{ used, limit }?` | 引擎到达上限后停下、等用户回答；`entry.budgetAsk`（`workflow-budget.js`） | 已有（#74） |
| `reached` | `number?` | 上限被到达过的次数；`entry.budgetReached`（`workflow-budget.js`） | 已有（#74） |

`phases[]` 的字段：`title`、`state`（`'pending' \| 'active' \| 'done' \| 'failed' \| 'interrupted'`）、`started`、`settled`、`failed`、`detail?`、`at?`、`members[]`。`members[]` 的字段：`seq`、`label`、`childId?`、`phase?`、`state`（成员结局或 `'running' \| 'interrupted'`）、`reused?`（这次运行从日志复用的成员，没有子会话、不计 token）、`at?`、`endedAt?`、`ms?`、`tokens?`、`paths?`。都来自 `runView`，已有（`workflow-runs.js`）。

## Workflow definition（工作流定义）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `readDefinition` 的 `fallbackId`；`ds-bot/src/features/workflow/host/workflow-definitions.js` | 已有（`workflow-definitions.js`） |
| `name` | `string` | `parseDefinition` 的 `meta.name` | 已有（`workflow-definitions.js`） |
| `description` | `string` | `parseDefinition` 的 `meta.description` | 已有（`workflow-definitions.js`） |
| `whenToUse` | `string?` | `parseDefinition` 的 `meta.whenToUse` | 已有（`workflow-definitions.js`） |
| `phases` | `{ title, detail?, provider?, model? }[]` | `cleanPhases` | 已有（`workflow-definitions.js`） |
| `args` | `object?` | `parseDefinition` 的 `meta.args`；只出现在老文件里，作为默认值读 | 已有（`workflow-definitions.js`） |
| `budget` | `number?` | 定义头 `meta.budget`，大于零的整数 Token；`cleanBudget` 读，保存时 `formatDefinition` 写（`workflow-definitions.js`） | 已有（#74） |
| `params` | `object?` | `parseDefinition` / `cleanParams` 的 `meta.params`；新保存的定义只写它，每个参数有 `type`、`default?`、`required?`、`description?` | 这次做（#71） |
| `hash` | `string` | `readDefinition` 的 sha256（定义文件字节，64 位十六进制）；列表、挂载与运行记录用它，界面显示前 12 位 | 这次做（#71） |
| `source` | `'product' \| 'project' \| 'global'` | `listScopedDefinitions` / `resolveDefinition`（`workflow-definitions.js`） | 这次做（#71） |
| `preset` | `string?` | 随产品的定义所在的专业预设目录名；其余来源没有 | 这次做（#71） |
| `script` | `string` | `parseDefinition` 的 `script` | 已有（`workflow-definitions.js`） |
| `updatedAt` | `number` | `readDefinition` 的 `updatedAt` | 已有（`workflow-definitions.js`） |
| `hasArgs` | `boolean` | `summaryOf` 的 `hasArgs`；有参数声明或老 `args` 时为真 | 已有（`workflow-definitions.js`） |

定义从三处读：`ds-bot/workflows/<专业预设>/`（`product`，只读）、`<Bot 工作文件夹>/.anbot/workflows/`（`project`，没有工作文件夹时是团队工作区）、`<Anbot 数据目录>/workflows/`（`global`）。同名按 随产品 → 项目 → 全局 解析，随产品的配方不能被同名文件遮蔽。

## Workflow mount（工作流挂载）

挂在 Bot 记录上的 `bot.workflowMounts[]`。一条记录是挂载时的绑定；`hash` 是那一刻的，`currentHash` 是文件现在的。

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `name` | `string` | 挂载时的定义名；`workflow_run` 按它取 | 这次做（#71） |
| `definitionId` | `string` | 定义的文件 id | 这次做（#71） |
| `source` | `'product' \| 'project' \| 'global'` | 挂载时定下的作用域 | 这次做（#71） |
| `preset` | `string?` | 随产品的定义所属的专业预设 | 这次做（#71） |
| `mode` | `'always' \| 'catalog'` | 常驻或清单，和功能包的 `always` / `catalog` 同义 | 这次做（#71） |
| `hash` | `string` | 挂载时定义文件的 sha256，64 位十六进制 | 这次做（#71） |
| `mountedAt` | `number` | 挂载时间，Unix 毫秒 | 这次做（#71） |
| `currentHash` | `string?` | 视图字段：文件现在的 sha256 | 这次做（#71） |
| `valid` | `boolean` | 视图字段：项目里和全局的按 `hash` 比对，随产品的只要文件在就有效 | 这次做（#71） |
| `invalidReason` | `'changed' \| 'missing'` | 视图字段：失效原因 | 这次做（#71） |
| `description`、`whenToUse`、`params` | 同定义 | 视图字段：有效时给出当前定义的内容，供列表和提示段使用 | 这次做（#71） |

## Workflow engine registration（工作流引擎登记）

`POST /api/bot` 的只读 `workflow-engine` 接口（`ds-bot/src/features/workflow/host/workflow-engine-registry.js`）。引擎启动时经 `anbotWorkflowEngine` 服务登记；没有 Anbot 引擎的 profile 返回 `engine: null`。界面在 #75 读这里。

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `engine` | `object \| null` | `view` 的最新存活登记 | 已有（`workflow-engine-registry.js`） |
| `engine.name` | `string` | 引擎的 `ENGINE_NAME`，`'ds-bot/workflow-engine'` | 已有 |
| `engine.version` | `string` | `ds-bot` 包版本（`workflow-engine/index.js` 的 `VERSION`） | 已有 |
| `engine.capabilities` | `{ journal, resume, escalate, holes, world, report, budget: boolean }` | 引擎行配置里实际开启的七个开关 | 已有 |
| `instances` | `number` | 当前存活的引擎实例数；一份预设一个实例 | 已有 |

## Session star map（会话星图）

会话星图读的会话记录是每轮的请求、步骤和工具调用；`traceOf` 在 `ds-bot/src/shared/star-trace.js`，`mapOf` 在同目录的 `star-model.js`（客户端的星图页和宿主的顾问共用这一份）。下面的字段是插件里的形状，状态全部是这次做（#110）。

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string \| null` | `traceOf` 的 `session` 事件；#110 | 这次做（#110） |
| `title` | `string` | DSH 的 session/title 事件 | 这次做（#110） |
| `createdAt` | `number \| null` | `session` 事件 | 这次做（#110） |
| `model` | `string` | DSH 的 model/selection、request/context 事件 | 这次做（#110） |
| `turns` | `Turn[]` | DSH 的 turn/start 到 turn/end 事件 | 这次做（#110） |
| `calls` | `number` | DSH 的 tool/call 计数 | 这次做（#110） |
| `failed` | `number` | DSH 的 tool/result 的 `isError` 计数 | 这次做（#110） |
| `unfinished` | `number` | DSH 的 turn/end 时还没有 tool/result 的调用 | 这次做（#110） |
| `replaced` | `number` | `surfaceOp !== 'append'` 的压缩替换 | 这次做（#110） |

`Turn`：`n`、`start`、`end`、`done`、`endReason`、`prompt`、`notes`、`steps`、`report`、`state`（`'open' \| 'done' \| 'stopped'`）。`prompt` / `notes` 是 `{ text, time }`。`report` 是这一轮模型最后一段话的截断（`model.js` 的 `mapOf`），`state` 由 `turn.done` 和 `endReason` 推。`Step`：`n`、`start`、`end`、`done`、`thinking`、`text`、`usage`、`contextWindow`、`calls`；`usage` 是 `{ input, output, cacheRead }`。`Call`：`callId`、`name`、`args`、`start`、`end`、`done`、`isError`、`result`、`status?`。`done` 是结束事件到达的标记：结束事件没有 `time` 时 `end` 仍是 `null`，但 `done` 为真，界面不把它当成进行中。这些都来自 DSH 会话日志和 `traceOf`，这次做（#110）。

星图和摘要另外读这些推导字段（原型 `model.js` 的 `mapOf`、`whyOf`、`outcomeOf`）：

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `steps[].gi` | `number` | `mapOf` 给每一步的全局序号 | 这次做（#110） |
| `stars[].id`、`kind`、`key`、`label`、`title`、`dir` | `string` | `mapOf` 的 `stars[]` | 这次做（#110） |
| `stars[].visits` | `object[]` | `{ star, step, call, did }` | 这次做（#110） |
| `stars[].pages` | `string[]` | 网页星记下的地址 | 这次做（#110） |
| `stars[].firstGi`、`lastGi` | `number` | 第一次和最后一次到访 | 这次做（#110） |
| `stars[].written` | `boolean` | 写过文件的星 | 这次做（#110） |
| `stars[].ok`、`failed`、`pending` | `number` | 调用结果计数 | 这次做（#110） |
| `stars[].state` | `'working' \| 'failed' \| 'mixed' \| 'done'` | 由计数推 | 这次做（#110） |
| `stars[].shape` | `'outline' \| 'solid'` | 只读的星是空心 | 这次做（#110） |
| `stars[].revisit` | `number` | `visits.length - 1` | 这次做（#110） |
| `stars[].verb`、`caption` | `string` | 第一次到访的词和「动词 + 名字」 | 这次做（#110） |
| `stars[].major` | `boolean` | 改过、失败、网页、子代理、提问 | 这次做（#110） |
| `context[]` | `{ gi, ratio, usage, window }[]` | 每一步的上下文占用 | 这次做（#110） |
| `stats` | `{ turns, steps, places, majors, filesWritten, failed, calls }` | `mapOf` 的 `stats` | 这次做（#110） |
| `why` | `{ text, said }` | `whyOf`：模型自己的话；没有就空 | 这次做（#110） |
| `outcome` | `{ tone, text }` | `outcomeOf`：这一步的结果 | 这次做（#110） |

`digest`（星图摘要）是一个 `string`：每轮一行请求，每步写「为了什么、做了什么、结果」，每轮的汇报也写进去（#110）。它由上面的会话记录生成，不另调模型；没有想法的那一步写「没说原因」（#110）。固定标签在 `DIGEST_ZH`，其余句子取自中文词表；界面语言不是中文时摘要仍是中文。这次做（#110）。

真正的读取路径是当前会话的 DSH 事件：`sessionQuery.readSession`（`ds-bot/src/features/star-map/host/star-events.js` 的 `readSessionEvents`）。每次最多 `STAR_EVENTS_PAGE`（2000）条原始事件，返回 `hasMore` 和下一次的 `cursor`；页面按序合并各页，不再要转发服务。只允许本团队的 Bot 会话、群会话和已收纳的 DSH Agent 会话。

## Chat status bar（聊天状态条）

聊天里的状态条（#161）读的是同一条运行中的会话记录，不另造字段、不另调模型：`status-model.js` 的 `turnStatusOf` 把上面的 `Turn` / `Step` / `Call` 折成每一行，`star-cluster.js` 只取每行的 `kind` 和 `state`。字段状态全部是已有（#161）。

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `state` | `'empty' \| 'running' \| 'done' \| 'stopped' \| 'failed'` | `turnStatusOf`：`turn.done` 和 `endReason` | 已有（#161） |
| `turn` | `number \| null` | DSH 的 `turn/start` | 已有（#161） |
| `partial` | `boolean` | 窗口从一轮中间开始，没有 `turn/start`；不报步数 | 已有（#161） |
| `rows[].say` | `{ key, params }` | 工具名、参数和结果；每种事实的几种说法固定取一种 | 已有（#161） |
| `rows[].kind` | `'think' \| 'look' \| 'change' \| 'check'` | `star-model.js` 的 `placeOf` 和 `teamActivityOf`，与星图同一条读法 | 已有（#161） |
| `rows[].state` | `'run' \| 'done' \| 'fail' \| 'stop'` | 步骤和调用的结束事件 | 已有（#161） |
| `rows[].outcome` | `{ key, params } \| null` | `star-model.js` 的 `outcomeOf`，加上 diff 行数和后台任务 | 已有（#161） |
| `startAt`、`endAt` | `number \| null` | 这一轮的开始事件和结束事件 | 已有（#161） |

群聊里每个正在干活的成员一行，文字来自宿主的 `roomWorkView`（`work.rooms[room.id]` 的 `tool`、`said`、`note`、`target` 和 `since`），不读成员会话的私有记录。

## Advisor（顾问）

### 配置

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `on` | `boolean` | `advisor-config.js` 的 `normalizeAdvisor`；默认关 | 已有（#111） |
| `target` | `{ kind: 'model' \| 'bot', id: string } \| null` | issue #111；默认指向上级（`managers[0]`），Anbot 和主 Bot 之上关着 | 已有（#111） |
| `triggers` | `{ plan, stage, turnEnd, failure, manual: boolean }` | issue #111；定下计划后、过一个阶段后、一轮结束前、失败或卡住、用户点 | 已有（#111） |
| `scope` | `'digest' \| 'digest-and-changes' \| 'digest-changes-tests'` | issue #111；默认只看摘要，可加改动和测试输出 | 已有（#111） |
| `delivery` | `'show' \| 'send' \| 'block'` | issue #111；只给我看 / 也交给模型 / 必须改就停 | 已有（#111） |
| `limits` | `{ perTurn, tokensPerDay }` | issue #111；每轮最多几次自动查看、每天最多花多少 token；默认 1 / 50000 | 已有（#111） |

### 意见

一条意见记进被看的会话：`plugin:anbot/advisor-opinion`（`data.kind: 'advisor-opinion'`）。最多 5 条（`ADVISOR_MAX_ITEMS`），提示词、代码和本表说的是同一个数。

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `advisor.js`；`adv:<uuid>`，每次意见一条 | 已有（#111） |
| `at` | `number` | `advisor.js`；Unix 毫秒 | 已有（#111） |
| `botId` | `string` | `advisor.js`；被看的 Bot | 已有（#111） |
| `sessionId` | `string` | `advisor.js`；记进它看的会话 | 已有（#111） |
| `turn` | `number` | `advisor.js`；被看的那一轮，没有时省略 | 已有（#111） |
| `advisor` | `{ kind, id }` | 同配置的 `target` | 已有（#111） |
| `trigger` | `'plan' \| 'stage' \| 'turnEnd' \| 'failure' \| 'manual'` | 同配置的 `triggers` | 已有（#111） |
| `detail` | `string` | 事件带来的证据，截到 2000 字 | 已有（#111） |
| `items` | `{ level: 'must' \| 'suggest' \| 'optional', reason, where? }[]` | 每次最多 5 条；`reason` 截到 240 字，`where` 截到 120 字 | 已有（#111） |
| `stopped` | `boolean` | `delivery: 'block'` 且有一条 `must` 时记下这一轮已停下；状态索引和意见记录都带（卡片读索引） | 已有（#111） |
| `unreadable` | `boolean` | 回答读不出时留一条 `optional` 说明 | 已有（#111） |
| `tokens` | `number` | 这次调用的真实用量（输入 + 读缓存 + 写缓存 + 输出） | 已有（#111） |
| `adopted` | `number[]` | `state.advisorAdoptions[opinionId]`：已采纳的零基条目；投递成功后才写，失败时保持未采纳 | 已有（#111） |

顾问是花钱的地方：默认关、有上限、默认只看星图摘要（issue #111）。顾问读的摘要由会话记录直接生成，不另调模型。它是一次宿主自己消费的模型调用，不投递、不唤醒被顾问的 Bot；专业 Bot 当顾问时也这样回答，不跟人说话。

## Intent reader（解读）

解读那次调用按固定格式返回 `{ version, kind, wants, object, constraints, missing, lead, risks }`；宿主补上 `id`、`at`、`sessionId`、`turn`、`tokens`，在 `state.intents` 里记一条、在会话里记一个 `intent` 事件。`version` 是 1。回 `kind: 'chat'` 的只记一行；回任务格式的既是一张卡，也是工单带走的 `intent`。

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | issue #113；每次解读一条；`randomUUID()`（`ds-bot/src/features/composer/host/intent.js`） | 这次做（#113） |
| `at` | `number` | `intent.js`；Unix 毫秒 | 这次做（#113） |
| `sessionId` | `string` | `intent.js`；发起派活的会话 | 这次做（#113） |
| `turn` | `number` | `intent.js`；读到它的那一轮 | 这次做（#113） |
| `kind` | `'chat' \| 'task' \| 'unreadable'` | `intent.js`；闲聊只留一行，任务出卡，读不懂也只留一行 | 这次做（#113） |
| `wants` | `string` | issue #113「我想要什么」；`intent.js`、`state.intents`、`work.intent` | 这次做（#113） |
| `object` | `string` | issue #113「对象是什么」 | 这次做（#113） |
| `constraints` | `string[]` | issue #113「有什么约束」 | 这次做（#113） |
| `missing` | `string[]` | issue #113「还缺什么」 | 这次做（#113） |
| `lead` | `{ botId: string \| null, reason: string }` | issue #113「该交给谁」；`botId` 必须是名册里的主 Bot，Anbot 自己接就填 Anbot；拿不准是 `null` 并写原因 | 这次做（#113） |
| `risks` | `string[]` | issue #113「有什么风险」 | 这次做（#113） |
| `tokens` | `number` | `intent.js`；这次调用按 provider 的 usage 记的总 token | 这次做（#113） |
| `corrected` | `boolean` | issue #113；结果给我看一眼，我能当场纠正 | 这次做（#113） |
| `corrections` | `string[]` | issue #113；当场改了什么；纠正过的以纠正后的为准 | 这次做（#113） |

英文名定为 `intent reader`，中文名「解读」，出现在发起派活的对话里、派活之前的一张卡；结果同时交给接手的负责人（ADR-021、ADR-034、词表）。解读是一次没有工具的模型调用；默认开着，每天有 token 上限，用户可以在设置里关掉（issue #113）。

`POST /api/bot` 的四个接口：

| endpoint | 入参 | 返回 |
|---|---|---|
| `intent-config`（读） | `{ botId? }` | `{ on, tokensPerDay, day, used, defaultTokensPerDay, botId?, botName?, applies? }` |
| `intent-usage`（读） | 无 | `{ on, day, used, tokensPerDay, remaining }` |
| `intent-set`（写） | `{ on?, tokensPerDay? }` | 同 `intent-config` 的全局部分 |
| `intent-correct`（写，只走用户通道） | `{ intentId, text }` | `{ intent, correction: { text, at } }` |

工单（`state.works[id]`）带上 `intent`：上面六项加 `id`、`at`、`sessionId`、`tokens`、`corrected`、`corrections`。会话里的 `plugin:anbot/intent` 记录在 `chat` 接口里变成一条 `kind: 'intent'` 的部件（闲聊和读不懂没有部件，只有记录）；纠正另记一条 `plugin:anbot/intent-correction` 记录，部件上的 `corrected`/`corrections` 从当前记录读。两条都是 DSH 的插件记录（`appendPluginRecord` 写入，带 `ignorable: true`），不能用插件自己的裸事件类型：那样写的时候收得下，下次启动整份记录读不回来（#152）。

## Plan（套餐）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `'free' \| 'basic' \| 'pro'` | `state.plan.id`；`PLAN_TIERS`、`normalizePlan`（`ds-bot/src/features/plan/host/plan.js`）；不认识的 id 退回 `free` | 这次做（#103） |
| `since` | `number` | `state.plan.since`（Unix 毫秒）；`normalizePlan`（`plan.js`）；老数据没有这条时在加载时写入 | 这次做（#103） |
| `name` | `string` | `PLAN_TIERS[].name`（`plan.js`）；英文源，界面用 `t()`；三档是 Free、Basic、Pro | 这次做（#103） |

只读接口 `plan`（`POST /api/bot`）的形状：

```json
{
  "current": { "id": "free", "since": 1796449355415 },
  "plans": [{ "id": "free", "name": "Free" }, { "id": "basic", "name": "Basic" }, { "id": "pro", "name": "Pro" }],
  "counts": { "professionalBots": 2, "scheduledTasks": 1, "workFolders": 2 }
}
```

- `counts.professionalBots`：`state.bots` 去掉 `mainBotIds` 后的条数（`planCounts`，`plan.js`）。
- `counts.scheduledTasks`：`schedulesView().tasks.length`（`ds-bot/src/features/schedules/host/schedules.js`）；服务不在时是 0。
- `counts.workFolders`：Bot 记录上的 `workDir` 与 `extraDirs` 去重后的条数（`planCounts`，`plan.js`）。

价格、计费周期和额度没有真实来源：页面在价格处写 Not connected yet（还没接），其它档的数值写 Not decided yet（还没定）；这一版没有写入路径，套餐不限制任何东西。原型里套餐的 `PLANS[].price`、`per`、`includes` 是占位，不是契约（#115、#103）。

## Scheduled task（定时任务）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `entry.id`（`ds-bot/src/features/schedules/host/schedules.js`） | 已有（`schedules.js`） |
| `sessionId` | `string` | `sessionOf(entry)` | 已有（`schedules.js`） |
| `title` | `string` | `entry.title` | 已有（`schedules.js`） |
| `prompt` | `string` | `entry.prompt` | 已有（`schedules.js`） |
| `kind` | `'at' \| 'after' \| 'every' \| 'daily' \| 'weekly' \| 'cron'` | `timingOf`（建的时候）；`requestOf` 认得 `after` 和 `at`（`ds-bot/src/features/schedules/host/schedules.js`） | 已有（`schedules.js`） |
| `status` | `string` | `entry.status`（DSH 服务） | 已有（`schedules.js`） |
| `scheduledAt` | `string` | `entry.scheduledAt` | 已有（`schedules.js`） |
| `time` | `string?` | `entry.time` | 已有（`schedules.js`） |
| `weekdays` | `number[]?` | `entry.weekdays` | 已有（`schedules.js`） |
| `everySeconds` | `number?` | `entry.everySeconds` | 已有（`schedules.js`） |
| `timeZone` | `string?` | `entry.timeZone` | 已有（`schedules.js`） |
| `expression` | `string?` | `entry.expression` | 已有（`schedules.js`） |
| `botId` | `string?` | `ownerOf` 的 `botId` | 已有（`schedules.js`） |
| `roomId` | `string?` | `ownerOf` 的 `roomId` | 已有（`schedules.js`） |
| `state` | `'scheduled' \| 'overdue' \| 'paused' \| 'finished'` | `schedulesView` 推 | 已有（`schedules.js`） |
| `workflow` | `{ name: string, args?: object }?` | `state.scheduleWorkflows[task.id].workflow`；`schedulesView` 附上 | 这次做（#72） |
| `by` | `string` | 原型里定时任务的 `SCHEDULES[].by` 是原型自己的字段 | 还没接 |

`workflow` 只在设置表单建的绑定任务上有；绑定记录另存 `botId`、`definitionId`、`source`、`preset?`、`hash`、`savedAt`。DSH 任务删了或结束，记录跟着删；带绑定的任务 Bot 不能改也不能删。

## 页面写入

界面写这些：Bot 的 `managers`、`dexNo`、`remark`、`archived`（这次做）；Goal 的进度由 Bot 的 `group_goal` 工具写，界面只发暂停、继续、终止、清除；工作流运行由 `workflow-run-cancel`、`workflow-run-dismiss`、`workflow-run-save`、`workflow-run-again`、`workflow-definition-remove` 写（`ds-bot/src/host/channel.js`）；工作流挂载由 `workflow-mount`、`workflow-unmount` 写；定时任务由 `schedules` 系列写（`schedules.js`）。界面不写证据、不写品级、不写形态（设计说明 §1、§3、§4）。
