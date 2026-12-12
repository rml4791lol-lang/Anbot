# 功能清单迁移底稿：`ds-bot/src/features/` 逐个插件化事实

日期：2026-12-12。只读分析，除本文档外未改任何代码、未动 git 状态。
仓库：`/Users/an/Desktop/Atlas/Anbot`。当前分支 `main`（HEAD `d415f5927`，`feat/274-subagents-switch` 的 #275 已合入；任务里给的 `feat/274-subagents-switch` 已不存在于此工作区）。
对照文档：`docs/plans/2026-12-06-plugin-architecture.md`（200 行）。
方法：`ds-bot/src/features/` 下 61 个文件夹逐个读 `module.json`、`host.js`、`client.js`、`host/`、`client/`；跨功能依赖用静态 import 扫描（`/tmp/analyze-features.mjs`，结果 `/tmp/features.json`）；端点用 `ds-bot/src/host/channel.js` 的 `case` 标签对照唯一处理函数名归因；工具用 `defineTool(` 扫描；开关用 `ds-bot/src/host/feature-plugins.js` 与 `ds-bot/scripts/check-module-manifests.mjs` 对照。每条结论附路径；没有核到的明确标「未核实」。

## 0. 结论摘要

| 项 | 结果 | 证据 |
|---|---|---|
| 功能文件夹 | **61 个**（文档按 77 个模块写） | `ls ds-bot/src/features` 结果 61 行 |
| 五类归位 | 控制平面 15、编排 19、工作流 1、记忆 5、技能库 5、**五类外 16** | 见第 2 节；五类外是文档 §4 没有的类 |
| 信任 | 控制面 16、能力 45（其中 4 个含控制面部分，需拆） | 见第 3 节表 1 |
| 已有清单 | **61 份 `module.json` 已存在**，文档说「代码：都还没有」不成立 | `ds-bot/scripts/check-module-manifests.mjs`；提交 `d3075fccd`（2026-12-11） |
| 清单检查 | `61 modules, 0 failed, 128 gaps in 4 kinds; cross-module imports through a public entry: 495` | 运行 `node ds-bot/scripts/check-module-manifests.mjs` 的输出 |
| 独立开关 | `module.json` 里 21 个开，40 个关；插件注册表 23 个 id | `ds-bot/src/host/feature-plugins.js` |
| 端点 | `channel.js` 233 个端点分支，只有 139 个能归到 36 个功能，约 94 个未归因 | `ds-bot/src/host/channel.js`（1,831 行） |
| 工具 | 16 个功能里 38 处 `defineTool`（含 workflow 3、computer 1）；`ds-bot/src/host/tools.js` 仍集中 29 个 | 两处文件 |
| 依赖 | 215 条跨功能静态 import；宿主侧 74 条无环、客户端侧 147 条无环，**合起来 33 个功能一个环** | `/tmp/features.json` 图计算 |
| 三个试点 | 图鉴=`growth` 的 dex 切片、负责人页=`lead`、Bot 卡片=`ownership/client.bot-card.js`（数据在 `star-map`） | 第 5 节 |
| 最先该做的 | **第 0 号试点 `skill-setup`（10 行）**，再做文档点名的三个 | `ds-bot/src/features/skill-setup/` |

三个最关键的判断：

1. **清单已经落地了一半，但落的是另一套 schema。** 现在每功能一份 `module.json`（`id/entry/switch/also/off`），文档要的是 `manifest.json`（`category/trust/needs/api/tools/settings`）。两者字段不重合，`switch` 也不是 `tools`/`settings`。迁移第一步不是「建清单」，而是「把 `module.json` 升成 v2 并让登记器读它」（见第 6 节第 0 批）。
2. **`needs` 不能直接抄现在的跨功能 import。** 静态 import 图合起来有 33 个功能的强连通分量（`files↔models`、`details↔files`、`dispatch↔exchange`、`dispatch↔team-board` 等，证据见第 3 节表 1 的 needs 列），照抄会被「无环」校验全部拒绝。`needs` 必须写服务名（`roster`、`turns`、`delivery`、`model-entry`…），并按宿主/客户端分开校验。
3. **五类装不下 16 个文件夹。** 展示/外壳/共享库/工具能力在文档 §4 表里没有位置，但文档 §3 又把「展示」列为能力类（`docs/plans/2026-12-06-plugin-architecture.md:27`）。这 16 个里只有少数该做成 manifest，多数应进核心或外壳（第 4 节）。

## 1. 口径

- **category**：照文档 §4（`docs/plans/2026-12-06-plugin-architecture.md:105-112`）。控制平面=身份/权限/审批/密钥/模型路由/台账记录；编排=回合/交付/工单/任务/群/目标/日程/触发/打扰预算；工作流=引擎/运行/定义/定时/打法；记忆=记忆/学习/统一数据源/搜索；技能库=技能/预设/配装/能力/品级与进化/图鉴/市场/插件接口。
- **五类外**：不是第六类，是本底稿对「按文档五类怎么放都不合适」的显式标记（展示、外壳、共享库、工具能力、共享资产）。按文档 `:185`「跨类按它管的事归」，表 1 在「归类说明」里给出跨类理由。
- **trust**：`control-plane` = 只写确定性代码、agent 不可改、不发起模型调用；`capability` = 允许 agent 参与改动、验证后准入，用模型须走核心入口。判断依据是「这段代码坏了会不会突破权限/密钥/审批边界」，不是文件夹大小。
- **manifest id**：按 `checker` 规则就是文件夹名（`ds-bot/scripts/check-module-manifests.mjs` 校验 `id === folder`）。需要拆的文件夹在表里写拆法。
- **needs**：表 1 只给**静态 import** 证据（`依赖功能←本功能内的导入文件`），不含 `rt.*` 运行时调用；运行时依赖写在各行「归类说明」和表 2「证据」里。因此 needs 是**下限**，不是全量。
- **settings**：只写 `ds-bot/src/features/settings/client/settings.js:52-95` 里 `NAV_GROUPS` 的页面 id；「Bot 设置卡」是 `bot-settings` 抽屉里的卡，不是导航页，另标。
- **证据列**：路径相对 `ds-bot/src/features/<功能>/`；跨功能引用写对方文件夹名。
- **未核实**：文末第 8 节列出。

## 2. 总览

| category | 个数 | 功能 |
|---|---:|---|
| control 控制平面 | 15 | account、api、approvals、bot-spec、exchange、feedback、insights、models、ownership、plan、secrets、storage、telemetry、updates、usage |
| orchestration 编排 | 19 | advisor、channels、checkpoints、composer、context、dispatch、goals、lead、local-agents、matters、my-matters、new-matter、proposals、questions、schedules、self-repair、side-chat、tasks、team |
| workflow 工作流 | 1 | workflow |
| memory 记忆 | 5 | context-compaction、memory、memory-tidy、search、workbench |
| skills 技能库 | 5 | connectors、growth、plugins-page、skill-setup、skills |
| **五类外** | 16 | avatars、bot-settings、browser、computer、deepseek-services、details、files、notify、onboarding、reply-view、settings、sidebar、star-map、team-board、ui-kit、voice |
| 合计 | **61** | |

信任分布：`control-plane` 16 个（上表 15 个 + `plugins-page`；其中 `bot-spec` 须拆出 privacy/bot-presets/草案卡，`usage` 有未声明的模型流计量钩子），`capability` 45 个。

## 3. 逐功能底稿

### 3.1 表 1：归哪类、可不可信、迁移后 id、要谁

表 1 回答「归哪类、可不可信、迁移后 id、要谁」。needs 单元格的格式是 `被依赖功能←本功能内的导入文件`，最多列 4 条，多出的写「等 N 个」。

