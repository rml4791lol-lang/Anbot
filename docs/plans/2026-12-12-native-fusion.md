# 把 Anbot 并入原生 DSH 界面

- 日期：2026-12-12
- 相关：#280（epic）；[2026-12-05-superagent-base.md](./2026-12-05-superagent-base.md)；[2026-12-06-plugin-architecture.md](./2026-12-06-plugin-architecture.md)；[../design/ui-standard.md](../design/ui-standard.md)
- DSH 依据：本地 `deepseek-harness-rc5` 检出（`dsh 0.2.2-rc.5`，commit 9c2670d3）；文中 `packages/…`、`docs/…`、`snapshots/…` 都是该检出的相对路径
- 状态：草案。需要维护者定的事集中在第七节；文中其它结论都只写到"读得到的文件和行"
- 代码：无。本 PR 只加这份设计

## 为什么

今天 Anbot 在 DSH 里换了一整层皮。`ds-bot/src/client/index.js:1764` 用单个组件替换掉整个 `sidebar.workspaces`，`:1576` 替换掉 `conversation.session.header`，`ds-bot/src/client/styles.js` 的 `CONVERSATION_CSS`（:1619）重画 shell 自己的 DOM，`ds-bot/src/features/settings/client.settings-shell.js:405` 又把设置页整壳接管。这套做法有三个代价：

1. **DSH 每升级一次，皮肤就破一次**。被替换的槽只保证"有组件占着"，不保证还在画原来的东西；`docs/agents/client-shell-traps.md` 记的就是这类坑。
2. **用户被关在一个仿制界面里**。DSH 自己的会话列表、页签、预设、设置、命令面板都被挡住或改写，别人做的功能在 Anbot 里看不见也接不进来。
3. **皮肤维护量大过产品本身**。`SHELL_SHEETS` 一张近五十条的样式表清单（`ds-bot/src/client/index.js:1637` 起），`TeamSidebar` 1284 行，全部只为重画一个已经存在的界面。

主人 2026-12-12 定的方向是反过来的：**一个窗口、一个 shell**。Bot 仍是 Anbot 的长寿身份（名字、角色、指令、模型、思考级别、文件夹、权限、Main/专业），但 Bot 的聊天就是一个**原生 DSH 会话**，Anbot 的"视图"变成原生贡献：侧栏条目、原生会话、右栏面板、原生设置页。能力类别用**至多三个** DSH agent preset 表达（主人原话：预设不宜过多）。

本设计要回答的问题只有一个：**"Anbot 要在 DSH 里长出来的每一样东西，原生已经给到哪一步了，剩下那一步最小是什么。"**

## 一、DSH 现在给插件留的界面位置

插件能用的界面只有一条路：`ctx.slots.register()`，往一个**已被声明**的槽位里注册组件；注册本身跟着 `ctx.effect` 的生命周期走（`docs/subsystems/slots.md` 的「Registry」一节）。槽位有四种基数（single / list / keyed / chain / hoc，`slots.md:30`），三种作用域（root / session-maybe / session，`slots.md:96`），每种槽位的完整契约（基数、作用域、owner props、现有占用者、替换风险）在生成的目录 `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts:85` 的 `CLIENT_SLOT_API` 里，共 116 条。下面按"Anbot 想放东西的地方"归并，只列今天真有位置或真需要替换的那些；类型与作用域都能在该目录里按 key 查到，行号给的是我逐个读过的声明处。

### 1.1 框架层（`packages/client/ui-layout/src/client/index.ts`）

| 槽 / API | 类型 | 能做什么，约束是什么 |
|---|---|---|
| `sidebar`（:195） | single, root | **已被 ui-sidebar 的 SidebarRoot 占住**。声明注释写明：在这里注册是"整根换掉导航列"，它声明在内部的座位（工作区、设置）会一起消失；要往侧栏加东西，注册进它内部的座位（:196-197 注释） |
| `main`（:198） | keyed, root | "由侧栏条目 id 选中的中间面板。保留键 `conversation` 承载会话，其余键不绑任何会话"（:198 注释）。加新面板就是加一个新键；`ctx.layout.selectPanel(id)` 选中未注册的键会抛（`packages/client/ui-layout/src/client/service.ts:28-56` 的 `ILayout` 注释） |
| `rightbar`（:199） | single, root | 原生右栏容器，已被占；内容是 tab，不是这里的组件 |
| `shell.leading` / `shell.bottom`（:200-201） | single, root | 窗口装饰边（全宽、压在所有 main 面板上） |
| `shell.overlay`（:201） | list, root | **专门给外加浮层**：新 `id` 是"并排加在原有条目旁边"，不是替换；默认点透，条目自己转命中（目录 :4009） |

框选与导航服务是 `ctx.layout`（`packages/client/ui-layout/src/client/service.ts:28-56`）：`panelInfo.activePanelId`、`selectPanel(id)`、`beginNavigation()`、`toggleSidebar()`、`openRightbar()`。Anbot 已经在用它清面板（`ds-bot/src/client/main-panel.js:5`）。

### 1.2 侧栏（`packages/client/ui-sidebar/src/client/index.ts:89-101` 声明）

