# Anbot 词表

一个概念只用一个名字；新概念先补词表再写代码。数据契约、ADR 和产品文字里用同一个名字；设计说明里叫法不同的旧说法，写在定义后的「也写作（also seen as）」。

「负责人」在产品界面、数据契约和词表里只指第二层的主 Bot，人叫 owner；设计说明和 `docs/agents/working-rules.md` 这类过程文字里，「负责人」也用来指 owner 本人，按上下文读，新的产品文字不这样用。

本表是产品词表，不是代码符号表：`在哪里` 给代码标识符、数据位置或设计说明的节；字段的完整形状在 [docs/design/data-contract.md](docs/design/data-contract.md)。

表里「原型 `docs/design/desktop-prototype/…`」指 2026-12-04 负责人确认的那份可点原型；它连同截图在 2026-12-10 从仓库清掉（`805c3e7ce`），这些路径只留在 Git 历史里。

| English name | 中文名 | 一句定义 | 在哪里（代码标识符、数据位置、设计说明的节） |
|---|---|---|---|
| Anbot | Anbot | 人唯一的入口；名册里的第一个主 Bot | `state.mainBotIds[0]`（`ds-bot/src/host/store.js`）；`docs/plans/2026-12-03-evolution-and-grades.md` §10.1；原型 `docs/design/desktop-prototype/src/data.js` 的 `bot-anbot` |
| overview | 全景 | 每个 Bot 按需加载的只读技能说明：Anbot 是什么、三层的边界、团队与装备、进行中的工作、记忆、没接的与新鲜度；正文静态，快照在加载时现查 | `OVERVIEW_SKILL`、`overviewProvider`（`ds-bot/src/features/skills/host/overview-skills.js`）；`ds-bot/src/features/skills/host/skills/anbot-overview/SKILL.md`；#185 |
| lead | 负责人 | 第二层的主 Bot，管一条行业线；Anbot 是 `mainBotIds[0]`，负责人是 `mainBotIds[1..]`。主 Bot（Main Bot）是 Anbot 和负责人的总称，不是 lead 的同义词 | `state.mainBotIds[1..]`（`ds-bot/src/host/store.js`）；设计说明 §10.1 |
| lead acceptance | 负责人验收 | 负责人六步各留下的一条凭据，以及六项齐了才成立的总结论；没有单独的开关，全部从记录推 | `leadAcceptanceOf(botId)`（`ds-bot/src/features/lead/host/lead-acceptance.js`）；`lead-acceptance` 接口；名册字段 `leadAccepted`；设计说明 §10.1；#112 |
| Main Bot | 主 Bot | Anbot 和负责人的总称；`isMainOf` 对两者都为真 | `state.mainBotIds`（`ds-bot/src/host/store.js`）；`isMainOf`（`ds-bot/src/features/reply-view/client/sources.js`）；设计说明 §10.1 |
| professional Bot | 专业 Bot | 不在主 Bot 列表里的 Bot；干活，不直接和用户对话 | `state.bots` 去掉 `mainBotIds`（`ds-bot/src/features/team/host/roster.js`）；设计说明 §1、§10.1 |
| professional Bot library | 专业 Bot 库 | 包自带的条目加上用户自己条目；建 Bot 和按需建时从这里挑，建过的都留在库里 | `ds-bot/presets/<id>.json`、`state.library`（用户条目）；`libraryView`、`list_professional_bots`（`ds-bot/src/features/team/host/library.js`）；设计说明 `2026-12-07-builtin-bot-library.md` |
| Anbot direct | Anbot 直属 | `managers` 里只有 Anbot 的专业 Bot；只收调研和思维型，最多 3 个 | 设计说明 §10.1、§10.2；`managers` 这次做（#94）。也写作（also seen as） 直属 |
| unassigned | 待分配 | 旧数据里还没有 `managers` 的专业 Bot；先列在 Anbot 直属下，用户点一次才写归属 | 设计说明 §10.1；这次做（#94） |
| managers | 管理者 | 专业 Bot 记录上的主 Bot id 列表；第一个是所属负责人，其余是可以一起管它的负责人 | 设计说明 §10.1；字段 `managers` 这次做（#94） |
| route | 路径 | 一条 Goal；路线星图上的一行 | `room.goal` / `bot.goal`（`ds-bot/src/features/goals/host/goals.js`、`ds-bot/src/features/star-map/host/routes.js`）；`routesOf(leadId)`（`ds-bot/src/features/star-map/host/routes.js`）；`routeOf`、`stageStateOf`（`ds-bot/src/shared/left-column.js`）；设计说明 §10.3。也写作（also seen as） 路线 |
| stage | 阶段 | 路径上的一段；路线星图的一颗星；负责人页表格的一行 | `goal.stages[]`（`goals.js` 的 `buildStage`）；`stageStateOf`、`routeOf`（`ds-bot/src/shared/left-column.js`）；设计说明 §10.3 |
| task | 任务 | 路径上一个阶段里派给一个 Bot 的一步；一张工单可以拆成几个任务 | `goal.stages[].tasks[]`（`ds-bot/src/features/goals/host/goals.js`）；设计说明 §10.3；已有 |
| step | 步骤 | 会话星图里模型的一步；从 DSH 的 step/start 到 step/end 事件 | DSH 会话事件；`traceOf`（`ds-bot/src/shared/star-trace.js`）；#110。注意：负责人页的界面文字把一行阶段也叫「步骤」，词表里那一行仍是 stage |
| evidence | 证据 | 宿主写下的可核对条目，用于验收、品级和界面下钻 | 任务证据：`task-evidence.js` 的 `evidenceFromEvents`、`task.evidence[]`；成长证据：设计说明 §2、`ledger/evidence-<日期>.jsonl`、`growth-evidence.js`（#87、#93）。也写作（also seen as） 任务证据、成长证据 |
| grade | 品级 | F 到 A 的字母等级，由真实证据算，不能手改 | 设计说明 §3、§6 的 `Grade`；`growth-grade.js` 的 `replayGrade` / `evaluateGrade`，`growth-dex.js` 读入并返回（#87、#93）。也写作（also seen as） 进化值（地图层的旧说法） |
| form | 形态 | 一次进化后的样子；`base`、`enhanced`、`variant`、`shiny` 之一 | 设计说明 §4 的 `FormRecord`；现在只从名册推出基础形态这一条（`formOf`、`lineageOf`，`ds-bot/src/features/growth/host/dex-detail.js`，#157），进化的形态记录还没有宿主 |
| evolution | 进化 | 用户从 2–3 个分支里选一个，或者不进化；不能回头；分强化和变种 | 设计说明 §4；还没接（邀请和记录都还没有宿主） |
| quote | 名言 | 每个 Bot 按场合说的一句；有内置库、用户写的和 Bot 待确认的 | 设计说明 §5 的 `Quote`；`quoteOf`（`ds-bot/src/features/growth/host/dex-detail.js`）取 Bot 自己聊天里最新一条回答的第一句，列为 `event: complete` 的一条；内置库、用户写的、Bot 待确认的名言库还没有存储（#157） |
| spark | 闪光 | 一种形态，不是第三种进化；规则写在设计说明里，还没实现，界面只给意象 | 设计说明 §4；还没接 |
| dex | 图鉴 | 看进化程度、整体改善点和经验积累的整页；本身是读模型 | 设计说明 §6；`growth-dex.js`（读模型与四个接口）、`dex-view.js`（页面）、`dex-specimen.js`（详情列）（#93、#157） |
| dex detail | 图鉴详情 | 图鉴右栏里一个 Bot 的完整档案，从上往下读：身份、品级和证据、标签、配装、形态、家谱、名言、词条、进化；没有来源的区块写「还没有」 | `dex-detail` 接口；`dex-specimen.js`（`ds-bot/src/client/`）；`dex-detail.js`（`ds-bot/src/host/`）；#157。原型是图鉴原型页的详情栏（320px 单栏） |
| title | 称号 | 名字下的一句，来自名称库；Bot 记录上现在没有，图鉴留空 | `DexEntry.title`；设计说明 §4「称号、名字、标记」、§6；还没接来源（#157 核对） |
| origin | 来源 | 一个 Bot 从哪来：内置、原生接入、市场安装、自定义。现在只能分出原生接入（适配器登记的）和自定义，其余两种没有记录可依据 | `originOf`（`ds-bot/src/features/growth/host/dex-detail.js`）；`rt.localAgentBadge`；`DexEntry.origin`；设计说明 §6；#157 |
| persona | 人格头像 | 原生接入的 Bot 用的模型人格头像，名字由适配器声明；宿主已给出，客户端还不能按它画 | `persona`（`ds-bot/src/features/local-agents/host/local-agents/engines.js`）、`rt.enginePersona`（`local-agents/index.js`）；`DexEntry.avatar.persona`；设计说明 §7；#157（界面还没接） |
| figure | 形象 | 每个形态一份资产清单生成的分层形象；现在没有清单，图鉴写「还没有」 | `DexEntry.figure`；设计说明 §6、§7；还没接 |
| loadout | 配装 | 一个 Bot 带的技能、能力包和能力的名字，平铺成一列 | `loadout`（`ds-bot/src/features/growth/host/growth-dex.js`，读 `skillShortlist`、`packs`、`capabilities`）；`BotDetail.loadout`；设计说明 §6；#93 |
| lineage | 家谱 | 一个 Bot 的形态来路：谁建的它、从哪个形态来、它建了谁。现在只有基础形态一条，建它的人和它建的人从名册的 `createdBy` 读 | `lineageOf`（`ds-bot/src/features/growth/host/dex-detail.js`）；`BotDetail.lineage`；`createdBy`（`roster.js`、`create_bot`）；设计说明 §4、§6；#157。也写作（also seen as） 谱系（设计说明）、血缘 |
| fixed tag | 固定标签 | 专业 Bot 的固定分类：调研、思维型或行业型，来自预设的 `category` | `categoryOf`（`ds-bot/src/shared/left-column.js`）；`tagsOf`（`ds-bot/src/features/growth/host/dex-detail.js`）；`CATEGORY`（`ds-bot/src/features/growth/client/dex-parts.js`）；设计说明 §6、§10.2；#93，界面用词 #157 |
| earned tag | 挣来的标签 | 由规则从证据生成的标签。现在只有一条：最近的单元连续一次过满 3 个，写作「一次过 ×N」；有一次不是一次过就断 | `earnedTagsOf`、`FIRST_PASS_MIN`（`ds-bot/src/features/growth/host/dex-detail.js`）；设计说明 §6；#157 |
| short board | 短板 | 完成度和适配里较弱的一维；品级不能高过它的档加一。品级是被它压住的时候，详情在品级旁写明 | `cappedBy`（`ds-bot/src/features/growth/host/growth-grade.js`）；`DexEntry.grade.cappedBy`；设计说明 §3；#93，原因跟随证据 #157 |
| entry | 图鉴词条 | 详情里介绍这个 Bot 的一段文字；按角色、品级和证据数从记录推出，作者写的词条还没有 | `entryOf`（`ds-bot/src/features/growth/host/dex-detail.js`）；`BotDetail.entry`；`dex-specimen.js` 的 `Entry`；设计说明 §6；#157 |
| workbench | 工作台 | 左栏的一个固定入口；模块卡片墙和模块页的壳 | 设计说明 §11.2；#97；原型 `docs/design/desktop-prototype/src/workbench.js`；这次做（#97） |
| module | 模块 | 工作台里一张卡背后的完整可视化工具；不向左栏加入口 | 设计说明 §11.1；原型 `docs/design/desktop-prototype/src/data.js` 的 `MODULES`；这次做（#97） |
| publishing desk | 发布台 | 第一个模块样板：多平台排期、账号和数据 | 设计说明 §11.3–§11.4；原型 `MODULES` 里 id 为 `desk` 的项；这次做卡片和壳（#97），工具还没接 |
| workflow run | 工作流运行 | 一次 `workflow` 调用起的后台运行；记录在 `state.workflow.runs` | `ds-bot/src/features/workflow/host/workflow-runs.js`；`docs/plans/2026-12-01-workflow-runs.md` §3–§4 |
| workflow definition | 工作流定义 | 存下来的 `.wf.js`：头部是元数据（含 `params`），正文是脚本；三处作用域随产品、项目、全局 | `ds-bot/src/features/workflow/host/workflow-definitions.js`；`ds-bot/workflows/<专业预设>/<id>.wf.js`（随产品）、`<Bot 工作文件夹>/.anbot/workflows/<id>.wf.js`（项目）、`<Anbot 数据目录>/workflows/<id>.wf.js`（全局）；设计说明 §6、§8 |
| workflow mount | 工作流挂载 | Bot 记录上的一条：哪个定义、来源、名称、常驻或清单、挂载时的内容哈希；项目里或全局的文件变了就失效，随产品的按包版本绑定 | Bot 的 `workflowMounts`（`ds-bot/src/features/workflow/host/workflow-runs.js`）；`docs/design/data-contract.md` 的 Workflow mount；设计说明 §6 |
| workflow source | 工作流来源 | 定义所在的作用域之一：`product`（随产品的配方，只读）、`project`（Bot 工作文件夹或团队工作区）、`global`（Anbot 数据目录）；同名按 随产品 → 项目 → 全局 取；界面写作 Product / Project / Global（随产品 / 项目里 / 全局的） | `ds-bot/src/features/workflow/host/workflow-definitions.js` 的 `definitionScopes`；设计说明 §6 |
| journal | 执行日志 | 引擎的只追加执行日志，用于续跑和复用成员；每条记录带 sha256 并链着前一条 | `docs/plans/2026-12-02-workflow-plugins.md` §3；`<Anbot 数据目录>/workflow-journal/<运行 id>.jsonl`；`ds-bot/src/workflow-engine/journal.js`（#68） |
| resume | 续跑 | 从一个运行的日志里最后完成的边界起一个新的运行；已完成的子代理直接复用，不重做 | `resumedFrom` / `resumedStep` / `reusedSeqs`（`ds-bot/src/features/workflow/host/workflow-journal.js`）；`workflow_resume` 工具；界面「Resume / 续跑」（#68） |
| escalate | 提问 | 运行中的子代理向跑这个工作流的 Bot 提问，等它回答；只停这一个子代理的这一次任务 | `escalate` 工具（`ds-bot/src/workflow-engine/index.js`）；`workflow_answer`（`ds-bot/src/features/workflow/host/workflow-escalate.js`）；设计说明 §4（#69） |
| hole | 洞（补写） | 脚本里留的空，运行停在那里等 Bot 补写代码；只能停在被用户确认过的字面量调用处 | `hole()` 全局与 `literalHoles`（`ds-bot/src/workflow-engine/holes.js`）；`workflow_fill_hole`（`ds-bot/src/features/workflow/host/workflow-escalate.js`）；设计说明 §4（#69） |
| workflow engine | 工作流引擎 | 实现 DSH `workflowEngine` 接口的一个插件；Anbot 的引擎是 `ds-bot` 包的第二入口，与基础引擎逐项对等后再加能力 | `ds-bot/workflow-engine.js`、`ds-bot/src/workflow-engine/`；设计说明 `2026-12-02-workflow-plugins.md` §1–§2；登记接口 `workflow-engine`（`ds-bot/src/features/workflow/host/workflow-engine-registry.js`） |
| capability switch | 能力开关 | 引擎行配置里的七个布尔键，全队一级、下次启动生效；能力随它的切片上线时默认开启；journal、resume、escalate、holes、budget 已有行为，world、report 只有位置 | `ENGINE_SWITCHES`（`ds-bot/src/workflow-engine/index.js`）；`ds-bot/workflow-engine.js` 的 `config`；设计说明 §1、§8 |
| budget | 预算 | 一次运行或一张工单的用量上限 | 工作流 §9；`ds-bot/src/features/workflow/host/workflow-budget.js`；工单见 `docs/plans/2026-12-02-superagent-architecture.md` §2；工作流部分已有（#74），工单上的 `budget` 字段已有（#81），只记录，按上限强制停还没接 |
| scheduled task | 定时任务 | DSH 的 `schedule` 服务按时间把一条提示送进会话的任务 | `ds-bot/src/features/schedules/host/schedules.js`；`docs/plans/2026-12-01-workflow-runs.md` 的定时绑定另见工作流 §6 |
| session star map | 会话星图 | 一场会话的星图：主干是请求和步骤，星是去过的地方；显示「现在」 | #110；`ds-bot/src/features/star-map/client/star-map.js`、`star-page.js`、`star-view.js`；`ds-bot/src/shared/star-model.js`、`star-trace.js`；`ds-bot/src/features/star-map/host/star-events.js` |
| digest | 星图摘要 | 会话星图的文字版：每轮一行请求、每步为了什么 / 做了什么 / 结果、每轮的汇报；顾问读它；客户端和宿主读同一份 | #110；`digestOf`（`ds-bot/src/shared/star-model.js`）。也写作（also seen as） 摘要、文字摘要 |
| advisor | 顾问 | 另一个模型或 Bot 看主模型做的事并给固定格式意见；是一层配置，不是新的 Bot 类型 | #111；已有（#111）；`ds-bot/src/features/advisor/host/advisor-config.js`、`advisor-prompt.js`、`advisor.js` |
| intent reader | 解读 | 派活前单独分析用户原话的智能体；输出六项固定结果 | #113；这次做（#113）。也写作（also seen as） intent reading（指它的输出） |
| intent | 解读结果 | 一条解读：六项固定结果加一个 id；在发起派活的会话里是一个部件（任务出卡，闲聊只留一行），工单带着它 | #113；`state.intents[intentId]`、会话事件 `intent`、`work.intent`（`ds-bot/src/features/composer/host/intent.js`）；这次做（#113） |
| plan | 套餐 | 一个团队当前在哪一档、什么时候开始；档位表在代码里，价格、额度和升级还没接 | `state.plan`（`ds-bot/src/host/store.js`、`plan.js`）；`plan` 只读接口（`ds-bot/src/host/channel.js`）；设计说明「已定的行为·套餐」；#103；这次做记录和页面（#103），价格和升级还没接 |
| ticket | 工单 | 上层交给专业 Bot 的完整工作单元：目标、验收、证据、范围、预算、工具和文件夹；一张工单可以挂到路径的一个任务上（`openWork` 的 `goalTask`，`ds-bot/src/features/dispatch/host/handoffs.js`，已有）；任务是路径上的一步，工单是交给专业 Bot 去做这一步的完整单元 | ADR-018；`docs/plans/2026-12-02-superagent-architecture.md` §2；`ds-bot/src/features/dispatch/host/handoffs.js`；#81；已有（#81）：验收、证据、范围、预算四个字段和六态汇报 |
| mandate | 授权 | 工单带的权限范围，和工单一起下去 | ADR-018；`docs/plans/2026-12-02-superagent-architecture.md` §2；#81；部分已有：受信任文件夹的门禁已有；按工单收窄工具和权限预设还没接 |
| work report | 工单汇报 | 工单的六态状态，从工单已有的事实读，不另存：`progress`、`waiting`、`ready`、`blocked`、`failed`、`dropped`；`ready` 必须带证据 | `reportOf` / `workReportOf`（`ds-bot/src/features/tasks/host/work-report.js`）；`docs/plans/2026-12-05-superagent-base.md` §4；#81；已有（#81） |
| trusted folder | 受信任的文件夹 | 用户批准过、可以派活进去的文件夹；信任记录在数据目录的 `projects.json`，不在项目里 | `ds-bot/src/features/files/host/trusted-folders.js`；`docs/plans/2026-12-05-superagent-base.md` §6；ADR-018；#81；已有（#81） |
| skill ledger | 技能台账 | 每一次派活给了 Bot 哪些技能、它加载了哪些、结果怎么样的记录：事实来源是按天追加的轮次文件，`state.skillLedger` 的工单行保留给旧用法；页面按 Bot 读回轮次、熟练度和漏触发 | `ledger/skills-<YYYY-MM-DD>.jsonl`；`state.skillLedger`；`skill-ledger-view { botId }` 只读接口（`ds-bot/src/host/channel.js`）；`missedSkills`、`proficiencyOf`、`turnView`（`ds-bot/src/features/skills/host/skill-ledger.js`）；页面 `ds-bot/src/features/skills/client/skill-ledger.js`；#84 |
| expected skills | 本该用的技能 | 派活人认为这张工单该用的技能名（`delegate_work` 的 `expect_skills`，宿主里的 `openWork` 参数 `expectSkills`）；没给就空，不判漏 | `ds-bot/src/host/tools.js`、`ds-bot/src/features/dispatch/host/handoffs.js`；#84；已有 |
| missed trigger | 漏触发 | 派活人点名该用、这一轮实际没有加载的技能；`needed` 为真而 `loaded` 里没有，单独筛出，不算进熟练度 | `missesOf`、`notOfferedOf`（`ds-bot/src/features/skills/host/skill-ledger.js`）；`skill-ledger-view` 的 `missedRows`；#84；已有 |
| proficiency | 熟练度 | 每个技能、每个 Bot 一条：判定过的使用里通过的比例，取单侧 95% Wilson 下界；少于 5 个样本只显示「样本还不够」 | `proficiencyOf`、`wilson`（`ds-bot/src/features/skills/host/skill-ledger.js`、`growth-grade.js`）；`skill-ledger-view` 的 `skills[]`；#84；已有 |
| norms layer | 规范层 | 每类交付物什么叫完成、要什么证据、怎么评的规范库 | `docs/plans/2026-12-02-superagent-architecture.md` §5；#82；这次做（#82） |
| unified data source | 统一数据源 | 记忆、术语、知识、文档共用的本地库；按 Anbot 自己的和每个项目的分层 | `docs/plans/2026-12-02-superagent-architecture.md` §5；`ds-bot/src/host/data-source.js`（`rt.dataSource` 的五个方法）；#82、#160；已有 |
| library | 库 | 统一数据源在 `<Anbot 数据目录>/library/` 下的文件存储；一条记录一个带 frontmatter 的 `.md`，索引可重建 | `ds-bot/src/host/data-source/library.js`；`docs/plans/2026-12-05-unified-data-source.md` §2；#82；已有 |
| scope | 作用域 | 一条记录属于哪里：`anbot`、`shared`、`project:<id>`；记忆另有 `team`、`bot:<id>`、`group:<id>`。读取从最具体到最宽：project → shared → anbot | `scopeOf`、`chainOf`（`ds-bot/src/host/data-source/record.js`、`library.js`）；设计 §3；已有 |
| tombstone | 墓碑 | 删除记录不删文件，写 `deleted: true`、`deletedAt`、`deletedBy`；索引跳过它，合并时它胜过更旧的内容，除非有更晚的恢复 | `mergeRecords`、`put`（`ds-bot/src/host/data-source/merge.js`、`library.js`）；设计 §5；已有 |
| knowledge base | 知识库 | Anbot 自带的手册和技术文档，登记成 `anbot` 作用域的 knowledge 记录；页面和 `read_knowledge` 读它，不导入负责人自己的资料 | `ds-bot/src/features/workbench/host/knowledge.js`、`ds-bot/src/features/workbench/client/knowledge.js`；设计 §2；#160；已有 |
| offer | 进化邀请 | 宿主算出的 2–3 个分支，用户选一个或者不进化 | 设计说明 §4、§6 的 `Offer`、`Branch`；宿主还没接（不发邀请），图鉴详情能列出已有的邀请，但不能接受或拒绝（#157） |
| route star map | 路线星图 | 负责人页上的路径图：平面或 3D；一条路径一行，阶段是星 | #95；`ds-bot/src/features/lead/client/lead-page.js`；`ds-bot/src/features/star-map/host/routes.js`；设计说明 §10.3；原型 `docs/design/desktop-prototype/src/lead-view.js` |
| lead page | 负责人页 | 点开负责人后的主区整页：星图、步骤表、这一步的卡片 | #95；`ds-bot/src/features/lead/client/lead-page.js`；`ds-bot/src/features/star-map/host/routes.js`；设计说明 §10.3；原型 `docs/design/desktop-prototype/src/lead-view.js` |
| bot card | 专业 Bot 的卡片 | 点开一个专业 Bot 的主区整页：近况（在做的事、证据、技能、它说的话）和设置 | #96；`ds-bot/src/features/ownership/client/bot-card.js`；`botCardOf`（`ds-bot/src/features/star-map/host/routes.js`）；`bot-card` 接口（`ds-bot/src/host/channel.js`）；设计说明 §10「专业 Bot 的卡片」；原型 `docs/design/desktop-prototype/src/bot-card.js` |
| status bar | 状态条 | 聊天里 Bot 干活时的一条：展开是每一步的真实动作和星，折起是一行（头像、星团、摘要、时间）；群聊里每个干活的成员一行 | #161；`ds-bot/src/features/reply-view/client/status-bar.js`、`status-model.js`；`docs/dev/status-bar.md`；设计说明 `docs/plans/2026-12-06-status-bar.md` |
| star cluster | 星团 | 状态条折起那行里放最近十二颗星的小格子（40×30）；动效可换 | #161；`ds-bot/src/features/star-map/client/star-cluster.js`；设计说明 `docs/plans/2026-12-06-status-bar.md` |
| Bot proposal | 建 Bot 草案 | 用户对 Anbot 说的一句话，经 Anbot 整理成六件事后的一份待确认草稿；同意才建，拒绝什么都不建 | #98；`state.proposals`（`ds-bot/src/features/proposals/host/proposals.js`）；`propose_bot` / `revise_bot_proposal`；`proposal-agree` / `proposal-drop`（`ds-bot/src/host/channel.js`）；设计说明 §12.3。也写作（also seen as） draft、草案 |
| draft card | 草案卡 | 聊天里画出的那张卡：一眼是六件事的要点，点开是前两单和岗位说明的其余部分；每一件能改，主动作同意，次要动作算了 | #98；`ds-bot/src/features/proposals/client/proposal-card.js`；设计说明 §12.3；原型 `docs/design/desktop-prototype/src/propose.js` |
| layered reply | 回复分层 | 回复先写一两句人话，有数据时在同一条消息里附一张 `dsh-ui` 卡：第一层是一眼读到的结论和关键数字，第二层点开看明细和原因；没有渲染器的地方把围栏读成文字 | #162；`ds-bot/src/shared/dsh-ui-text.js`、`ds-bot/src/features/reply-view/client/layered-reply.js`、`ds-bot/src/features/skills/host/skills/anbot-manual/references/replies.md`；`docs/dev/layered-replies.md` |