| # | 功能（文件夹） | category | trust | manifest id | needs（宿主侧，导入点） | needs（客户端侧，导入点） | 归类说明 |
|---:|---|---|---|---|---|---|---|
| 1 | account | control | control-plane | account | models←host/account.js | onboarding←client/account-menu.js；ui-kit←client/account-menu.js | 登录态与账号；网络请求但无模型调用。 |
| 2 | api | control | control-plane | api | checkpoints←host/api/runs.js；usage←host/api/runs.js | ui-kit←client/api-page.js | 外部 API：token/scope/限速/审计；控制面。 |
| 3 | approvals | control | control-plane | approvals | feedback←host/approvals.js | — | 含读 doc 的三处例外之一 reviewApproval（模型评审）。 |
| 4 | bot-spec | control | control-plane（须拆） | privacy / bot-presets / bot-draft（拆三份） | files←host/claims.js；skills←host/privacy.js | — | 跨三类：privacy=控制面，bot-presets=技能库，草案卡=编排；须先拆分。 |
| 5 | exchange | control | control-plane | exchange | files←host/ledger.js；search←host/ledger.js | dispatch←client/exchange.js；reply-view←client/exchange.js | “台账和记录”归控制面（doc §4）；但客户端只画页面。 |
| 6 | feedback | control | control-plane | feedback | — | — | 诊断记录+发 issue；inbound 10。 |
| 7 | insights | control | control-plane | insights | feedback←host/recorder.js；tasks←host/digest.js | — | 回合台账=记录；开关开时记录照写。 |
| 8 | models | control | control-plane | models（images 可再拆） | files←host/images.js | onboarding←client/model-menu.js；secrets←client/model-menu.js；ui-kit←client/bot-models-page.js | inbound 15；含模型入口与图片流钩子（文档唯一声明的模型入口）。 |
| 9 | ownership | control | control-plane | ownership（bot-card 拆出） | — | bot-settings←client/bot-card.js；tasks←client/bot-card.js | 权限拒绝逻辑属控制面；文档试点“Bot 卡片”只是其中 185 行客户端切片。 |
| 10 | plan | control | control-plane | plan | — | — | 129 行；只读套餐记录，无写路径。 |
| 11 | secrets | control | control-plane | secrets | files←host/secrets.js | ui-kit←client/secret-card.js | 控制面；文档声明的脱敏转发例外。 |
| 12 | storage | control | control-plane | storage | — | bot-settings←client/storage-page.js | 删除/清理数据动作近控制面；459 行。 |
| 13 | telemetry | control | control-plane | telemetry | feedback←host/telemetry.js | ui-kit←client/privacy-page.js | 隐私/遥测（doc 控制面列 privacy.js，实际在 bot-spec）。 |
| 14 | updates | control | control-plane | updates | — | avatars←client/about.js；feedback←client/about.js；telemetry←client/about.js；ui-kit←client/about.js | 安装动作=控制面；729 行。 |
| 15 | usage | control | control-plane | usage | local-agents←host/usage.js | avatars←client/usage-page.js | 额度/用量台账；钩子是文档未列的模型流接触点。 |
| 16 | advisor | orchestration | capability | advisor | models←host/advisor.js；self-repair←host/advisor.js；star-map←host/advisor.js | models←client/advisor.js；side-chat←client/advisor-chat.js | 自己发起模型调用（advisor.js:207），违“能力类只走一个核心入口”的现状。 |
| 17 | channels | orchestration | capability | channels | checkpoints←host/im/index.js；files←host/im/index.js；usage←host/mobile.js | connectors←client/im-page.js；models←client/im-page.js；secrets←client/im-page.js；ui-kit←client/im-page.js | IM/手机/Remote 交付；最大模块（10046 行）。 |
| 18 | checkpoints | orchestration | capability | checkpoints | context←host/parts.js；context-compaction←host/parts.js；details←host/parts.js；files←host/worktree-hold.js；等 9 个 | — | 对话分段/交接/检查点；parts.js:2097 还有 llm/stream 钩子。 |
| 19 | composer | orchestration | capability | composer | — | goals←client/composer.js；team←client/new-chat.js | 意图识别自己开模型流，文档未列。 |
| 20 | context | orchestration | capability | context | files←host/resume.js | — | 恢复飞行中的回合/消息；宿主侧核心，无客户端。 |
| 21 | dispatch | orchestration | capability | dispatch | channels←host/handoffs.js；exchange←host/delivery.js；tasks←host/handoffs.js；team-board←host/delivery.js | ui-kit←client/handoff-card.js | 开关 on；与 exchange/team-board 互为 host↔client 循环。 |
| 22 | goals | orchestration | capability | goals | dispatch←host/goals.js；tasks←host/goals.js | — | 群目标/目标控制。 |
| 23 | lead | orchestration | capability | lead | goals←host/lead-goal.js | avatars←client/lead-page.js；star-map←client/lead-page.js；tasks←client/lead-page.js | 文档试点“负责人页”；宿主过滤主 Bot 可调工具，属编排。 |
| 24 | local-agents | orchestration | capability | local-agents | — | bot-spec←client/agent-cards.js；models←client/agent-cards.js；notify←client/context-menu.js；reply-view←client/context-menu.js；等 5 个 | DSH 本地 Agent 路由；有 shared.js（唯一带共享模块的功能之一）。 |
| 25 | matters | orchestration | capability | matters | — | new-matter←client/matters.js | 开关 on；new-matter 是其子面板。 |
| 26 | my-matters | orchestration | capability | n/a（并入 matters） | — | matters←client/right-matters.js | 173 行纯面板；有独立开关但依赖 matters，建议并入。 |
| 27 | new-matter | orchestration | capability | n/a（并入 matters） | — | — | 108 行表单；matters 的 also 已声明它。 |
| 28 | proposals | orchestration | capability | proposals | bot-spec←host/proposals.js；skills←host/proposals.js | — | 模型起草 Bot 草案（doc “建 Bot 草案卡”归编排）。 |
| 29 | questions | orchestration | capability | questions | — | reply-view←client/question-draft.js；ui-kit←client/questions.js | 纯客户端回合交互；可并入 reply-view。 |
| 30 | schedules | orchestration | capability | schedules | — | workflow←client/schedules.js | 文档把 schedules.js 同时列编排与工作流，归类有重合。 |
| 31 | self-repair | orchestration | capability | self-repair | — | — | 看门狗（doc：归编排）；529 行，适合试点。 |
| 32 | side-chat | orchestration | capability | side-chat | files←host/btw.js；models←host/btw.js | reply-view←client/btw.js | 旁路模型调用（文档未列）。 |
| 33 | tasks | orchestration | capability | tasks | files←host/bot-tasks.js | reply-view←client/bot-tasks.js；ui-kit←client/bot-tasks.js | inbound 15；工单/任务/项目记录；与 team、dispatch 共管派活。 |
| 34 | team | orchestration | capability（名册含控制面） | team（roster 拆到 core） | avatars←host/roster.js；bot-spec←host/groups.js；exchange←host/groups.js；files←host/roster.js；等 8 个 | approvals←client/group-settings.js；avatars←client/create-bot.js；bot-settings←client/create-bot.js；bot-spec←client/create-bot.js；等 10 个 | 名册=core 底座却放在功能里；开关 on；依赖环中心。 |
| 35 | workflow | workflow | capability | workflow | files←host/workflow-definitions.js；tasks←host/bot-workflow.js | avatars←client/workflow-run.js；team-board←client/workflow-panel.js | 引擎包 src/workflow-engine/ 已有独立包入口 ds-bot/workflow-engine.js。 |
| 36 | context-compaction | memory | capability | context-compaction | context←host/compaction.js；models←host/compaction.js | — | 开关已存在（anbot:context-compaction），适合试点；跨记忆/编排。 |
| 37 | memory | memory | capability | memory | context←host/memory.js；files←host/memory.js；memory-tidy←host/memory.js；models←host/memory.js | — | 开关 on；also 声明 anbot:memory-auto（该开关无独立文件夹）。 |
| 38 | memory-tidy | memory | capability | memory-tidy | files←host/learning.js；skills←host/learning.js | side-chat←client/learning-card.js | 后台整理+学习；开关 on。 |
| 39 | search | memory | capability | search | — | reply-view←client/palette.js | 统一搜索（doc 记忆列 chat-index.js）。 |
| 40 | workbench | memory | capability | workbench | — | files←client/workbench.js；memory←client/workbench.js；ui-kit←client/sites-page.js | 知识库归记忆（doc）；也含展示页与站点目录。 |
| 41 | connectors | skills | capability | connectors | feedback←host/connectors/index.js；skills←host/connectors/index.js；tasks←host/project-integrations.js | secrets←client/connectors.js；ui-kit←client/connector-marks.js | 外部能力（MCP 网关）；适合按“能力=技能库”归。 |
| 42 | growth | skills | capability | dex（拆：dex + growth） | tasks←host/growth-evidence.js | — | 文档试点“图鉴”实为 growth 文件夹内的 dex 部分。 |
| 43 | plugins-page | skills | control-plane | plugins-page | — | ui-kit←client/plugins-page.js | 插件接口（doc 技能库列“插件接口”）；安装动作需控制面权限。 |
| 44 | skill-setup | skills | capability | skill-setup | — | — | `host.js` 3 行、整文件夹 10 行，最小模块；可作“搬家不改逻辑”的第一个试搬对象。 |
| 45 | skills | skills | capability | skills | growth←host/skill-ledger.js；secrets←host/capabilities.js；tasks←host/skill-ledger.js；workbench←host/overview-skills.js | — | 技能库主模块；MAIN_ONLY_TOOLS 由 builtin-packs 的 team-admin 定义。 |
| 46 | avatars | 五类外 | capability | avatars | files←host/avatar-library.js | — | 共享资产库+校验库，多模块 inbound=8；不建议独立 manifest。 |
| 47 | bot-settings | 五类外 | capability | n/a（聚合器） | — | advisor←client/bot-settings.js；approvals←client/bot-settings.js；avatars←client/bot-settings.js；bot-spec←client/bot-settings.js；等 14 个 | 聚合器，不该有独立 manifest；其卡片应随各功能走。 |
| 48 | browser | 五类外 | capability（含控制面部分） | browser | models←host/browser/session-model.js | details←client/browser-pane.js；side-chat←client/browser-pane.js；tasks←client/browser-pane.js；ui-kit←client/browser-pane.js；等 5 个 | 工具能力+页面；含模型调用与 web 搜索守卫。 |
| 49 | computer | 五类外 | capability（含控制面部分） | computer | feedback←host/computer/index.js | avatars←client/computer.js；ui-kit←client/computer.js | 工具能力+安全层级（lease）；层级判定近控制面。 |
| 50 | deepseek-services | 五类外 | capability | deepseek-services | — | — | 直连 OCR/TTS/ASR/搜索服务，不走 DSH 路由，不属五类。 |
| 51 | details | 五类外 | capability | details | — | advisor←client/details-drawer.js；approvals←client/bot-runtime.js；bot-settings←client/bot-contract-editor.js；computer←client/details-drawer.js；等 16 个 | 依赖 16 个功能的展示层，不宜先搬。 |
| 52 | files | 五类外 | capability（含控制面部分） | files | details←host/bot-project-workspace.js | models←client/folder-menu.js | inbound 18；trusted-folders 是权限边界，拆出后归控制面。 |
| 53 | notify | 五类外 | capability | notify | — | ui-kit←client/notifications.js | 纯客户端外壳；有独立开关。 |
| 54 | onboarding | 五类外 | capability | onboarding | — | feedback←client/entrance.js | 纯外壳/引导。 |
| 55 | reply-view | 五类外 | capability | reply-view | — | feedback←client/chat-flow.js；models←client/turn-error.js；star-map←client/status-bar.js；ui-kit←client/sources.js | inbound 13；共享渲染层，不是独立功能。 |
| 56 | settings | 五类外 | capability | n/a（外壳） | — | api←client/settings.js；bot-settings←client/settings.js；bot-spec←client/settings.js；browser←client/settings.js；等 24 个 | 最大聚合器；manifest 化的“settings nav 生成”正卡在这里。 |
| 57 | sidebar | 五类外 | capability | n/a（外壳） | — | account←client/sidebar.js；avatars←client/sidebar.js；feedback←client/sidebar.js；lead←client/sidebar.js；等 10 个 | 外壳装配点。 |
| 58 | star-map | 五类外 | capability | star-map | tasks←host/routes.js | — | 会话可视化 + `botCardOf` 数据装配（Bot 卡片宿主侧）；需拆。 |
| 59 | team-board | 五类外 | capability | team-board | tasks←host/team-activity.js | dispatch←client/activity-row.js；reply-view←client/activity-row.js；ui-kit←client/activity-row.js；workbench←client/team-overview.js | 看板 feed+展示；4081 行；与 dispatch 循环。 |
| 60 | ui-kit | 五类外 | capability | n/a（共享库） | — | — | inbound 25，最高；纯共享库，不应有 manifest。 |
| 61 | voice | 五类外 | capability | voice | — | composer←client/voice.js；ui-kit←client/voice.js | 纯客户端输入能力。 |