| 槽 | 类型 | 能做什么 |
|---|---|---|
| `sidebar.panellist`（目录 :4320） | list, root | **原生侧栏行**。`SidebarRoot` 把每条注册的 `options.id`（= `main` 键）、`order`、`label` 汇成面板表（`index.ts:58`），`PanelRow`（`SidebarRoot.tsx:73-118`）画成一枚按钮：`sidebar.panel.icon` 图标、展开时显示标签、折叠时是图标轨加 Tooltip、`aria-current="page"` 跟随 `panelInfo.activePanelId`、点击 `selectPanel(id)`；列表渲染在 `<nav aria-label="panels">`（:416-449），"More" 菜单（`sidebar.panellist.actions`）给钉住/取消钉住 |
| `sidebar.footer.action`（:4267） | list, root | 侧栏底部按钮行；Anbot 今天在这里放账户和"返回 Bot 模式"（`index.js:1776`、`:1890`） |
| `sidebar.workspaces`（:5387） | single, root | 整块浏览区（区头、搜索、分组/平铺会话列表、工作区对话框，`ui-workspace/lib/types/client/contract/slots.d.ts:1-12`）。Anbot 今天整个替换掉它 |
| `sidebar.session.row.leading` / `.trailing` / `.hover`（:5210 / :5266 / :5154） | list, root | 会话行首/行尾/悬停处的加位。契约写明"只收到该行的会话身份；绑会话会让列表里每个会话都被激活并常驻"（`slots.d.ts:20-30`）。行首格是 16px |
| `sidebar.workspaces.session.menu.item` | list, root | 会话右键菜单项，排在"归档"之前（`slots.d.ts:32-36`） |
| `sidebar.settings` / `sidebar.brand.mark` / `sidebar.brand.name` | single, root | 侧栏脚上的设置座位、品牌位；都是替换位 |

**会话分组不可插**：分组只有三种（按工作区、工作区树、平铺），写死在 `packages/client/ui-workspace/src/client/locales.ts:149-152`；分组逻辑在 `tree.ts:325` `groupByWorkspace`，找不到所属工作区的会话落进同一个未分组桶（`tree.ts:18` `UNGROUPED_KEY = ''`）。侧栏行的顺序与分组是 DSH 的，不是插件能重排的。

### 1.3 会话头与消息区

| 槽 | 类型 | 能做什么 |
|---|---|---|
| `conversation.session.header`（目录 :1995） | single, session | 整条会话头。Anbot 今天整条替换（`index.js:1576`） |
| `conversation.session.header.actions`（:2036） | list, session | 头右部的动作条。原生就在这里放预设名 chip（`ui-agent-preset/src/client/index.ts:229-236`，order 负数"静态会话上下文占头的负序带"） |
| `conversation.session.header.corner` / `.lineage` / `.utilities` | single / single / list | 角标、血缘、工具条 |
| `conversation.view`（:2472） | list, session | 会话视图位。是否正好承载"视图页签"要在 slice 2 起步时先验，本设计不预设 |
| `conversation.chat.flow` / `conversation.chat.node`（:498） | single / keyed, session | 消息流与单个消息格；`chat.node` 按 `ChatNodeKind` 分发（user、assistant-step、tool-call、turn-tail…）。Anbot 今天十个 key 逐个替换，多数只为换样式（`index.js:1812-1841`） |
| `conversation.chat.turnTail`（:666） | list, session | 每轮末尾的加位，Anbot 的轮次分隔、旁注用它 |
| `conversation.chat.markdown.fence` | hoc, session | 按代码块语言包一层；`dsh-ui` 围栏就是它 |
| `conversation.chat.text-interaction` | keyed, session | 划词动作 |
| `conversation.chat.user.before` | chain, session | 用户消息之前的整块替换点 |

### 1.4 输入区

| 槽 | 类型 | 能做什么 |
|---|---|---|
| `conversation.composer`（:830） | chain, session | 整条输入条；Anbot 用它放提问卡（`index.js:1863`） |
| `conversation.composer.dock` / `conversation.input.dock`（:1410） | list, session | 输入条上方/下方整宽加位 |
| `conversation.input.left` / `.right` | list, session | 输入框左右的加位 |
| `conversation.input.model` / `.permission` / `.plan` / `.activity`（:1537 / :1747 / :1791 / :1320） | single, session | 原生模型选择、权限选择、计划、活动；Anbot 今天把前三个全部替换成 `Nothing`（`index.js:1851-1855`） |

### 1.5 右栏

右栏不是槽位而是一对服务：`ctx.sidebarRightTabs`（注册表）和 `ctx.sidebarRight`（控制器），由 `packages/client/ui-sidebar-right/src/client/index.ts:182-183` 提供。`SidebarRightTabDefinition`（`tab-registry.ts:94`）字段：`id`（唯一实现身份，包名是自然取值，也是 `sidebar.right.pane.tab` / `.title` 的注册键）、`kind`（`openTab` 用的类型判别）、`multiple`、`keepMounted`、`patterns`（资源地址 glob）、`priority`（band，默认 `extension`，可接管 `builtin` 类型；`fallback` 是最后一档）、`canOpen`、`title`、`guide`（该类型的引导页条目）。注册走 `tabs.register(definition)`（`tab-registry.ts:253`），跟调用方生命周期绑定，幂等销毁；同 band 撞已占用的 kind 或撞 id 会抛 `sidebarRight: tab kind "…" is already registered`。`openResource(address)` / `openTab(kind)` / `isExpanded()` / `toggleExpanded()`（`service.ts:243-272`）。

槽位上还有几个 body 位：`sidebar.right.pane.tab`（keyed, session，:4429）、`sidebar.right.pane.tab.title`、`sidebar.right.tab.guide`（chain, session，:4888，整页引导的替换点）、`sidebar.right.tab.document`、`sidebar.right.tab.files.actions`。Anbot 今天用的是"注册成 guide 的兜底并整页重画"（`index.js:1772-1773`）。

