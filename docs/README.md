# Anbot 文档导航

文档只有一张地图：就是这份 `docs/README.md`。新文档先在这里登记，不另建索引。

## 新代理从这里开始

按这个顺序读，不要跳：

1. **规则**：[AGENTS.md](../AGENTS.md) → [在 Anbot 做事的规矩](agents/working-rules.md)（简表；要改一条规矩、或拿不准负责人定过什么，查[决定账](agents/decisions.md)）→ [检查一个可点原型](agents/prototype-checks.md) → [参与开发（中文）](../CONTRIBUTING.zh.md)。界面改动先看 [UI 设计标准](design/ui-standard.md)。
2. **流程**：[Anbot 开发流程](../.agents/skills/anbot-dev-flow/SKILL.md)：issue → worktree → 门禁 → PR → 独立评审 → CI → 合并。分诊看 [issue-triage](../.agents/skills/issue-triage/SKILL.md)。
3. **设计说明**：[已定设计目录](plans/README.md)；这轮夜里的五份是 [Superagent 架构](plans/2026-12-02-superagent-architecture.md)、[工作流插件化](plans/2026-12-02-workflow-plugins.md)、[工作流运行](plans/2026-12-01-workflow-runs.md)、[进化与养成](plans/2026-12-03-evolution-and-grades.md)、[群聊 Goal](plans/2026-11-01-group-goal.md)。产品方向看 [愿景（中文）](vision.zh.md)。
4. **契约和词表**：[GLOSSARY.md](../GLOSSARY.md) 定名字；[桌面端数据契约](design/data-contract.md) 定页面读写的字段和状态。
5. **组件**：[共用组件与变量](design/components.md)；[UI 设计标准](design/ui-standard.md) 是准绳。
6. **开发说明**：[docs/dev/](dev/) 下每个功能一块怎么跑、怎么验、踩过什么坑。
7. **坑**：[DSH 客户端外壳的坑](agents/client-shell-traps.md)；原型页面的坑在 [检查一个可点原型](agents/prototype-checks.md) 的「页面才会暴露的坑」。
8. **确认界面**：[桌面端界面原型（2026-12-04）](design/desktop-prototype/README.md)，含可点 HTML、源码和三张总览截图。

## 这份地图里每份文档做什么

### 契约、词表与组件

| 文档 | 做什么 |
|---|---|
| [GLOSSARY.md](../GLOSSARY.md) | 一个概念一个名字；英文名、中文名、一句定义、代码或设计说明的位置 |
| [决定账](agents/decisions.md) · [在 Anbot 做事的规矩](agents/working-rules.md) | 负责人定过的每一件事：日期、原话、决定、现状，只往后加；简表只列现在有效的规矩，每条带决定账的编号 |
| [桌面端数据契约](design/data-contract.md) | 桌面页读写的字段、类型、来源和三个状态：已有、这次做、还没接 |
| [共用组件与变量](design/components.md) | 现成的按钮、分段、开关、卡片、侧栏、菜单、列表行、标签、左栏；ui-standard 的变量和用途 |
| [UI 设计标准](design/ui-standard.md) | 颜色、字体、间距、圆角、阴影、动效、组件规格、文案和无障碍 |
| [架构决策](../ARCHITECTURE_DECISIONS.md) | ADR：DSH 底座、任务与记忆、工作流、三层、证据门槛，以及 2026-12-05 的默认做法 |

### 上手与使用

| 文档 | 做什么 |
|---|---|
| [README（中文）](../README.zh.md) · [README (English)](../README.md) | 项目简介、安装（桌面应用 / DSH 插件 / Docker）、核心功能与设置入口 |
| [已知问题（中文）](known-issues.zh.md) · [Known issues](known-issues.md) | 常见问题与恢复步骤 |
| [内置用户手册](../ds-bot/src/features/skills/host/skills/anbot-manual/SKILL.md) | 随插件分发的 `anbot-manual` 技能和分主题参考 |

### 模块说明