### 3.2 表 2：清单里 host / client / api / tools / settings 各声明什么

表 2 回答「清单里 host/client/api/tools/settings 各声明什么、证据在哪」。

| # | 功能 | host 声明 | client 声明 | api（端点，候选） | tools（defineTool） | settings（导航页） | 证据（相对 `ds-bot/src/features/<id>/`） |
|---:|---|---|---|---|---|---|---|
| 1 | account | host.js（1 导出：ACCOUNT_UNSET） | client.js（账户菜单/登录） | account-status、account-send-code、account-sign-in、account-login、account-register、account-register-code、account-prepare、account-sign-out（8） | — | — | host/account.js；client.account-menu.js |
| 2 | api | host.js（公开面空，仅安装） | client.js（API 页） | api-set、api-token-update、api-audit、api-token-* | — | api | host/api/auth.js；host/api/routes.js；host/api/mcp.js；client.api-page.js |
| 3 | approvals | host.js（公开面空，仅安装） | client.js（审批卡/权限选择） | approval-answer | — | —（Bot 设置卡） | host/approval-review.js:124；host/permissions.js；host/shell-approval.js |
| 4 | bot-spec | host.js（11 导出：privacy、bot-presets、claims、bot-contract、bot-spec） | client.js（草案卡/保留私有） | bot-spec、bot-spec-save、preset-update、private-release、bot-contract-save | — | bots | host/privacy.js；host/bot-presets.js；host/claims.js；client.kept-private.js |
| 5 | exchange | host.js（6 导出：mergeBacklog/plainRelay/parseBook 等） | client.js（对话账本页） | exchange、exchange-text | — | — | host/ledger.js；host/backlog.js；host/room-reports.js |
| 6 | feedback | host.js（6 导出） | client.js（诊断/反馈页） | diagnostics、diagnostics-log、diagnostics-clear | prepare_anbot_issue | feedback | host/diagnostics.js；host/issue-report.js；client.feedback.js |
| 7 | insights | host.js（5 导出） | client.js（自省页） | insight-summary、insight-expand、insight-raw | — | — | host/recorder.js；host/digest.js；host/read.js；README.md |
| 8 | models | host.js（2 导出：assembleLlmStream 等） | client.js（提供商/Bot 模型页） | models、efforts、providers、provider-*（6）、chatgpt-*（4）、create-bot、update-bot、retry-with-model（12+） | — | models、bot-models | host/models.js:90；host/images.js:132、:280；host/providers.js |
| 9 | ownership | host.js（3 导出：PROFESSIONAL_*_REFUSAL、deliverToUserRefusal） | client.js（Bot 卡片） | bot-card（bot-task-send 归 tasks） | — | — | host/professional-bot.js；client.bot-card.js |
| 10 | plan | host.js（plan.js：normalizePlan） | client.js（Plans 页） | plan | — | — | host/plan.js；client.plan-panel.js |
| 11 | secrets | host.js（2 导出） | client.js（密钥卡） | state、secret-decrypt、secret-set、secret-cancel、secret-delete、secret-unlock、secret-store | list_secrets、request_secret | secrets | host/secrets.js:881（llm/stream 钩子）；host/secrets-crypto.js |
| 12 | storage | host.js（install） | client.js（存储页） | （未发现独立端点） | — | storage | host/storage-page.js；host/storage/prefs.js（src/host/storage/prefs.js） |
| 13 | telemetry | host.js（公开面空，仅安装） | client.js（隐私页） | — | — | about（法律与隐私段） | host/telemetry.js；client.privacy-page.js |
| 14 | updates | host.js（公开面空，仅安装） | client.js（关于/DSH 更新） | update-check、update-install、dsh-update-install、repo-stars | — | about | host/update.js；host/dsh-update.js；client.about.js |
| 15 | usage | host.js（usage/storage-provider） | client.js（用量页） | usage、usage-summary | — | usage | host/usage.js:722（llm/stream 计量钩子）；client.usage-page.js |
| 16 | advisor | host.js（配置/评审/采纳） | client.js（顾问聊天页） | advisor-config、advisor-set、advisor-review、advisor-adopt | advisor_adopt | — | host/advisor.js；host/advisor-config.js；client.advisor-chat.js |
| 17 | channels | host.js（2 导出：normalizeImOrigin/sameImOrigin） | client.js（IM/手机页） | im-add、im-remove、im-unpair、im-retry、im-login-wait、phone-set、phone-pair-cancel、lead-acceptance、memory-edit（9） | — | im、phone | host/im/；host/phone.js；host/remote.js；host/mobile.js；client.phone-page.js |
| 18 | checkpoints | host.js（5 导出：handoffReply/questionReply/viewCardText/viewReply/createWorktreeHold） | client.js（变更卡/可关面板） | earlier、chat、changes-check、bot-worktree-checkpoint-*（8）、agent-chat、bot-task-read（11） | — | — | host/parts.js；host/changes.js；host/worktree-hold.js；host/bot-checkpoint.js |
| 19 | composer | host.js（公开面空，仅安装） | client.js（输入框/@菜单/排队） | intent-config、intent-usage、intent-set、intent-correct | — | — | host/intent.js:281-282（ctx.llm.stream）；host/steer.js；client.composer.js |
| 20 | context | host.js（12 导出：classifyInternalNoOpTurns、RESUME_DELAY_MS 等） | client.js（空） | resume | — | — | host/resume.js；host/steward.js；host/no-op-turns.js |
| 21 | dispatch | host.js（2 导出：INBOX_READ_MAX、NAME_MAX） | client.js（派活卡/暂停卡/状态） | exchange、exchange-text、file-text、run-stats、abandon-work、browser-stop | —（team 工具在 tools.js 中央；delegate_work 等按前缀隐藏） | — | host/delivery.js；host/handoffs.js；host/inbox.js；host/requests.js |
| 22 | goals | host.js（11 导出） | client.js（目标卡） | stop-member-work、stop-room-work、goal-draft、goal-control | group_goal | — | host/goals.js；client.goal.js |
| 23 | lead | host.js（lead-acceptance/lead-execution/lead-goal） | client.js（负责人页） | lead-acceptance | lead_goal | — | host/lead-execution.js:57（llm/stream 钩子）；client.lead-page.js；client.lead-line.js |
| 24 | local-agents | host.js（agent-commands/agents） | client.js（本地 Agent 页/终端） | add-agent、agent-session、agent-adopt、agent-archive、agent-rename、remove-agent、local-agent-configure（7） | approve_agent_action | local-agents | host/agents.js；host/agent-commands.js；host/local-agents/；shared.js |
| 25 | matters | host.js（matters-view） | client.js（事项页） | matters、matter-options、matter-complete、matter-create | — | — | host/matters-view.js；client.matters.js；module.json（also: anbot:new-matter） |
| 26 | my-matters | 无 host.js | client.js（右侧事项面板） | — | — | — | client.right-matters.js；module.json（switch anbot:my-matters） |
| 27 | new-matter | 无 host.js | client.js（+ 按钮/表单） | —（表单；matter-create 端点由 matters 实现，host/matters-view.js:290） | — | — | client.new-matter-form.js；module.json（switch anbot:new-matter） |
| 28 | proposals | host.js（proposals.js） | client.js（草案卡） | proposal-agree、proposal-drop | propose_bot、revise_bot_proposal | — | host/proposals.js；client.proposal-card.js |
| 29 | questions | 无 host.js | client.js（提问卡/草稿） | answer-question、dismiss-question、dismiss-view（case 内联，未完全归因） | — | — | client.questions.js；client.question-draft.js；client.answer-question-link.js |
| 30 | schedules | host.js（schedules.js） | client.js（定时任务页） | schedules、schedule-create、schedule-delete、schedule-pause | —（schedule_create/edit 是 DSH 全局工具，非本功能 defineTool） | schedules | host/schedules.js；client.schedules.js；module.json（switch anbot:schedules） |
| 31 | self-repair | host.js（3 导出：fitSideRequest/routeIsHeld/sideRequestOverflow） | client.js（空） | — | — | — | host/self-repair.js；module.json（switch anbot:self-repair） |
| 32 | side-chat | host.js（3 导出） | client.js（侧聊/顺便问） | btw-delete、side-new、side-ask、side-cancel、side-close | — | — | host/btw.js:260；host/side.js；client.side-chat.js |
| 33 | tasks | host.js（26 导出） | client.js（任务板/blog） | task-detail、task-note、task-cancel、bot-task-send、bot-task-read、bot-move-to-background、bot-stop-task、team-overview-insights、diagnostics-clear | task_start、task_send、task_stop、task_list、task_read、group_task、record_project_change（7） | — | host/tasks.js；host/bot-tasks.js；host/task-ledger.js；host/project-records.js |
| 34 | team | host.js（2 导出：stripOwnName、API_ACTOR） | client.js（建 Bot/群设置） | state、create-bot、update-bot、delete-bot、set-main、duplicate-bot、create-room、update-room、delete-room、room-*（22） | group_relay、list_professional_bots、read_group_chat、read_own_chat（+ tools.js 中央的建 Bot/群工具，主 Bot 专属） | bots、groups | host/roster.js；host/groups.js；host/library.js；client.create-bot.js |
| 35 | workflow | host.js（3 导出：cleanBudget、WORKFLOW_LIST_TOOL、WORKFLOW_RUN_TOOL） | client.js（工作流面板/运行） | bot-workflow、bot-workflow-start、bot-workflow-cancel、workflow-*（12）、workflow-engine | workflow_resume、workflow_answer、workflow_fill_hole（ENGINE_TOOLS，constants.js） | —（Bot 设置卡） | host/workflow-runs.js；host/bot-workflow.js；host/workflow-definitions.js；src/workflow-engine/ |
| 36 | context-compaction | host.js（2 导出：COMPACTION_FEATURE_ID、installCompaction） | client.js（空；client/notice.js 未导出） | —（无端点；压缩在钩子里触发） | — | — | host/compaction.js:411、:520；README.md |
| 37 | memory | host.js（48 导出，最大公开面） | client.js（记忆库/面板） | memory-library、memory-restore；memory-view/ask/pin/layer/move/forget/history/tidy-undo（经 rt.memoryEndpoint，host/memory.js:2829） | bot_remember、bot_recall、bot_forget | capabilities（+Bot 设置卡） | host/memory.js:2840；host/memory-library.js；host/memory-auto.js；README.md |
| 38 | memory-tidy | host.js（learning/memory-review/memory-tidy） | client.js（学习卡） | task-detail、learning-answer、send | — | —（Bot 设置卡） | host/memory-tidy.js；host/learning.js；host/memory-review.js |
| 39 | search | host.js（2 导出：searchGroupBook/searchTextFor） | client.js（群搜索/命令面板） | group-search | — | — | host/chat-index.js；host/group-search.js；host/search-text.js |
| 40 | workbench | host.js（MODULES 导出） | client.js（工作台/知识/站点） | knowledge-list、knowledge-read、knowledge-search、modules、team-overview-insights、sites、site-save、site-archive、site-group-save、site-group-delete、site-check | read_knowledge | — | host/knowledge.js；host/modules.js；host/site-directory.js；client.knowledge.js |
| 41 | connectors | host.js（公开面空，仅安装） | client.js（连接器页） | connector-connect、connector-remove、mail-*、mail-sign-in-code | list_connectors、request_connector、mail_read、mail_search、mail_send、mail_draft、mail_update（7） | connectors | host/connectors/index.js；host/connectors/gateway.js；client.connectors-page.js |
| 42 | growth | host.js（dex-list/detail/evidence + grade） | client.js（图鉴页） | dex-list、dex-detail、dex-evidence、dex-remark、update-bot | — | — | host/growth-dex.js；host/dex-detail.js；host/growth-grade.js；client.dex-view.js |
| 43 | plugins-page | 无 host.js | client.js（插件页） | plugins-list、plugins-catalog-refresh、plugins-versions、plugins-detail | — | plugins | client.plugins-page.js；client.anbot-builtin.js |
| 44 | skill-setup | host.js（1 导出） | client.js（空） | — | — | —（Bot 设置卡） | host/skill-setup.js；module.json（switch anbot:skill-setup） |
| 45 | skills | host.js（10 导出：capabilities、builtin-packs、skill-*） | client.js（技能显示/台账） | run-stats、browser-give-back、skill-ledger、skill-ledger-view、diagnostics-clear | —（技能/配装注册，不是 defineTool） | capabilities（+Bot 设置卡） | host/skills/；host/capabilities.js；host/skill-ledger.js；host/builtin-packs.js:2-5 |
| 46 | avatars | host.js（4 导出：AvatarValidationError/cleanAvatarImage/mimeOf/readAvatar） | client.js（头像库/角色） | avatar-library、avatar-import、avatar-delete、avatar | — | appearance | host/avatar.js；host/avatar-library.js；client.characters.js |
| 47 | bot-settings | 无 host.js | client.js（Bot 设置抽屉，14 个功能卡） | — | — | —（聚合器，卡片随各功能） | client.bot-settings.js；client.capability-settings.js；module.json（also: anbot:skills） |
| 48 | browser | host.js（公开面空，仅安装） | client.js（浏览器面板/设置） | browser-frame、browser-wait、browser-result、browser-takeover、browser-give-back、browser-stop（6） | read_browser；browser_*（由 DSH 浏览器插件提供） | browser | host/browser.js；host/browser/mount.js:250；host/browser/session-model.js:183（assembleLlmStream） |
| 49 | computer | host.js（公开面空，仅安装） | client.js（电脑使用页/画面） | computer-system-status、computer-shot（其余未归因） | computer_handoff（host/computer/index.js:24、:1091） | computer | host/computer/index.js；host/computer/catalog.js；host/computer/leases.js |
| 50 | deepseek-services | host.js（公开面空，仅安装） | client.js（服务设置） | deepseek-services、deepseek-synthesize | read_document | deepseek-services | host/deepseek-services.js；client.services-settings.js |
| 51 | details | host.js（bot-context-view/bot-runtime-view/bot-worktree） | client.js（详情抽屉/合同编辑） | bot-worktree、bot-runtime | — | — | host/bot-runtime-view.js；host/bot-worktree.js；client.details-drawer.js |
| 52 | files | host.js（8 导出：claim/releaseBotProjectWorkspace、replaceFile 等） | client.js（文件页/工作区） | folders、folder-pick、folder-list、team-workspace（其余未归因） | — | — | host/files.js；host/folders.js；host/trusted-folders.js；host/extra-folders.js |
| 53 | notify | 无 host.js | client.js（通知监听） | hello、notices（未核实） | — | — | client.notifications.js；module.json（switch anbot:notify） |
| 54 | onboarding | 无 host.js | client.js（入场/问候） | — | — | — | client.entrance.js；client.opening.js；client.greeting.js |
| 55 | reply-view | host.js（thinking.js） | client.js（12 个渲染文件） | thinking、exchange-text、update-room | — | — | host/thinking.js；client.status-bar.js；client.layered-reply.js；client.chat-flow.js |
| 56 | settings | 无 host.js | client.js（设置外壳+导航表） | set-prefs、modules | — | 全部（外壳） | client.settings.js:52-95（NAV_GROUPS）；client.settings-shell.js；client.settings-palette.js |
| 57 | sidebar | 无 host.js | client.js（侧栏） | — | — | — | client.sidebar.js；client.connection-feedback.js |
| 58 | star-map | host.js（2 导出：readSessionEvents/readStarSummary） | client.js（星图页） | session-events、bot-routes、bot-card | read_star_map | — | host/star-events.js；host/summary.js；host/routes.js；client.star-map.js |
| 59 | team-board | host.js（6 导出） | client.js（看板/活动） | team-activity | update_team_board | — | host/team-board-feed.js；host/team-activity.js；client.team-board.js |
| 60 | ui-kit | 无 host.js | client.js（卡片/徽章/控件） | — | — | — | client.widgets.js；client.cards.js；client.panel-parts.js |
| 61 | voice | 无 host.js | client.js（语音输入/TTS） | — | — | — | client.voice.js；client.speech.js |

