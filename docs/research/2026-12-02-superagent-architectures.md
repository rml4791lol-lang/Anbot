# superagent 架构对比：DeepSeek SuperAgent 原型与同类系统（2026-12-02 调研）

- 调研执行：ZCode 调研子代理，2026-12-02；主会话存档并去掉本机路径，未逐条复核，可信度见文内标注

- 调研日期：2026-12-02（访问日期均为当天）
- 来源：各系统官方文档与仓库（researcher 子代理）
- 置信度：高（一手仓库/文档）；中（内部实践未独立验证）；「未文档」= 未找到明确说明

## 1. DeepSeek SuperAgent 已核实事实

- **性质与日期（已核实）**：不是正式产品，是 MIT 研究原型 `dsh-superagent-prototype`，2026-10-31 建仓；设计文 2026-11-01 发布，文中称内部实例已运行，但无生产数据（作者主张）。[1]
- **架构（已核实，设计文）**：Router 承接所有人类交互、跨任务协调与全局记忆，不执行具体任务，甚至可不配 Bash；Worker 上下文隔离、完整工具，**不直接与用户交互**，只向 Router 汇报；Worker 内可再套 Subagent / Agent Team。[1]
- **目标 / 后台 / 定时（设计文 + 原型）**：无独立 goal 对象，Ticket + Mandate 是授权工作单元；异步 ReAct start/stop 解耦前台；shell 5 秒转后台，单轮后台最多 30 分钟；Watchdog 用定时消息驱动，检查 Worker 进展 / 偏离。[1][2]
- **记忆（已核实设计，边界明确）**：Router 即全局记忆；用对象 ID + Inline/Spill + 链式召回按需展开；跨月长程记忆是公开开放问题。[1]
- **验证 / 报告 / 控制（已核实文档）**：Worker 自己实现并验证；`ready` + PR / 截图等证据才算完成，草稿不算；Report 分 progress / waiting / ready / blocked / failed / dropped；Router 只转发；panel 有 Pause、Stop、Retry，可直聊 Worker；但 Worker 以操作者 OS 用户**免审批**执行命令。[2]

## 2. 对比表

| 系统 | 人机接口 | 拆活与派发 | 结果验证 | 长任务/后台/定时 | 待办 | 记忆 | 人能看到和控制什么 |
|---|---|---|---|---|---|---|---|
| SuperAgent [1][2] | Router 唯一对外；IM / GitHub / panel | Trigger → Eval → Ticket → Worker | Worker 自验，ready + PR 证据，人审 | Ticket；后台 job；Watchdog 定时 | 无独立 todo；Ticket 阶段 | Router 全局记忆 + 链式召回，跨月未解 | panel 六页；pause / stop / retry；Worker 免审批 |
| Claude Code [4] | 主会话；子代理只回摘要，权限提示回主会话；teams 可直接聊 teammate | Agent tool / 3 层嵌套；teams 有 Lead | 主代理收摘要，可查 transcript；无强制验证门 | 后台子代理完成通知；`/tasks`；无内置定时 | teams 共享 Task 板 | 子代理可配持久 memory 目录 | agent panel、`/tasks`、transcript、stop |
| Codex Cloud [5] | web / mobile / desktop / Slack 任务 chat；子代理线程可查 | 每任务独立 workspace；subagents 并行汇总 | 人审 diff / 测试；`/goal` 写验收标准 | Cloud 任务睡眠仍跑；ChatGPT Scheduled 定时 | `/goal` 进度；无独立 todo | AGENTS.md；持久记忆未文档 | diff / 日志 / 审批 / stop subagents |
| Devin Bots [6] | Bot chat / Slack / iMessage / Needs you | Bot → child sessions；Bot 监控 | child report；Devin Review / CI / PR；人审 | Bot 拥有 outcome；automations 定时 / 事件 | Needs you 队列；无 todo | Bot memory：Git Markdown + Dreaming | All Bots、审批、Review/Merge、pause/archive |
| Manus [7] | main task；parallel task 各有 chat，人可直接进 | main 拆 tasks；Wide Research 多 agent | 人审；无强制 gate | task；automations 定时 / 触发 | task 列表；无 per-agent todo | Project knowledge base | 进度、打开各 task、pause/test |
| OpenClaw [8] | coordinator 为对人入口（team preset） | coordinator → specialists / subagents | coordinator 查 artifacts；无强制 gate | cron / event / webhook | 未找到 todo | MEMORY/USER/日记/dreaming | Control UI、Subagents panel、stop |
| Hermes [9] | Bot Mode 每 Bot 自有 chat（多入口）；subagent 只回父 | delegate_task 新上下文；Bot 间可消息 | output_schema、goal judge / quality gates、Kanban PR required checks | `/goal` + cron + Kanban | Kanban board | MEMORY/USER + session search | `/agents`、transcripts、stop、dashboard |
| DSH [3] | 父 session；子代理 completion notice | subagent tool，默认深度 1；agent-team Lead | structured result；无独立语义验证 | goal 256 轮；jobs；schedule | todo 单 owner | session log / compaction / skills；无专用长期记忆 | UI panels；pause/kill/interrupt |

