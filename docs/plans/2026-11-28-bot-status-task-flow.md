# 团队动态：Bot 状态、任务完成轨迹与可理解的步骤

- 日期：2026-11-28
- 相关：`ds-bot/src/client/team-activity.js`、`ds-bot/src/client/overlays.js`、`ds-bot/src/client/i18n.js`、`ds-bot/test/team-activity-client.test.js`
- 设计参照：`docs/plans/2026-11-16-team-activity-view.md`（只读投影、状态显式、桌面三栏/移动单列）、`docs/design/personal-ai-os.md` 第 6 节（TaskView 状态机与完成规则）、`docs/design/ui-standard.md`（字号、触控、断点、动效）

## 为什么

团队动态已经能列出真实任务和证据，但名册只有身份，没有「这个 Bot 现在在做什么」；整体完成度只能从 summary 的数字猜；任务详情里的 `working/active/reported` 是原始 token，用户需要自己翻译。

这次把现有记录投影成三层可读信息：**每个 Bot 的状态与当前任务**、**整体任务流的完成分布**、**单个任务的六步轨迹**。仍然只读，不新增任务状态、不写回、不合成完成率。

## 已定的行为

### 1. 数据来源与只读边界

- Bot 卡片只从 `data.roles` 生成；`data.tasks` 中不在 roles 里的 owner 不造卡片。
- 任务记录来自 team activity 的只读投影，`sourceStatus` 保持 owner 自己的值。
- live 模式才合并 `work` 快照，且订阅只在弹窗挂载期间存在：关闭弹窗即退订，overlay 层不因 work 更新重渲染其它面板。快照包括：`work.bots[botId]` 的单 Bot 运行、`work.rooms[roomId]` 正在该群运行的成员、`work.approvals` 的待批、`work.waiting[botId]` 的等待关系。preview/demo 不混用 live。
- 卡片按角色过滤；再次点击同一张卡片回到 `all`。`aria-pressed` 与选中样式同步。
- 没有 `work` 时，状态完全由任务记录推导，不显示假的「正在运行」。

### 2. Bot 状态的判定顺序

从高到低：

1. 有等待用户的审批，或名下有 `displayState=alert` 的任务 → `Needs attention`；审批的说明为「Waiting for approval」。
2. live 有正在运行的工作 → `Working`；说明优先用当前发言/备注，其次 `Using {tool} · {target}`。
3. 正在等待其他 Bot 或群交回，或名下有等待任务 → `Waiting`；说明为「Waiting for {names}」。
4. 名下有运行中的任务 → `Working`。
5. 其余 → `Idle`。

卡片显示名字、角色、权限（Main Bot / Member）、状态点与状态词、当前任务、任务数、最后活动时间、已验证数。Idle 的 Bot 不显示已结束的任务作为当前任务，已完成工作只通过任务数、状态筛选和任务列表查看。状态词由 `statusLabel` 统一映射：`working/active → In progress`、`waiting → Waiting`、`pending → Not started`、`paused → Paused`、`done → Done`、`reported → Reported`、`blocked → Blocked`、`failed → Failed`、`cancelled → Cancelled`、`unknown → Unknown status`；未知值原样显示，不猜。

### 3. 完成分布不是完成率

- 每个任务只进一个桶：`completed`、`reported`、`attention`、`waiting`、`working`、`idle`，总数等于任务数。
- `completed` 只算 `sourceStatus=done` 且 `evidenceState=verified`。
- `done/reported` 但证据未验证 → `reported`；证据 `stale/needs-review` 或 `displayState=alert` → `attention`。
- 条上写 `completed/total`，图例给出各桶数量；说明固定为「Only verified acceptance counts as completed」。
- summary 的 `Done` 是 owner 声称完成的数量，`Verified` 是已验证数量；两者不合并。

### 4. 单个任务的六步轨迹

步骤固定为：Requested → Assigned → Running → Result → Verifying → Completed。

- Requested：来源（goal/handoff/board/ledger）、阶段、群聊。
- Assigned：负责人，或 handoff 的 `from → to` 与交接名；没有负责人显示 Unassigned。
- Running：第 N 次尝试、最近 checkpoint、阻塞原因；运行中为 current，失败/阻塞/未知/取消分别显示 failed/blocked/unknown/cancelled，等待显示 waiting。
- Result：最新一条证据的标题、详情与命令/退出码。
- Verifying：verification 的 `verified` 为 done，`stale/needs-review` 为 attention，任务已报告但未验证为 current；未报告为 Not reached。
- Completed：仅 `verification.status=verified` 且 `sourceStatus=done` 为 done；已验证但 owner 未标 done 为 current（Pending）；其余 Not reached。
- `reported` 不等于 `completed`；没有验证记录时不会把报告提升为完成。
- 阶段轨只在 `stageCount >= 2` 时出现，显示 `Stage {index} of {count}`、阶段名与目标名。

### 5. 布局、触控与信息层级

- 宽屏把「Bot 状态」和「Completion」并排成一条状态带；≤920px 改为上下堆叠。
- 任务列表在左，任务详情在中，最近活动在右；≤760px 单列，整个对话框滚动，头部吸顶。
- 任务行最小高度 44px；`pointer: coarse` 下任务行 56px、Bot 卡片 88px、select/tab/evidence/关闭与筛选按钮 44px。Bot 卡片本身是按钮，带 `aria-pressed`。
- ≤520px summary 三列（360–520px）、低于 360px 两列；隐藏任务时间、筛选占满可用宽度、Bot 卡片宽 `min(82vw, 300px)`。
- Bot 卡片横向滚动，滚动容器不撑宽页面；页面本身不出现横向溢出。
- 状态色只用共享变量：完成绿、已报告橙、等待橙、风险红、进行中弱绿、未开始灰；`reported` 不是失败，不用红色。
- `prefers-reduced-motion` 下只保留淡入。

## 不做什么

- 不新增任务状态机、完成规则或第二套任务库；不写回 team activity。
- 不用 activity 数量、summary 数字或前端推断合成完成率。
- 不把 `reported` 当 `completed`；不在没有 verifier 记录时显示完成。
- 不为 roster 之外的 owner 造 Bot 卡片。
- 不把 Bot 状态扩展到侧栏或团队总览；本次只在 Team activity 内。

## 已知限制

- Bot 卡片的「当前任务」来自任务记录的最新更新时间；同一 Bot 名下多个并行任务时只显示一个，其余通过任务数与筛选查看。
- `work.waiting` 的群 ID 没有名字映射，等待说明可能显示群 ID。
- ≤520px 和 921–1080px 隐藏每张卡片的最后活动时间，给状态和当前任务留出宽度；完整时间仍在卡片 `title` 里。
- 移动端详情在任务列表之后，需要向下滚动；没有做独立的详情抽屉。