几点读表提醒：

- 表 2 的 `host 声明` 里「公开面空」= `host.js` 只有 `export {}`（8 个：api、approvals、browser、computer、connectors、deepseek-services、telemetry、updates）。这些功能实际在 `host/` 下有别名安装入口（如 `connectors/host/connectors/index.js`），迁移时要决定谁是真正的 manifest `host` 入口。
- 「client.js（空）」= 该功能只有宿主侧（context、self-repair、skill-setup 三个），但 `checker` 仍要求 `client.js` 文件存在，所以留了空壳。
- 11 个功能没有 `host.js`（voice、questions、my-matters、new-matter、notify、onboarding、plugins-page、settings、sidebar、ui-kit、bot-settings），其中多数是外壳/子面板（第 4 节）。
- `api` 列是 `channel.js` 里能按唯一处理函数名归因的端点；标「未归因」的说明 `case` 直接写内联逻辑，迁移时得先把它们抽成命名处理函数，否则 manifest 的 `api` 生成不了分派表。

## 4. 哪些文件夹不适合独立 manifest

### 4.1 不该有独立清单（外壳、共享库、子面板、资产）

| 文件夹 | 为什么不适合 | 证据 | 建议归宿 |
|---|---|---|---|
| `ui-kit` | 纯共享客户端库（卡片/徽章/控件/CSS），无宿主行为；被 25 个功能 import，是全仓 inbound 最高 | `ds-bot/src/features/ui-kit/client.widgets.js`、`client.cards.js`；`module.json` 无 switch | 进核心客户端层（文档 §2 的 `src/core/` 或客户端 ui 基座），不做 manifest |
| `settings` | 设置外壳 + 硬编码导航；manifest 要生成的正是这块 | `ds-bot/src/features/settings/client/settings.js:52-95`（`NAV_GROUPS`） | 留外壳；导航改由各功能 manifest 的 `settings` 生成 |
| `bot-settings` | Bot 设置抽屉聚合 14 个功能的卡，本身无业务 | `ds-bot/src/features/bot-settings/client.bot-settings.js`；表 1 needs 14 个 | 留外壳；卡片随各功能搬 |
| `sidebar` | 侧栏装配点，import 10 个功能 | `ds-bot/src/features/sidebar/client.sidebar.js` | 外壳 |
| `notify` | 纯客户端通知监听，无 host、无工具 | `ds-bot/src/features/notify/client.notifications.js`；`module.json` `switch: anbot:notify` | 并入 `reply-view` 或外壳 |
| `onboarding` | 入场/问候，无宿主 | `ds-bot/src/features/onboarding/client.entrance.js`、`client.opening.js`、`client.greeting.js` | 外壳 |
| `voice` | 纯客户端语音输入，无 host | `ds-bot/src/features/voice/client.voice.js`、`client.speech.js` | 输入能力，挂 `composer` |
| `questions` | 纯客户端提问卡，无 host | `ds-bot/src/features/questions/client.questions.js` | 并入 `reply-view` |
| `my-matters` | 173 行右侧面板，依赖 `matters` | `ds-bot/src/features/my-matters/client.right-matters.js` | 并入 `matters` |
| `new-matter` | 108 行表单，`matters` 的 `also` 已声明它 | `ds-bot/src/features/new-matter/client.new-matter-form.js`；`ds-bot/src/features/matters/module.json` | 并入 `matters` |
| `avatars` | 共享资产库 + 校验函数，inbound 8 | `ds-bot/src/features/avatars/host/avatar.js`（`readAvatar` 等 4 导出） | 资产服务（核心或 `storage`） |
| `reply-view` | 共享渲染层（12 个 `client.*.js` 渲染文件，inbound 13），不是独立功能 | `ds-bot/src/features/reply-view/client.status-bar.js`、`client.layered-reply.js`、`client.chat-flow.js` | 客户端核心渲染层 |