## 3. 五条经验

1. **单口必须由运行时强制，不靠提示词**：Worker 不挂用户消息 / 提问工具，宿主不提供 user delivery。依据：DSH 明确 host-user delivery 仍是未来能力；Hermes 子代理禁用 `clarify`。https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent/README.md
2. **把工作建模成 Ticket / Goal，不建模成聊天**：用阶段、owner、依赖和「Needs you」队列表达。依据：SuperAgent Ticket 模型、Devin Needs you。https://github.com/deepseek-ai/dsh-superagent-prototype/blob/main/docs/003-execution.md
3. **先验证再上报**：要求定义「done」和可查证据，机器 gate 优先于模型自述。依据：SuperAgent ready + PR 证据；Hermes Kanban required checks。https://hermes-agent.nousresearch.com/docs/user-guide/features/kanban
4. **persona 与 work 分库**：独立 profile / session / memory，只传摘要和 artifact，不共享 transcript。依据：Hermes profile 隔离、SOUL 排除子代理；OpenClaw agent workspace 隔离。https://hermes-agent.nousresearch.com/docs/user-guide/profiles
5. **长任务要有上限和人类接管点**：round / turn cap、wake budget、重启后 disarm、pause / stop。依据：DSH goal 256 轮且 resume 后不自动续跑；jobs 有 wake 上限；Hermes goal 有 turn budget。https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/goal/goal/README.md

## 4. 没查清的点

- **「正式产品」证据不足**：未找到官方产品页、定价或 API；只有原型和设计文。若指托管产品，需更多来源。
- **原型无生产数据**：验证准确率、真实长程记忆效果未公开；文章实验是合成负载消融。
- **子代理能否直接触达用户**：Claude / Codex / Devin / Manus 文档未明确禁止；其 UI 以主会话为主，但不能据此断言运行时禁止。
- **DSH agent-team 是 experimental**：无跨 agent todo，浏览器投影只读；host-user delivery 仍是未来能力。
- **OpenClaw team preset 是约定**：提示词 / 配置层面的「coordinator 单口」，不是硬隔离；specialists 若绑定独立频道仍可被用户触达。
- **persona chat 永不共享工作上下文**：没有单一产品把它命名为功能；上述是由 profile / subagent 隔离组合出的模式，非官方承诺。

## 主会话补充

- `deepseek-ai/dsh-superagent-prototype` 是 DSH 团队自己的 MIT 原型，Router / Worker 模型正好是 Anbot 要的形状（主 Bot = Router，专业 Bot = Worker）。它是可复用的设计参照与代码来源（MIT，进 `NOTICE`）；要先读它的 docs 再画 Anbot 的架构。
- 它的两个缺口正好是 Anbot 要自己做的：Worker 免审批执行命令（Anbot 用 DSH 的权限预设、审批、`dsh-permission-rules` 补上）；跨月记忆未解（Anbot 的统一数据源 + 合并同步来补）。

## 参考来源（访问日期 2026-12-02）

1. `dsh-superagent-prototype`；设计文 — https://github.com/deepseek-ai/dsh-superagent-prototype ；https://x.com/DeepSeekHarness/status/2116857257245987236
2. SuperAgent docs 003/004/005 — https://github.com/deepseek-ai/dsh-superagent-prototype/tree/main/docs
3. DSH；subagent / goal / jobs / schedule / todo / agent-team — https://github.com/deepseek-ai/deepseek-harness
4. Claude Code — https://code.claude.com/docs/en/sub-agents ；https://code.claude.com/docs/en/agent-teams
5. Codex — https://learn.chatgpt.com/docs/cloud ；https://learn.chatgpt.com/docs/agent-configuration/subagents ；https://learn.chatgpt.com/docs/long-running-work ；https://learn.chatgpt.com/docs/automations
6. Devin — https://docs.devin.ai/work-with-devin/bots ；https://docs.devin.ai/product-guides/memory ；https://docs.devin.ai/product-guides/scheduled-sessions ；https://docs.devin.ai/work-with-devin/devin-review
7. Manus — https://manus.im/docs/features/parallel-tasks ；https://manus.im/docs/features/wide-research ；https://manus.im/docs/automations ；https://manus.im/docs/features/projects
8. OpenClaw — https://docs.openclaw.ai/concepts/multi-agent ；https://docs.openclaw.ai/tools/subagents ；https://docs.openclaw.ai/concepts/memory ；https://docs.openclaw.ai/cli/cron
9. Hermes — https://hermes-agent.nousresearch.com/docs/user-guide/bot-mode ；https://hermes-agent.nousresearch.com/docs/user-guide/features/delegation ；https://hermes-agent.nousresearch.com/docs/user-guide/features/goals ；https://hermes-agent.nousresearch.com/docs/user-guide/features/kanban ；https://hermes-agent.nousresearch.com/docs/user-guide/features/memory ；https://hermes-agent.nousresearch.com/docs/user-guide/profiles
