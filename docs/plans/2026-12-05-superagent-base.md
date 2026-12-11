# Superagent 骨架：三层、工单与汇报、治理、工作区（第一片）

- 日期：2026-12-05
- 相关：[#81](https://github.com/rml4791lol-lang/Anbot/issues/81)、[地图层](2026-12-02-superagent-architecture.md) §1–§4、ADR-010、ADR-013、ADR-018、ADR-021；调研 `docs/research/2026-12-02-superagent-architectures.md`、`2026-12-02-dsh-hooks.md`、`2026-12-02-workspace-isolation.md`、`2026-12-02-worktree-management.md`
- 状态：设计说明草案。地图层「已定的行为」逐条继承；其余为草案，待负责人确认。
- 代码：现状见下文；新件是提案，不是已实现。

## 为什么

地图层把三层、工单 + 授权、六态汇报、按 Bot 治理和工作区定成了第 0 批的形状，但每一件都还没有可执行的规则。今天最近的实现是 Bot 之间的 `delegate_work` 工单和按 Session 的 DSH 权限预设；它们能派活和限权，却分不出「专业 Bot 永远不和人说话」、没有六态汇报、没有按 Bot 的规则文件与审计，也没有项目信任门禁。第 0 批要把这四件事补成运行时保证。

## 已定的行为

出处标在每条后面。

- 三层：Anbot 是人的唯一入口；行业主 Bot 沟通、规划、统领；专业 Bot 干活。专业 Bot 运行时保证不与用户交互：预设里不挂「问用户」的工具，宿主不向它投递用户消息。（地图层 §1；ADR-018）
- 群聊里只有管理员对人说话；成员的发言是进展和结果，不能 @ 成员聊天。（地图层 §1；ADR-018）
- 工作是工单 + 授权，不是聊天：目标、验收标准、要什么证据、范围、预算、可用的工具与文件夹。（地图层 §2；ADR-018）
- 专业 Bot 按 progress / waiting / ready / blocked / failed / dropped 汇报，`ready` 必须带证据；要问的问题向上层问，不问用户。上层验过证据再上报；高风险的活加独立评审。（地图层 §2；ADR-018）
- 治理用 `dsh-permission-rules` 做规则引擎，硬约束加一层只拒绝的 `guard`；规则按 Bot 选，不按预设选；有审计。（地图层 §3；ADR-018；ADR-010）
- 工作区：项目文件夹里的 `.anbot/` 随文件夹走；文件夹被信任之前，其中的技能、MCP、hook 规则不加载；用 DSH 的 worktree 插件做隔离；Bot 名册和项目名册分开，用授权关联。（地图层 §4）
- 专业 Bot 的原名、称号、标签用户只能看、只能加备注，不能改。（地图层 §1）
- 负责人可以直接对话，但一般不受用户影响；Anbot 仍是默认入口。（负责人 2026-12-04；进化设计「已定的行为」）

## 现状（2026-12-05，只写查得到的）

- 三层在名册里：`state.mainBotIds[0]` 是 Anbot，其余是负责人；专业 Bot 不在列表里，用 `managers` 和 `category` 记录归属与固定分类。`tierOf`、`pyramidOf`、`DIRECT_CAP` 在 `ds-bot/src/shared/left-column.js`；`category` 的清洗在 `ds-bot/src/host/store.js`，写入在 `ds-bot/src/features/team/host/roster.js`。Anbot 直属上限 3 已生效。
- 派活工单：`delegate_work`（`ds-bot/src/host/tools.js`）打开一条 `openWork` 记录（`ds-bot/src/features/dispatch/host/handoffs.js`），字段有 `ref`、`from`、`to`、`parent`、`goal`、`acceptance`、`checks`、`goalTask`、`state`、`attempt`、`checkpoint`、`verification`、`evidence`。`checks` 的类型只有 `command`、`artifact`、`diff`，由 `task-evidence.js` 核对。
- 工单状态：`state` 目前是 `open`、`need_input`、`paused`；关闭后记录移入 `closedWorks`（`status: 'closed'`）；`ask_back` 把工单置为 `need_input`；`cancel_work` 取消；专业 Bot 的最终回复自动关闭工单并交回调用方。没有 `blocked`、`failed`、`dropped` 这类汇报态。
- 交互：`ask_user` 工具（`ds-bot/src/host/tools.js`）对 Bot 开放；DSH 的 `ask_user_question` 已对 Bot 拒绝；`delegate_work` 的 `deliver_to: 'user'` 允许任何 Bot（包括专业 Bot）在自己的对话里直接回答用户。这是现状，不是第 0 批要保留的形状。
- 权限：`ds-bot/src/features/approvals/host/permissions.js` 把 DSH 的权限预设设在 Bot 的每个 Session 上；没有 `dsh-permission-rules`、没有 `guard`、没有按 Bot 的规则文件，也没有治理审计文件。
- 工作区：`ds-bot/src/features/files/host/bot-project-workspace.js` 用运行时目录 `.agents/worktrees` 的池和预留记录准备 Bot 的项目工作树；`ds-bot/src/features/tasks/host/project-records.js` 把项目变更账本写在 `<Anbot 数据目录>/project-records/changes.jsonl`；团队总览把侧栏的 section 当项目边界；项目里已有 `.ds-bot/quality.json`、`.ds-bot/standards.json`（`ds-bot/src/features/workbench/host/overview-insights.js`）。`.anbot/` 还不存在。

## 设计选择（草案）

本节所有条目均为「总指挥 2026-12-05 按最佳实践起草，待负责人确认」；引用调研处只借设计，不复制代码。

### 1. 三层在名册里的落点

- 不新增 `tier` 字段：层级继续由 `state.mainBotIds` 推导，`tierOf` 是唯一判定；`view` 可以附带只读的 `tier`，但不入库。
- Anbot 是 `mainBotIds[0]`；负责人是 `mainBotIds[1..]`；专业 Bot 用 `managers[0]` 归属负责人，`category` 只对专业 Bot 存在。Anbot 直属上限 3 不变（`DIRECT_CAP`）。
- 专业 Bot 的人格聊天是独立 Session：不带工作工具、不带工作区、不进工作上下文，默认关（ADR-018）。第 0 批只做「默认关」和工具隔离，不做出人格聊天的界面。

### 2. 专业 Bot 不与用户交互

预设可能不因 Bot 而异（专业 Bot 可能共用底座预设），所以保证放在宿主：

- 专业 Bot 的工具表由宿主按 Bot 组装，不注册 `ask_user`；`ask_user_question` 继续拒绝。`show_view` 只保留展示类（图表、表格、数字、沙盒），拒绝需要用户回答的 choice / form / confirmation。
- `delegate_work` 的 `deliver_to: 'user'` 对专业 Bot 一律拒绝；只有 Main Bot 可以把结果直接交给用户。
- 投递层只把用户消息送进 Main Bot 的会话；专业 Bot 的会话不是用户消息的目标。群聊里专业 Bot 的行标为进展或结果，不当作对用户说的话。
- 验收测试：枚举专业 Bot 的可见工具，断言没有 `ask_user`；调用 `delegate_work` 带 `deliver_to: 'user'` 被判拒绝；把一条用户消息投给专业 Bot 会话，断言被拒绝或改投负责人。

### 3. 工单 + 授权的字段

一张工单一个记录，复用 `openWork`，不新建任务系统（ADR-004）。字段如下：

| 字段 | 含义 | 和今天的对应 |
|---|---|---|
| `id` / `ref` | 工单 id 与 `#W…` 引用 | `openWork` 的 `id`、`ref` |
| `from` / `to` / `parent` | 谁派、派给谁、父工单 | 已有 |
| `goal` | 自包含的目标，接收方看不到发起方对话 | `delegate_work` 的 `goal` |
| `acceptance` | 人话的完成标准 | 已有 |
| `evidence` | 要求的证据类别与标签 | 新增，`checks` 的可执行子集由宿主生成 |
| `checks` | `command` / `artifact` / `diff` 的机器验收 | 已有 |
| `scope` | 允许改什么、明确不碰什么 | 新增，草稿字段 |
| `budget` | token / 时间 / 轮次上限 | 新增，先只记录 |
| `mandate`（授权） | 可用的工具、文件夹、权限预设、到期 | 从 Bot 的 `permission`、`workDir`、`extraDirs` 取默认并收窄 |

- 工单只可收窄 Bot 的授权，不能放大：授权的工具与文件夹取「Bot 配置」和「工单要求」的交集，权限预设不得高于 Bot 自己的预设。
- Bot 的岗位契约 `spec`（`domain`、`notResponsible`、`inputs`、`deliverables`、`dod`、`escalation`、`stopRules`，`ds-bot/src/features/bot-spec/host/bot-contract.js`）是常设契约；工单省略 `acceptance` / `scope.out` / 向上提问规则时，按 `spec.dod`、`spec.notResponsible`、`spec.escalation` 继承。工单写了就以工单为准。
- 预算只存字段；今天没有按工单计量的来源，界面写「还没接」，不编数字；达到上限的强制停下留给工作流的预算（#74）。
- 工单到期即失效；未完成的活要重新开工单，不延长旧授权。

### 4. 六态汇报

`work.report = { state, at, summary, evidenceIds?, reason? }`，追加到 `work.reports[]`；最新一条是界面上看到的状态。六态是工单 API 的枚举，不复用 Goal 的任务状态。

| 状态 | 含义 | 必填 | 今天最近的对应 |
|---|---|---|---|
| `progress` | 正在做，有可核对的进展 | 摘要 | `open` + `checkpoint.kind = 'progress'` |
| `waiting` | 等上层的答案或决定 | 问题 | `ask_back` → `need_input` |
| `ready` | 做完了，带证据，等验收 | 至少一条 executed / verified 证据，或说明只能人工验收 | 最终回复关闭工单 + `verification` |
| `blocked` | 缺事实、权限或工具，做不下去 | 卡点 | 没有独立状态，今天混在 `needs-review` / 提问里 |
| `failed` | 尝试过，失败了 | 失败证据或原因 | 回合错误；没有工单字段 |
| `dropped` | 取消、放弃、被停 | 谁、为什么 | `cancel_work` / `dropWork` / 放弃的暂停 |

- `ready` 缺证据时宿主拒绝，改为 `blocked` 或继续 `progress`；不允许用文字自述冒充证据。
- `failed` / `blocked` / `dropped` 保留工单，不删记录；上层可以重派或关闭。
- 汇报只回到 `from`，不直接到用户；专业 Bot 的 `ready` 先由上一层验收，再由上一层对人汇报。

### 5. 治理

推荐一个薄插件，不先改 `dsh-permission-rules` 的代码：

- `ds-bot/src/host/governance.js`（提案路径）注册 `tools/pre-execute`、`ctx.tools.guard`、`tools/post-execute`。规则匹配交给 `dsh-permission-rules` 的引擎；薄插件只做「Session → Bot id」的解析，把 Bot id 作为选择器传给规则。若该依赖的选择器不能接受任意 Bot id，再按 Apache-2.0 扩它的选择器并写 `NOTICE`，不重写匹配逻辑。两者都待负责人定，推荐前者。
- 工作流子代理的归属：`workflow-runs.js` 的运行记录已有 `sessionId` 和 `botId`；映射先由 Session / 子代理 id 找到这次运行，再取拥有它的 Bot。子代理继承该 Bot 的规则、授权和审计，不按子代理自己的 Session 另立身份（ADR-018）。审计行加 `runId` 与可选 `childId`，选择器用同一个 Bot id。
- 规则文件放 `<Anbot 数据目录>/governance/rules.yaml`，按 Bot id、Main Bot / 专业 Bot、默认三层排序，先匹配先赢；`ask` 接现有审批路径。`guard` 只放硬不变式：任何 Bot 不能写治理规则、密钥和授权文件；专业 Bot 不能用问用户工具、不能把结果直接交给用户。
- 审计：`<Anbot 数据目录>/governance/decisions-<YYYY-MM-DD>.jsonl`，只追加；一行记 `at`、`botId`、`sessionId`、`tool`、`decision`、`ruleId`、`outcome`、`evidenceRef`。来源是 `permissionRules/decision` 加 `tools/result`；参数和结果只记脱敏摘要。每天轮转，默认保留 30 天、单日 10 万行，超出截断并告警。放行也要记，验收要求「每次命中和放行都有审计」。
- 顺序：先上只拒绝的基线和全量审计，再上 `ask` 规则；规则变更只由用户或治理插件自己的受保护接口写。

### 6. 工作区插件（第一片）

一个工作区插件、若干模块；第一片只做项目名册、`.anbot/` 加载和信任门禁，worktree 继续挂 DSH 的实现。

- `.anbot/` 里放：`project.json`（`{ schemaVersion, id, name }`）、`skills/<name>/SKILL.md`、`mcp.json`（与插件登记里的 MCP 形状一致，只放 secret 引用）、`workflows/*.wf.js`（工作流 §6 的项目作用域）、`norms/*.md`（项目规范条目，见规范层）、`glossary/*.md`（项目术语，见下）、`rules.yaml`（项目规则，只能收紧，不能放宽全局规则）。不放用户数据、密钥、日志、缓存或证据。
- `.anbot/glossary/*.md` 是项目术语的真源，随仓库走；统一数据源的 `library/scopes/projects/<id>/glossary/` 是导入后的只读视图，可以删了重建。未信任时不导入。
- 信任门禁：信任记录存 `<Anbot 数据目录>/projects.json`，不存项目里，避免被克隆的仓库自己给自己授权。一条项目记录含 `id`、`name`、`folders[].path`、`folders[].trust`（`untrusted` / `trusted`、`at`、`by`）。用户第一次打开带 `.anbot/` 的文件夹时看到内容清单并当场授权；路径按真实路径规范化，移动或复制后不沿用旧信任，除非同一项目 id 且仓库身份一致。撤销信任立即停止加载。
- 加载器只读已信任文件夹的 `.anbot/`；未信任时技能、MCP、工作流、规范、术语、规则一律不加载，界面显示「未信任」，不执行其中任何内容。项目规则只能收紧全局治理。
- 项目名册与 Bot 名册分离：`projects.json` 存项目；`state.bots` 存 Bot。关联是项目成员授权 `project.members[] = { botId, role: 'lead' | 'member', grantedAt, grantedBy }`；Bot 只有在授权里才进得去该项目。`bot.managers` 仍是组织归属，不等于项目授权。主 Bot 可以授权，用户可撤销；专业 Bot 不能给自己授权。
- 一个项目默认一个文件夹；多个文件夹的合并留到以后（待定第 8 条）。Bot 的项目工作树沿用 `bot-project-workspace.js` 的运行时 `.agents/worktrees` 池，不新建 git 命令层。
- `.ds-bot/` 是今天的项目文件（`quality.json`、`standards.json`，`overview-insights.js`）；第一片不迁移、不双写，`.anbot/` 只放新配置，旧文件的迁移待负责人定。

## 不做什么

- 不新建第二套任务系统或第二个 Agent Runtime（ADR-001、ADR-004）。
- 不用提示词承载「专业 Bot 不与用户交互」这类硬规则（地图层 §1、ADR-018）。
- 不按预设做治理（专业 Bot 可能共用预设，必须按 Bot）。
- 不给未信任的文件夹加载任何 `.anbot/` 内容，也不自动信任。
- 不 force 删除或按数量清工作树；脏的、没推送的、锁住的保留（调研：worktree 管理）。
- 不在这一片做预算的强制停下、项目多文件夹合并、人格聊天界面。

## 已知限制

- DSH 的 hook 子系统是 alpha，worktree 和 agent-team 插件是 experimental；钉版本，升级重验。
- 「按 Bot 选规则」依赖 `dsh-permission-rules` 的选择器能否接受任意 Bot id；没有运行时验证前只按源码推断。
- 信任门禁只阻止配置加载，不阻止 Bot 读取文件夹里的普通文件；数据访问仍靠文件策略和权限规则。
- 审计文件会随工具调用增长；轮转和上限是默认值，真实量要跑过再定。
- 工单的预算没有计量来源，第一版只记录，不能声称「没超支」。
- 群聊里把专业 Bot 的行标成进展/结果需要客户端配合，宿主只提供事实。

## 待定

要负责人拍板的，每条给一个建议默认：

1. 治理的落法：薄插件加依赖（推荐），还是扩 `dsh-permission-rules` 的选择器。默认：薄插件。
2. 信任的单位：按文件夹加仓库身份（推荐），还是只按文件夹。默认：文件夹 + 仓库身份。
3. 项目身份：新 `state.projects`（推荐），还是复用侧栏 section。默认：新项目记录，section 只做分组。
4. `.ds-bot/` 到 `.anbot/` 的迁移：本片不迁（推荐），还是同步双写。默认：本片不迁。
5. 工单预算：只记录（推荐），还是这一片就强制停。默认：只记录。
6. 人格聊天：第 0 批只默认关（推荐），还是连界面一起做。默认：默认关。
7. 审计保留期：30 天（推荐）还是更长。默认：30 天。
8. 项目多文件夹：一片只做单文件夹（推荐），还是同片支持多文件夹合并。默认：单文件夹，合并留到以后。

## 变更

- 2026-12-05：初版（#81）。总指挥按最佳实践起草，待负责人确认。
- 2026-12-07：新增按需加载的 `anbot-overview` 技能与加载时生成的团队快照（#185）；三层按本说明与 `tierOf` 的叫法（Anbot / 负责人 / 专业 Bot）写，不新增 `tier` 字段。
- 2026-12-07：实现落地（#81）：工单的验收、证据、范围、预算四个字段，六态汇报从工单事实读，受信任文件夹的门禁，专业 Bot 的三条交互隔离；实现说明见 `docs/dev/tickets.md`。