### 1.6 设置与插件页

`settings.section`（目录 :3803；声明契约 `packages/client/ui-settings/src/client/contract/slots.ts:57-96`）：list、root，**一条注册一页**；注册选项带导航身份 `id`（节键，驱动 `only` 过滤）、`order`（导航顺序）、`label`（注册方本地化的显示文字，语言变了要重新注册），页面渲染在面板内容列里。配套：`settings.section.icon`（`id` 必须等于目标节的 id）、`settings.general.item`（不需要独立页面的单行偏好）、`settings.plugins.tab`、`settings.onboarding`。真实例子：`packages/client/ui-settings-account/src/client/index.ts:318-323`。

`settings.trigger` / `settings.launcher` / `settings.header` / `sidebar.settings` 都是 single；`shell.overlay` 里可以放浮层式设置（今天 Anbot 走的近似路）。

### 1.7 会话的创建与激活（不是槽，但决定"Bot 能不能落在原生会话上"）

客户端：`ctx.uiWorkspace.openSession(target)`（`packages/client/ui-workspace/src/client/navigation.ts:45`，"选中一个会话并把它作为一次导航显示出来"，:293 `replaceMain(…, 'reveal')`）、`startSession(workspaceId?, {prompt, whenDraftExists, clearPreviousDraft, agentPreset})`（:91/:337）、`connectWorkspace(workspaceId, {agentPreset})`（:82/:208，会复用同目录、预设相同的空白会话，否则建一个）、`forkSession`、`archiveSession`、`pinSession`。

主机：`ctx.sessionController.create({workspaceId?, cwd?, sessionId?, agentPreset?})`（`packages/api/session-controller/src/types.ts:268-277`），`agentPreset` 可以"替换被复用会话已记录的预设"。完整的建会话序列在 `packages/experimental/webhook/src/session.ts:90-160`：解析权限预设 → `agentPresets.resolve` → `acquireScope` → `workspaceRegistry.create(path)` → `agents.create({…, meta:{cwd, agentPreset}, setup: c => agentPresets.mount(c, preset.id)})` → `workspace.attachSession` → `permissionPresets.set(session, …)` → 起标题 → `followup(createUserMessage(...))`。

**结论**：原生给的"加东西"的位置够用（侧栏行、行首格、头动作、右栏 tab、设置页、浮层全是加位）。真正缺的只有两处：会话列表里的**层级分组**，和窗口级的**团队看板**（只有 `shell.overlay` 一种形态）。

## 二、今天 Anbot 画了什么，各自变成什么

`installShell`（`ds-bot/src/client/index.js:1755`）与 `installConversation`（:1820）一共注册了：十余条 `main` 面板、十余处侧栏/头部/设置座位替换、十个消息格替换、十几个输入加位、五个浮层、近五十张样式表。逐块看：

| 今天的部件 | 现在靠什么 | 并入后 | 原生做法 |
|---|---|---|---|
| 左列 `TeamSidebar`（`ds-bot/src/features/sidebar/client/sidebar.js:487`，1284 行） | 整块替换 `sidebar.workspaces`（`index.js:1764`） | **退役自己画的列** | Bot 一行 = 一个 `main` 键 + 一条 `sidebar.panellist`（`SidebarRoot.tsx:73-118`）；Bot 会话行首加头像 = `sidebar.session.row.leading` |
| 左列里的层级（Leads / Pro Bot / Group chats / DSH Agents / Archived） | 自己的 `bt-list` 分组 | **退役**（原生只按工作区分组，`tree.ts:325`；`locales.ts:149-152` 只有三种） | 层级降级成 panellist 的 `order`：Main Bot 在上，专业 Bot 按域，群聊与 Agent 会话留在原生列表 |
| 头部 `HeaderPill` | 替换 `conversation.session.header`（`index.js:1576`） | 退役替换，保留一个身份 chip | `conversation.session.header.actions`（list, :2036），order 走负序带，先例 `ui-agent-preset/src/client/index.ts:229-236` |
| 消息气泡重画（`ConversationCell` 系列） | `conversation.chat.node` 十个 key 逐个替换（`index.js:1812-1841`） | **只留有功能的**：`dsh-ui` 围栏（`chat.markdown.fence`）、提问卡（`conversation.composer` chain）、轮末分隔/旁注（`chat.turnTail`）；其余纯样式替换退役 | 原生消息格不动；Bot 身份从头部 chip 与行首头像读 |
| 用户消息自成一体 | 替换 `user` / `steering` 两格 | 退役 | 原生用户气泡 |
| 右栏（案卷、知识、用量、计划…） | 占用 `sidebar.right.tab.guide` 整页重画（`index.js:1772`） | 改成**真正的右栏类型** | `ctx.sidebarRightTabs.register({id, kind, title, guide, patterns})`（`tab-registry.ts:94/253`），开页走 `openResource` / `openTab` |
| 抽屉与浮层（电脑、团队看板、登录、toast） | `shell.overlay` × 5（`index.js:1794-1798`） | **保留**（这本来就是原生的外加浮层位） | 不变 |
| 设置整壳（dialog + 原生页搬运） | 替换 `settings.trigger` / `settings.launcher`（`index.js:1790`、`:1793`），并在 `ds-bot/cordis.patch.yml` 里禁掉 `ui-settings-general` | **退役整壳** | 每页 = 一条 `settings.section`（:3803，契约 `ui-settings/src/client/contract/slots.ts:57-96`）；重新打开 `ui-settings-general` |
| 主面板（星图、`lead:<id>`、`bot:<id>`、手机、工作台、`module:<id>`、洞察、dex、计划） | `main` keyed 注册（`index.js:1724`、`:1746`、`:1765-1789`） | **机制保留**，但必须配一条 `sidebar.panellist` 才算原生可达；星图默认页让位给会话 | `main` + `sidebar.panellist` + `ctx.layout.selectPanel` |
| 经典 / Agent 模式切换（`surface.js:7` `groupsFor`；开关在 `index.js:2006`） | 整套双皮切换：`BotReturn`（`features/sidebar/client/sidebar.js:1112`）、账户菜单项（`features/account/client/account-menu.js:209`）、设置开关（`features/settings/client/settings.js:344`、`:388`） | **退役** | 只剩一种界面，没有可切的东西 |
| 主题与皮肤（`styles.js` 的 `--bt-*`、`CONVERSATION_CSS:1619` 重画 DSH DOM） | 近五十张样式表 | **退役** | Anbot 的 CSS 只作用自己的组件；DSH 自己的外壳用它的主题变量 |
| Bot 浏览器（每 Bot 一个 Chromium 面板） | `main` 面板 + 浮层 + 服务端桥 | **保留**（原生没有对应面，见下） | 作为 `main` 键面板继续存在；若需要悬浮窗口才用 `shell.overlay` |