| 模块 | 说明文档 | 职责 |
|---|---|---|
| `ds-bot/` | [ds-bot/README.md](../ds-bot/README.md) | 核心 DSH 插件：服务端宿主、浏览器界面、`auto` 搜索 |
| `app/` | [app/README.md](../app/README.md) | 独立桌面应用：窗口、首次启动与导入、安装包与更新 |
| `mobile/` | [mobile/README.md](../mobile/README.md) | Expo React Native 客户端与浏览器远程导出 |
| `link/` | [link/README.md](../link/README.md) | 端到端加密连接协议与自建中转服务器 |
| `browser-plugins/` | [browser-plugins/README.md](../browser-plugins/README.md) | 可选交互式浏览器后端 |
| `docker/` | [docker/README.md](../docker/README.md) · [README.dev.md](../docker/README.dev.md) | Docker 部署与容器化开发环境 |

### 产品、架构与安全

| 文档 | 做什么 |
|---|---|
| [愿景（中文）](vision.zh.md) · [Vision (English)](vision.md) | 产品定位、两种形态、核心要求与取舍 |
| [安全模型](../SECURITY_MODEL.md) | 信任边界、资产分级、威胁模型与现行防护 |
| [视觉资产地图](anbot-assets.md) | 品牌、模型人格、头像、动效和源文件的现状与缺口 |
| [DSH 让步总账](plans/2026-10-13-dsh-concessions.md) | 因 DSH 自身限制所做的让步与当前边界 |
| [改名迁移表](plans/2026-12-06-rename-to-anbot.md) | 内部名字全部换成 Anbot：名字表、数据怎么搬、旧工作区、旧手机端和旧团队怎么认 |
| [已定设计目录](plans/README.md) | 按领域分类的核心功能设计文档 |
| [架构速览](#架构速览) | 一张请求路径和模块边界图 |
| [Super-agent 层对表](plans/2026-12-06-superagent-layer.md) | Super-agent 原文的九个想法各落在哪个模块上，哪些已有、哪些缺 |
| [插件架构](plans/2026-12-06-plugin-architecture.md) | 功能一个文件夹加一份清单，核心扫描登记；五类归位、信任两层 |
| [交互](plans/2026-12-06-interaction.md) | 群聊四条规则、打扰预算、两道模型把关 |

### 架构各批设计说明（2026-12-05）

第 0–5 批的七份说明均为草案，待负责人确认；先收在[已定设计目录](plans/README.md)：

| 文档 | 回答什么 |
|---|---|
| [Superagent 骨架](plans/2026-12-05-superagent-base.md) | 草案。第 0 批 #81：三层、专业 Bot 的交互隔离、工单 + 授权、六态汇报、按 Bot 治理、工作区第一片 |
| [统一数据源](plans/2026-12-05-unified-data-source.md) | 草案。第 1 批 #82：Markdown 本地库、记录格式、作用域、可重建索引、多设备合并 |
| [规范层](plans/2026-12-05-norms-layer.md) | 草案。第 1 批 #82：完成、证据与评法；pstack 采纳、开工前调研、真实评测 |
| [可视化](plans/2026-12-05-visualization.md) | 草案。第 2 批 #83：路线、项目、团队三种视图；图鉴、负责人页、会话星图；控制动作与原型门槛 |
| [账号与中转站](plans/2026-12-05-accounts-and-relay.md) | 草案。第 4 批 #85：账号接中转站，默认用中转站的模型；不登录也能用；密钥存放与额度显示 |
| [安卓独立运行与 SSH](plans/2026-12-05-android-and-ssh.md) | 草案。第 5 批 #86：安卓 spike、硬限制、电脑间 SSH 的桌面端入口 |
| [技能系统](plans/2026-12-05-skills-system.md) | 草案。第 3 批 #88：命名与名称库、图标、配装、来源登记、漏触发与熟练度 |

### 其它文档

| 文档 | 做什么 |
|---|---|
| [系统架构](architecture.md) | 进程、请求路径和模块边界 |
| [消息与回合蓝图](design/architecture.md) | 消息、回合和交付的设计细节 |
| [个人 AI OS](design/personal-ai-os.md) | 系统级目标和部署配置 |
| [Bot 运维](design/bot-operations.md) | Bot 的运行、恢复和运维 |
| [Orca](design/orca.md) · [Orca 运行手册](design/orca-runbook.md) | 外部事务模式的参考与运行手册 |
| [工作流运行视觉稿](design/workflow-run.html) | 工作流运行的页面设计稿 |
| [竞品对比](design/agent-comparison.md) | 外部 agent 产品的对比 |
| [开发与运行手册](development-and-runbook.md) | 手动开发、测试台和运行 |
| [能力与扩展](capabilities-and-extensions.md) | 能力包、技能和扩展 |
| [插件开发](plugin-development.md) | 插件接口和开发方式 |
| [自我维护](self-maintenance.md) | 仓库自身的维护流程 |
| [代码复用登记](reuse/README.md) | 外部代码的采纳证据和登记 |
| [Issue tracker](agents/issue-tracker.md) · [Triage labels](agents/triage-labels.md) | issue 在哪里、标签怎么用 |
| [DSH 客户端外壳的坑](agents/client-shell-traps.md) · [检查一个可点原型](agents/prototype-checks.md) | 外壳和原型检查的坑 |
| [桌面端界面原型](design/desktop-prototype/README.md) | 已确认的可点原型、源码和截图 |

### 开发、发版与说明

| 文档 | 做什么 |
|---|---|
| [参与开发（中文）](../CONTRIBUTING.zh.md) · [Contributing](../CONTRIBUTING.md) | 环境、测试命令、分支与 PR 规则、发版步骤 |
| [开发说明（docs/dev）](#开发说明docsdev) | 每个功能怎么跑、怎么验、踩过的坑 |
| [更新日志](../CHANGELOG.md) | 各已发布版本的用户可见变更；PR 不改它 |

## 开发说明（`docs/dev/`）

今天只有下面几篇；每个 PR 随交一份，把自己的行加进这张表。

| 文档 | 这块讲什么 |
|---|---|
| [文档地基（2026-12-05）](dev/2026-12-05-docs-foundation.md) | 这一包文档怎么跑、怎么验、踩过的坑 |
| [全景技能](dev/overview.md) | 按需加载的 `anbot-overview`、七节快照的来源与预算、遮罩豁免、验证与已知限制（#185） |
| [工作台与模块页](dev/workbench.md) | 工作台的宿主记录与接口、卡片墙和模块页、怎么跑和验证、踩过的坑 |
| [记忆库整页](dev/memory-library.md) | 全团队记忆的一页读取、冻结/召回体检、置顶/忘记/撤销与台架验证（#158、#42） |
| [会话星图开发说明](dev/star-map.md) | 事件 → 轨迹 → 星、组件接口、星图摘要与验证步骤 |
| [发版前真机检查](dev/release-checklist.md) | Windows / macOS / 插件版 / Android 发版前的真机验收清单 |
| [签名与信任说明](dev/release-signing.md) | 各平台签名状态、首次安装放行、Android 上传密钥与签名验证 |
| [源码分发检查](dev/source-distribution-checklist.md) | 源码分发包的检查清单 |
| [左栏](dev/left-column.md) | 三层金字塔、固定入口、底栏与账号菜单、手机端页面的实现与验证 |
| [专业 Bot 库](dev/bot-library.md) | 条目数据、用户条目、按需建、接口与冒烟步骤 |
| [按名字运行工作流](dev/workflow-by-name.md) | 参数声明、三处作用域、Bot 上的挂载、两个新工具与提示段（#71） |
| [工作流预算](dev/workflow-budget.md) | 定义头与 Bot 默认预算、按成员计量、到预算停下并询问、继续 / 停止两条路、保存与设置（#74） |
| [图鉴与成长](dev/dex.md) | 成长证据、品级、图鉴读模型与四个接口；页面的卡片墙、名册、完整详情（标签、配装、形态、家谱、名言、词条、进化）、备注与验证 |
| [负责人页](dev/lead-page.md) | 路径的读取与排序、平面 / 3D / 会话三种星图、步骤表与步骤卡片、验证步骤与坑 |
| [负责人能力](dev/lead-capability.md) | 六步技能、负责人自己的 Goal、六项验收凭据、`lead-acceptance` 与名册字段的实现与验证 |
| [工单与六态汇报](dev/tickets.md) | 工单四字段、六态报告的读取与旧状态对应、受信任文件夹、专业 Bot 的交互隔离、验证步骤与坑（#81） |
| [专业 Bot 的卡片](dev/bot-card.md) | 任务、证据、技能与最后一句的读取，`bot:<id>` 页面、归档与告诉负责人，验证步骤与坑 |
| [工作流打法与预设配方](dev/workflow-authoring.md) | 调用规则提示段、内置打法技能、专业预设的样例配方与建 Bot 时的挂载（#73）；动作清单见 [workflow-authoring-checklist](dev/workflow-authoring-checklist.md) |
| [定时任务触发工作流](dev/workflow-schedule.md) | 设置表单里的绑定、到点由宿主直接启动、定义的消失与变化、提醒那一轮的工具禁令（#72） |
| [套餐](dev/plans.md) | 套餐记录、只读 `plan` 接口、套餐页与账号菜单入口的实现与验证 |
| [工作流运行卡](dev/workflow-run.md) | 对话卡与窄卡步骤流、待确认计划行、桌面端截图步骤与踩坑 |
| [工作流日志与续跑](dev/workflow-journal.md) | 只追加的链式日志、校验、上限与保留、续跑登记、`workflow_resume` 与运行卡上的续跑（#68） |
| [工作流提问与补写](dev/workflow-escalate.md) | `escalate` 与 `hole` 的能力与上限、提问卡与唤醒、`workflow_answer` / `workflow_fill_hole`、恢复时重放补写（#69） |
| [解读](dev/intent-reader.md) | 解读的触发、固定格式、每日上限、纠正与工单携带的实现与验证 |
| [技能台账](dev/skill-ledger.md) | 按天追加的轮次文件、三态与熟练度、`expect_skills`、`skill-ledger-view` 只读接口与台账页面 |
| [顾问](dev/advisor.md) | 一次宿主消费的模型调用、五个时刻与开关、摘要边界、意见与采纳记录、详情与设置里的界面（#111） |
| [功能开关](dev/feature-flags.md) | 21 个 `anbot:*` 开关各管什么、默认开还是关、perBot 与 toolPrefixes 两层开关怎么关（接口名与插件页） |
| [建 Bot 草案卡](dev/build-bot-proposal.md) | 一句话到六件事、草案的修改与两种终态、Agree 走既有建 Bot 逻辑、mock 与验证步骤（#98） |
| [工作流引擎](dev/workflow-engine.md) | `ds-bot/workflow-engine` 第二入口、与基础引擎对等、七个能力开关、登记接口与台架开关 |
| [Agent 预设副本与桌面覆盖层](dev/preset-copies.md) | 副本文件、引擎行、`engine-row.yml` 迁移、提示与更新、验证步骤 |
| [冒烟测试里的工作流与聊天](dev/smoke.md) | 长工作流跑着时聊天那一步等什么、为什么偶发、怎么判断 |
| [启动窗口到团队页面的交接](dev/start-handoff.md) | 交接和入场怎么在开发目录的桌面端上录下来核对、六种情况各该看到什么、踩过的坑 |
| [账号：邮箱和验证码登录](dev/account.md) | 模拟账号服务、登录怎么在桌面端走一遍、接口约定和验证、踩过的坑 |
| [状态条](dev/status-bar.md) | 会话事件到行的读法、展开与折起、群聊一人一行、台架脚本与截图、踩过的坑（#161） |
| [回复分层](dev/layered-replies.md) | 回复先说人话、数据进一张 `dsh-ui` 分层卡：提示词与手册、文字的退路、台架挂渲染器、三种卡与验证、踩过的坑（#162） |
| [统一数据源与知识库](dev/unified-data-source.md) | `dataSource` 五个接口、`library/` 记录与作用域、合并的原子性、FTS5 索引重建、记忆适配、自带知识的登记与知识库页面（#82、#160） |
| [数据目录与复制守卫](dev/data-directory.md) | 数据目录的位置与 `<data>/bot` 的来历、复制出来的安装如何被挡在原来的文件夹外、开关与台架验证（#266） |
| [更新日志](../CHANGELOG.md) | 各已发布版本的用户可见变更历史 |

## 决定、材料和工作现场在哪

产品、文档和决定只有一个去处：这个仓库；原始材料留在维护者的机器上。找不到的，按这张表放回原处，不另开地方。

| 要找什么 | 在哪 |
|---|---|
| 负责人定过什么、什么时候定的、当时怎么说的 | [决定账](agents/decisions.md) |
| 现在有效的规矩 | [规矩简表](agents/working-rules.md) |
| 每天合了什么、卡在哪（「账本」） | 仓库 Issues 里那张长期的总账工单 |
| 架构决定和它的来龙去脉 | [ARCHITECTURE_DECISIONS.md](../ARCHITECTURE_DECISIONS.md) |
| 某一项功能的设计 | [已定设计目录](plans/README.md) |
| 每个功能怎么跑、怎么验、踩过什么坑 | [开发说明](#开发说明docsdev) |
| 复用了哪些外部代码、许可是什么 | [代码复用登记](reuse/README.md)、[THIRD_PARTY_COMPONENTS.md](../THIRD_PARTY_COMPONENTS.md) |
| 工作树和分支 | 一个分支一个工作树；合并之后在同一步删掉。拿不准能不能删，先跑 `node scripts/worktrees.mjs` |
| 调研原稿、没归档的草稿和中间稿、任务书、测试台架的记录和截图 | 不进仓库：留在维护者机器上的一个文件夹里，按「日期-主题」分子文件夹；仓库里只放从它们得出的结论。定稿要留的原型不一样，归档进 [`docs/design/`](design/) |

怎么保持只有一处：

1. **决定**：负责人定了一件事，谁听到的谁在当天写进决定账。不要先记在自己私有的笔记里。
2. **工作树**：一个合并请求合并了，就在同一步删掉它的工作树；判定脚本说能删的才删。
3. **文档**：新的设计写进 `docs/plans/`，坑写进 `docs/dev/`，决定写进决定账，并在这份地图里登记。
4. **原始材料**：放到维护者机器上那一个文件夹，起名「日期-主题」。

## 架构速览

```text
用户界面（桌面应用窗口 / DSH Desktop / DSH Web / 手机 App / 浏览器远程 / IM / 本地 MCP）
        │
        ▼  POST /api/bot · GET /api/bot/feed · Noise IK 中转 · 127.0.0.1:8797/mcp
ds-bot 服务端宿主（ds-bot/index.js + ds-bot/src/host/）
  ├── 团队与状态：roster · store · home-lock · feed · usage
  ├── 对话与执行：turns · delivery · parts · steward · bot-tasks · handoffs · btw
  ├── 群聊协作：groups · ledger · goals · tasks · group-search
  ├── 记忆与学习：memory · memory-review · memory-tidy · learning · chat-index
  ├── 能力与隔离：tools · capabilities · builtin-packs · connectors · secrets · permissions · privacy
  └── 外部桥接：local-agents · browser · computer · im · phone · mcp-server · deepseek-services
        │
        ▼  仅通过公开插件 API（不修改 DSH）
DeepSeek Harness（DSH 引擎：Agent 循环、Session 存储、模型服务、基础工具与插件系统）
```

- **单 Bot 单连续对话**：每个 Bot（含本地 Agent CLI）对外只有一条连续对话；上下文接近上限时由上下文管家自动压缩或换段，旧段归档可搜；耗时任务走后台异步任务。
- **配置隔离**：每个 Bot 拥有独立保存的配置（模型、思考强度、指令、工作文件夹、权限预设），不同于 DSH 的安装 profile。
- **请求路径**：模型 Bot 走 DSH Agent 循环与模型服务；本地 Agent Bot 走对应 CLI 自身的工具与模型；辅助调用在 Agent 循环外调用模型服务；独立服务（OCR/TTS/ASR）与网页搜索/抓取直接请求对应接口。
