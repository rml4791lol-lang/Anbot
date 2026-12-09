# Anbot 竞品 issue 调研报告

- 日期：2026-11-30
- 调研执行：Anbot 竞品 issue 调研（ZCode 动态工作流，运行 ID `dwf-dwfrun-ddeb2093`；执行窗口约 2026-11-30 01:23–03:19 CST）
- 工作流产出：本报告 + Anbot 公开仓（`rml4791lol-lang/Anbot`）issue **#36–44**（9 张）
- 报告撰写者（本会话）独立核实项见 §1.5；未复核项见 §6
- 修订：2026-11-30 按审读意见修订 12 处（主题类型计数口径、cline 链接 URL 笔误、2 处悬空 §引用、continue 归属、T 编号撞号、票文小节口径、「在案」出处、2 处断言补口径/出处、旧仓票数）；修订后机械复查 4 项全过（见 §1.5 末条）

---

## 0. 结论速览

从 22 家竞品的 issue 区归纳出 **9 个主题**（6 个事故预防型 bug-preempt、3 个功能型 feature），全部立票：

| # | 主题 | 类型 | 落点 |
|---|---|---|---|
| T1 | 发布与更新：装到一半失败要可见、可回退 | bug-preempt | [#36](https://github.com/rml4791lol-lang/Anbot/issues/36) |
| T2 | 本机数据无界增长：体量可见与清理出口 | bug-preempt | [#37](https://github.com/rml4791lol-lang/Anbot/issues/37) |
| T3 | 权限守卫覆盖每条执行入口，规则失效时 fail-closed | bug-preempt | [#38](https://github.com/rml4791lol-lang/Anbot/issues/38)（补进 #8 裁决范围） |
| T4 | Windows/环境首回合链路：PATH 误报与杀软扫描 | bug-preempt | [#39](https://github.com/rml4791lol-lang/Anbot/issues/39)（挂靠 #14） |
| T5 | 手机中继：单点故障预案与自建中继的最小交付 | bug-preempt | [#40](https://github.com/rml4791lol-lang/Anbot/issues/40) |
| T6 | 手机端可操作通知：审批与提问在通知上直接拍板 | feature | [#41](https://github.com/rml4791lol-lang/Anbot/issues/41) |
| T7 | 记忆与注入的「体检」入口 | feature | [#42](https://github.com/rml4791lol-lang/Anbot/issues/42) |
| T8 | 「新起一段」：保留身份地开新会话 | feature | [#43](https://github.com/rml4791lol-lang/Anbot/issues/43) |
| T9 | 本地 CLI 上游版本漂移：版本进健康状态 | bug-preempt | [#44](https://github.com/rml4791lol-lang/Anbot/issues/44) |

被丢弃的主题与原因见 §5。

---

## 1. 调研范围与方法

### 1.1 目标与产出

在 Anbot 开始发桌面安装包、公开仓 v0.0.x 系列刚起步的时点，系统调研 22 家竞品 GitHub issue 区的高频痛点、呼声最高的功能请求与维护者取舍信号，沉淀为：① 本报告（逐家竞品证据 + 主题归纳 + Anbot 现状对照）；② 一批按 Anbot 仓库惯例立票的 issue（#36–44，每张含竞品证据、Anbot 现状核对（或并入背景）、建议、不做什么，多数含验收标准小节）。

### 1.2 选取标准（选样员指令原文）

> 选出约 20 家（18–22）与 Anbot 构成竞争的开源项目，覆盖这些面向：**个人 Agent 与长期记忆、多 Bot 协作、桌面应用与更新渠道、本地/IDE 编码 Agent、IM 机器人接入、插件/技能生态、移动端**。每家给 GitHub 仓库全名（owner/repo）、类别、竞争点一句话。必须包含 block/goose、Cline、OpenCode，以及 OpenClaw、Hermes 对应的仓库；其余自行补齐，并核实每家仓库真实存在、近一年仍有提交（用 gh 或 WebSearch 核实）。

最终选出 22 家，全部经 `gh`/WebSearch 核实存在；其中 `block/goose` 已迁至 `aaif-goose/goose`（旧地址重定向）、`sst/opencode` 已迁至 `anomalyco/opencode`、`chatgpt-on-wechat` 已更名 `zhayujie/CowAgent`，均按现地址收录。

### 1.3 22 家竞品总表

星标数为报告撰写时（2026-11-30）`gh api repos/<name>` 实测；类别与竞争点为选样员口径。

| 类别 | 仓库 | 名称 | 星标 | 最近推送 | 竞争点一句话 |
|---|---|---|---|---|---|
| 个人 Agent 与长期记忆 | openclaw/openclaw | OpenClaw | 395,432 | 2026-11-29 | 同为跑在用户设备上的开源个人 Agent，IM 接入与 ClawHub 技能市场是 Anbot IM 与插件生态的最直接对标 |
| 个人 Agent 与长期记忆 | NousResearch/hermes-agent | Hermes Agent | 266,974 | 2026-11-29 | 「The agent that grows with you」主打长期记忆与自我改进，对应 Anbot 记忆四读法与自我完善目标 |
| 个人 Agent 与长期记忆 | letta-ai/letta | Letta（MemGPT） | 25,586 | 2026-10-18 | 有状态 Agent 平台、自编辑长期记忆，对应 Anbot 记忆存储与整理设计 |
| 个人 Agent 与长期记忆 | mem0ai/mem0 | Mem0 | 69,631 | 2026-11-27 | 即插即用 Agent 记忆层，与 Anbot 记忆读写与自动召回机制竞争 |
| 个人 Agent 与长期记忆 | khoj-ai/khoj | Khoj | 38,284 | 2026-08-02 | 自托管「AI 第二大脑」个人助理 |
| 多 Bot 协作 | crewAIInc/crewAI | CrewAI | 61,364 | 2026-11-29 | 角色化多 Agent 编排框架，与 Anbot「各司其职的 Bot 团队」同思路 |
| 多 Bot 协作 | FoundationAgents/MetaGPT | MetaGPT | 71,519 | 2026-01-21 | 软件公司式多角色协作框架，对应 Anbot 多 Bot 派活树 |
| 多 Bot 协作 | stablyai/orca | Orca | 144,910 | 2026-11-29 | 用自己的订阅跑一支 Bot 车队（桌面+移动+远程），直接对标 Anbot 桌面+手机双形态 |
| 多 Bot 协作 | paperclipai/paperclip | Paperclip | 118,172 | 2026-11-29 | 开源「管理工作中 agents」应用，与 Anbot 团队总览/状态/审批视图竞争 |
| 桌面应用与更新渠道 | aaif-goose/goose | Goose（原 block/goose） | 57,134 | 2026-11-27 | 桌面个人 Agent + MCP 扩展生态，与 Anbot 桌面「装插件扩能力」形态正面竞争 |
| 桌面应用与更新渠道 | janhq/jan | Jan | 46,283 | 2026-11-23 | 本地优先开源桌面应用，自带扩展生态与安装/更新渠道 |
| 桌面应用与更新渠道 | open-webui/open-webui | Open WebUI | 159,810 | 2026-11-27 | 自托管多模型统一入口 + 管道/插件生态，对标 Anbot「统一工作入口 + 插件生态」 |
| 本地/IDE 编码 Agent | anomalyco/opencode | OpenCode（原 sst/opencode） | 229,974 | 2026-11-29 | 既是 Anbot「本地 Agent CLI 接入为 Bot」的典型被接入对象，也是桌面编码场景竞品 |
| 本地/IDE 编码 Agent | cline/cline | Cline | 71,988 | 2026-11-28 | VS Code 内的自主编码 Agent |
| 本地/IDE 编码 Agent | openai/codex | Codex CLI | 136,775 | 2026-11-29 | 终端编码 Agent，本地 Agent CLI 生态主力之一 |
| 本地/IDE 编码 Agent | Aider-AI/aider | Aider | 50,310 | 2026-05-22 | 终端结对编程 Agent（2026-05 后事实冻结，见 §2.4.4） |
| 本地/IDE 编码 Agent | continuedev/continue | Continue | 36,592 | 2026-11-28 | 开源 IDE 编码 Agent（2026-06 final 2.0.0 后停止维护，见 §2.4.5） |
| IM 机器人接入 | AstrBotDevs/AstrBot | AstrBot | 47,725 | 2026-11-29 | 多平台 LLM 机器人平台 + 插件市场，与 Anbot IM 设计几乎同面 |
| IM 机器人接入 | langbot-app/LangBot | LangBot | 19,280 | 2026-11-29 | 生产级多平台 IM Bot 平台，可接入 openclaw/hermes 等 Agent，IM+Agent 组合直接重叠 |
| IM 机器人接入 | zhayujie/CowAgent | CowAgent（原 chatgpt-on-wechat） | 48,134 | 2026-11-29 | 从微信个人机器人长成的个人 Agent Harness，个人 Agent + IM 双面重叠 |
| 移动端 | slopus/happy | Happy | 24,899 | 2026-11-29 | 手机端编排/监控桌面编码 Agent，对应 Anbot 手机 App「远程操控电脑上的团队」 |
| 插件/技能生态 | obra/superpowers | Superpowers | 329,744 | 2026-11-28 | 面向 26+ 款 AI 编程工具的技能框架与方法论，对应 Anbot 技能/能力包生态 |

### 1.4 调研方式（工作流流水线）

| 阶段 | 角色（工作流内命名） | 做了什么 |
|---|---|---|
| 选样 | 选样员 | 按 §1.2 标准产出 22 家清单，`gh`/WebSearch 核实仓库存在、近一年有提交、迁移关系 |
| 逐家调研 | 竞品研究员 ×22（一家一个） | 指令为**只读**：「用 gh（gh api / gh issue list / gh search issues）与 WebSearch 看该仓库的 issues（开放中的 + 近期关闭的）……链接打不开或仓库不存在就如实说明，不要编造」；重点看反复出现的 bug/痛点（含近几个月已修复的）、呼声最高的功能请求、维护者取舍信号；每条给 1–3 条 issue 链接；痛点与功能请求各最多 6 条，「宁缺毋滥」。产出 §2 的逐家材料（共 263 个条目、597 条去重证据链接） |
| 归类 | 归类员 | 把 22 份逐家结果合并成主题清单：每主题含动机、竞品证据、Anbot 现状（引用 `docs/plans/` 与现有 issue）、建议动作、来源竞品；被现有设计覆盖的候选主题丢弃（见 §5.1） |
| 审题 | 审题员 | 对照 Anbot 仓与旧仓全部 issue（Anbot 33 张、rml4791lol-lang/DS-Bot 56 张、#8/#14/#25/#29/#31、Fei2411/DS-Bot#122）与 `docs/plans/` 行号逐条抽查 9 个「Anbot 现状」引用；判定每条立票/不立票/需改写（见 §5.2、§5.3） |
| 起草 | 起草员 ×9（一主题一份） | 按仓库 issue 惯例起草：背景与动机、竞品证据、建议（或「对 Anbot 的建议」）、不做什么，多数另有验收标准与参考小节；Anbot 现状或单列、或并入背景（9 张票的小节名不完全一致，以票文为准） |
| 核证 | 核证员 ×9 | 逐一 `gh api` 验证每张草案引用的竞品链接在册、状态一致，论断与 issue 正文核对（#37 票文自述「链接均经 gh api 逐一验证存在」） |
| 终审 | 编辑主审 | 对设计引用、代码符号、竞品链接、查重逐项实测核实后批准（含基线备注：部分草案引用的工作树行号与 main 分叉，票文加注） |
| 修订 | 修订员 ×3 | 按终审意见改写 3 张（release-update-safety、guard-fail-closed、windows-first-turn） |
| 发布 | 发布员 | 逐张 `gh issue create` 提交 9 张票（2026-11-29T19:15–19:19Z，即北京时间 03:15–03:19） |

### 1.5 报告撰写者本会话的核实记录

以下为本报告撰写会话内实际执行的命令与结果（其余数据采信工作流记录，见 §6）：

- **22 家仓库全部在册**：`gh api repos/<name>` 逐家调用（22/22 成功），星标与 `pushed_at` 见 §1.3 总表。注意 Aider（最后推送 2026-05-22）、MetaGPT（2026-01-21）、Khoj（2026-08-02）、Letta（2026-10-18）四家推送滞后，与各竞品小节的「维护停摆/EOL」叙述一致。
- **16 条主题级证据链接抽查全部在册、标题一致**：`gh api repos/<owner>/<repo>/issues/<n>` 实测 openclaw#204775（open）、openclaw#153426（closed，已修）、hermes#125437（open）、goose#13685（open）、opencode#33356（closed，not planned）、orca#52542（open）、orca#52576（open）、paperclip#19949（closed，已修）、mem0#7598（open）、happy#1908（open）、jan#9137（open）、cline#15901（open）、AstrBot#10822（open）、CowAgent#3918（open）、codex#51601（open）、letta#3270（closed，not planned）。
- **9 张提交票核对**：`gh issue list -R rml4791lol-lang/Anbot` 与逐张 `gh issue view` 确认编号、标题、URL、标签（#38＝enhancement+maintainer，#39＝bug+documentation，#40/#42/#43＝enhancement，#36/#37/#41/#44 无标签）。
- **工作流原始记录**：从 `~/.zcode/cli/rollout/model-io-sess_dwf-dwfrun-ddeb2093-*.jsonl` 提取了选样员、22 名竞品研究员、归类员、审题员、编辑主审、修订员的最终提交内容，作为本报告 §2–§5 的原始材料。
- **全文机械复查（修订时）**：① 646 条带编号 Markdown 链接的文本编号与 URL 逐一比对，0 错位（修订中修复 1 处：§2.4.2 P4 的 cline#4388 曾误指 issues/4384，经 `gh api` 确认 #4388=Fix Checkpoint System Issues、#4384=Fix File Editing Tool Reliability 为两条不同 issue）；② 全文 §引用 14 个编号全部命中标题，悬空 0；③ §0/§3.1/§3.2 的主题类型计数一致（bug-preempt 6、feature 3）；④ 22 个竞品小节 P 条目 132、F 条目 131，合计 263，与 §2 开头自称吻合（唯一非标准为 continue 仅 5 条 F，符合「最多 6 条」规则）。

---

## 2. 逐家竞品调研

> 每家：summary → 痛点（P1–P6）→ 功能请求（F1–F6）。频率/规模与链接均来自该家研究员的调研记录；同一 issue 可能被多个条目引用。

### 2.1 个人 Agent 与长期记忆

#### 2.1.1 openclaw/openclaw — OpenClaw（395,432★）

**Summary**：跑在用户设备上的开源个人 Agent（MIT，2026-11-29 仍在发版），把 AI 助理接入 WhatsApp/Telegram/Discord 等 20+ IM 渠道，配 ClawHub 技能市场。Issue 区体量巨大（5481 open、编号超 20 万、机器人辅助 triage）。痛点集中在渠道插件随日更发版连环损坏、self-update/doctor 不可靠（Windows 尤甚）、记忆子系统静默失效与安全防护误伤；维护者取舍明确：安全设计优先于便利、发版极快但事后补验证、批量关闭不再可复现的旧 issue。

**痛点**：
- **P1 渠道插件随高频发版反复损坏**：发布包缺 runtime sidecar、插件没发布到 npm，用户一升级 WhatsApp/Telegram 就断（2026 年 3–4 月连续多个版本日出现，每个都是发布后数小时到数天内紧急修复）。[openclaw#53247](https://github.com/openclaw/openclaw/issues/53247)（打包回归：缺 light-runtime-api，修复后专门加了 post-publish npm verification）、[#52959](https://github.com/openclaw/openclaw/issues/52959)（渠道插件发布当天根本没发出去）、[#71986](https://github.com/openclaw/openclaw/issues/71986)（一次升级同时丢两个渠道）
- **P2 WhatsApp 连接与投递不可靠**：linking 卡在 logging in、扫码后 401/408/515 登录循环、真实回复被 PENDING_DELIVERY_NOTICE 静默顶替（1 月起持续，#162554 在 2026.9–10 仍有多位用户复现）。[#162554](https://github.com/openclaw/openclaw/issues/162554)（占位通知 24 小时发 15+ 次、真实回复从未送达）、[#4686](https://github.com/openclaw/openclaw/issues/4686)（换号后任何号码无法重新绑定，20 reactions，被 stale 机器人关闭）、[#17669](https://github.com/openclaw/openclaw/issues/17669)
- **P3 self-update / doctor 更新机制不可靠**：更新卡 Activating、gateway stop 失败、doctor 无限挂起、更新半途失败留脏状态，Windows 最严重（近两个月最高频 bug 主题；官方 RCA 统计约 2,700 份升级失败报告、平均更新 23 分钟停机 5.7 分钟）。[#204775](https://github.com/openclaw/openclaw/issues/204775)（维护者 RCA：最大根因是原地替换正在运行的安装，~600 起现场失败；旧 updater 冻结、新行为一律进 src/update/）、[#169844](https://github.com/openclaw/openclaw/issues/169844)（Windows 更新挂死并禁用计划任务，重启后无人管）、[#197083](https://github.com/openclaw/openclaw/issues/197083)（doctor 的验证步骤本身把更新留在半完成态）
- **P4 记忆子系统静默失效**：provenance 机制把 MEMORY.md/USER.md 永久踢出 bootstrap 注入，无警告无日志无恢复入口（单 issue 28 条评论、多位用户复现；2026-09 修复但刻意保留网络污染隔离）。[#153426](https://github.com/openclaw/openclaw/issues/153426)、[#76933](https://github.com/openclaw/openclaw/issues/76933)（用户统计两周边 6 个记忆 bug 单日 filed+closed，提议放缓记忆子系统变更；维护者 4 小时修复速度被点名为正面信号）
- **P5 安全防护误伤正常使用**：SSRF guard 在代理 fake-ip/内网场景拦掉 Discord CDN 附件；ClawHub 的 VirusTotal 扫描 pending 直接 423 拒装插件（2026 年 2–5 月多起；SSRF 类后来给了 ssrfPolicy 配置出口）。[#33086](https://github.com/openclaw/openclaw/issues/33086)、[#39604](https://github.com/openclaw/openclaw/issues/39604)（维护者用嵌套 ssrfPolicy 解决、坚持默认拒绝）、[#53870](https://github.com/openclaw/openclaw/issues/53870)（官方 matrix 插件自己都装不上）
- **P6 Gateway 资源占用失控**：内存锯齿（worker 涨到堆顶再被杀，一天 ~200 次 critical 事件）、基线 RSS ~1.9GB、ARM64 小内存主机启动压力（2026.4 至今反复）。[#159596](https://github.com/openclaw/openclaw/issues/159596)（RSS 峰值 16.6GB；用户发现把配置模型从 56 个砍到 21 个可缓解）、[#181432](https://github.com/openclaw/openclaw/issues/181432)、[#192547](https://github.com/openclaw/openclaw/issues/192547)

**功能请求**：
- **F1 Telegram Business Bot 支持**（business_message/business_connection，2026-02 开至今）。[#20786](https://github.com/openclaw/openclaw/issues/20786)（修复点极小：allowed_updates 加两项；IM 个人助理产品的最直接风向标）
- **F2 exec-approvals 支持 denylist**：「全放行但拦危险命令」而不是 deny-all/allowlist/full 三选一（12 reactions）。[#6615](https://github.com/openclaw/openclaw/issues/6615)（有用户等不及，自建 before_tool_call 钩子拦截）
- **F3 /new、/reset 和每日重置前先跑 agentic 记忆整理**（与 compaction 同等 flush，需求持续半年未被接）。[#45608](https://github.com/openclaw/openclaw/issues/45608)（不对称痛点：compaction 有 agentic flush 而 reset 只有机械 dump）、[#8185](https://github.com/openclaw/openclaw/issues/8185)
- **F4 技能作者自定义 install/update 后的 setup hook**（SKILL.md 声明 setup.script；多位 ClawHub 发布者踩同一坑）。[#80213](https://github.com/openclaw/openclaw/issues/80213)
- **F5 密钥脱敏与 SecretRef 全面化**：agent 能用密钥但读不到密钥；mcp.servers[].env、sandbox.docker.env 等配置位都接受 SecretRef（2026-02 起至少 3 个并行 issue）。[#10659](https://github.com/openclaw/openclaw/issues/10659)（15 评论，「个人 Agent 安全模型的分水岭问题」）、[#76493](https://github.com/openclaw/openclaw/issues/76493)、[#38309](https://github.com/openclaw/openclaw/issues/38309)
- **F6 在聊天界面内列出/切换会话**（/sessions、/session <key>；2026-02 提出，closed 为被 PR superseded 但主分支至今未实现，需求悬置半年+）。[#9959](https://github.com/openclaw/openclaw/issues/9959)（维护者关闭时确认 TUI/仪表盘/agent 工具都有、唯独聊天端没有）、[PR #49914](https://github.com/openclaw/openclaw/pull/49914)（接棒 PR 仍 open）

#### 2.1.2 NousResearch/hermes-agent — Hermes Agent（266,974★）

**Summary**：开源个人 Agent（MIT，2025-07 创建），以统一网关单进程承载 CLI/TUI/Desktop/Telegram 等全部入口，配插件化记忆后端与技能生态。Issue 区流量极大（编号过 16.1 万，大量由 pain-miner/sweeper 自动化机制生成并打 P0–P3 标签），维护者 triage 勤快但取舍毫不掩饰：统一网关大重构压倒一切、记忆多后端路由公开判 wontfix、跨网关 Bot 协作设了极高的可用性门槛后挂起。

**痛点**：
- **P1 Desktop 渲染层重复气泡/丢消息**：持久化 transcript 只有一行、界面渲染两条（或整轮消失），9 月起反复出现、11 月还在连修（至少 6 个直接相关 issue）。[#129993](https://github.com/NousResearch/hermes-agent/issues/129993)（已修，评论区牵出会话恢复路径把已存 turn 重新写进 state.db）、[#127665](https://github.com/NousResearch/hermes-agent/issues/127665)（60 评论主线）、[#161534](https://github.com/NousResearch/hermes-agent/issues/161534)（长工具回合后乐观气泡成孤儿）
- **P2 统一网关重构的合并后长尾**：一次架构押注制造数百个回归（跟踪 issue 记录 324 个问题，截至 11-23 修复 97、未修 223）。[#143547](https://github.com/NousResearch/hermes-agent/issues/143547)（90 评论总账）、[#134889](https://github.com/NousResearch/hermes-agent/issues/134889)（229 评论）、[#155582](https://github.com/NousResearch/hermes-agent/issues/155582)（恢复循环对着已退役会话每 5 秒重试，日志 3560 行）
- **P3 state.db 单写者架构成为全局瓶颈**：先有两波多写者 WAL 损坏事故群（#90837 记 11 起、#100896 记 5 周 4 次，均以 journal_mode=delete 收敛），近期转为写互斥长持锁拖死事件循环。[#156978](https://github.com/NousResearch/hermes-agent/issues/156978)（写锁持有 20–35 秒）、[#145999](https://github.com/NousResearch/hermes-agent/issues/145999)（post-turn 钩子同步读库阻塞事件循环，被 30 秒看门狗杀进程）、[#100896](https://github.com/NousResearch/hermes-agent/issues/100896)
- **P4 Windows 更新/安装流水线脆弱**：失败留半套安装且产品内无自助恢复，只能靠志愿者手敲 PowerShell 配方（一周 15 个 Discord 支持帖 + 约 25 个 issue，5 种失败机制）。[#125437](https://github.com/NousResearch/hermes-agent/issues/125437)（pain-miner 自动聚类的伞型 issue）、[#125350](https://github.com/NousResearch/hermes-agent/issues/125350)（全新安装四连挂：钉死依赖 + 镜像源）、[#52010](https://github.com/NousResearch/hermes-agent/issues/52010)（每次更新都丢 macOS 全盘访问授权，已修）
- **P5 Kanban 并行 worker 编排可靠性**：派发/对账静默吞任务、限流后卡片永久卡死、worker 崩溃（9 月以来至少 6 个开放 issue，2 个 P1）。[#119070](https://github.com/NousResearch/hermes-agent/issues/119070)（被限流过一次再成功的卡片永远等不到 reviewer）、[#119003](https://github.com/NousResearch/hermes-agent/issues/119003)（对账逻辑用畸形占位行覆盖真实任务，已修）、[#145022](https://github.com/NousResearch/hermes-agent/issues/145022)
- **P6 审批/安全护栏双向失误**：smart approval 自动批准破坏性命令致不可恢复数据丢失、CLI 前门可一键关掉审批层（均已修）；反过来护栏又误伤正常 CLI。[#141346](https://github.com/NousResearch/hermes-agent/issues/141346)（AppleScript 关文档删导出，已修）、[#59293](https://github.com/NousResearch/hermes-agent/issues/59293)（`hermes config set` 走前门关掉审批层，已修）、[#105758](https://github.com/NousResearch/hermes-agent/issues/105758)（预算扫描护栏误杀正常 Node CLI，仍 open）

**功能请求**：
- **F1 多记忆后端路由**（呼声最高，被维护者明确 wontfix）。[#24770](https://github.com/NousResearch/hermes-agent/issues/24770)（302 评论；官方理由：每加一个 provider 每轮都要付 tool-schema 与预取成本、多路召回近重复上下文反而迷惑模型）、[#17119](https://github.com/NousResearch/hermes-agent/issues/17119)（「single-provider 守卫是有意设计，not a stopgap」——与 Anbot 记忆四读法正面相对）
- **F2 远程跑 agent、本地执行工具**（+1 反应榜第一）。[#18715](https://github.com/NousResearch/hermes-agent/issues/18715)、[#139818](https://github.com/NousResearch/hermes-agent/issues/139818)（配套 bug 已修一批）
- **F3 原生移动 App + 语音通话入口**（长期挂 +1 前列，至今只有 Web 配套）。[#11911](https://github.com/NousResearch/hermes-agent/issues/11911)
- **F4 Bot 跨网关协作**（40 评论，P3 + needs-decision 挂起；Teknium 定的验收标准：群聊必须在任何网关宕机时存活）。[#97681](https://github.com/NousResearch/hermes-agent/issues/97681)
- **F5 cron 定时任务结果自动注入活会话**。[#5712](https://github.com/NousResearch/hermes-agent/issues/5712)、[#135487](https://github.com/NousResearch/hermes-agent/issues/135487)（cron 认领撞库锁后本次触发直接丢失）
- **F6 网关权限分层 RBAC**（Owner/Admin/User/Guest，长期未排期）。[#527](https://github.com/NousResearch/hermes-agent/issues/527)、[#59293](https://github.com/NousResearch/hermes-agent/issues/59293)（权限分层缺位期间审批层被一条命令关掉的现实案例）

#### 2.1.3 letta-ai/letta — Letta（MemGPT）（25,586★）

**Summary**：「有状态 Agent 平台 / 自编辑长期记忆」开源服务器（Apache-2.0；最后 release v0.16.8 于 2026-05-14，最后推送 2026-10-18）。Issue 区实际气氛是「近乎停摆的看板」：全库仅剩 1 个开放 issue（调研时 `gh api repos/letta-ai/letta/issues?state=open` 实测仅返回 2026-11-21 的营销帖 #3459），stale-bot 与 2026-09-10 的一次性清扫关掉了几乎全部积压，修复确认改在 Discord 口头进行，评论区被 AI/营销内容反复污染（创始人曾因「AI slopfest」锁帖并拒绝外部记忆基准）。对 Anbot 记忆设计是反面教材：可靠性坑真实存在，但官方修复路径在 GitHub 上已不可见。

**痛点**：
- **P1 上下文压缩管线静默失败**：sliding_window 忽略百分比参数直接全量清空，整段历史只剩一条摘要；社区定位出 3 个叠加 bug 再被 `except Exception` 吞掉无告警。[#3270](https://github.com/letta-ai/letta/issues/3270)（14 评论；Discord 口头确认已修但 GitHub 无法验证，挂 5 个月后批量 not_planned 关闭）、[#3279](https://github.com/letta-ai/letta/issues/3279)（全局限额把 summarizer 模型一起封顶，溢出后压缩无法执行）、[#3242](https://github.com/letta-ai/letta/issues/3242)
- **P2 归档记忆对非 OpenAI 生态不可用**：工具硬编码 openai/text-embedding-3-small、加载归档记忆打挂数据库、conversation_search 对新 agent 永远返回空。[#3210](https://github.com/letta-ai/letta/issues/3210)（timeline 显示至少 5 个用户在自己 fork 里自行打补丁）、[#3132](https://github.com/letta-ai/letta/issues/3132)、[#3222](https://github.com/letta-ai/letta/issues/3222)
- **P3 记忆块一致性与并发坑**：block 乐观锁竞态被记成 ERROR 噪音、Memory.blocks 无重复 label 守卫致旧内容静默残留进编译后的 prompt、带 '/' 的 label 可创建但按 label 寻址 404。[#3366](https://github.com/letta-ai/letta/issues/3366)、[#3397](https://github.com/letta-ai/letta/issues/3397)、[#3399](https://github.com/letta-ai/letta/issues/3399)
- **P4 跨会话记忆投毒 / 隔离失败**：共享 daemon 上 agent 用 core_memory_replace 改写 persona 后持久化，污染后续完全独立的任务会话（结构性风险：自编辑记忆缺「任务边界 + commit/teardown」）。[#3388](https://github.com/letta-ai/letta/issues/3388)（批量 not_planned 关闭无官方回应；评论者写 fork 修复并明说「the repo currently rejects external PRs」）、[PR #3442](https://github.com/letta-ai/letta/pull/3442)（安全报告入口收窄到「维护中的项目」）
- **P5 Sleeptime（后台记忆整理）在非默认模型上整体失效**：Claude 输出超 21K token 时 Anthropic 直接拒绝请求，sleeptime agent 全挂；LM Studio 摘要同样失败。[#3109](https://github.com/letta-ai/letta/issues/3109)（拖 5 个月无人修，用户自行定位 max_output_tokens 根因）、[#3119](https://github.com/letta-ai/letta/issues/3119)
- **P6 Issue 跟踪器本身已停摆**：真实 bug 被 stale-bot 关闭、一次性批量 not_planned、修复沟通只在 Discord、垃圾内容常态化。[#3115](https://github.com/letta-ai/letta/issues/3115)（创始人「Locking because of AI slopfest」）、[#3270](https://github.com/letta-ai/letta/issues/3270)、[PR #3433](https://github.com/letta-ai/letta/pull/3433)（维护者反复加装防垃圾机制）

**功能请求**：
- **F1 归档记忆的去重与合并/整理**（与 Anbot 记忆整理最直接对标）。[#3116](https://github.com/letta-ai/letta/issues/3116)（创始人取舍：核心只保留最小原语、整理策略外置到用户层原型）
- **F2 记忆/会话的可迁移性与互操作**：无法把对话历史导入新会话、.af 导出不含消息、agent 间搬运状态。[#3237](https://github.com/letta-ai/letta/issues/3237)（开发→生产迁移全部历史丢失）、[#3345](https://github.com/letta-ai/letta/issues/3345)（被政策流程卡掉两次）、[#3444](https://github.com/letta-ai/letta/issues/3444)
- **F3 标准记忆评测基准**（LOCOMO/MemBench/LongMemEval；维护者拒绝，以官方 leaderboard 替代）。[#3115](https://github.com/letta-ai/letta/issues/3115)
- **F4 延迟记忆编译**（每次 core memory 修改都触发编译、频繁 cache bust）。[#3217](https://github.com/letta-ai/letta/issues/3217)
- **F5 记忆治理与多画像记忆**（PII 扫描、访问控制；多画像对抗单一记忆的立场偏见）。[#3332](https://github.com/letta-ai/letta/issues/3332)、[#3410](https://github.com/letta-ai/letta/issues/3410)
- **F6 云端能力下放自托管**（定时消息仅 Cloud 可用；Anthropic cache TTL 可配置）。[#3347](https://github.com/letta-ai/letta/issues/3347)、[#3307](https://github.com/letta-ai/letta/issues/3307)

#### 2.1.4 mem0ai/mem0 — Mem0（69,631★）

**Summary**：即插即用 Agent 记忆层（Apache-2.0）：Python/TS OSS SDK + OpenMemory + 托管云。Issue 区极活跃（约 1030 open；11 月最后一周 PGVector 过滤器一周爆出约 12 个），社区会做深度生产审计和 workaround 仓库、官方对审计有实质回应，但关键架构取舍（写时冲突消解、时间感知排序）长期偏向托管平台，OSS 靠社区补位。

**痛点**：
- **P1 召回无时间概念**：新旧事实按相似度并列返回，矛盾记忆污染上下文；v3 宣称依赖的 linked_memory_ids 在 OSS 从未落库，score_and_rank 只有 semantic+BM25+entity、没有 recency。[#5352](https://github.com/mem0ai/mem0/issues/5352)（56 评论，作者把生产 workaround 打包成 mem0-temporal-hygiene 仓库）、[#7535](https://github.com/mem0ai/mem0/issues/7535)、[#4896](https://github.com/mem0ai/mem0/issues/4896)（官方关闭为 not planned：文档说「矛盾时最新事实胜出」，实际代码只做 MD5 去重）
- **P2 抽取无盐度门控、召回回灌抽取形成自放大循环**：生产环境 32 天攒下 10,134 条记忆，人工全量审计 97.8% 是垃圾（含 668 份同一幻觉的复制）。[#4573](https://github.com/mem0ai/mem0/issues/4573)（官方认领：Token-Efficient 单趟抽取、Temporal Reasoning、Memory Decay 三项应对——均先落在博客/托管平台）、[#7283](https://github.com/mem0ai/mem0/issues/7283)（写入侧连归属校验都没有）
- **P3 各向量库适配器各自实现评分换算与过滤，行为互不一致且静默出错**（cosine 硬编码毁掉 euclidean、静默丢弃过滤算子、bool/float/date/嵌套过滤几乎全错）。[#6546](https://github.com/mem0ai/mem0/issues/6546)、[#6562](https://github.com/mem0ai/mem0/issues/6562)、[#8043](https://github.com/mem0ai/mem0/issues/8043)（坑在「不报错、只返回排序错误的结果」，用户很难察觉）
- **P4 pgvector 多用户共享一张表时召回静默塌缩**：HNSW 索引只取 ef_search=40 行再按 user_id 后过滤，用户数据占比一小就几乎搜不到自己的记忆。[#7598](https://github.com/mem0ai/mem0/issues/7598)（作者原话「Nothing errors; the agent just stops remembering」——记忆层产品最致命的失效模式）
- **P5 抽取输出 JSON 解析对非 OpenAI/本地小模型脆弱**。[#3391](https://github.com/mem0ai/mem0/issues/3391)（已修但 #4573 显示 gemma2:2b 抽取垃圾率仍 >97%）、[#4737](https://github.com/mem0ai/mem0/issues/4737)（已修；#8071 指出 ~8.4k token 抽取 prompt 从不做缓存）
- **P6 默认配置与文档静默坑**：默认 embedder/LLM 解析成 gpt-5-mini（没 key 时 add() 静默失败）、ConfigManager 把 OpenAI 的 baseURL 注入所有其他 provider、环境变量被忽略、Compose 文档漏必填项。[#6085](https://github.com/mem0ai/mem0/issues/6085)（已修）、[#7349](https://github.com/mem0ai/mem0/issues/7349)（已修）、[#8032](https://github.com/mem0ai/mem0/issues/8032)

**功能请求**：
- **F1 写入前的可插拔忠实度/验证钩子**（faithfulness gate，社区带 MIT 库想直接贡献）。[#7283](https://github.com/mem0ai/mem0/issues/7283)（对 Anbot 的启示：写入侧质量门控是用户真实要的扩展点）
- **F2 新增向量库适配器**（ClickHouse 27 赞居首；Aerospike/Vastbase/Cosmos 被连续 not planned——官方刻意控制 adapter 面）。[#6991](https://github.com/mem0ai/mem0/issues/6991)、[#7429](https://github.com/mem0ai/mem0/issues/7429)、[#6806](https://github.com/mem0ai/mem0/issues/6806)
- **F3 记忆导出/可移植性**（带证明与监管链的 portable bundle RFC）。[#7376](https://github.com/mem0ai/mem0/issues/7376)（自托管用户判断 vendor lock-in 的核心诉求）
- **F4 API 返回 LLM token 用量**（9 赞挂 16 个月后被机器人静默关闭）。[#2820](https://github.com/mem0ai/mem0/issues/2820)
- **F5 写时语义冲突消解**（官方以 v3 ADD-only 设计为由明确 not planned——全仓库最强的取舍拒绝信号）。[#4904](https://github.com/mem0ai/mem0/issues/4904)（「my name is Alice」后接「Bob」，两条都永久存储）、[#5352](https://github.com/mem0ai/mem0/issues/5352)
- **F6 可靠的会话内 CRUD 与作用域删除**：delete_all() 后 session messages 仍被重新送进抽取，刚删的记忆「复活」。[#7452](https://github.com/mem0ai/mem0/issues/7452)、[#7316](https://github.com/mem0ai/mem0/issues/7316)

#### 2.1.5 khoj-ai/khoj — Khoj（38,284★）

**Summary**：自托管「AI 第二大脑」个人助理（AGPL-3.0）。Issue 区气氛是「社区仍活跃、维护者基本离场」：云服务于 2026-04-15 关停，最后提交停在 2026-08-02，最后发版停在 2026-03-26，此后 16 个新开放 issue 全部 0 回复，社区靠互相报 workaround 自救。

**痛点**：
- **P1 OpenAI 兼容层对第三方 provider 太脆**：硬编码 response_format: json_schema、max_completion_tokens=16000、直接拼接 delta.content，导致 DeepSeek/Groq 报 400、流式首块 content=None 直接崩。[#1336](https://github.com/khoj-ai/khoj/issues/1336)、[#1236](https://github.com/khoj-ai/khoj/issues/1236)（社区修了 PR #1279 无人合并）、[#1370](https://github.com/khoj-ai/khoj/issues/1370)（已修但只进 main/beta）
- **P2 已修复的 bug 到不了稳定版**：Docker :latest 不带 main 修复、内置默认模型清单腐烂、发版停滞让用户反复踩同一个已修的坑。[#1407](https://github.com/khoj-ai/khoj/issues/1407)、[#1387](https://github.com/khoj-ai/khoj/issues/1387)（修复 PR 未合并，0 回复）
- **P3 Docker 自托管连本地模型是网络泥潭**：host.docker.internal/OLLATA_HOST 全要用户自己调，设置页没有连接健康检查。[#1100](https://github.com/khoj-ai/khoj/issues/1100)（25 条评论跨 7 个月，由普通用户而非维护者关闭）、[#1361](https://github.com/khoj-ai/khoj/issues/1361)
- **P4 pip/安装路径持续踩坑**（依赖冲突、Debian 13 装不上、WSL2 无限卡死）。[#1461](https://github.com/khoj-ai/khoj/issues/1461)、[#1224](https://github.com/khoj-ai/khoj/issues/1224)、[#1360](https://github.com/khoj-ai/khoj/issues/1360)
- **P5 Admin 面板登录与多用户认证长期薄弱**。[#1187](https://github.com/khoj-ai/khoj/issues/1187)、[#1092](https://github.com/khoj-ai/khoj/issues/1092)（除 Google OAuth 外无简单认证方式）、[#1152](https://github.com/khoj-ai/khoj/issues/1152)
- **P6 安全问题堆积**：自动化 API 盲 SSRF、Docker 执行命令注入、共享会话 fork 泄漏私有 agent 引用，均开放数月无人处理。[#1478](https://github.com/khoj-ai/khoj/issues/1478)、[#1347](https://github.com/khoj-ai/khoj/issues/1347)、[#1374](https://github.com/khoj-ai/khoj/issues/1374)（telemetry 泄 IP，唯一被修的一个）

**功能请求**：
- **F1 自定义 OAuth2/OIDC 多用户认证**（社区 PR 挂 8 个月没人合并）。[#1184](https://github.com/khoj-ai/khoj/issues/1184)、[PR #1283](https://github.com/khoj-ai/khoj/pull/1283)
- **F2 对话历史内部搜索**（现在只能搜笔记，搜不了过往聊天）。[#1381](https://github.com/khoj-ai/khoj/issues/1381)
- **F3 Logseq 插件**（全仓呼声最高，24 👍 3 年+；维护者最后用「Logseq 笔记就是文件，用桌面 app 索引」收尾）。[#141](https://github.com/khoj-ai/khoj/issues/141)
- **F4 移动端 App**（云服务关停后老用户追问移动端去哪了）。[#1398](https://github.com/khoj-ai/khoj/issues/1398)
- **F5 Agent 跨会话持久记忆**（维护者承诺「soon」后关闭，未兑现）。[#1097](https://github.com/khoj-ai/khoj/issues/1097)、[#1402](https://github.com/khoj-ai/khoj/issues/1402)
- **F6 把自托管 Khoj 文档化为 MCP 知识源**（endpoint 存在但无接入指南）。[#1364](https://github.com/khoj-ai/khoj/issues/1364)

### 2.2 多 Bot 协作

#### 2.2.1 crewAIInc/crewAI — CrewAI（61,364★）

**Summary**：角色化多 Agent 编排框架（Python，MIT）。Issue 区被两类流量淹没：AI 批量审计的细碎 bug（官方打 llm-generated 标签，通常当天修掉）和治理/安全厂商营销号的长评论战（#5802 有 225 条评论、50+ 个互推产品账号、维护者零参与）——真实用户痛点被夹在中间，且 stale 机器人 30 天即关停无人响应的真实 bug。

**痛点**：
- **P1 工具重执行无幂等保护**：任务重试/超时重发导致同一工具跑 2–3 次（重复扣款、发邮件级别副作用），修复 PR #9345 未合并且不彻底。[#5802](https://github.com/crewAIInc/crewAI/issues/5802)（痛点真实且严重，但评论区已被厂商营销号刷屏、维护者从未回应）、[#8932](https://github.com/crewAIInc/crewAI/issues/8932)（MCP 超时后同一动作最多执行 3 次）、[#9799](https://github.com/crewAIInc/crewAI/issues/9799)（外层重试无法区分「没执行」和「结果未知」）
- **P2 prompt_file / 自定义 prompt 覆盖静默失效**：同一个坑两年被报三次（2024 年报过并声称修复，2026 年复现）。[#7766](https://github.com/crewAIInc/crewAI/issues/7766)（对照实验证明失败随 prompt 转移）、[#5931](https://github.com/crewAIInc/crewAI/issues/5931)、[#1384](https://github.com/crewAIInc/crewAI/issues/1384)
- **P3 human_input=True 的反馈流程坏了**：提示语引用一个「上方的 Final Result」，但不开 verbose 根本不显示。[#6072](https://github.com/crewAIInc/crewAI/issues/6072)（15 条评论、10 个真实用户，open 超 5 个月）
- **P4 usage_metrics 把共享同一 LLM 实例的 token 用量按 agent 数重复相加**，多 agent crew 计量虚高数倍。[#7259](https://github.com/crewAIInc/crewAI/issues/7259)
- **P5 Knowledge/RAG 生态脆**：自定义 embedder 直接崩掉 ChromaDB、向量工具 README 示例跑不通、chunk_overlap>0 时重复尾块入库。[#9841](https://github.com/crewAIInc/crewAI/issues/9841)、[#9905](https://github.com/crewAIInc/crewAI/issues/9905)、[#9583](https://github.com/crewAIInc/crewAI/issues/9583)
- **P6 并发竞态**：两个 agent 同时初始化偶发 `dictionary changed size during iteration`。[#8697](https://github.com/crewAIInc/crewAI/issues/8697)

**功能请求**：
- **F1 工具调用治理/授权中间件**（呼声绝对第一，但热度被厂商营销号严重污染、维护者零回应）。[#5888](https://github.com/crewAIInc/crewAI/issues/5888)（189 评论无一维护者）、[#6025](https://github.com/crewAIInc/crewAI/issues/6025)（133 评论）、[#6221](https://github.com/crewAIInc/crewAI/issues/6221)
- **F2 防 agent 无限互相委托/工具循环的确定性护栏**（现行 hook 语义是 fail-open：hook 抛异常时工具照跑）。[#6414](https://github.com/crewAIInc/crewAI/issues/6414)、[#9434](https://github.com/crewAIInc/crewAI/issues/9434)
- **F3 MCP 工具接入**（2024 年最高赞 40👍，已被官方采纳实现——「接外部工具生态」是官方听得见的方向）。[#1813](https://github.com/crewAIInc/crewAI/issues/1813)
- **F4 任务模板硬编码文案可配置**。[#7766](https://github.com/crewAIInc/crewAI/issues/7766)
- **F5 A2A 生态跟进**（crewai[a2a] 锁旧版 a2a-sdk）。[#9298](https://github.com/crewAIInc/crewAI/issues/9298)
- **F6 TypeScript 版本**（45👍 被官方 not planned——核心坚持纯 Python 的最强取舍信号）。[#658](https://github.com/crewAIInc/crewAI/issues/658)

#### 2.2.2 FoundationAgents/MetaGPT — MetaGPT（71,519★）

**Summary**：「软件公司式」多角色协作框架（MIT；main 零提交停在 2026-01-21）。Issue 区气氛是「社区比维护者活跃」：154 个 PR 无人合并、bug 主要靠 45 天 inactivity bot 关闭、厂商自荐贴泛滥；2026-11-27 社区发布 Banmo 复活 fork（但 git 层面「上游已复活」未兑现），FoundationAgents 的精力明显转向 OpenManus。

**痛点**：
- **P1 LLM 输出 JSON/字符串解析脆弱**（Banmo 分诊把 7 个同类修复 PR 归为一簇「JSON escape repair ×7」）。[#2165](https://github.com/FoundationAgents/MetaGPT/issues/2165)（复现齐全，被 inactivity bot 关闭）、[#2181](https://github.com/FoundationAgents/MetaGPT/issues/2181)
- **P2 终端命令执行在 Linux/WSL2 上无限挂死**（根因已定位、两个修复 PR 均无人合并）。[#2110](https://github.com/FoundationAgents/MetaGPT/issues/2110)、[PR #2111](https://github.com/FoundationAgents/MetaGPT/pull/2111)
- **P3 非 OpenAI 提供商静默失败**：ModelsConfig.get() 用枚举与 str 比较永远匹配不上，配置 anthropic 会静默回落默认 LLM。[#2206](https://github.com/FoundationAgents/MetaGPT/issues/2206)、[#2163](https://github.com/FoundationAgents/MetaGPT/issues/2163)
- **P4 取消/异常路径资源泄漏**（ResourceReporter 取消时 LLM 流任务残留继续跑）。[#2211](https://github.com/FoundationAgents/MetaGPT/issues/2211)
- **P5 运行目录管理有破坏性**：新运行会删除同名已有项目目录、同秒启动的两次运行共享同一目录。[#2219](https://github.com/FoundationAgents/MetaGPT/issues/2219)（用户产物可被静默覆盖）
- **P6 安全修复积压**：命令注入、RCE、SSRF、eval() 等 8 个安全 PR 全部挂着不合并。[PR #2067](https://github.com/FoundationAgents/MetaGPT/pull/2067)（含 #1943 RCE、#1941 SSRF、#2176 AST guard）、[#731](https://github.com/FoundationAgents/MetaGPT/issues/731)

**功能请求**：
- **F1 接手已有工作区/对存量代码做增量开发**（调研记录称全仓反应量第 2；第 1 名是哪条未记录，未核实）。[#267](https://github.com/FoundationAgents/MetaGPT/issues/267)
- **F2 本地模型/OpenAI 兼容端点支持**。[#180](https://github.com/FoundationAgents/MetaGPT/issues/180)、[#311](https://github.com/FoundationAgents/MetaGPT/issues/311)
- **F3 运行期动态创建角色**（「HR role that can create roles as needed」）。[#249](https://github.com/FoundationAgents/MetaGPT/issues/249)、[#142](https://github.com/FoundationAgents/MetaGPT/issues/142)
- **F4 角色间/跨运行的持久记忆与经验传递**（提案均为厂商自荐、0 反应）。[#2153](https://github.com/FoundationAgents/MetaGPT/issues/2153)、[#2131](https://github.com/FoundationAgents/MetaGPT/issues/2131)
- **F5 多角色协作的成本控制**（提示压缩、花费防火墙——长链路多角色跑一晚的账单失控）。[#2134](https://github.com/FoundationAgents/MetaGPT/issues/2134)、[#2084](https://github.com/FoundationAgents/MetaGPT/issues/2084)
- **F6 新 LLM 提供商/统一网关接入**（154 个未合并 PR 中 31 个功能 PR，providers/tools 占比最大）。[Banmo 分诊表](https://github.com/tanbopiao/banmo#readme)、[#2141](https://github.com/FoundationAgents/MetaGPT/issues/2141)

#### 2.2.3 stablyai/orca — Orca（144,910★）

**Summary**：开源多 agent 工作台：用自己的 Claude Code/Codex/Antigravity 等 CLI 订阅，在桌面、移动 App 和远程 headless 服务器上跑一支 Bot 车队（MIT，TypeScript）。Issue 区高吞吐且气氛健康（6114 open、近 3 个月新增 643 个 bug），维护者当天给根因分析、社区抢着认领 PR，但 Windows 平台、订阅配额、编排风暴和 SSH/远程链路是四大坑。

**痛点**：
- **P1 编排层可靠性差**：coordinator 对 worker 重试/错误唤醒无节流，把上游一次 429/503 放大成本会话级风暴并级联 403；worker-start 的 HIGH 假升级误报；Bot 组重复渲染 coordinator 回复——编排层自己烧订阅配额。[#52217](https://github.com/stablyai/orca/issues/52217)、[#52515](https://github.com/stablyai/orca/issues/52515)、[#52460](https://github.com/stablyai/orca/issues/52460)
- **P2 撞了订阅用量限就全队停摆**：没有自动换号/自动续跑；Antigravity 用量/限额检测持续损坏。[#20512](https://github.com/stablyai/orca/issues/20512)（核心痛点靠社区 PR 自驱）、[#49648](https://github.com/stablyai/orca/issues/49648)、[#52434](https://github.com/stablyai/orca/issues/52434)
- **P3 Windows 是最深的坑**：冷启动主线程阻塞 29–37 秒——Defender 在同步 CreateProcess 里逐个扫描 150–420MB 的 agent CLI（~30MB/s 时单个二进制卡 13 秒）；多终端 UI 冻结；marketplace 升级 staging 目录不清涨到多 GB。[#52542](https://github.com/stablyai/orca/issues/52542)（维护者给出两级根因、正在把 CLI 启动移出主线程）、[#11363](https://github.com/stablyai/orca/issues/11363)、[#7725](https://github.com/stablyai/orca/issues/7725)
- **P4 SSH/远程运行时链路脆弱**：远程启动竞态删掉刚写的 .orcad-pid、孤儿引用造成 UI+CLI 双向死锁、Relay 配对 relay_control_not_active 失败。[#52519](https://github.com/stablyai/orca/issues/52519)、[#51749](https://github.com/stablyai/orca/issues/51749)、[#11714](https://github.com/stablyai/orca/issues/11714)
- **P5 移动端成熟度不足**：iOS 后台断连（Tailscale 场景）、删除 bot 藏四层深、审批按钮不显示、同手机配对两次推送双份、8 种语言各 ~880 条字符串回退英文。[#13354](https://github.com/stablyai/orca/issues/13354)（16 评论）、[#52565](https://github.com/stablyai/orca/issues/52565)、[#52076](https://github.com/stablyai/orca/issues/52076)
- **P6 数据与进程泄漏**：session-search.sqlite 无限增长到 30+ GB（新旧两套扫描器认领同一 db、无止境重索引）；每次更新留下旧 daemon 代代不死。[#52576](https://github.com/stablyai/orca/issues/52576)（标题含 session-search 的 issue 恰有 19 个）、[#9138](https://github.com/stablyai/orca/issues/9138)、[#52334](https://github.com/stablyai/orca/issues/52334)（已修）

**功能请求**：
- **F1 多 repo 工作区**（至少 3 个独立 issue 合计 👍210，呼声第一）。[#1099](https://github.com/stablyai/orca/issues/1099)（👍124）、[#21118](https://github.com/stablyai/orca/issues/21118)、[#7568](https://github.com/stablyai/orca/issues/7568)
- **F2 多窗口**（👍94，36 条评论全部是用户催进度）。[#6074](https://github.com/stablyai/orca/issues/6074)
- **F3 编辑器代码智能**：LSP 与嵌入式 VSCode（LSP 相关合计 👍126）。[#3035](https://github.com/stablyai/orca/issues/3035)、[#961](https://github.com/stablyai/orca/issues/961)、[#7754](https://github.com/stablyai/orca/issues/7754)
- **F4 多 Claude 订阅/账号池**（与「撞限停摆」互为表里）。[#11557](https://github.com/stablyai/orca/issues/11557)、[#23227](https://github.com/stablyai/orca/issues/23227)、[#9496](https://github.com/stablyai/orca/issues/9496)
- **F5 任务源生态扩张**（Gitea/Azure DevOps/ClickUp/Plane + 通用 API 契约；Forgejo 已落地证明这类请求会被做）。[#4703](https://github.com/stablyai/orca/issues/4703)、[#8376](https://github.com/stablyai/orca/issues/8376)、[#13333](https://github.com/stablyai/orca/issues/13333)
- **F6 agent/运行时形态扩展**（自定义 agent presets、Docker 沙箱、Jujutsu 工作区）。[#2284](https://github.com/stablyai/orca/issues/2284)、[#13665](https://github.com/stablyai/orca/issues/13665)、[#1082](https://github.com/stablyai/orca/issues/1082)

#### 2.2.4 paperclipai/paperclip — Paperclip（118,172★）

**Summary**：开源「管理工作中 agents」应用（MIT，TypeScript）：任务票据 + 组织架构 + 心跳驱动多适配器（Claude Code、Codex、Cursor、Gemini、OpenCode、Pi、Hermes、Grok、Kimi 等 9 个 harness）执行。Issue 区极活跃（月增 issue 从 357 涨到 998，开放积压约 4,000+），维护者用 bot 按 PR merge 自动关 issue、约每两周一个 release 批量清账；对社区新适配器 PR 反馈慢（只有 AI review bot），大功能靠官方自研。

**痛点**：
- **P1 Agent 生命周期状态永久卡死**：卡在 pausing/terminating/verifying/error 后永不自动恢复（出现频率最高、至今仍在新增的 bug 家族）。[#18147](https://github.com/paperclipai/paperclip/issues/18147)（维护者标记 completed 关闭）、[#22296](https://github.com/paperclipai/paperclip/issues/22296)（11-28 新开，同族 6+ 条）、[#4021](https://github.com/paperclipai/paperclip/issues/4021)（错误态自愈缺口，4 月开至今）
- **P2 Claude/Anthropic 订阅连接约 8 小时后全部失败**：只存短时 accessToken、不存/不刷 refresh token，而 UI 仍显示 active/ok——用户误以为是 agent 坏了。[#13725](https://github.com/paperclipai/paperclip/issues/13725)（评论区逐版本复测定位 local-ai-credentials.ts）、[#14182](https://github.com/paperclipai/paperclip/issues/14182)（官方修复点）、[#17968](https://github.com/paperclipai/paperclip/issues/17968)（修复后 Windows 端又回归）
- **P3 任务/run 被永久冻结成不可恢复态**：长评论线程让 issue 永远无法被唤醒（wake payload 走 argv 超限）、预派发取消留下 replay: blocked、心跳 run 403 导致任何写入都被拒。[#13640](https://github.com/paperclipai/paperclip/issues/13640)、[#13662](https://github.com/paperclipai/paperclip/issues/13662)、[#14470](https://github.com/paperclipai/paperclip/issues/14470)（约 15 个同族 bug 在 11-24 一次 release sweep 批量关闭）
- **P4 规模一大 UI 就冻结**：heartbeat_runs 不分页导致内存泄漏、无索引 seq scan 吃掉 ~90% DB CPU。[#958](https://github.com/paperclipai/paperclip/issues/958)、[#6147](https://github.com/paperclipai/paperclip/issues/6147)、[#2553](https://github.com/paperclipai/paperclip/issues/2553)（维护者早期称「数千 issue 无感」，与用户 25–30 issues 即卡成 2 分钟/页形成对照）
- **P5 上游 CLI 版本/输出格式变化反复打断 bundled adapter**：登录提示语一变就卡死、bundled CLI 跑不了新模型、Gemini CLI 停产后整个 gemini_local 成死适配器。[#13889](https://github.com/paperclipai/paperclip/issues/13889)（+11 仍开放，报错语义不透明）、[#19949](https://github.com/paperclipai/paperclip/issues/19949)（#22684 又是 setup-token 解析器拒绝新格式——同族半年至少 6 起）、[#11003](https://github.com/paperclipai/paperclip/issues/11003)
- **P6 自托管首跑/onboarding 死胡同**：不走 Claude/ChatGPT 就无法完成 onboarding。[#15934](https://github.com/paperclipai/paperclip/issues/15934)、[#14078](https://github.com/paperclipai/paperclip/issues/14078)（已修单点）、[#87](https://github.com/paperclipai/paperclip/issues/87)（Docker 首启引导老坑）

**功能请求**：
- **F1 本地模型/自有网关一等支持**（呼声第一：#187 +82 挂 9 个月）。[#187](https://github.com/paperclipai/paperclip/issues/187)、[#16740](https://github.com/paperclipai/paperclip/issues/16740)、[#14104](https://github.com/paperclipai/paperclip/issues/14104)
- **F2 与 agent 自由聊天/对话层 + 接外部渠道（Telegram/WhatsApp/Slack 双向）并带审批按钮**。[#49](https://github.com/paperclipai/paperclip/issues/49)（+49，第二大开放呼声）、[#15635](https://github.com/paperclipai/paperclip/issues/15635)、[#15841](https://github.com/paperclipai/paperclip/issues/15841)
- **F3 Antigravity (agy) CLI 适配器**（Gemini CLI 停产后官方名册没有 agy；社区 3 个并行实现，PR 无人审）。[#6559](https://github.com/paperclipai/paperclip/issues/6559)（+39）、[#21121](https://github.com/paperclipai/paperclip/issues/21121)、[#11003](https://github.com/paperclipai/paperclip/issues/11003)
- **F4 公司级知识层**（wiki、角色上下文、共享策略文档）。[#1858](https://github.com/paperclipai/paperclip/issues/1858)（+27，对比公司级 secrets 已在 9 月落地）
- **F5 Agent 创建后可改 role、可授予/回收权限**（onboarding 写死 role: general，事后无 UI 可改，PATCH 403）。[#13949](https://github.com/paperclipai/paperclip/issues/13949)、[#15161](https://github.com/paperclipai/paperclip/issues/15161)（已修）
- **F6 订阅计费的成本核算与预算控制**（按 token 估算、额度用尽自动降级、token 预算单位）。[#339](https://github.com/paperclipai/paperclip/issues/339)、[#3317](https://github.com/paperclipai/paperclip/issues/3317)、[#1756](https://github.com/paperclipai/paperclip/issues/1756)

### 2.3 桌面应用与更新渠道

#### 2.3.1 aaif-goose/goose — Goose（57,134★）

**Summary**：Apache-2.0 的桌面+CLI 个人 AI Agent（Rust 核心 + MCP 扩展生态 + Electron 桌面端，桌面与 goose serve 后端经 ACP 解耦）。Issue 区吞吐极大，大量 issue 由 AI agent 代用户提交，还活跃一个做审计式复核的安全社区；维护者执行严格的 issues-first 门禁（issue 不到项目板 Ready 不许动手，PR 可被一行关闭），并把不少功能请求导向 oi-kit SDK 而非扩核心——外部贡献者被流程劝退的情况真实发生过。

**痛点**：
- **P1 SQLite 单写者架构让多/长会话互相拖垮**：compaction 持写锁数分钟、磁盘写满一次就毒化连接池。[#12473](https://github.com/aaif-goose/goose/issues/12473)（实测 147/150/179 秒持锁，其他会话 30s busy_timeout 后丢已完成工作）、[#13541](https://github.com/aaif-goose/goose/issues/13541)（SQLITE_FULL 毒化连接池，已修）、[#12898](https://github.com/aaif-goose/goose/issues/12898)
- **P2 MCP 扩展客户端层可靠性差**：长会话约 12 小时后扩展客户端整体死掉、OAuth 在企业网络下回归。[#13789](https://github.com/aaif-goose/goose/issues/13789)（所有 tools/call 立刻失败，请求根本没到 MCP 服务端）、[#13666](https://github.com/aaif-goose/goose/issues/13666)（Zscaler/零信任用户被切断）、[#12016](https://github.com/aaif-goose/goose/issues/12016)
- **P3 记忆/上下文系统静默失效与 token 膨胀**：记忆注入在 serve/ACP 与 run 路径全部静默断掉、简单消息带 13k+ token 开销、上下文溢出不会触发压缩。[#13685](https://github.com/aaif-goose/goose/issues/13685)（社区用 llm_request 日志 grep 才定位）、[#13725](https://github.com/aaif-goose/goose/issues/13725)、[#13865](https://github.com/aaif-goose/goose/issues/13865)
- **P4 桌面更新渠道不成熟**：自动更新留残留包、UI 与后端版本静默漂移、发布说明重复条目。[#11776](https://github.com/aaif-goose/goose/issues/11776)、[#13552](https://github.com/aaif-goose/goose/issues/13552)（漂移后表现为难以归因的工具 schema 不匹配）、[#13899](https://github.com/aaif-goose/goose/issues/13899)
- **P5 Windows 桌面质量明显落后**：官方包渲染进程崩溃白屏、关窗即退出且维护者明确不做托盘。[#13815](https://github.com/aaif-goose/goose/issues/13815)（去掉 Chromium 沙箱才恢复）、[#13689](https://github.com/aaif-goose/goose/issues/13689)（not_planned：桌面定位保持前台工具）、[#13907](https://github.com/aaif-goose/goose/issues/13907)
- **P6 后台调度不可靠**：挂机任务永久冻结或把失败记成成功。[#13838](https://github.com/aaif-goose/goose/issues/13838)（Modern Standby 掐断 TCP 后无超时检测）、[#11051](https://github.com/aaif-goose/goose/issues/11051)（失败遥测从不触发）

**功能请求**：
- **F1 桌面对话降噪**：一轮内的 thinking/中间消息/工具调用折叠成摘要（维护者已拍板设计未合并；企业用户专门来 +1）。[#11926](https://github.com/aaif-goose/goose/issues/11926)、[#13729](https://github.com/aaif-goose/goose/issues/13729)
- **F2 细粒度命令权限与 OS 级沙箱边界**（社区实测关键坑：按 config.yaml 启动的每个扩展都在沙箱外运行）。[#11399](https://github.com/aaif-goose/goose/issues/11399)、[#12805](https://github.com/aaif-goose/goose/issues/12805)
- **F3 Agent-to-Agent 互通**（本季 reactions 最高的开放 issue）。[#13388](https://github.com/aaif-goose/goose/issues/13388)
- **F4 会话历史批量管理**（完整实现 PR 已存在但贡献者被流程卡住）。[#13825](https://github.com/aaif-goose/goose/issues/13825)、[PR #13823](https://github.com/aaif-goose/goose/pull/13823)、[#10277](https://github.com/aaif-goose/goose/issues/10277)
- **F5 桌面 in-place 自动更新**（设计被维护者认可仍未合入）。[#11776](https://github.com/aaif-goose/goose/issues/11776)、[PR #11777](https://github.com/aaif-goose/goose/pull/11777)
- **F6 插件/技能标准互通**（SEP-2640 skills 宿主、agent-plugins.org 标准、server.json/mcp.json 导入）。[#12068](https://github.com/aaif-goose/goose/issues/12068)、[#11043](https://github.com/aaif-goose/goose/issues/11043)、[#10839](https://github.com/aaif-goose/goose/issues/10839)

#### 2.3.2 janhq/jan — Jan（46,283★）

**Summary**：本地优先开源桌面 AI 助手（Apache 2.0），2026 年完成 Tauri+Rust 大重写并押注 Cowork agent 方向。维护者回复快、每版有分平台 QA epic，但 0.7.x 时代的旧 bug 大量被 stale-bot 未修复即批量关闭，多数新 issue 无 label、处于未分诊状态。

**痛点**：
- **P1 模型/引擎首次下载链路脆弱**：CDN 拉取失败时模型永远卡在 "Initializing download"，首启强制下载 2.8GB 模型无法停止（贯穿 0.7.x–0.8.x 的头号痛点）。[#7728](https://github.com/janhq/jan/issues/7728)（36 评论 10 赞至今 open）、[#7834](https://github.com/janhq/jan/issues/7834)（需手工造 mock model 绕过）、[#7986](https://github.com/janhq/jan/issues/7986)
- **P2 Windows 应用内自动更新连环坑**（0.8.4→0.8.5 一役集中爆发）：更新改 exe 名打碎快捷方式和 CLI、旧 llama-server 进程残留、更新失败只写日志无 UI 提示。[#9125](https://github.com/janhq/jan/issues/9125)、[#9135](https://github.com/janhq/jan/issues/9135)、[#9137](https://github.com/janhq/jan/issues/9137)（仍 open，0 评论）
- **P3 Linux 发行版打包碎片化**：Flatpak GPU 检测失败、AUR 扩展静默装不上、AppImage Wayland 段错误、tarball 构建产物 GUI 损坏。[#7850](https://github.com/janhq/jan/issues/7850)（open 近 9 个月）、[#8373](https://github.com/janhq/jan/issues/8373)（18 评论）、[#8005](https://github.com/janhq/jan/issues/8005)
- **P4 GPU 后端选择与二进制签名**：后端自动选择不看显卡算力（Pascal 老卡跑不了）、混合显卡选错设备、Windows Smart App Control 拦未签名后端 DLL。[#9091](https://github.com/janhq/jan/issues/9091)、[#8816](https://github.com/janhq/jan/issues/8816)（维护者答复要等 llama.cpp 换语义化版本后整体解决）、[#9347](https://github.com/janhq/jan/issues/9347)
- **P5 升级打崩既有安装**：后端更新或大版本升级后全部模型无法启动（0.7.3/0.7.7/0.8.0 三个版本点各有一波）。[#7995](https://github.com/janhq/jan/issues/7995)、[#7003](https://github.com/janhq/jan/issues/7003)、[#8196](https://github.com/janhq/jan/issues/8196)
- **P6 Issue 治理 "closed ≠ fixed"**：热门 bug（MLX 全挂 22 评论等）被 stale-bot 以 180 天无活动批量关闭，未修复无复查。[#7558](https://github.com/janhq/jan/issues/7558)、[#8090](https://github.com/janhq/jan/issues/8090)、[#6628](https://github.com/janhq/jan/issues/6628)

**功能请求**：
- **F1 推理强度/思考过程细化控制**。[#6095](https://github.com/janhq/jan/issues/6095)（10 赞，开放超一年）、[#8041](https://github.com/janhq/jan/issues/8041)
- **F2 MCP 能力深化**（MCP Apps SEP-1865、MCP OAuth、按白名单放行工具）。[#7556](https://github.com/janhq/jan/issues/7556)、[#6353](https://github.com/janhq/jan/issues/6353)
- **F3 语音能力**（本地/远程 whisper 输入 + TTS 朗读）。[#6166](https://github.com/janhq/jan/issues/6166)、[#5486](https://github.com/janhq/jan/issues/5486)（被 stale-bot 关闭）
- **F4 Provider 网络灵活性**（自定义请求头、忽略自签 SSL、本地 API server 代理远端 provider）。[#8208](https://github.com/janhq/jan/issues/8208)、[#6792](https://github.com/janhq/jan/issues/6792)、[#5318](https://github.com/janhq/jan/issues/5318)
- **F5 首启引导与模型管理**（onboarding 允许用本地已下载模型而非强制联网下载）。[#9694](https://github.com/janhq/jan/issues/9694)、[#5152](https://github.com/janhq/jan/issues/5152)、[#8031](https://github.com/janhq/jan/issues/8031)
- **F6 桌面形态扩展**（置顶悬浮窗+自动截屏/OCR、临时隔离会话、多选聊天批量管理）。[#7075](https://github.com/janhq/jan/issues/7075)、[#5151](https://github.com/janhq/jan/issues/5151)、[#7314](https://github.com/janhq/jan/issues/7314)

#### 2.3.3 open-webui/open-webui — Open WebUI（159,810★）

**Summary**：自托管多模型统一聊天入口（Ollama/OpenAI 等，RAG + 工具 + 管道/插件生态）。Issue 区节奏极快（近 2 个月约 1467 个新 issue），bot 辅助查重、维护者分诊勤快、多数高反应 bug 几天内关闭；但每个大版本升级都带出一批回归，方向性请求（移动端、channels、用量分析）常年开放不排期，企业向功能被明确引导走 enterprise ticket。

**痛点**：
- **P1 升级回归频发**：几乎每个大版本都破坏原有功能（web search 失效、OCR 缺包、启动失败、模型列表丢失）。[#25585](https://github.com/open-webui/open-webui/issues/25585)（16 reactions）、[#26646](https://github.com/open-webui/open-webui/issues/26646)（依赖改名致 OCR 整体失效）、[#33773](https://github.com/open-webui/open-webui/issues/33773)（同类回归在 0.9.5/0.11.4/0.12.3 反复出现）
- **P2 启动失败静默、日志缺失**：容器退出无日志、设置保存静默失败。[#34573](https://github.com/open-webui/open-webui/issues/34573)（34 评论，「无日志」让排查走了很久）、[#32998](https://github.com/open-webui/open-webui/issues/32998)、[#31388](https://github.com/open-webui/open-webui/issues/31388)
- **P3 web search 链路脆弱**：失败被 fallback 静默掩盖（搜索失败降级到 example.com，掩盖真实错误）。[#33995](https://github.com/open-webui/open-webui/issues/33995)、[#25710](https://github.com/open-webui/open-webui/issues/25710)、[#34017](https://github.com/open-webui/open-webui/issues/34017)（该期标题含 "web search" 的 issue 共 42 个）
- **P4 知识库/RAG**：检索默认全局注入（不勾选也可访问）、embedding 维度变更后静默失败、文件更新不同步物理存储。[#32845](https://github.com/open-webui/open-webui/issues/32845)（维护者承认无访问控制、企业需求导向付费渠道）、[#34761](https://github.com/open-webui/open-webui/issues/34761)、[#31912](https://github.com/open-webui/open-webui/issues/31912)
- **P5 reasoning/thinking 处理不当**：<think> 内容被回注入 prompt 造成模仿级联；DeepSeek reasoning_content 往返报 400。[#23339](https://github.com/open-webui/open-webui/issues/23339)（15 reactions/44 评论至今开放）、[#33940](https://github.com/open-webui/open-webui/issues/33940)、[#29799](https://github.com/open-webui/open-webui/issues/29799)
- **P6 新 UI 强制设计 + 移动端/PWA 体验差**：0.13.x 强加「最近聊天」无法关闭、iOS Safari 渲染空白。[#35072](https://github.com/open-webui/open-webui/issues/35072)（发布 3 天即 15 reactions）、[#29688](https://github.com/open-webui/open-webui/issues/29688)、[#35188](https://github.com/open-webui/open-webui/issues/35188)

**功能请求**：
- **F1 原生移动端 App**（51 reactions，22 个月无排期；官方押注 PWA）。[#8414](https://github.com/open-webui/open-webui/issues/8414)、[#28221](https://github.com/open-webui/open-webui/issues/28221)（PWA 完全关闭时收不到推送）
- **F2 企业级用量分析**（25 reactions、103 评论，社区已交完整 API 方案等拍板）。[#21675](https://github.com/open-webui/open-webui/issues/21675)、[#5872](https://github.com/open-webui/open-webui/issues/5872)
- **F3 原生 channels**（接入 Telegram/Discord 等 IM、bot 化使用；33 reactions，23 个月）。[#8050](https://github.com/open-webui/open-webui/issues/8050)、[#31410](https://github.com/open-webui/open-webui/issues/31410)
- **F4 原生多模态直传**（audio/video 不强制 STT 转写）。[#23357](https://github.com/open-webui/open-webui/issues/23357)、[#33175](https://github.com/open-webui/open-webui/issues/33175)
- **F5 模型级 reasoning 回注入开关**（社区已有 filter 插件 workaround 但无官方开关——「filter/管道生态是官方兜底」的直接证据）。[#23339](https://github.com/open-webui/open-webui/issues/23339)、[#29597](https://github.com/open-webui/open-webui/issues/29597)
- **F6 MCP/工具服务器生态增强**（per-user MCP headers、Code Mode、Responses API）。[#19313](https://github.com/open-webui/open-webui/issues/19313)、[#34531](https://github.com/open-webui/open-webui/issues/34531)、[#26700](https://github.com/open-webui/open-webui/issues/26700)

### 2.4 本地/IDE 编码 Agent

#### 2.4.1 anomalyco/opencode — OpenCode（229,974★）

**Summary**：MIT 开源编码 Agent（CLI/TUI + 桌面端），2026 年完成 v2 大重写（插件、后台 subagent、桌面 app），同时自营免费层/Go 订阅推理服务。Issue 区极高频（单日 40+ 新 issue，329 个开放 bug、458 个开放 feature），维护者 triage 快但对社区高赞的方向性请求（VS Code 插件、旧 UI）长期沉默。

**痛点**：
- **P1 权限系统在 v2 失效/可被绕过**：「ask」规则静默放行（2.4.x 回归）、read/edit 规则与 plan 模式被 shell、MCP/插件工具、plan/explore agent 绕过——安全边界只有正门没有侧门。[#66861](https://github.com/anomalyco/opencode/issues/66861)（severity:high，当天修复）、[#67050](https://github.com/anomalyco/opencode/issues/67050)（`cat`/`printf`/`python3` 绕过 read:secret/* 等 ask 规则）、[#67049](https://github.com/anomalyco/opencode/issues/67049)
- **P2 中断与自动回退破坏会话数据**：v2.4.2 新增 interrupt 时自动 revert 后，按 Esc 打断会连带删掉大量历史消息。[#66824](https://github.com/anomalyco/opencode/issues/66824)（severity:high，当天修复）、[#66797](https://github.com/anomalyco/opencode/issues/66797)
- **P3 存储/内存无界增长**：有用户被写了约 130GB 文件；event 表无保留策略涨到 13GB（被关为 not planned）；桌面端每热重载一次插件泄漏约 16MiB。[#67112](https://github.com/anomalyco/opencode/issues/67112)、[#33356](https://github.com/anomalyco/opencode/issues/33356)、[#66944](https://github.com/anomalyco/opencode/issues/66944)
- **P4 免费额度与 provider 通道反复坏**（官方 megathread 收 423 条评论）。[#59387](https://github.com/anomalyco/opencode/issues/59387)、[#67102](https://github.com/anomalyco/opencode/issues/67102)、[#67002](https://github.com/anomalyco/opencode/issues/67002)
- **P5 桌面端（Windows 优先）稳定性差**（area/desktop 有 188 个开放 issue）：系统级鼠标点击失灵、conhost.exe 堆积。[#66965](https://github.com/anomalyco/opencode/issues/66965)、[#67107](https://github.com/anomalyco/opencode/issues/67107)、[#67025](https://github.com/anomalyco/opencode/issues/67025)
- **P6 启动与网络体验**：模型目录 11.6MB 从硬编码 10s 超时的远端拉取，慢网下启动阻塞 ~21 秒；连接池空闲连接导致 Cloudflare 前置端点每次开轮 ECONNRESET。[#67104](https://github.com/anomalyco/opencode/issues/67104)、[#66997](https://github.com/anomalyco/opencode/issues/66997)

**功能请求**：
- **F1 官方 VS Code 扩展**（166👍，历史最高赞，10 个月维护者 0 回复）。[#11176](https://github.com/anomalyco/opencode/issues/11176)
- **F2 把 v1 的 LSP 与 formatter 服务移植回 v2**（53👍）。[#38528](https://github.com/anomalyco/opencode/issues/38528)
- **F3 权限 "Auto mode"**：LLM 分类器自动批准/拒绝工具调用（55👍）。[#37564](https://github.com/anomalyco/opencode/issues/37564)
- **F4 恢复前台阻塞式 subagent 调用**（先被关 not planned，社区反弹含 13 行修复 PR 后重开）。[#64073](https://github.com/anomalyco/opencode/issues/64073)、[PR #66990](https://github.com/anomalyco/opencode/pull/66990)
- **F5 限制并行 subagent 数量上限**（45👍）。[#27110](https://github.com/anomalyco/opencode/issues/27110)
- **F6 恢复旧版持久左侧栏 UI**（47👍，46 条评论无人回应）。[#48882](https://github.com/anomalyco/opencode/issues/48882)

#### 2.4.2 cline/cline — Cline（71,988★）

**Summary**：VS Code 里最主流的开源自主编码 Agent（Apache-2.0），2026 下半年重心扩展到 CLI/Desktop/SDK 三条新产品线（每周四条线同步发版）。bug 密集但修得勤，倾向用大 catch-all issue 收敛同类投诉后集中修复；社区最集中的不满是对非 Claude/本地小模型支持弱，商业化（ClinePass 计费）开始占 issue 区。

**痛点**：
- **P1 终端命令执行不可靠**：shell integration 收不到完成信号时显示 "skipped" 并永久卡在 thinking（#4356 是 66 评论的 2025 总纲，关闭后用户仍贴 8 种 stall 模式文档称问题未绝）。[#4356](https://github.com/cline/cline/issues/4356)、[#12079](https://github.com/cline/cline/issues/12079)、[#12198](https://github.com/cline/cline/issues/12198)
- **P2 文件编辑工具不可靠**：Diff Edit Mismatch、乱序 SEARCH/REPLACE、自动格式化打乱匹配、失败后无限重试（2026-10-29 以重写编辑器工具集中修复）。[#4384](https://github.com/cline/cline/issues/4384)（48 评论）、[#11793](https://github.com/cline/cline/issues/11793)（模糊匹配 O(n²) 拖死大文件，已修）、[#11274](https://github.com/cline/cline/issues/11274)
- **P3 对本地/OpenAI 兼容模型的工具调用解析极脆弱**（开放 issue 中约 49 条提及 ollama）。[#13008](https://github.com/cline/cline/issues/13008)（4.1.x 改工具语法直接弄坏本地模型）、[#7262](https://github.com/cline/cline/issues/7262)（40 评论）、[#10551](https://github.com/cline/cline/issues/10551)
- **P4 Checkpoints 既危险又慢**：旧实现直接把 .git 改名 .git_disabled；新实现仍在大 repo/云同步目录每轮阻塞约 90 秒。[#4388](https://github.com/cline/cline/issues/4388)（"Fix Checkpoint System Issues"，已随重写关闭）、[#13131](https://github.com/cline/cline/issues/13131)（修复拆成 #13199 等 PR）
- **P5 上下文/工具输出截断阈值写死不可配**：硬编码 INPUT_ARG_CHAR_LIMIT=6000，声明式 UI 代码一屏都放不下。[#13263](https://github.com/cline/cline/issues/13263)、[#4389](https://github.com/cline/cline/issues/4389)、[#15661](https://github.com/cline/cline/issues/15661)
- **P6 CLI/Desktop 新产品线快速铺开带来一整批会话边界 bug**：会话重建覆盖/清空历史、状态串写；安全守卫（.clineignore hook）覆盖不到 MCP/plugin 工具、失败即放行。[#15901](https://github.com/cline/cline/issues/15901)（守卫在 MCP 工具、@ 提及、hook 失败、定时任务四条路上静默失效）、[#15906](https://github.com/cline/cline/issues/15906)（与 15904–15912 同批）、[#14707](https://github.com/cline/cline/issues/14707)

**功能请求**：
- **F1 更好地支持能力较弱的模型**（全库反应数第一：60 👍，针对劝退横幅的抗议，社区认为这是体验差的总根源）。[#5915](https://github.com/cline/cline/issues/5915)
- **F2 简体中文等界面/回复语言支持**（开放 feature 类反应数第一）。[#12518](https://github.com/cline/cline/issues/12518)、[#14489](https://github.com/cline/cline/issues/14489)
- **F3 OpenAI 兼容端点支持 Responses API + 模型列表/自定义 header 正常工作**（连自家 ClinePass 网关都不完全 OpenAI 兼容）。[#13921](https://github.com/cline/cline/issues/13921)、[#12647](https://github.com/cline/cline/issues/12647)
- **F4 截断阈值/上下文窗口可配置化**。[#13263](https://github.com/cline/cline/issues/13263)、[#14812](https://github.com/cline/cline/issues/14812)
- **F5 模型故障/限额自动回退链**。[#13711](https://github.com/cline/cline/issues/13711)、[#15392](https://github.com/cline/cline/issues/15392)
- **F6 小体验改进**（Enter 键行为可配置、任务完成后自动折叠中间工具调用）。[#10342](https://github.com/cline/cline/issues/10342)、[#15486](https://github.com/cline/cline/issues/15486)

#### 2.4.3 openai/codex — Codex CLI（136,775★）

**Summary**：OpenAI 官方终端编码 Agent（Apache-2.0，Rust 重写后 alpha 版隔日发）。Issue 区是 2.9 万开放 issue 的巨型流水线：维护者几乎不写文字回应，triage 靠 bot 自动标重复，人力动作主要是批量关闭旧 issue 为 not_planned；高赞的账户/限额/安全类投诉长期零回应，社区情绪明显积压。

**痛点**：
- **P1 用量核算与限额不一致**：配额消耗远超本地证据、重置后仍被限流、余量充足仍收 429（meta 追踪 issue 109 评论零官方回应）。[#41220](https://github.com/openai/codex/issues/41220)、[#64609](https://github.com/openai/codex/issues/64609)、[#57084](https://github.com/openai/codex/issues/57084)
- **P2 Windows 桌面端质量坑密集**：sandbox 建立失败（sharing violation）、频繁冻结、更新后本地项目消失（数月后复发）。[#51601](https://github.com/openai/codex/issues/51601)（126 评论：校验把自己正在运行的可执行文件当目标）、[#20214](https://github.com/openai/codex/issues/20214)（114 评论）、[#59895](https://github.com/openai/codex/issues/59895)
- **P3 Agent 越界破坏与安全误报两极化**：一边是被要求重启服务器却毁掉 systemd/容器、跑随机脚本造成万美元损失；另一边是安全检查频繁误杀正常运维/研究任务。[#59060](https://github.com/openai/codex/issues/59060)（3492 赞、440 评论，近期已关闭 issue 中热度第一；以 not_planned 关闭、无官方 member 评论）、[#64619](https://github.com/openai/codex/issues/64619)、[#64620](https://github.com/openai/codex/issues/64620)
- **P4 后台 daemon 默认开启引发信任危机**：0.157.0 起静默拉起常驻守护进程、复制 374MB 平台包并每小时自更新，config 文档却无该开关条目。[#48195](https://github.com/openai/codex/issues/48195)（215 赞，评论区大量 "malware" 式指责与撤单声明）、[#48074](https://github.com/openai/codex/issues/48074)（终端闪窗，已修）、[#53547](https://github.com/openai/codex/issues/53547)（daemon 跨会话泄漏环境变量）
- **P5 MCP server 进程泄漏**：每线程子进程永不回收，长会话内存涨到 9+ GB。[#30408](https://github.com/openai/codex/issues/30408)（73 评论，2026-06 开至今未修）
- **P6 macOS 桌面端反复触发 syspolicyd/trustd CPU 与内存失控**（454 赞、92 评论，仍开放）。[#25719](https://github.com/openai/codex/issues/25719)

**功能请求**：
- **F1 CLI 内建 LSP 集成**（621 赞，全仓呼声第一的**功能请求**，开放中；已关闭的行为类 issue #59060 有 3492 赞，不计入此口径）。[#8745](https://github.com/openai/codex/issues/8745)
- **F2 会话可回滚**：恢复 /undo + /rewind 双回滚检查点（两条合计 795 赞）。[#9203](https://github.com/openai/codex/issues/9203)（561 赞）、[#11626](https://github.com/openai/codex/issues/11626)
- **F3 IDE 扩展深化**（扩展内直接 diff/审批、语音转写输入；合计 552 赞）。[#2998](https://github.com/openai/codex/issues/2998)、[#3000](https://github.com/openai/codex/issues/3000)
- **F4 Windows 独立安装器**（270 赞，官方打了 User Request 标签未排期）。[#13993](https://github.com/openai/codex/issues/13993)
- **F5 daemon_auto_start 改为 opt-in**（215 赞，企业用户称将撤回全部席位）。[#48195](https://github.com/openai/codex/issues/48195)
- **F6 提供开关关闭 plan 模式提问 60 秒自动采纳**（228 赞；「自动替用户做决定」是共识性吐槽）。[#28969](https://github.com/openai/codex/issues/28969)

#### 2.4.4 Aider-AI/aider — Aider（50,310★）

**Summary**：终端 AI 结对编程工具（Apache-2.0），以「显式指定文件 + git 自动提交兜底」著称，但自 v0.86.0（2025-08-09）后进入事实上的维护冻结，2026 全年仅合并 10 个 PR。Issue 区大量是崩溃自动报告与「MCP/agent 模式何时有」的呼声，最高赞 issue 及社区 PR 长期无人裁决，用户已开始转向 AiderDesk 与自建 fork。

**痛点**：
- **P1 社区 PR 无人裁决**：呼声最高的 MCP 支持贡献了完整可用 PR，挂近 7 个月后关闭未合并。[PR #3937](https://github.com/Aider-AI/aider/pull/3937)（79 评论）、[PR #3781](https://github.com/Aider-AI/aider/pull/3781)（navigator 模式，未合并）、[#4390](https://github.com/Aider-AI/aider/issues/4390)（催生两个 experimental fork）
- **P2 维护近乎停摆引发信任问题**（2026 年提交几乎只剩模型注册表更新）。[#5673](https://github.com/Aider-AI/aider/issues/5673)（「Is Aider stopped updating since four months ago?」无维护者回复）、[#5260](https://github.com/Aider-AI/aider/issues/5260)
- **P3 0.86.x 锁死 scipy==1.15.3 在新版 macOS 上崩**：repo-map 的 pagerank 一进 scipy 就崩，开放中的 "Uncaught" 自动报告共 279 个。[#5886](https://github.com/Aider-AI/aider/issues/5886)（社区给出根因）、[#5260](https://github.com/Aider-AI/aider/issues/5260)
- **P4 Windows 编码类崩溃反复出现**（cp1252 UnicodeEncodeError、_win32_console OSError）。[#5285](https://github.com/Aider-AI/aider/issues/5285)、[#4793](https://github.com/Aider-AI/aider/issues/4793)、[#5652](https://github.com/Aider-AI/aider/issues/5652)
- **P5 脚本化/CI 场景被打断**：致命 API 错误重试耗尽后仍以 exit code 0 退出；`--message '<slash-command>'` 静默无事发生。[#5552](https://github.com/Aider-AI/aider/issues/5552)、[#5623](https://github.com/Aider-AI/aider/issues/5623)
- **P6 大仓库与长会话下性能不可用**：Linux kernel 上每次交互触发全量 repo 扫描约 20 分钟；/run 逐字符读取输出慢 60 倍。[#5529](https://github.com/Aider-AI/aider/issues/5529)、[#5624](https://github.com/Aider-AI/aider/issues/5624)、[#3196](https://github.com/Aider-AI/aider/issues/3196)

**功能请求**：
- **F1 MCP 支持**（票仓第一，2025-02 起两年无人实现）。[#3314](https://github.com/Aider-AI/aider/issues/3314)（196👍）、[#2525](https://github.com/Aider-AI/aider/issues/2525)（138👍）、[#4506](https://github.com/Aider-AI/aider/issues/4506)
- **F2 Claude Code 式自治 agent 模式**（共识是「可选的自治模式」而非全盘转向）。[#3362](https://github.com/Aider-AI/aider/issues/3362)（50👍）、[#3471](https://github.com/Aider-AI/aider/issues/3471)
- **F3 GitHub Copilot 作为模型 provider**（评论数第一 215 条；维护者明确拒绝背合规风险）。[#2227](https://github.com/Aider-AI/aider/issues/2227)
- **F4 每处编辑强制确认的开关**（维护者回答「/undo 等就够」并一度关闭，热度不减）。[#649](https://github.com/Aider-AI/aider/issues/649)（41👍）、[#5748](https://github.com/Aider-AI/aider/issues/5748)
- **F5 IDE/编辑器集成**（VS Code/PyCharm/Emacs，2023 年起的老票）。[#68](https://github.com/Aider-AI/aider/issues/68)、[#483](https://github.com/Aider-AI/aider/issues/483)、[#1913](https://github.com/Aider-AI/aider/issues/1913)
- **F6 配置与文件卫生**（XDG 规范、.aider 缓存收进目录）。[#216](https://github.com/Aider-AI/aider/issues/216)（79👍）、[#2860](https://github.com/Aider-AI/aider/issues/2860)、[#2325](https://github.com/Aider-AI/aider/issues/2325)

#### 2.4.5 continuedev/continue — Continue（36,592★）

**Summary**：开源 IDE 编码 Agent（VS Code + JetBrains + CLI，Apache-2.0）。最大的信号是项目已死：维护者确认 2026-06-19 发布 final 2.0.0 后不再维护（第三方报道称公司并入 Cursor），仓库未 archive，issue 区由 stale-bot 自动关闭未修复的问题，安全披露与新 IDE 兼容问题无人接手。

**痛点**：
- **P1 Agent 模式写文件/执行工具不可靠**：把模型「思路文本」整段写进文件、edit_existing_file 只写 30–50 行就截断、工具报 Tool not found。[#9379](https://github.com/continuedev/continue/issues/9379)、[#13137](https://github.com/continuedev/continue/issues/13137)（bot 关闭无修复）、[#13478](https://github.com/continuedev/continue/issues/13478)
- **P2 终端命令设为 automatic 不生效**（挂到项目 EOL）。[#10512](https://github.com/continuedev/continue/issues/10512)（「I have to babysit this」）
- **P3 聊天面板/侧栏 UI 溢出**（7+ 个相关 issue 无一修复，社区互相传 workaround 指南）。[#12912](https://github.com/continuedev/continue/issues/12912)（23👍）、[#12910](https://github.com/continuedev/continue/issues/12910)、[#13219](https://github.com/continuedev/continue/issues/13219)
- **P4 JetBrains 支持烂尾**：EOL 后插件在 2026.2/2026.3 新版 IDE 上直接加载失败。[#8085](https://github.com/continuedev/continue/issues/8085)（大 session 文件撑爆 JCEF，已修）、[#13185](https://github.com/continuedev/continue/issues/13185)（EOL 后无官方回应）
- **P5 MCP 与远程/非典型环境脆弱**（MCP server 起不来、code-server/WSL 读不到终端输出、Remote-SSH 路径解析错）。[#4791](https://github.com/continuedev/continue/issues/4791)（17👍挂 1 年+）、[#7636](https://github.com/continuedev/continue/issues/7636)、[#13082](https://github.com/continuedev/continue/issues/13082)
- **P6 安全设计粗糙且披露无人响应**：API key 明文存 config、URL 抓取无 SSRF 防护、permissions.yaml 解析失败被当作「无策略」静默放行。[#1729](https://github.com/continuedev/continue/issues/1729)（32👍挂到 EOL）、[#13310](https://github.com/continuedev/continue/issues/13310)、[#13461](https://github.com/continuedev/continue/issues/13461)

**功能请求**：
- **F1 Neovim 支持**（245👍全仓最高，直到 EOL 都没做）。[#917](https://github.com/continuedev/continue/issues/917)
- **F2 Visual Studio 原生扩展**（115👍）。[#759](https://github.com/continuedev/continue/issues/759)
- **F3 Sublime/Eclipse 等其余 IDE**。[#1440](https://github.com/continuedev/continue/issues/1440)、[#702](https://github.com/continuedev/continue/issues/702)
- **F4 给 config.yaml 发布 JSON/YAML Schema**。[#4612](https://github.com/continuedev/continue/issues/4612)
- **F5 接入 VS Code Language Model API**（免 API key，与明文 key 问题同源）。[#3770](https://github.com/continuedev/continue/issues/3770)

### 2.5 IM 机器人接入

#### 2.5.1 AstrBotDevs/AstrBot — AstrBot（47,725★）

**Summary**：多平台（QQ/微信/飞书/Telegram 等）多 LLM 机器人框架，带 WebUI 与插件市场（AGPL-3.0）。Issue 区非常活跃（近 3 个月 115 个 bug + 113 个 enhancement），dosubot+AI 分析做一线分流、维护者亲自下场，但社区大重构 PR 与 RFC 落地慢——「高频 churn、轻治理、架构演进拖后腿」。

**痛点**：
- **P1 QQ 接入链路整体脆弱**：核心依赖的第三方协议实现 NapCat 2026-11 删库停用，文档推荐的所有部署教程瞬间全部失效；反向 WS 重连后主动消息全挂。[#11108](https://github.com/AstrBotDevs/AstrBot/issues/11108)、[#11394](https://github.com/AstrBotDevs/AstrBot/issues/11394)（文档 workflow 一个月没修）、[#10154](https://github.com/AstrBotDevs/AstrBot/issues/10154)
- **P2 默认配置是 token 费用「毒点」**：上下文轮数默认无限、群聊上下文每轮拼进 system_prompt 打掉前缀缓存、图片 base64 永久滞留历史逐笔全量重发（#8080 主线被打 p1；群聊缓存部分已修，图片滞留至今未修——同源 #4296 说明坑持续两年以上）。[#8080](https://github.com/AstrBotDevs/AstrBot/issues/8080)、[#10822](https://github.com/AstrBotDevs/AstrBot/issues/10822)、[#4296](https://github.com/AstrBotDevs/AstrBot/issues/4296)
- **P3 长期运行内存持续增长至 1.5–3.4GB 不回落**。[#8706](https://github.com/AstrBotDevs/AstrBot/issues/8706)（open 6 个月，维护者亲自复现失败）、[#10540](https://github.com/AstrBotDevs/AstrBot/issues/10540)（unique_session 每条群消息泄漏一个完整事件对象，已修）、[#11069](https://github.com/AstrBotDevs/AstrBot/issues/11069)（MALLOC_ARENA_MAX=2 实测 RSS -33%，仍是 open）
- **P4 weixin_oc 个人微信适配器质量差**：下行 100% 静默丢弃但 ret=0 看似成功、get_client() 未实现导致插件永远判离线。[#11325](https://github.com/AstrBotDevs/AstrBot/issues/11325)、[#11386](https://github.com/AstrBotDevs/AstrBot/issues/11386)、[#9804](https://github.com/AstrBotDevs/AstrBot/issues/9804)
- **P5 Agent 重复回复**：同一轮里连续调用 send_message_to_user 发送完全相同内容、不可停止。[#8778](https://github.com/AstrBotDevs/AstrBot/issues/8778)、[#8941](https://github.com/AstrBotDevs/AstrBot/issues/8941)
- **P6 调度与生命周期不可靠**：未来任务延迟执行、docker stop 无法优雅退出（exit 137）、退出问题修完一个又开一个。[#9140](https://github.com/AstrBotDevs/AstrBot/issues/9140)、[#11287](https://github.com/AstrBotDevs/AstrBot/issues/11287)（PR 已合并）、[#11470](https://github.com/AstrBotDevs/AstrBot/issues/11470)

**功能请求**：
- **F1 一个 Bot 绑定多个平台适配器并共享上下文**（维护者口径明确：本体不采纳，用插件桥接）。[#9152](https://github.com/AstrBotDevs/AstrBot/issues/9152)
- **F2 插件系统工程化三件套**（插件声明依赖、配置按 bot 隔离、插件化 Custom Agent Runner；隔离 RFC 16👍 为全站最高、13 个月未落地）。[#3210](https://github.com/AstrBotDevs/AstrBot/issues/3210)、[#10975](https://github.com/AstrBotDevs/AstrBot/issues/10975)、[#9968](https://github.com/AstrBotDevs/AstrBot/issues/9968)
- **F3 模型调用失败自动重试**（缺口在流建立后中断与失败的可感知状态）。[#10235](https://github.com/AstrBotDevs/AstrBot/issues/10235)
- **F4 输出形态让模型自主决定**（TTS 工具化、模型控制分段回复）。[#11131](https://github.com/AstrBotDevs/AstrBot/issues/11131)、[#11132](https://github.com/AstrBotDevs/AstrBot/issues/11132)
- **F5 运维与成本可观测**（日志按适配器/插件分类、副作用工具后多余的一轮空请求）。[#10461](https://github.com/AstrBotDevs/AstrBot/issues/10461)、[#9850](https://github.com/AstrBotDevs/AstrBot/issues/9850)、[#10655](https://github.com/AstrBotDevs/AstrBot/issues/10655)
- **F6 已落地的高呼声项**（移动端远程管理客户端、聊天唤醒与指令前缀分离、插件更新前先获取更新日志）。[#11402](https://github.com/AstrBotDevs/AstrBot/issues/11402)（COMPLETED）、[#11350](https://github.com/AstrBotDevs/AstrBot/issues/11350)、[#11444](https://github.com/AstrBotDevs/AstrBot/issues/11444)

#### 2.5.2 langbot-app/LangBot — LangBot（19,280★）

**Summary**：生产级多平台 IM 机器人平台（Apache-2.0，描述里明确挂了 openclaw/hermes 等 Agent 接入）。中文用户为主，维护者/协作者自己发带源码行号和基准数据的结构化工程审计 issue（部分 assignee 直接是 "Copilot (AI)"）；治理严格（限期关闭标签机制）。注意该社区几乎不用 👍（历史最高 reaction 仅 6），「呼声」按评论数和是否转成 Roadmap 衡量。

**痛点**：
- **P1 企业微信适配器的文件/图片链路是最大痛点集群**：文件消息在适配器入口被静默丢弃（不报错不告警零回复）、未解密密文传给 Dify、只解析 image 的 MediaId——维护者自己承认「这个问题没法靠插件解决」。[#2835](https://github.com/langbot-app/LangBot/issues/2835)（维护者亲自端到端复测，指出这是「不对称、遗漏而非设计取舍」）、[#2132](https://github.com/langbot-app/LangBot/issues/2132)、[#1990](https://github.com/langbot-app/LangBot/issues/1990)
- **P2 插件运行时 WebSocket 断连/单插件阻塞整个消息管道**（迫使官方连发 5+ 个修复 PR）。[#2346](https://github.com/langbot-app/LangBot/issues/2346)（13 评论，Dosu 汇总官方修复链）、[#1695](https://github.com/langbot-app/LangBot/issues/1695)、[#2817](https://github.com/langbot-app/LangBot/issues/2817)
- **P3 多群并发下的性能与 SQLite 写锁**：单请求端到端 ~7.76s、吞吐上限约 2–4 RPS，agent_run_event 逐事件落库撞 "database is locked"，回复已正确发出却被标 failed（WAL 启用了却没配 busy_timeout）。[#2747](https://github.com/langbot-app/LangBot/issues/2747)（144 请求实测表格）、[#3135](https://github.com/langbot-app/LangBot/issues/3135)、[#3196](https://github.com/langbot-app/LangBot/issues/3196)
- **P4 文件/图片在「IM→LangBot→Dify/Coze/飞书」全链路反复断点**。[#2164](https://github.com/langbot-app/LangBot/issues/2164)、[#2850](https://github.com/langbot-app/LangBot/issues/2850)、[#1893](https://github.com/langbot-app/LangBot/issues/1893)
- **P5 与 Dify 等工作流引擎对接的消息语义缺口**（QQ 引用消息原文传不过去、流式输出打两遍）。[#1729](https://github.com/langbot-app/LangBot/issues/1729)、[#2388](https://github.com/langbot-app/LangBot/issues/2388)、[#2030](https://github.com/langbot-app/LangBot/issues/2030)
- **P6 MCP 工具链和插件依赖的安装/兼容坑**（数组格式 content 使 OpenAI 兼容 API 500、远程 MCP 回归、引用已归档服务）。[#2457](https://github.com/langbot-app/LangBot/issues/2457)、[#2999](https://github.com/langbot-app/LangBot/issues/2999)、[#2465](https://github.com/langbot-app/LangBot/issues/2465)

**功能请求**：
- **F1 接入更多外部 Agent**（官方取舍：不做逐个适配，只提供一个基于 ACP 的外接器，其余交给社区；曾评估 LiteLLM agent platform 因重、权限粒度不够放弃）。[#2213](https://github.com/langbot-app/LangBot/issues/2213)（两位成员拍板，方案已定）、[#3094](https://github.com/langbot-app/LangBot/issues/3094)
- **F2 原生定时任务**（Core 时间轮调度 + Plugin SDK 双向扩展 + WebUI 管理页，已从呼声转成完整设计 issue，明确「严禁 pkg/schedule 导入业务模块」写进验收）。[#3259](https://github.com/langbot-app/LangBot/issues/3259)
- **F3 适配器插件化**（官方确认「计划内的」但承认复杂，当前主线在 agent runner 插件化）。[#2433](https://github.com/langbot-app/LangBot/issues/2433)、[#2835](https://github.com/langbot-app/LangBot/issues/2835)
- **F4 企业微信深度能力**（会话存档回调、欢迎语、文件识别——文件识别的官方答复是「考虑做成插件」，用户反问飞书已进核心代码）。[#1872](https://github.com/langbot-app/LangBot/issues/1872)（25 条评论）、[#1903](https://github.com/langbot-app/LangBot/issues/1903)、[#2121](https://github.com/langbot-app/LangBot/issues/2121)
- **F5 MCP 远程服务器的 OAuth 2.1 授权**（Roadmap 在案未实现）。[#2229](https://github.com/langbot-app/LangBot/issues/2229)
- **F6 新增平台与自建部署连通性**（WhatsApp Business Cloud API、Teams、飞书私有化 webhook——最后这项已响应）。[#3095](https://github.com/langbot-app/LangBot/issues/3095)、[#1833](https://github.com/langbot-app/LangBot/issues/1833)、[#1973](https://github.com/langbot-app/LangBot/issues/1973)

#### 2.5.3 zhayujie/CowAgent — CowAgent（48,134★）

**Summary**：从微信个人号机器人长成的多通道个人 Agent Harness（MIT，2026-11-29 仍活跃推送）。Issue 区氛围异常健康（近 3 个月约 140 个新 issue、当前仅 23 个 open），报告质量高，维护者亲自写根因分析、真机验证后才关闭。取舍信号明确：微信个人通道因封号风险被直接弃用而非对抗风控，多租户/沙箱等大件「设计先行、宁可延期」。

**痛点**：
- **P1 微信个人号通道登录即被踢/封号**——项目史上最大痛点，维护者把「请勿接入 wx 通道」写进 issue 标题，wx 通道实质弃用。[#2460](https://github.com/zhayujie/CowAgent/issues/2460)（210 条评论全站第一热）、[#2446](https://github.com/zhayujie/CowAgent/issues/2446)、[#2568](https://github.com/zhayujie/CowAgent/issues/2568)（连第三方协议适配也被叫停）
- **P2 安装/环境适配坑**：bash 工具在 Windows 全军覆没（UTF-8 前缀 `chcp 65001` 在部分机器失败）、macOS Homebrew Python 装不上浏览器、Linux 无 sudo 即崩溃。[#3793](https://github.com/zhayujie/CowAgent/issues/3793)（维护者 Windows 11 真机验证后修）、[#4057](https://github.com/zhayujie/CowAgent/issues/4057)、[#3742](https://github.com/zhayujie/CowAgent/issues/3742)
- **P3 MCP 工具生命周期与兼容性**：mcp.json 手改 disabled 晚一拍才生效、Responses API 拒绝带 dependentRequired 的 strict schema。[#4135](https://github.com/zhayujie/CowAgent/issues/4135)（附完整两消息复现脚本）、[#4002](https://github.com/zhayujie/CowAgent/issues/4002)、[#3077](https://github.com/zhayujie/CowAgent/issues/3077)
- **P4 定时任务与「静默回复」语义冲突**：空回复被兜底文案替换后照发 IM，监控类任务被污染（坑分三层，最终以 [NO_REPLY] 显式静默标记收口）。[#3001](https://github.com/zhayujie/CowAgent/issues/3001)（4 个月 12 条评论仍在迭代）、[#3145](https://github.com/zhayujie/CowAgent/issues/3145)（DST/时区语义坑，已修）、[#3833](https://github.com/zhayujie/CowAgent/issues/3833)（定时任务绕过会话只读权限模式，已修）
- **P5 上下文/记忆/登录态丢失**：compaction 后模型停止调工具并编造结果、Docker 升级丢通道登录。[#3633](https://github.com/zhayujie/CowAgent/issues/3633)、[#3591](https://github.com/zhayujie/CowAgent/issues/3591)、[#3619](https://github.com/zhayujie/CowAgent/issues/3619)
- **P6 IM 通道边缘与桌面端渲染长尾**：断线不自动重连、Telegram 括号链接截断、桌面端不渲染 mermaid。[#3108](https://github.com/zhayujie/CowAgent/issues/3108)、[#4043](https://github.com/zhayujie/CowAgent/issues/4043)、[#3868](https://github.com/zhayujie/CowAgent/issues/3868)

**功能请求**：
- **F1 多用户/租户隔离 + 消息来源信任分级**（维护者明确「等多租户方案定稿后统一实现」，否掉提前接线的 PR）。[#3618](https://github.com/zhayujie/CowAgent/issues/3618)、[#3202](https://github.com/zhayujie/CowAgent/issues/3202)（user_id 已定义、5 个消费者已就位但从不赋值）、[#2998](https://github.com/zhayujie/CowAgent/issues/2998)
- **F2 进程级沙箱**（维护者先列现有缓解再反问威胁模型，设计先行）。[#3923](https://github.com/zhayujie/CowAgent/issues/3923)、[#2998](https://github.com/zhayujie/CowAgent/issues/2998)
- **F3 模型与能力配置精细化**（vision/生图/ASR 一键关闭、思考强度可调、别名映射）。[#3628](https://github.com/zhayujie/CowAgent/issues/3628)、[#3627](https://github.com/zhayujie/CowAgent/issues/3627)、[#3852](https://github.com/zhayujie/CowAgent/issues/3852)（已修）
- **F4 Web 控制台管理第三方通道会话/历史**（按标题搜索、批量删除、审计日志，两周三连）。[#3918](https://github.com/zhayujie/CowAgent/issues/3918)、[#3889](https://github.com/zhayujie/CowAgent/issues/3889)、[#3900](https://github.com/zhayujie/CowAgent/issues/3900)
- **F5 桌面端**（安装/数据目录自选、本地↔远程后端切换——后者已修）。[#3136](https://github.com/zhayujie/CowAgent/issues/3136)、[#3846](https://github.com/zhayujie/CowAgent/issues/3846)、[#4020](https://github.com/zhayujie/CowAgent/issues/4020)
- **F6 移动端长连接直连自部署 CowAgent**（把移动端当「一个通道」接入）。[#4079](https://github.com/zhayujie/CowAgent/issues/4079)

### 2.6 移动端

#### 2.6.1 slopus/happy — Happy（24,899★）

**Summary**：MIT 开源的「手机端编排/监控桌面编码 Agent」产品（CLI + React Native App + 官方 relay，E2E 加密，主力接 Claude Code/Codex）。Issue 区热度高但积压严重（1114 open，近 3 个月新开 112 只关 14）；2026 上半年曾停摆引发「还在维护吗」恐慌，8 月起恢复高频发版，协作者另立的 happier-dev/happier fork（2.3k★）成了功能孵化器（agent 接入先在 fork 落地、再经 ACP 合并回主线）。

**痛点**：
- **P1 官方 relay 服务器反复宕机**：坏一次部署全体手机端彻底不可用（404/522 事故横跨 2025-12 到 2026-11，至少 6 起）。[#1866](https://github.com/slopus/happy/issues/1866)（用户诊断「origin 可达但 0 条路由 = 坏部署」，且引用维护者声称已根治——复发）、[#323](https://github.com/slopus/happy/issues/323)（15👍，同窗口 #319(34👍)、#334 连续数天不可用）、[#2028](https://github.com/slopus/happy/issues/2028)（11 月最新一起，单点架构未根治）
- **P2 Codex 权限审批卡死**：权限请求弹出后无法 Allow/Deny，整个会话冻结（2026 年初集中爆发，4 月重写权限管线后修复）。[#302](https://github.com/slopus/happy/issues/302)（18👍）、[#661](https://github.com/slopus/happy/issues/661)（19👍）、[#206](https://github.com/slopus/happy/issues/206)
- **P3 手机 remote 接管退出后终端输入损坏/乱码**：光标跳行、字母消失（坑 = happy 在接管期间向 TTY 写 escape 序列，交还后终端状态不复位）。[#613](https://github.com/slopus/happy/issues/613)（14👍仍 open）、[#425](https://github.com/slopus/happy/issues/425)、[#1148](https://github.com/slopus/happy/issues/1148)
- **P4 对上游 agent CLI 版本跟进慢**：Claude Code 升级后长期钉死旧版/启动失败。[#149](https://github.com/slopus/happy/issues/149)（27👍催 14 个月未关，「上周还能用今天直接不让起」）、[#1052](https://github.com/slopus/happy/issues/1052)、[#437](https://github.com/slopus/happy/issues/437)（15👍，--resume 也被发版打断）
- **P5 语音助手反复坏、修复后又回归**（2026-04 整体重建，2026-11 付费用户再次发现语音没了——悄悄挪去 Desktop）。[#576](https://github.com/slopus/happy/issues/576)、[#2106](https://github.com/slopus/happy/issues/2106)、[#241](https://github.com/slopus/happy/issues/241)
- **P6 自托管路径实际 broken 且零文档**：官方 compose 缺 minio、env 改名、migration 手跑，全靠社区 6 步 workaround。[#246](https://github.com/slopus/happy/issues/246)（11👍仍 open）、[#420](https://github.com/slopus/happy/issues/420)、[#101](https://github.com/slopus/happy/issues/101)

**功能请求**：
- **F1 接入更多 agent 后端**（呼声最高的一类，没有之一：Top10 高👍 feature 占 6 席）。[#265](https://github.com/slopus/happy/issues/265)（55👍，OpenCode；已用 ACP 落地 `happy acp opencode`）、[#1213](https://github.com/slopus/happy/issues/1213)（31👍，pi）、[#1313](https://github.com/slopus/happy/issues/1313)（Antigravity）
- **F2 可操作通知**：权限请求/提问推送直接带 Allow/Deny 与选项按钮，锁屏和 Apple Watch 可拍板。[#1908](https://github.com/slopus/happy/issues/1908)（贡献者逐文件给出实现路径，官方未接）、[#770](https://github.com/slopus/happy/issues/770)（Apple Watch；评论区已有第三方竞品在做同款形态）
- **F3 移动端把 AskUserQuestion 渲染成选项按钮**（修复合并后发版拖延，评论区追问 Is this fixed 刷了一个月）。[#375](https://github.com/slopus/happy/issues/375)（16👍）、[#635](https://github.com/slopus/happy/issues/635)
- **F4 LAN-only / Tailscale 替代官方 relay**（用户愿意自己解决组网，只要产品不强制走官方服务）。[#24](https://github.com/slopus/happy/issues/24)、[#101](https://github.com/slopus/happy/issues/101)
- **F5 IDE 内集成**（VS Code 扩展，11👍）。[#184](https://github.com/slopus/happy/issues/184)
- **F6 图片/多模态消息 parity**（均已修复）。[#70](https://github.com/slopus/happy/issues/70)、[#814](https://github.com/slopus/happy/issues/814)

### 2.7 插件/技能生态

#### 2.7.1 obra/superpowers — Superpowers（329,744★）

**Summary**：面向 26+ 款 AI 编程工具的技能框架与开发方法论（MIT）：brainstorming→writing-plans→subagent-driven-development 的流程技能链 + 每平台一份 bootstrap 注入。Issue 区极活跃且大量由 agent 代报；维护者 obra 用「N 次复现实验 + 盲评打分」逐个修（v7.0.1/7.0.2 两个修复潮），但对无复现的抱怨、确定性 CI、「npx skills 包装式」安装都明确说不。

**痛点**：
- **P1 v7 brainstorming 强制提问流程摩擦大**：对已有 spec 的请求还问「为什么做这个」，用户被问烦甚至回退 v6；部分场景又反向跳过设计文档直接写码（维护者连发三轮重调、在 176 次盲评会话上验证）。[#2530](https://github.com/obra/superpowers/issues/2530)（50 评论 39 reactions）、[#2576](https://github.com/obra/superpowers/issues/2576)（报 bug 先被反问确认而非直接调查）、[#2655](https://github.com/obra/superpowers/issues/2655)（「别问了」被当作批准跳过 HARD-GATE）
- **P2 SessionStart 注入的施压措辞导致技能误触发/每次任务都播报**；反过来部分 harness 又完全不触发。[#2487](https://github.com/obra/superpowers/issues/2487)、[#2699](https://github.com/obra/superpowers/issues/2699)（obra 反问「实际遇到什么问题」后关闭——只收有复现的）、[#2685](https://github.com/obra/superpowers/issues/2685)
- **P3 上下文/Token 膨胀**：装了 superpowers 后 5 小时配额只够一个任务；SDD 控制器 830k tokens；单条 SKILL.md 超过压缩截断线导致流程后半段丢失。[#743](https://github.com/obra/superpowers/issues/743)（32 reactions）、[#2612](https://github.com/obra/superpowers/issues/2612)、[#2632](https://github.com/obra/superpowers/issues/2632)（维护者已接受减 token 方向）
- **P4 SDD/executing-plans 辅助脚本脆弱**：依赖 +x 执行位、路径含空格、未闭合代码围栏静默吞掉后续任务。[#2723](https://github.com/obra/superpowers/issues/2723)、[#2642](https://github.com/obra/superpowers/issues/2642)、[#2436](https://github.com/obra/superpowers/issues/2436)
- **P5 数据丢失/越权操作 footgun**：finishing-a-development-branch 在 24/24 次复现中删除 worktree 里未提交文件；executing-plans 在 21/21 次复现中未征得同意直接 commit 到 main（修复使复现归零但未合并）。[#2706](https://github.com/obra/superpowers/issues/2706)、[#2520](https://github.com/obra/superpowers/issues/2520)、[#2691](https://github.com/obra/superpowers/issues/2691)
- **P6 跨 harness bootstrap/hook 破损**：OpenCode 技能 id 不匹配、无 bash 时 SessionStart 挂、Claude desktop SSH remote hook 不跑、Antigravity 不触发（v7.0.2 发布标题即「harness bootstrap fixes」）。[#2583](https://github.com/obra/superpowers/issues/2583)、[#2503](https://github.com/obra/superpowers/issues/2503)、[#2750](https://github.com/obra/superpowers/issues/2750)

**功能请求**：
- **F1 原生支持 Claude Code Agent Teams**（全仓 reactions 最高 115👍，10 个月未实现）。[#429](https://github.com/obra/superpowers/issues/429)
- **F2 更多 harness/平台的一等支持**（门槛明确：必须 session-start 注入 bootstrap，`npx skills` 包装与拷贝文件不算集成）。[#503](https://github.com/obra/superpowers/issues/503)（25 reactions）、[#641](https://github.com/obra/superpowers/issues/641)（20 reactions）、[#776](https://github.com/obra/superpowers/issues/776)
- **F3 轻量「fast-track」模式**（小改动跳过全流程——对流程开销最常见的结构性抱怨）。[#2753](https://github.com/obra/superpowers/issues/2753)、[#1120](https://github.com/obra/superpowers/issues/1120)（17 reactions）
- **F4 并行构建管线**（event-driven 等待 + DAG merge train；两个 implementer 卡在同一 git index 是当前瓶颈）。[#2751](https://github.com/obra/superpowers/issues/2751)、[#2599](https://github.com/obra/superpowers/issues/2599)、[#2674](https://github.com/obra/superpowers/issues/2674)
- **F5 长计划的任务边界上下文检查点 + plan 文本编译期校验**。[#2710](https://github.com/obra/superpowers/issues/2710)、[#2694](https://github.com/obra/superpowers/issues/2694)、[#895](https://github.com/obra/superpowers/issues/895)（38 reactions，v6.4.2 已修）
- **F6 本地化/社区翻译生态**（中文社区版 superpowers-zh、Vietnamese、HTML 预览）。[#842](https://github.com/obra/superpowers/issues/842)（17 reactions）、[#2708](https://github.com/obra/superpowers/issues/2708)、[#2448](https://github.com/obra/superpowers/issues/2448)

---

## 3. 主题归纳与 Anbot 现状对照

### 3.1 主题总表

22 份逐家调研合并出 9 个主题（归类员产出、审题员逐条对照 Anbot 仓核验、核证员逐一验链）。「Anbot 现状」均为归类/起草阶段的核对结论，引用的是 `docs/plans/`、`docs/product-lines.md`、master-execution-plan 与 Anbot 现有 issue。

| 主题 | 类型 | 来源竞品（贡献证据的仓库） | 立票 |
|---|---|---|---|
| T1 发布与更新安全 | bug-preempt | openclaw、hermes、jan、goose | #36 |
| T2 本机数据无界增长 | bug-preempt | orca、opencode、AstrBot、goose、CowAgent | #37 |
| T3 权限守卫 fail-closed + 同一规则面 | bug-preempt | cline、hermes、opencode、CowAgent、continue | #38（补进 #8 裁决范围） |
| T4 Windows/环境首回合链路 | bug-preempt | orca、codex、jan、CowAgent | #39（挂靠 #14） |
| T5 手机中继单点故障与自建中继 | bug-preempt | happy | #40 |
| T6 手机端可操作通知 | feature | happy、paperclip | #41 |
| T7 记忆与注入的体检入口 | feature | goose、openclaw、mem0、letta | #42 |
| T8 「新起一段」 | feature | openclaw、letta | #43 |
| T9 本地 CLI 上游版本漂移 | bug-preempt | paperclip、happy | #44 |

22 家中有 15 家为提交的主题贡献了证据；**aider、crewAI、MetaGPT、khoj、open-webui、LangBot、superpowers 这 7 家未进入任何立票主题**——它们的调研材料保留在 §2。其中 aider/MetaGPT/khoj 三家，连同已进 T3 证据集但产品本身 EOL 的 continue，共同呈现「维护停摆/项目 EOL」的横向信号，是本报告的观察（见 §5.4）。

### 3.2 逐主题对照

**T1 发布与更新：装到一半失败要可见、可回退**（bug-preempt → #36）
- **动机**：更新/发版环节是四家竞品共同的头号事故源，教训形状高度一致——失败发生在「装上」这一步时，产品里没人看见，也没有路回去。OpenClaw 维护者对约 2700 份升级失败报告做 RCA（最大根因：原地替换正在运行的安装）；Hermes 一周 15 个 Discord 支持帖的半套安装；Jan 一次 0.8.4→0.8.5 更新集中爆发快捷方式失效、旧引擎进程残留、失败无提示；Goose 的 UI/后端静默版本漂移构成归因地狱。
- **证据**：[openclaw#204775](https://github.com/openclaw/openclaw/issues/204775)、[openclaw#169844](https://github.com/openclaw/openclaw/issues/169844)、[hermes#125437](https://github.com/NousResearch/hermes-agent/issues/125437)、[jan#9137](https://github.com/janhq/jan/issues/9137)（同批 #9125/#9135）、[goose#13552](https://github.com/aaif-goose/goose/issues/13552)
- **Anbot 现状**：已挡住的部分——「安装包和 ds-bot 用同一个版本号」（`docs/plans/2026-10-16-desktop-app.md:26`）从结构上挡住 Goose 式漂移；Windows 自动更新已定后台下载、sha512 校验、下载完提示重启（`:118-120`）；macOS 不自动更新是有意取舍。缺口——「下次退出时装上」失败后怎么办没有写进设计（代码现状：`error` 事件只写日志，`app/src/updates.mjs:200-203`）；发版检查清单全是成功路径；更新回退修复 `5115efecc` 未进公开仓。
- **落点**：#36 要求失败可见（按下载/校验/安装阶段标注）、错误里给出上一版安装包获取入口（不承诺「旧安装完好」——NSIS 无事务机制）、发布 Gate 加「核对更新源与实际公开仓一致」（本检出 `RELEASES_URL` 指向 Fei2411/DS-Bot 的隐患）。

**T2 本机数据无界增长：账本/会话历史的体量可见与清理出口**（bug-preempt → #37）
- **动机**：竞品在这条线上反复翻车且形态一致——翻车的都不是「没设上限」，而是有需求时没有任何观测与手动出口。Orca 的 session-search.sqlite 涨到 30+GB；OpenCode 的 event 表涨到 13GB 被关为 not planned（官方明确不接）；AstrBot 的图片 base64 永久滞留会话历史逐笔重发（同源 #4296 持续两年以上）；Goose/CowAgent 的大量呼声证明用户要的是「体量看得见 + 能批量清理」这个最小出口（Goose 甚至有完整实现 PR 被流程卡住）。
- **证据**：[orca#52576](https://github.com/stablyai/orca/issues/52576)、[opencode#33356](https://github.com/anomalyco/opencode/issues/33356)、[AstrBot#10822](https://github.com/AstrBotDevs/AstrBot/issues/10822)、[goose#13825](https://github.com/aaif-goose/goose/issues/13825)、[CowAgent#3918](https://github.com/zhayujie/CowAgent/issues/3918)
- **Anbot 现状**：账本「不清理」是有意取舍（`docs/plans/2026-11-10-message-ledger.md:62`「不设条数上限，不自动清理旧消息」，`:67` 已知限制「磁盘随消息增长，只在删群时释放」）；有界的部分已有（OCR 缓存 500 条上限、记忆 2% 窗口、单条膨胀被长消息设计挡住）。缺口：数据目录没有任何「占了多少、怎么清」的入口；IM/群图片落在哪、保留策略，设计未写。
- **落点**：#37 立的是「先可见、再手动清理」：数据目录占用视图、pair- 账本与按 Bot 清理入口（含群记忆来源失效提示）、图片附件路径核实写回设计；改「不自动清理」的已定设计需 maintainer 确认另走。

**T3 权限守卫覆盖每条执行入口，规则失效时 fail-closed**（bug-preempt → #38，补进 #8 裁决范围）
- **动机**：竞品反复证明同一件事——守卫只拦正门时，侧门必然出事。Hermes 的审批层被一条 CLI 命令从正门关掉；OpenCode 的 read/edit ask 规则被 shell 与 MCP/插件工具绕过；Cline 文档推荐的 .clineignore 守卫对 MCP 工具、@ 提及、hook 失败、定时任务四条路全部静默失效；Continue 的 permissions.yaml 解析失败被当作「无策略」放行；CowAgent 的定时任务绕过会话只读模式。共性结论只有两条：**规则失效必须按拒绝处理；所有执行入口走同一规则面**。
- **证据**：[cline#15901](https://github.com/cline/cline/issues/15901)、[hermes#59293](https://github.com/NousResearch/hermes-agent/issues/59293)（已修）、[opencode#67050](https://github.com/anomalyco/opencode/issues/67050)、[CowAgent#3833](https://github.com/zhayujie/CowAgent/issues/3833)（已修）、[continue#13461](https://github.com/continuedev/continue/issues/13461)
- **Anbot 现状**：三层角色 + 沙盒预设已定（`2026-10-07-roles-and-permissions.md:46` 已知限制 C4：DSH「+」「/」菜单仍可绕过 Bot 权限设置）；Anbot #8 正在裁决工具白名单与权限规则引擎（maintainer 票）；代码层面权限预设只在四条会话创建路径施加（`ds-bot/src/features/approvals/host/permissions.js:50`），定时任务投递不经过任何施加路径（`schedules.js` 无 permission 字样）。缺口：没有任何设计写明 fail-closed 语义；定时任务轮次与能力包/MCP 注入工具是否走同一规则面未定义。仓库已有 fail-closed 先例（web 远控 default-deny）。
- **落点**：#38 的票文开头即声明「不开新票」：把两条验收标准（fail-closed、同一规则面）补进 #8 的裁决范围；带 `maintainer` 标签。

**T4 Windows/环境首回合链路：PATH 误报与杀软扫描下的本地 CLI 启动**（bug-preempt → #39，挂靠 #14）
- **动机**：Orca 实测出 Windows 冷启动最深的坑（Defender 在同步 CreateProcess 里逐个扫描 150–420MB 的 agent CLI，主线程阻塞 29–37 秒）；Codex/Jan/CowAgent 的 Windows 坑（沙箱自指冲突、未签名 DLL 被拦、bash 工具 UTF-8 前缀全挂）同属「首次执行环境不匹配」。Anbot 的本地 CLI Bot 正好引用 366MB 级原生二进制，且已实际踩到 PATH 缺失导致的「误报没装」。
- **证据**：[orca#52542](https://github.com/stablyai/orca/issues/52542)、[codex#51601](https://github.com/openai/codex/issues/51601)、[jan#8816](https://github.com/janhq/jan/issues/8816)、[CowAgent#3793](https://github.com/zhayujie/CowAgent/issues/3793)
- **Anbot 现状**：#14（开放中）已完整记录主进程 PATH 缺 `/opt/homebrew/bin` 导致 LOCAL_AGENT_MISSING 误报（`spawnAgent` 直接继承 host 进程环境，`ds-bot/src/features/local-agents/host/local-agents/discover.js:439`）；探测路径有 10 秒默认超时（`discover.js:443`），超时静默返回 `{ok:false}`；Windows 上手实测清单里没有杀软项。
- **落点**：#39 明确「#14 的期望方案与 P8-2 重合，建议合并处理，不各开一张票」：修 #14（补登录 shell PATH、报错带已试路径）、Windows 实测清单加「杀软开启时的本地 CLI 首回合计时」、首回合失败报错分三类（没装/启动失败/超时）。不 bundle CLI、不预先重构启动时序、不改用户杀软配置。

**T5 手机中继：单点故障预案与自建中继的最小交付**（bug-preempt → #40）
- **动机**：Happy 与 Anbot 手机线产品形态完全同构，它一年内至少 6 起官方 relay 宕机（404/522），坏一次部署全体手机端彻底不可用；自托管路径 thoroughly broken 且零文档，全靠社区手把手传教；LAN-only 诉求长期开放。教训两点：托管中继必须有故障预案与状态可见性；「用户也能自己搭」必须是真实交付而非一句设计。
- **证据**：[happy#1866](https://github.com/slopus/happy/issues/1866)（用户诊断出坏部署且此前声称已根治——复发）、[happy#323](https://github.com/slopus/happy/issues/323)、[happy#246](https://github.com/slopus/happy/issues/246)、[happy#24](https://github.com/slopus/happy/issues/24)（与 #101 同源）
- **Anbot 现状**：mobile-app.md:25 已定「中转服务器 DS Bot 提供一个；用户也能自己搭，在 App 里换地址」「只转发密文」；product-lines §1.4 记录 relay 已部署香港（唯一中继）、重连上限 20 秒、退避 2/4/8/15 秒。缺口：「用户也能自己搭」没有对应的部署包/文档交付；断连页只显示「已断开」，不区分「我的电脑不在线」和「官方中继坏了」；真机配对验证未做。
- **落点**：#40 要求先做真机配对/断连/补发验证，自建中继最小交付（compose + 一页文档）立项，断连页增加中继状态提示。

**T6 手机端可操作通知：审批与提问在通知上直接拍板**（feature → #41）
- **动机**：Happy 的贡献者已给出 RFC 级实现方案（categoryId→UNNotificationCategory→Watch 自动镜像）让权限请求/提问推送直接带 Allow/Deny 按钮；Paperclip 也有同向诉求（审批发到聊天渠道并带动作按钮）。反过来，Happy 把 AskUserQuestion 渲染成权限弹窗、多问题并发甩 JSON 的教训说明移动端对「可决策内容」的呈现质量极敏感。评论区已有第三方竞品在做同款形态——Anbot 补这层不是锦上添花，是补差距。
- **证据**：[happy#1908](https://github.com/slopus/happy/issues/1908)、[happy#375](https://github.com/slopus/happy/issues/375)、[paperclip#15841](https://github.com/paperclipai/paperclip/issues/15841)
- **Anbot 现状**：mobile-app.md 已定推送（审批/提问/回复，端到端加密，74-77 行）和高权限操作先解锁；IM 侧审批卡「按钮或编号：1 允许一次，2 拒绝」（im.md:66）已通——「离电脑拍板」在 IM 通道已实现，手机推送通道只剩通知本身的呈现。缺口：mobile-app.md 没写「通知横幅上直接允许/拒绝」这一层。
- **落点**：#41 要求在推送一节补一档增强：审批/提问推送带系统通知操作按钮，点按钮走已配对加密连接提交答案；高权限操作仍要求解锁后才发出。

**T7 记忆与注入的「体检」入口**（feature → #42）
- **动机**：记忆类竞品最伤信任的失效全是静默的：Goose 的记忆注入链路在 serve/ACP 与 run 路径全部静默断掉（社区靠 grep 日志定位）；OpenClaw 的 provenance 机制把 MEMORY.md/USER.md 永久踢出注入，无警告无日志无恢复入口（28 条评论）；Mem0 的 pgvector 后过滤让多用户场景「Nothing errors; the agent just stops remembering」；Letta 的压缩静默清空整段历史（3 个叠加 bug 被 except 吞掉）。共性教训：注入面必须有一个用户可查的视图，否则「没存」和「没召回」无法区分。
- **证据**：[goose#13685](https://github.com/aaif-goose/goose/issues/13685)、[openclaw#153426](https://github.com/openclaw/openclaw/issues/153426)、[mem0#7598](https://github.com/mem0ai/mem0/issues/7598)、[letta#3270](https://github.com/letta-ai/letta/issues/3270)
- **Anbot 现状**：记忆的写入与变更面已可观测（更改记录可按 id 撤销、remember/forget 失败显式报错、定期整理结果整批可撤销）。缺口在注入面：memory-layers.md 读法表（17-19 行）里自动召回「没命中就不放」是设计如此且静默；常驻层「一段开始时冻结」后用户看不到冻结了哪些条目；Bot 详情只有运行指标，没有内容级视图。竞品的坑 Anbot 结构上更难发生（注入路径纯本地、无 ratchet 类机制），可观测性是唯一缺口。
- **落点**：#42 立的是只读「注入体检」视图：当前段冻结的记忆内容、最近一次自动召回的命中条目与未命中事实、各层字符占用——不加新写路径，不改冻结语义。

**T8 「新起一段」：保留身份地开新会话**（feature → #43）
- **动机**：OpenClaw 的需求持续半年未被接：/new 与每日重置只有原始消息 dump，而 compaction 却有 agentic flush——长期记忆的连续性在最常见操作处断裂（#45608 重提后仍 open）；它还有一条等价诉求是在聊天端列出/切换会话（#9959，superseded PR 至今未合并）。Letta 的会话迁移票证明「历史不可带入新会话」在开发→生产迁移时是硬伤。用户要的不是丢历史，而是「翻篇但带着该带的」。
- **证据**：[openclaw#45608](https://github.com/openclaw/openclaw/issues/45608)、[openclaw#8185](https://github.com/openclaw/openclaw/issues/8185)、[openclaw#9959](https://github.com/openclaw/openclaw/issues/9959)、[letta#3237](https://github.com/letta-ai/letta/issues/3237)
- **Anbot 现状**：context-and-memory.md:142 已知限制明说「Bot 开一个全新的会话、保留身份」（相当于 /new）还没有；同时 Anbot 已具备全部积木：管家换段写交接包、旧段整份归档可搜、记忆整理按段空闲触发——「新起一段」只需复用换段路径加一个用户入口。
- **落点**：#43 立 feature 票：Bot 详情加「新起一段」动作，走现有交接包路径开新段、旧段归档可搜，并在换段前对该段做一次记忆整理（票内说明与「每天最多整理一次」限额的关系）。

**T9 本地 CLI 上游版本漂移：版本进健康状态**（bug-preempt → #44）
- **动机**：依赖上游 agent CLI 的适配层被版本漂移反复打断：Paperclip 的 Claude 登录提示语一变就卡死（同族半年至少 6 起）、bundled CLI 跑不了新模型、Gemini CLI 停产后整个 gemini_local 成为死适配器；Happy 因钉死旧版 Claude Code 被 27👍 催了 14 个月。Anbot 把本地 CLI 作为一等 Bot 路线（还提供 npm 安装按钮），升级由用户侧随时发生，这类漂移必然到来。
- **证据**：[paperclip#19949](https://github.com/paperclipai/paperclip/issues/19949)、[paperclip#13889](https://github.com/paperclipai/paperclip/issues/13889)、[paperclip#11003](https://github.com/paperclipai/paperclip/issues/11003)、[happy#149](https://github.com/slopus/happy/issues/149)
- **Anbot 现状**：master-execution-plan.md P8（192-228 行）已排 P8-1..P8-6：路由健康状态四档（missing/signed-out/ok/unknown）、失败卡片说人话、一键降级等。缺口：健康状态四档里没有「版本」——CLI 被升级后登录流或输出格式变化时，Anbot 没有「CLI 变了」的信号；MCP 侧已有 tool-inventory 漂移清单（schemaHash/revision），CLI 侧无对应物。
- **落点**：#44 并入 P8-1 一起实现：健康状态记录 CLI 版本号，版本变化时提示「CLI 已升级，建议重新检测/重新登录」，登录态解析对提示语变化保持容错。

---

## 4. 本次提交的 issue 清单

9 张票全部提交至 `rml4791lol-lang/Anbot`，创建时间 2026-11-29T19:15–19:19Z（北京时间 2026-11-30 03:15–03:19），票文均由对应起草员起草、核证员验链、编辑主审终审；页脚统一标注「本 issue 由 Anbot 竞品 issue 调研（ZCode 工作流）整理提交」。

| # | 标题 | 类型 | 标签 | URL |
|---|---|---|---|---|
| 36 | 发布与更新：装到一半失败要可见、可回退，别让升级打碎已装好的东西 | bug-preempt | — | https://github.com/rml4791lol-lang/Anbot/issues/36 |
| 37 | 本机数据无界增长：账本/会话历史的体量可见与清理出口 | bug-preempt | — | https://github.com/rml4791lol-lang/Anbot/issues/37 |
| 38 | 补进 #8 裁决范围：权限规则失效按拒绝处理，所有执行入口走同一规则面 | bug-preempt（挂靠 #8） | enhancement, maintainer | https://github.com/rml4791lol-lang/Anbot/issues/38 |
| 39 | Windows/环境首回合链路：PATH 误报与杀软扫描下的本地 CLI 启动 | bug-preempt（挂靠 #14） | bug, documentation | https://github.com/rml4791lol-lang/Anbot/issues/39 |
| 40 | 手机中继：单点故障预案与自建中继的最小交付 | bug-preempt | enhancement | https://github.com/rml4791lol-lang/Anbot/issues/40 |
| 41 | 手机端可操作通知：审批与提问在通知上直接拍板 | feature | — | https://github.com/rml4791lol-lang/Anbot/issues/41 |
| 42 | 记忆与注入的体检入口：冻结了什么、召回了什么、占了多少 | feature | enhancement | https://github.com/rml4791lol-lang/Anbot/issues/42 |
| 43 | 「新起一段」：保留身份地开新会话，并带上交接与记忆整理 | feature | enhancement | https://github.com/rml4791lol-lang/Anbot/issues/43 |
| 44 | 本地 CLI 上游版本漂移：版本进健康状态，变化时提示重检 | bug-preempt | — | https://github.com/rml4791lol-lang/Anbot/issues/44 |

与现有票的关系：#38 不是独立裁决票——内容是给 #8（工具白名单与细粒度权限规则，maintainer 票）补的两条验收标准；#39 的核心诉求是推进已开的 #14（本地 CLI 误报「未安装」），增量在杀软首回合计时实测与报错分类。

---

## 5. 被丢弃的主题及原因

### 5.1 归类阶段丢弃（3 条，被 Anbot 现有设计覆盖）

归类员合并 22 份材料时曾形成更多候选主题，以下 3 条判定为「Anbot 已覆盖」而丢弃（其证据部分被吸收进立票主题）：

1. **模型调用成本/token 毒点**（AstrBot #8080 主线：上下文轮数默认无限、群聊上下文拼进 system_prompt 打掉前缀缓存、图片 base64 滞留、错误重试放大费用）——Anbot 已有自己的回合经济设计 T1–T8（该设计文档内部的编号，注入减肥 T4、回合预算 T6；与本报告 §3 的主题编号无关）覆盖，丢弃。注：图片 base64 滞留这一条证据仍被 #37（数据无界增长）引用。
2. **「失败却报成功」/任务完成口径**——归类员判定已由任务完成/bot-status 线覆盖而丢弃（其工作记录称该判断基于已核证证据；但该主题未立票、证据清单未随报告存档，本报告无从逐条核对）。
3. **投递/通道静默失败**——IM 设计已覆盖，丢弃。

### 5.2 审题阶段判定「不立新票」的 2 条及最终处理

审题员对照 Anbot 全部现有票后，判定 2 条主题与现有票重复、不该立新票。工作流最终的处理是以「内容挂靠既有票」的形式落地为跟踪票：

1. **guard-fail-closed**：#8 正文明确写着「『+』『/』菜单的绕过单独立票，不混进这里」（gh 实测），把 fail-closed 塞进 #8 有与既有裁决冲突的风险 → 审题员判「不立票」。**最终**：修订员把它改写为「补进 #8 裁决范围」的建议内容（fail-closed、同一规则面两条验收标准），以 #38 落地，票文开头即声明「不开新票」，并带 `maintainer` 标签等裁决。
2. **windows-first-turn**：核心诉求就是修已开的 #14，再立一张票即重复 → 审题员判「不立票」。**最终**：#39 落地，票文明确「#14 的期望方案与 P8-2 重合，建议合并处理，不各开一张票」，把增量收敛在「杀软开启时的首回合计时实测清单」与「首回合失败报错分三类」。

### 5.3 审题员识别、但未立项的缺口（3 条）

1. **手机 App ↔ 桌面 Host 的协议版本错配**（审题员认为是清单里最强的遗漏缺口）：mobile-app.md「手机能用的操作和 ds-bot 同一个版本发布」是同版本假设，但桌面走自动更新、手机走商店/分发，节奏必然错开——桌面更新到新协议后旧手机 App 能不能连，无任何设计。这正是本调研引用的 Goose #13552（UI 与后端二进制漂移互不校验）在 Anbot 的对应形态，而 #36 只盯了桌面内部。**未立项原因**：审题员建议「并入 release-update-safety 或单立」，最终 #36 未纳入该内容，也未单独立票——留作后续候选。
2. **团队数据跨机迁移/备份出口**：Anbot 侧证据充分（只有同机「换数据位置」与发版检查清单里手工备份数据目录；product-lines §1.3 记录用户手工备份整个 .app 替代正式通道），但**无竞品 issue 支撑**——按本调研「无竞品证据不立票」的口径丢弃。
3. **新旧仓跟踪范围划分**：旧仓 rml4791lol-lang/DS-Bot 有 9 张 OPEN（#9/#19/#21/#33/#34/#36/#37/#38/#43，审题员 gh 实测；报告撰写时复核该仓开放 12 张，另含 #5/#7/#35），其中 #34「V1 Memory Hub contract」、#37「V1 migration, rollback…release criteria」与本批主题相邻——立票前需确认哪个仓跟踪什么，避免跨仓重复。属流程注意事项，不作主题立项。

### 5.4 报告层面观察（非工作流丢弃项）

aider（2026-05 后零提交）、MetaGPT（main 零提交停在 2026-01-21，154 个 PR 无人合并）、khoj（2026-08 后零提交、云服务关停）三家——均属未进入立票主题的 7 家——加上 continue（2026-06 final 2.0.0 后 EOL；虽为 T3 贡献证据，产品本身已停止维护），呈现同一个横向信号：**这条赛道上「单个维护者 + 高 issue 吞吐」的项目可能一夜停摆，其用户的迁移目标（AiderDesk、OpenManus、Banmo fork 等）就是下一个竞争面**。Anbot 若长期经营，对外可观测性（issue 区可追踪修复状态、不在 Discord 口头确认修复）是 Letta 反面教材给出的直接启示。此观察未立票，供后续调研参考。

---

## 6. 局限与说明

1. **证据来源**：§2 逐家竞品材料与 §3 主题的竞品证据，来自工作流各角色的提交记录（从本机 rollout 日志提取）；频率/规模描述（如「一周 15 个 Discord 支持帖」「27👍 催 14 个月」）为调研时点（2026-11-30 凌晨）的实测快照，issue 状态会随时间漂移（如 paperclip#19949 调研时 closed=已修，letta#3270 closed=not planned）。
2. **链接核实范围**：主题级证据（9 个主题的 evidence 集合，经核证员逐一 `gh api` 验证 + 本报告撰写者抽查 16 条）可信度较高；§2 逐家小节中的其余链接（22 份调研材料共 597 条去重链接）由各竞品研究员在调研中读取并记录，本报告撰写者未逐一复核。
3. **Anbot 现状引用**：主题小节的「Anbot 现状」行号引用经审题员/编辑主审抽查核对，但部分草案写作时工作树与 main 存在版本分叉（编辑主审已注明，票文参考节有基线声明），落地前应以 main 分支行号为准。
4. **星标数**：§1.3 为 2026-11-30 报告撰写时 `gh api` 实测值，与调研时点数值可能有微小出入。
5. **竞品与 Anbot 的边界**：本报告只陈述竞品 issue 区的可核事实与维护者取舍信号，不猜测竞品未公开的内部路线；对 Anbot 的建议一律落在对应 issue 票文内，本报告不复述验收细节。