**真正做不到原生、需要最小浮层/自有组件的**只有四样：

1. **团队看板**：窗口级、跨会话、随时可掀开——原生只有 `shell.overlay`（list, root）这一种合适形态，继续用它，不算退步。
2. **Bot 浏览器**：DSH 没有内嵌浏览器的公共面；它已经是独立的 `main` 面板，保留。
3. **Ask 卡片与工作流待办**（`conversation.composer` chain 上的提问卡、`conversation.input.dock` 上的移交按钮）：这些是原生"输入条上的加位"能做的，属于保留现有实现，不需要新机制。
4. **会话内视图页签**（今天头部那排"聊天/笔记/案卷"）：`conversation.view`（list, session）可能是位置，但语义未经核实；slice 2 起步时先验，验不过就把这些入口移到 Bot 面板与右栏，不再自画页签。

## 三、Bot 身份怎么落到原生会话上

### 3.1 今天四件事各自落在哪

| 身份要素 | 今天怎么给会话 | 位置 |
|---|---|---|
| 文件夹 | 建会话时给 `workspaceId` 或 `cwd` | `ds-bot/src/features/team/host/roster.js:156-176` `createSession(title, {dir, agentPreset, presetBinding, sessionId, cwdOnly})` → `ctx.sessionController.create({workspaceId|cwd, …})` |
| 预设 | 每 Bot 一份**克隆预设**：`anbot-preset-<uuid>`，从基础预设的插件行复制，存到 `<rt.home>/preset-copies/<id>.yml`，运行时 `register` | `ds-bot/src/features/bot-spec/host/bot-presets.js:8`、`:144-145`（`service.register({id, name, plugins})`）、`roster.js:412` `createBotPreset` |
| 模型与思考级别 | 会话建好后 `selectModel`，并把全局默认模型还原 | `ds-bot/src/features/models/host/models.js:500-552` `selectSessionModel(sessionId, {provider, model, reasoningEffort})` → `ctx.sessionController.selectModel(...)`；`applyModel` :549-570 会重铺该 Bot 自己的会话与群会话 |
| 权限 | Bot 上存一份，逐会话写入 | `ds-bot/src/features/approvals/host/permissions.js:3` 注释"A Bot's permission preset is its own: kept on the Bot and set on every Session"；`:15` `presets = () => ctx.get?.('permissionPresets')`、`:101-120` 逐会话应用；DSH 侧 `permissionPresets.set` 会追加一条持久事实 `permission/preset`（`packages/interaction/permission-presets/src/index.ts:398`、`:421`） |

再加上两样不在会话元数据里、靠钩子加进去的东西：

- **提示词**：`ds-bot/src/host/prompt.js:219-247` 往系统提示里注册三段——`bot-team-rules`（order 640）、`bot-identity`（order 10300）、`bot-workflows`（order 10330）。注释写明意图：共享规则放在 DSH 静态工具段之前，让所有 Bot 共用字节一致的前缀；每个 Bot 的身份放在 10200 之后，不许破坏共享前缀缓存。身份完全按会话 id 注入，**不依赖预设**。
- **工具表**：`ds-bot/src/host/tools.js:2860` `hideBotUnusedTools`、`:2941` `filterAssembled`、`:2978-3025` 的 `system-prompt/assemble` 钩子逐轮过滤装配好的工具与它们的说明段，`:2886` 的 `ctx.tools.guard` 在执行时再拒一次（例如 `Tool "<name>" is turned off for this Bot by its tool switches.`）。注释给了原因：`subagent` 这类行注册在 Agent 自己的作用域里，`restrict()` 和同名段都够不着，只能在宿主装配钩子里拿掉。

### 3.2 会话认不认得"我是哪个 Bot"

主机侧已经有映射：`ds-bot/src/host/store.js:1191` `chatOwners`（sessionId → botId）、`:1244` 写入、`:1285` `selfOf` 回查。它存在 Anbot 的 `state.json` 里，所以**只有 Anbot 的进程知道**。原生界面要显示身份，必须让身份**跟着会话走**。