### 4.2 先拆、再建独立清单

| 文件夹 | 现在混了什么 | 证据 | 拆法 |
|---|---|---|---|
| `bot-spec` | 三件事：`privacy.js`（控制面）、`bot-presets.js`（技能库）、Bot 草案卡/保留私有（编排） | `ds-bot/src/features/bot-spec/host/privacy.js`、`host/bot-presets.js`、`client.bot-draft.js`；`module.json` 无 switch | 拆 `privacy`、`bot-presets`、`bot-draft` 三个 id；`privacy` 进控制面 |
| `growth` | 图鉴（dex）与品级/成长证据（grade/evidence）两件事；`growth-evidence` 被 `star-map` 经 `rt.growthEvidence` 消费 | `ds-bot/src/features/growth/host/growth-dex.js`（import `growth-grade.js`、`dex-detail.js`）、`host/growth-evidence.js`（import `tasks/host.js`）；`ds-bot/src/features/star-map/host/routes.js:113` | 试点只拆 dex（含 grade 读模型）；`growth-evidence` 留给技能台账或独立模块 |
| `files` | 文件能力 + 信任目录（权限边界）；与 `details`、`models` 双向 import | `ds-bot/src/features/files/host/trusted-folders.js`、`host/bot-project-workspace.js`；表 1 needs 双向 | `files` 保能力；`trusted-folders` 进控制面（或与 approvals 合并） |
| `ownership` | 权限拒绝逻辑（控制面，41 行）+ Bot 卡片（客户端 185 行） | `ds-bot/src/features/ownership/host/professional-bot.js`、`client.bot-card.js` | 卡片拆为独立客户端功能；拒绝逻辑留控制面 |
| `team` | 名册 `roster.js`（文档说名册属核心底座）+ 群/建 Bot（编排） | `ds-bot/src/features/team/host/roster.js`、`host/groups.js`、`host/library.js` | `roster` 进 `src/core/`；`groups`/`library` 留编排 |
| `star-map` | 会话可视化（展示）+ `botCardOf` 数据装配（Bot 卡片的宿主侧） | `ds-bot/src/features/star-map/host/routes.js:169`（`botCardOf`）、`host/star-events.js` | `botCardOf` 跟 Bot 卡片试点走；可视化留展示层 |
| `memory` | 一个文件夹两个开关：`anbot:memory` 与 `anbot:memory-auto` | `ds-bot/src/features/memory/module.json`（`also: anbot:memory-auto`）、`host/memory-auto.js:41`（`AUTO_FEATURE_ID`） | manifest 的 `switch` 需支持数组，或 `memory-auto` 独立成模块 |
| `approvals` | 审批（控制面）+ 审批前模型评审（文档明确划在控制面外） | `ds-bot/src/features/approvals/host/approvals.js:256` 调 `reviewApproval`（定义在 `host/approval-review.js:124`） | `review-approval` 单独 id，manifest 里以 needs 声明 |