要加的就一条：注册一个会话投影 `anbotBot`，由 Anbot 追加的会话事件喂出来。

- 投影注册已经有好样板：`ds-bot/src/features/side-chat/host/btw.js:42-55` 定义 `{key, stateVersion, stateSchema, init, apply}`，`:70-77` `ctx.inject(['sessionProjections'], c => c.sessionProjections.register(anchorProjection))`，注释写着"注册表折日志，这里读折叠结果"。DSH 侧 `session/projection` 的 `register` 在 `packages/session/session-projection/src/index.ts:322`，同 key 不同 stateVersion 会拒绝（:415、:418）。
- 事件可以在建会话后立刻追加：`Session.append`（`packages/core/session/src/index.ts:809`、`:858`）只要求会话已登记且创建公告完成，**不要求在打开的轮次里**；同族先例是权限事实 `permission/preset`——`permissionPresets.set` 在建会话后、第一轮之前就 append（`packages/interaction/permission-presets/src/index.ts:398`）。要扩 `SessionEventMap`，照 `packages/preset/agent-preset-registry/src/session.ts` 的 `declare module` 写法加一条 `'anbot/bot': {botId: string; name: string; role?: string}`。
- 客户端读它跟原生读预设一样：`sessions.list.byId[sessionId].projectionValues.anbotBot`，先例 `packages/client/ui-agent-preset/src/client/AgentPresetLabel.tsx:47`。
- 追加时机：`roster.js:156-176` 建完会话、`rt.resolveAgent(created.sessionId)` 之后；群会话与后台会话在建自己的工作会话处同样追加；冷会话从日志折出来，不需要回写。

### 3.3 要改什么，一句话一条

1. **加投影与事件**（上面那条），让任何原生面读得到"这是哪个 Bot 的会话"。
2. **预设不再承载身份**（第四节），`anbot-preset-*` 克隆与 `preset-copies/` 退出。
3. **模型与权限的入口**：`conversation.input.model` / `.permission` 在 Bot 会话里继续保持 `Nothing`（`index.js:1851-1855` 已经如此），理由不变——Bot 的模型与权限存在 Bot 身上，逐会话重铺的逻辑（`models.js:549-570`、`permissions.js:101-120`）继续跑。以后要改，给 Bot 详情页加一个 `settings.general.item` 或一页 `settings.section`，改 Bot，不改会话。
4. **界面露出**：行首头像（`sidebar.session.row.leading`）+ 头动作 chip（`conversation.session.header.actions`）+ 侧栏行（`sidebar.panellist`）。三处都是加位，不需要替换任何原生组件。

## 四、预设：怎么声明、怎么选，以及三个预设

### 4.1 声明与选择的机制

- **声明**：一行插件配置。`packages/preset/agent-preset/src/index.ts` 的 `AgentPreset` 是一个 Cordis 插件类，`Config = {id, name, description, order, plugins: array(any)}`（`plugins` 必填），初始化时 `yield await this.ctx.agentPresets.register(this.config)`。所以 profile 里两行就够：`{id: agent-preset-registry, name: '@deepseek-ai/dsh-agent-preset-registry', config: {default: <id>}}` 加若干行 `{id: …, name: '@deepseek-ai/dsh-agent-preset', config: {id, name, plugins}}`。可运行的真例：`snapshots/session/subagent-agent-preset/cordis.yml:4-37`（默认 `parent`，另有一条 `reviewer` 组合 `dsh-persona`、`dsh-tool-fs`、`dsh-tool-subagent` 且 `allowedAgentPresets: [reviewer]`）。
- **选择**：`agentPresets.select(agent, id)`（`packages/preset/agent-preset-registry/src/index.ts:364`）往会话日志追加 `agent-preset/selected`；**一旦开过轮次就锁定**，抛 `agent-preset/locked`（"This session has already started"）。建会话时给 `agentPreset`（`session-controller/src/types.ts:268-277`）或按 `webhook/src/session.ts:106-140` 的序列 `resolve` + `acquireScope` + `mount`。
- 枚举：`list()`（registry:196）、`readDocument(id)`（:231，把预设声明导成插件行 YAML）、`resolve(id?)`（:216）、`recompose(ctx, id)`（:347）、`mount`（:277）。客户端显示：`conversation.session.header.actions` 的预设 chip（`ui-agent-preset/src/client/index.ts:229-236`）。

### 4.2 插件能不能在运行期注册预设？

**能，而且 Anbot 今天就是这么干的。** `AgentPresetRegistry.register(definition)` 是公开方法（registry:104），行为是"注册并立即装载；装载失败会以 `broken` 留在名册里，不向调用方抛"。Anbot 的每 Bot 克隆就是它：`bot-presets.js:144-145` 调 `service.register({id: binding.id, name: 'Anbot · <base>', plugins})`，`roster.js:412` 生成 `anbot-preset-<uuid>`。

所以问题不是"能不能"，而是"该用哪种"。三条路线的成本：

| 机制 | 怎么落 | 成本 | 适合 |
|---|---|---|---|
| 运行期 `register` | 插件代码在启动或需要时注册 | 定义不在 profile 里，重启后要重新注册（Anbot 用 `restoreBotPresets` 兜）；生命周期要自己管（`bot-presets.js` 的 `mounts`/`teardown` 就是这套负担）；`readDocument` 可读、`broken` 可诊断 | 每用户不同、要随数据生成的预设 |
| profile / bundle patch 行 | 写进 `ds-bot/cordis.patch.yml` 的插入段，随 profile 起 | 声明式、可读、在 DSH 自己的预设设置页可见、不需要任何注册代码；但要跟 app/profile 版本一起发，插件行名与 DSH 版本绑定，用户手改 profile 时可能冲突 | **固定的产品默认值** |
| `plugin_manager` | 用户自己装插件包 | 面向用户装包，不适合当产品默认 | 用户自带 |

**结论**：三个能力预设写进 `ds-bot/cordis.patch.yml`（Anbot 现在就在这个文件里做 `ui-settings-general` 禁用与技能提供者插入，`ds-bot/cordis.patch.yml` 全文 34 行），**退役每 Bot 克隆预设**。理由：三个预设是产品默认、跨用户一致、不该随运行时数据变形；克隆机制带来 `preset-copies/` 文件、装/卸生命期、引擎行替换（`bot-presets.js:11` `ENGINE_ROW_NAMES`）这一整套，换来的只是"每 Bot 一个预设 id"，而身份本来就不在预设里（4.3 末段）。

### 4.3 三个预设

原则：预设只决定**这一个 Agent 手里有哪些插件行**（也就是哪些工具、哪些技能来源、能不能派 subagent、有没有工作流引擎）。粗粒度只分三档；细粒度（某个 Bot 关了某个工具）继续由 `tools.js` 的逐会话遮罩做（`hideBotUnusedTools` :2860、`filterAssembled` :2941），两者不冲突：预设是"这个类允许拥有什么"，遮罩是"这个 Bot 现在要不要"。

| id | 名称 | 给谁 | 组合的插件行 | 不装 |
|---|---|---|---|---|
| `anbot-lead` | Anbot · Main Bot | Main Bot（最高权限，能改团队） | 文件读写、shell、web 搜索/抓取、待办与计划、`ask_user`、`dsh-tool-subagent`（`allowedAgentPresets: ['anbot-lead', 'anbot-bot', 'anbot-lite']`）、工作流引擎行、技能提供者 | — |
| `anbot-bot` | Anbot · 专业 Bot | 专业 Bot（能改自己，不能改别人） | 同上，但 `subagent` 行不带团队管理类子预设；保留工作流引擎 | 团队管理类工具、`lead` 专属行 |
| `anbot-lite` | Anbot · 只读 | 观察、评审、检索类角色；也给本地 CLI 路由用 | 文件只读、web 搜索/抓取、待办 | shell、subagent、工作流引擎、写盘 |

三条预设共用同一套提示词：`bot-team-rules` / `bot-identity` / `bot-workflows` 是 Anbot 的插件行（不是预设里的行）在 `prompt.js:219-247` 注册的，任何预设的会话都拿得到。所以预设里**不放 persona 前缀**。

**Bot 怎么选**：Bot 资料上加一个能力字段（`capability: 'lead' | 'bot' | 'lite'`），建会话时映射成 `agentPreset: 'anbot-<capability>'` 传给 `sessionController.create`；现有的 `bot.agentPreset` 字段（`roster.js:330`、`:425`、`:459`）保留，值从"克隆 id"改成三条共享 id 之一。旧数据迁移：`binding.base` 已记录基础预设，按基础预设 + 是否 Main 映射到三条之一。

**身份为什么留在预设外面**：DSH 的 persona 行只能给"这一段文本"，而文本装在预设里就被所有装这个预设的会话共用（`packages/preset/persona/src/index.ts` 模块注释：预设自己不能挂提示词注册表，"没有自己的一行，预设就只能改一个 Agent 的工具，永远改不了它的身份"）。Anbot 要的是"每个 Bot 各不相同"，所以身份继续走 `prompt.js` 的按会话注入；预设只提供能力边界。另一条硬约束让这事没有别的选择：`agentPresets.select` 在会话开过轮次后锁定（registry:364），而 Bot 的名字、角色、指令随时会被主人改——这些必须能改，所以不能落在预设里。

## 五、三段实施

每段都能单独发布、单独回滚。顺序固定：1 → 2 → 3，后一段依赖前一段的投影与原生入口。

### 切片 1：Bot 进原生侧栏，Bot 聊天就是原生会话

**目标**：关掉 Anbot 的左列，Bot 以原生侧栏行出现；点一行，中间是原生会话。

改动（文件级）：

- `ds-bot/src/features/team/host/bot-identity.js`（新）：`anbot/bot` 事件类型声明、`anbotBot` 投影定义（`{key:'anbotBot', stateVersion:1, init, apply}`）、`markBotSession(sessionId, bot)`（append 后等一轮折叠）。
- `ds-bot/src/features/team/host/roster.js:156-176`：`createSession` 成功后调 `markBotSession`；群会话、后台会话的建会话处同样调用。
- `ds-bot/src/features/team/client.bot-panels.js`（新）：`sidebar.panellist` 每个 Bot 一条（`id: 'bot:<id>'`、`order` 按 Main/专业排）、`main` 键 `bot:<id>` 复用现成 `BotCard`、`conversation.session.header.actions` 身份 chip、`sidebar.session.row.leading` 头像（读 `projectionValues.anbotBot`）。
- `ds-bot/src/client/index.js:1764`：撤掉 `shadow('sidebar.workspaces', …)`（TeamSidebar 不再挂）；`:1717`/`:1736` 的 `lead:`/`bot:` 面板注册保留，但入口交给 panellist。
- 开关：沿用 `ds-bot/src/client/features.js:8` 的 feature 开关把旧左列关掉，一个开关翻回。