## 5. 三个试点

文档 §10 点名「图鉴、负责人页、Bot 卡片」。按代码现状这三个都不是文件夹，对应关系与可行性如下。

| 试点 | 实际落在哪 | 现状证据 | 选它的理由 | 前置 | 风险/验收 |
|---|---|---|---|---|---|
| **第 0 号：`skill-setup`** | 整个文件夹 | `ds-bot/src/features/skill-setup/`（`host.js` 3 行，整文件夹 10 行）；`module.json` `switch: anbot:skill-setup`；无跨功能依赖 | 最小、开关已在、逻辑为零，只验证「搬文件夹 + manifest v2 + 登记器读清单」这条路，不改行为 | 无 | 验收：`npm test`、`build-client --check`、`lint` 全绿，开关前后行为一致 |
| **① 图鉴：`growth` 的 dex 切片** | `growth` 文件夹的 `host/growth-dex.js`、`host/dex-detail.js`、`host/growth-grade.js` + `client.dex-view.js`、`client/dex-view.js` | 端点 `dex-list`/`dex-detail`/`dex-evidence`/`dex-remark`（`ds-bot/src/host/channel.js:674-685`，都走 `rt.growthDex`）；`client.dex-view.js` 340 行；dex 三个文件只依赖本地 `growth-grade.js`/`dex-detail.js`（`host/growth-dex.js:6-7`），跨功能依赖在 `growth-evidence.js`（试点不搬它） | 文档点名；4 个端点 + 一个页面，正好验证 `api` 生成与客户端槽位；无 switch，顺带验证「新功能自带清单」 | 先拆 `growth-evidence`；确认 `star-map` 的 `rt.growthEvidence` 仍可用 | dex 依赖 `growth-grade`，grade 又读窗口常量；拆错会把 grade 变孤儿。验收：4 个端点响应字节级一致 |
| **② 负责人页：`lead`** | 整个文件夹 | `ds-bot/src/features/lead/`（1,173 行）；端点 `lead-acceptance`；工具 `lead_goal`；`client.lead-page.js` 575 行；依赖 `avatars/goals/star-map/tasks` | 文档点名；同时覆盖「页面 + 工具 + 端点」三种声明；有 `llm/stream` 钩子（`host/lead-execution.js:57`），能验证能力类模型路径与守卫测试不误伤 | `lead-acceptance.js` 在 `ds-bot/index.js` 的 `MODULES` 里单独安装，搬家时要换安装方式 | 工具 `lead_goal` 的层级过滤（`leadMayCall`）不能丢；验收：主 Bot/普通 Bot 各跑一次工具可见性 |
| **③ Bot 卡片：`ownership/client.bot-card.js`** | `ownership` 的 185 行客户端切片；数据在 `star-map/host/routes.js:169` | `ds-bot/src/client/index.js:32` 引入 `BOT_CARD_CSS, BotCard`，`:1134` 调 `bot-card` 端点；`channel.js:695` 走 `rt.botCardOf` | 文档点名；纯客户端功能，能验证「manifest 只有 client」与「needs 声明运行时服务」 | 先决定 `botCardOf` 是随卡片搬还是留在 `star-map`（建议留，manifest 写 `needs:["star-map"]`） | `ownership` 剩下的拒绝逻辑是控制面，不能搬；验收：卡片与今天像素一致（截图对照） |