依赖：无。测试：投影折叠单测（照 `ds-bot/test/` 里 side-chat 锚点用例的写法）、`node scripts/build-client.mjs --check`、`npm run lint`、smoke。回滚：翻开关，旧左列回来，`anbot/bot` 事件无害留着。风险：Bot 会话同时出现在原生列表（按 `cwd` 分组）与 panellist 行 → 双入口；用行首头像与同一条会话缓解，是否接受见第七节第 1 问。

### 切片 2：面板与设置原生

**目标**：右栏那几个面板（案卷、知识、用量、计划）变成真正的 tab 类型；设置页变成原生设置页。

改动：

- `ds-bot/src/features/panels/client/*`：用 `ctx.sidebarRightTabs.register({id, kind, title, guide, patterns})` 注册案卷、知识、用量、计划四类（`packages/client/ui-sidebar-right/src/client/tab-registry.ts:94/253`），开页改走 `openResource` / `openTab`；删 `index.js:1772-1773` 的 guide 兜底与标题替换，把 DSH 自己的 guide 页还回去。
- `ds-bot/src/features/settings/client/*`：每页一条 `settings.section`（`id`/`order`/`label` 带导航身份，语言变了重新注册），删 `installSettingsShell`（`features/settings/client.settings-shell.js:405`）与 `settings.trigger`/`settings.launcher` 的替换（`index.js:1790`、`:1793`）。
- `ds-bot/cordis.patch.yml`：移除 `ui-settings-general` 的 `disabled: true` 与其注释（那条注释的理由"Anbot 的设置壳占着座位"在这一段后不再成立）。
- `conversation.view` 的语义先验：验得过就迁页签，验不过把入口放进 Bot 面板。

依赖：切片 1（面板按 `anbotBot` 取 Bot）。测试：右栏注册冲突用例（同 band 抢占会抛，要断言我们不抢）、设置页注册与语言切换重注册、`--check`、smoke。回滚：`ds-bot/cordis.patch.yml` 恢复禁用行、开关切回弹窗式设置。风险：撤掉 guide 兜底的那一刻，DSH 自己 guide 页的渲染要确认（`sidebar.right.tab.guide` 是 chain, session）。

### 切片 3：三个预设，退掉皮肤

**目标**：能力用三条共享预设表达，`surface.js` 的双皮、经典模式、皮肤样式全部退场。

改动：

- `ds-bot/cordis.patch.yml`：加三条 `@deepseek-ai/dsh-agent-preset` 行（4.3）；`agent-preset-registry` 的 `default` 不动。
- `ds-bot/src/features/bot-spec/host/bot-presets.js`：删克隆/装载/卸载；`roster.js:412` 改为能力映射；Bot 资料加 `capability`，旧 `binding.base` 迁移。
- `ds-bot/src/client/surface.js`：删掉 `groupsFor` 的双组开关、`surfaceGroups`、`readMode`/`writeMode`（`freePriority` 还有用，挪走保留）；`index.js:2006` 的 `surfaceGroups({…})` 调用与 `:2042` 的 `reconcile` 改成单组。
- 删：`BotReturn`（`features/sidebar/client/sidebar.js:1112`）、经典模式菜单项（`features/account/client/account-menu.js:209`）、设置里的 Bot 模式开关（`features/settings/client/settings.js:344`、`:388`）、`index.js:1812-1841` 的消息格重画、`styles.js` 的 `SHELL_CSS`/`CONVERSATION_CSS` 里重画 DSH DOM 的部分（保留 Anbot 自己组件的样式）。
- 迁移见第六节。

依赖：1、2。测试：能力映射与迁移的纯函数单测、`--check`、lint、smoke；浏览器测试跑一遍原生会话的打开与发送。回滚：`cordis.patch.yml` 去掉三条预设行、恢复 `features.js` 开关；数据侧保留 `preset-copies/` 一个版本（只停读写，不删目录）。风险：预设锁定（registry:364）意味着改能力只影响**新会话**与"新 part"，得在界面上说清楚，见第七节第 5 问。

## 六、退休什么，存量状态怎么迁

**退休清单**

| 退休对象 | 位置 |
|---|---|
| 双皮模式机 | `ds-bot/src/client/surface.js` 全文；`ds-bot/src/client/index.js:82` 的导入 |
| 左列 `TeamSidebar` 与层级分组 | `features/sidebar/client/sidebar.js:487` 起 |
| 头部整条替换 | `ds-bot/src/client/index.js:1576` |
| 消息格重画 | `ds-bot/src/client/index.js:1812-1841` |
| 右栏 guide 整页 | `ds-bot/src/client/index.js:1772-1773` |
| 设置整壳 | `features/settings/client.settings-shell.js:405` |
| 经典/Agent 切换四处入口 | `features/sidebar/client/sidebar.js:458`、`:1112`；`features/account/client/account-menu.js:209`；`features/settings/client/settings.js:344`、`:388` |
| 皮肤样式 | `ds-bot/src/client/styles.js` 的 `SHELL_CSS`（:16）、`CONVERSATION_CSS`（:1619）、`RETURN_TOKENS`（:2226） |
| 每 Bot 克隆预设 | `ds-bot/src/features/bot-spec/host/bot-presets.js` 全文；`<rt.home>/preset-copies/` |

**存量的 localStorage**（键表见 `ds-bot/src/client/storage.js:1-20`）

| 键 | 处理 | 怎么迁 |
|---|---|---|
| `anbot:surface`（`'bot'`/`'agent'`） | 删 | 升级后第一次启动读一次：若为 `'agent'`，写一条迁移提示（"经典模式已并入同一种界面"），然后删键。不留任何回退到旧皮的路径 |
| `anbot:agent-sessions`（把某些会话标成 Agent 会话的 id 数组，`index.js:162`、`:334`） | 删 | 原生会话没有"模式"，标记失效；一次写入后停止读 |
| `anbot:sidebar`（自画侧栏宽度，`frame-layout.js:113`/`:122`） | 删 | 宽度归原生侧栏；不尝试回灌，避免首帧跳动 |
| `anbot:sidebar-tiers`（层级折叠，`features/sidebar/client/tier-collapse.js:12`） | 删 | 层级本身退役 |
| `anbot:prefs` 里的主题/皮肤字段 | 删主题部分 | 保留动效偏好（`data-bt-motion` 还有用） |
| `anbot:unread`、`anbot:seen`、`anbot:reactions`、`anbot:browsers`、`anbot:drafts`、`anbot:rescuedDrafts` | 保留 | 这些是数据，不是界面形态 |

**每 Bot 的视图状态**：今天"案子/知识/计划"这些页签状态跟着 `TeamSidebar` 的本地状态走，没有独立的持久化键（查过 `storage.js` 的全部键，没有视图状态键）。切片 2 把面板改成原生 tab 后，页签的开合由 DSH 的右栏自己记（`ui-sidebar-right` 有 `persistence.ts`），Anbot 不再维护；若旧版本残留未知键，按 `anbot:` 前缀白名单外的键在切片 3 一次性清掉。

**`preset-copies/` 文件**：切片 3 上线后只停读写，目录保留一个发布周期，便于回滚到旧版本；一个周期后由升级脚本删除。

## 七、要维护者定的问题

每条都写了我的默认答案；没有答复就按默认走。

1. **Bot 的会话要不要出现在原生会话列表里？** 会——它就在用户的工作区/目录下，原生按 `cwd` 分组列出来（`tree.ts:325`）。默认：接受。副作用是同一个会话有两个入口（panellist 行 + 列表行），用行首头像与同一条会话让它读起来是一件事。若不可接受，最小可行补法是让 Bot 会话建在专用目录下（未分组桶），或者向 DSH 提"列表里隐藏某会话"的能力——那是一条 DSH 变更，不在本次范围。
2. **Bot 会话要不要露出原生模型/权限选择器？** 默认：不露（保持 `index.js:1851-1855` 现状）。理由：Bot 的模型与权限是 Bot 的属性，露出来会让"改会话"和"改 Bot"两个入口互相打架。要改就改 Bot 资料页。
3. **`anbot-lead` 要不要设成 profile 默认预设？** 默认：不设。保留 DSH 的默认，Anbot 建会话时显式传预设（`sessionController.create({agentPreset})`）；用户自己在 DSH 里开的会话不受影响。
4. **会话内那几个视图页签（聊天/案子/知识）去哪？** 默认：`conversation.view` 先验；验不过就把它们并进 Bot 面板与右栏，不另造页签条。
5. **预设锁定怎么向用户解释？** 默认：Bot 详情页显示当前能力与"新建会话生效"的说明；Anbot 的"新开一段"本来就存在（团队按群任务/后台任务分段），改能力后新段自然用新预设。
6. **本地 CLI 路由要不要占第四个预设？** 主人说过预设不宜过多。默认：不占，本地路由复用 `anbot-lite` 的能力边界，它自己的工具表与上下文本来就不走 DSH 的 agent loop（AGENTS.md 的说明）。这条若与"本地路由需要独立工具集"冲突，相当于放弃"三个"的上限，需要主人点头。

## 不做什么

- 不 fork DSH，不改安装好的 DSH；需要 DSH 改的地方另开 DSH 分支并同步 pin 版本（AGENTS.md 硬规则 1）。
- 不引入第二个 Agent Runtime。
- 不另造第二根侧栏、第二个会话头、第二套设置页。
- 不再为每个 Bot 克隆预设（表里的既有机制而不是目标）。
- 不重画 DSH 自己的 DOM；Anbot 的 CSS 只作用自己的组件。
- 本 PR 不写代码。

## 已知限制

- 原生分组只按工作区（`locales.ts:149-152`），"Main Bot / 专业 Bot / 群聊 / Agent 会话"的层级只能用 panellist 的 `order` 表达，列表里不再有层级标题。
- 预设一旦开轮次就锁定（`agent-preset/locked`，registry:364），改能力只影响新会话。
- `sidebar.panellist` 的标签由注册方提供，语言切换时要重新注册，形态在切片 1 里先验（同类本地化要求见 `ui-settings/src/client/contract/slots.ts:57-96`）。
- 重新打开 `ui-settings-general` 后，DSH 自己的设置入口与 Anbot 的页会在同一面板里并列，需要产品文案收口。
- 团队看板只能留在 `shell.overlay`；它不是原生"团队"概念的一部分。

## 变更

- 2026-12-12：首稿。盘点原生槽位（116 条目录 + 六个相关声明文件），逐块给 Anbot 现有界面定去向，设计 `anbotBot` 会话投影与三个共享预设，给出三段实施与退休迁移表。