实施顺序建议 **第 0 号 →①→②→③**：先用 10 行的 `skill-setup` 打通机制，再按「客户端页面 → 宿主+工具 → 纯客户端切片」递进。三个正式试点各自验一类声明，任何一步失败只回滚一个文件夹。

## 6. 按风险的迁移顺序

文档 §10 给的顺序是「展示 → 工作流 → 记忆 → 编排 → 控制平面」（`docs/plans/2026-12-06-plugin-architecture.md:171`）。按代码现状细化成 7 批；每批一条可执行的验收线。**只搬位置、不改逻辑**（文档 `:171`）。

| 批次 | 内容 | 为什么这批 | 前置/阻断 | 验收 |
|---|---|---|---|---|
| 0 机制先行 | 把 `module.json` 升为 v2（补 `category/trust/needs/api/tools/settings`，或新增 `manifest.json` 并保留 `module.json` 为入口）；登记器按 `needs` 排序；`needs` 校验（存在、无环、按宿主/客户端分侧）；控制面守卫测试；设置导航由清单生成 | 文档 §10 第 1 步；不搬功能 | 需先解决 128 个 gap 与 `also` 脏数据（第 7 节 #10/#11）；`feature-plugins.js` 与 61 个 `module.json` 的开关 id 要统一 | 校验器输出 `0 failed, 0 gaps`；`npm test` 新增清单测试全绿；`NAV_GROUPS` 删除后设置页等价 |
| 1 试点 | `skill-setup` → `growth`(dex) → `lead` → `ownership`(bot card) | 小、独立、能验全三类声明 | 第 0 批 | 第 5 节各条 |
| 2 展示/外壳 | 先把外壳与共享库**搬进核心**（不是搬成 manifest）：`ui-kit`、`settings`、`bot-settings`、`sidebar`、`notify`、`onboarding`、`voice`、`questions`、`avatars`、`reply-view`；`details`、`star-map`、`team-board` 只有在拆掉数据依赖后才搬 | 文档说展示风险最低，但这批里多数根本不是功能（第 4.1 节）；先降 inbound | 第 0 批的清单生成要能接管设置页/侧栏槽位 | 客户端 `src/client/index.js` 行数下降；构建产物 `client.js` 与今天行为一致 |
| 3 工作流 | `workflow`（含 `ds-bot/src/workflow-engine/` 已独立成包：`ds-bot/workflow-engine.js`） | 引擎已有包边界，最接近插件 | `workflow` 依赖 `avatars/files/tasks/team-board`（表 1），这四者未搬前只能声明 needs | 引擎 7 个开关（`journal/resume/escalate/holes/world/report/budget`）逐一生效；`workflow-*` 端点一致 |
| 4 记忆 | `search` → `context-compaction` → `memory-tidy` → `workbench` → `memory` | 记忆内部依赖较清楚；`context-compaction`、`memory` 已有开关 | `memory` 公开面 48 个导出（最大），且被 `workbench`、`context-compaction` 依赖；`context-compaction` 在 `host/compaction.js:411,520` 直接调模型入口 | `memory-library` 全端点一致；`bot_remember/recall/forget` 三个工具在开关前后可见性一致 |
| 5 编排 | `matters`（含 `my-matters`/`new-matter`）→ `advisor` → `proposals` → `side-chat` → `goals` → `composer` → `self-repair` → `context` → `checkpoints` → `tasks` → `dispatch` → `team` → `channels` | 编排是依赖环中心；`team`/`dispatch`/`tasks` 抬高到本批末尾，`channels` 最大（10,046 行）最后 | `roster` 先拆进核心（第 4.2 节）；`dispatch↔exchange`、`dispatch↔team-board`、`details↔files` 要先按服务名解环 | 群/派活/工单各跑一条冒烟（`dev/bench.sh smoke`）；工具分层（主 Bot/普通 Bot/群）逐条对照 |
| 6 控制平面 | `telemetry` → `plan` → `storage` → `insights` → `feedback` → `updates` → `account` → `api` → `plugins-page` → `secrets` → `models` → `approvals` → `exchange` → `usage` → `bot-spec`(拆后 `privacy`) | 信任边界，最后动；`models`/`usage` 还依赖「核心模型入口 + 额度」先存在 | 文档 §5「能力类只走核心一个入口」目前不成立（第 7 节 #6），必须先做核心入口，否则 `models`/`usage` 搬家没有落点 | 守卫测试扫 `features/control/` 零违规；审批/密钥/模型路由各跑一条真实链路 |

批次内的共同规则：

- **一个功能一个 PR**，只搬位置（文档 `:171`）；搬家 PR 不顺手改逻辑。
- 依赖未搬时，manifest 的 `needs` 指**核心服务名**，不指文件夹名（否则校验器会看到环，且顺序算不出来）。
- 每个搬家 PR 的验收 = `npm test` + `node scripts/build-client.mjs --check` + `npm run lint`；动 `index.js`/`src/host/` 的加 `cd ds-bot && dev/bench.sh smoke`；动 `src/host/browser/` 的加 `npm run test:browser`（`AGENTS.md`）。
- 客户端搬家用一个功能验证一次「`src/client/index.js` 少一行」，否则 §9 的撞车问题没被真正验证（文档 `:183-193` 明说这是未决问题）。

## 7. 文档与代码现状不一致（15 条）

| # | 位置（文档行） | 文档说法 | 代码现状（证据） | 影响/建议 |
|---:|---|---|---|---|
| 1 | `:7` | 「代码：都还没有」 | 61 份 `module.json` 与 `ds-bot/scripts/check-module-manifests.mjs` 已在提交 `d3075fccd`（2026-12-11）落地；23 个开关在 `ds-bot/src/host/feature-plugins.js` | 文档该改成「清单 v1 已有，缺 v2 字段」；否则后来人以为从零开始 |
| 2 | §2 目录树（`manifest.json` 在 `:62`） | `features/{control,orchestration,...}/<功能>/{manifest.json, host/index.js, client/index.js, locales/, test/}` | 实际是扁平 `features/<id>/{module.json, host.js, client.js, host/, client/}`；`locales/`、`test/` 不存在 | 迁移要先定：按类分目录会一次性改 61 个 import；建议先扁平 + `category` 字段，目录搬家后置 |
| 3 | `:62`、`:92` | `manifest.json` + 每功能 `locales/` 构建时合并 | 现状是 `module.json`；文案在 `ds-bot/src/client/i18n.js`（英文/中文内联）与 `ds-bot/src/client/locales/{de,es,fr,ja,ko,zh-tw}.js`，没有 `en.js`，也没有按功能拆 | `locales` 字段先声明「无」，别声称已合并 |
| 4 | `:13`、`:99` | `MODULES` 77 项 | `ds-bot/index.js` 是 **103** 项；其中 91 条从功能内部文件 import（例：`index.js:5` `features/feedback/host/diagnostics.js`） | 数字更新；登记器接管前先实现「按 needs 排序」替代注释里的手写顺序 |
| 5 | `:15` | 工具分组/隐藏名单在 `tools.js`、`constants.js`（`HIDDEN_TOOL_GROUPS` 等） | `HIDDEN_TOOL_GROUPS` 已不存在；现在是 `HIDDEN_TOOLS`、`DELEGATION_TOOLS`、`MAIN_ONLY_TOOLS`、`TASK_HIDDEN_GLOBAL_TOOLS`、`SUBAGENTS_FEATURE`（`ds-bot/src/host/tools.js:50` 等）；38 处 `defineTool` 已搬进 16 个功能 | 工具的 `tools` 声明要以「功能 defineTool」为准，中央名单只剩分层规则 |
| 6 | §5（`:144-146`） | 能力类用模型「只走核心的一个入口（额度和便宜模型都在那里管）」 | 功能直接 import `features/models/host.js`（7 处 `assembleLlmStream` 调用），甚至有 `ctx.llm.stream` 直连：`ds-bot/src/features/composer/host/intent.js:281-282`；没有额度/便宜模型闸门 | 先建核心 `model-entry`（额度、便宜模型、审计），再搬 `models`/`usage`；文档需写明现状 |
| 7 | §5（`:135`） | 「有四处会碰模型调用」，守卫只允许 3 个例外 | 实际除文档声明的 `approvals` 评审外，还有 11 个功能里有模型调用或流钩子：7 处 `assembleLlmStream`（advisor、memory、side-chat、checkpoints、models/images、browser、context-compaction）+ 6 处 `llm/stream`（secrets、checkpoints、usage、models/images、lead、composer）；其中 `usage`（控制面）的钩子在 `ds-bot/src/features/usage/host/usage.js:722`，不在 3 个例外里 | 守卫测试现在写了会直接红；要么补例外清单，要么先把 `usage` 的计量钩子挪进核心模型入口 |
| 8 | `:27`、`:105-112` | 能力类含「展示」，但五类表没有展示类 | 16 个功能归不进五类（第 2 节），其中 12 个是外壳/共享库/子面板（第 4.1 节） | 负责人需要定：加第六类「展示/外壳」，或明确这些不进 `features/` |
| 9 | `:167-169` | 试点是「图鉴、负责人页、Bot 卡片」 | 三个都不是文件夹：图鉴在 `growth`，负责人页是 `lead`，Bot 卡片是 `ownership/client.bot-card.js` 185 行切片（数据在 `star-map/host/routes.js:169`） | 见第 5 节的映射与拆法 |
| 10 | `:92`、`:99` | 设置导航从清单生成 | `ds-bot/src/features/settings/client/settings.js:52-95` 的 `NAV_GROUPS` 硬编码 24 个页面/11 个分组 | 第 0 批必须改这里，否则 `settings` 声明没有消费者 |
| 11 | `:80-90` | `needs` 检查存在与环 | 静态 import 图合起来 33 个功能一个大环（`files↔models`、`details↔files`、`dispatch↔exchange`、`dispatch↔team-board` 等）；现有 `module.json` 的 `also` 只做文本匹配，10 条里有 6 条不是开关（`browser-endpoint`×2、`chatgpt`×2 是 IPC 消息类型；`settings-tour-v1` 是 localStorage 键） | `needs` 按侧拆 + 服务名归一；`also` 的语义要在 v2 里写清（是「同文件夹的其它开关」还是「依赖」） |
| 12 | `:99`（开关） | 清单登记时带开关 | `module.json` 21 个开、`feature-plugins.js` 23 个 id；`anbot:subagents`（在 `ds-bot/src/host/tools.js:2813-2815` 实现）与 `anbot:memory-auto` 没有独立文件夹；`memory` 一个文件夹两个开关 | v2 的 `switch` 改数组，或允许多个清单指向同一文件夹 |
| 13 | `:180` | 「不把全部 77 个模块一次搬完」 | 实际是 61 个文件夹 / 103 个 `MODULES` 条目 / 21-23 个开关，三个数不是一回事 | 文档和底稿都应统一用「61 个文件夹」口径，`MODULES` 是安装条目不是模块数 |
| 14 | `:183-193`（§9） | 客户端撞车「要先做练习才知道」 | 现状仍是生成 `ds-bot/client.js`，`src/client/index.js` 2,056 行手工登记（`:1344` 设置外壳、`:1726` 负责人页、`:1748` Bot 卡片、`:1787` 图鉴） | 第 1 批试点就该做这个练习：一个功能真的把槽位从 `index.js` 删掉 |
| 15 | `:89-98`、`:249`（行号） | `models.js:89-98`、`approvals.js:249` | `assembleLlmStream` 在 `ds-bot/src/features/models/host/models.js:90`；`reviewApproval` 调用在 `ds-bot/src/features/approvals/host/approvals.js:256` | 小漂移，引用处更新即可 |

另有一条**文档没写、但迁移会撞上**的事实：`channel.js` 233 个端点里约 94 个没有独立处理函数（`case` 里直接写逻辑）。manifest 的 `api` 要让分派表生成，这些 `case` 必须先抽成命名函数，否则「清单生成分派表」只能覆盖 139 个。

## 8. 未核实清单

以下条目在本底稿里标了「未核实」或没给全量证据，动手前需再核：

1. `channel.js` 里约 94 个未归因端点各属于哪个功能（`computer-*` 其余、`files` 其余、`questions` 的 dismiss、`storage`、`team-board` 其余、`workbench` 的 `site-*` 等）；表 2 的 api 列只是下限。
2. `rt.*` 运行时依赖没有做全量静态图（只做了 import 图）；表 1 的 needs 会漏掉「只经 `rt.foo` 调用」的关系（例如 `team` 对 `skills` 的 `capabilityChanged`）。
3. 每个 `host.js` 的导出只核了数量与代表名（如 `memory` 48 个导出、`tasks` 26 个），未逐个确认；表 2 的「N 导出」来自扫描脚本。
4. `browser`/`computer` 的工具由 DSH provider 提供，除 `read_browser`（`ds-bot/src/features/browser/host/browser.js:272`）外未逐一核实工具名。
5. 三个 host-only 功能（`context`、`self-repair`、`skill-setup`）的客户端槽位是否真的完全不注册，未逐处核。
6. `locales` 键与功能的对应关系没有拆（`i18n.js` 是一个大字典）。
7. 工期、每批的实际风险时长未评估；第 6 节只给顺序与验收。

## 9. 附录：现状数字（2026-12-12，`main` @ `d415f5927`）

| 指标 | 数值 | 来源 |
|---|---:|---|
| 功能文件夹 | 61 | `ds-bot/src/features/` |
| 功能文件数 | 738 | `find ds-bot/src/features -type f` |
| `module.json` | 61（开关 21 开 / 40 关；`also` 10 条） | 逐份读取 |
| 插件开关 id | 23 | `ds-bot/src/host/feature-plugins.js` |
| `MODULES` 安装条目 | 103（91 条 import 功能内部文件） | `ds-bot/index.js` |
| `channel.js` | 1,831 行 / 233 端点 / 139 归因 | `ds-bot/src/host/channel.js` |
| `src/client/index.js` | 2,056 行 | 文件 |
| 中央工具 | 约 29 个 | `ds-bot/src/host/tools.js` |
| 功能内工具 | 38 处 / 16 个功能 | 各功能 `host*` 的 `defineTool(` |
| 跨功能 import | 215 条 / 合图 33 功能 SCC | `/tmp/features.json` |
| 清单检查 | 128 gaps（4 类）/ 495 条经公开入口的跨功能 import | `ds-bot/scripts/check-module-manifests.mjs` 输出 |
| 公共入口空的 `host.js` | 8 | 见第 3 节 |
| 无 `host.js` | 11 | 见第 3 节 |
| 只有宿主（空 `client.js`） | 3 | context、self-repair、skill-setup |
