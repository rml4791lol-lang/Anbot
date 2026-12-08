# Main Bot 管理团队：删除专业 Bot 与升降 Main Bot

- 日期：2026-12-08
- 相关：[#186](https://github.com/rml4791lol-lang/Anbot/issues/186)、[#204](https://github.com/rml4791lol-lang/Anbot/issues/204)、[#115](https://github.com/rml4791lol-lang/Anbot/issues/115)、[#79](https://github.com/rml4791lol-lang/Anbot/issues/79)（架构待定项，本次是负责人改的决定）、[角色与权限](2026-10-07-roles-and-permissions.md)、[Bot 操作](../design/bot-operations.md)
- 状态：已定（负责人 2026-12-08 在会话里决定）
- 代码：`ds-bot/src/host/tools.js`（`delete_bot` / `set_main_bot`）、`roster.js`（`setMain`、`deleteBot`、`cleanManagers`）、`approvals.js`（确认卡）、`builtin-packs.js`（team-admin 只给 Main Bot）、`privacy.js`、提示词（`prompt.js`）

## 为什么

产品描述说 Main Bot「创建、修改、删除其他 Bot」，但工具里只有 `create_bot` / `update_bot`：删只能从界面走（`delete-bot` RPC，见 #186），把一个 Bot 升成 Main Bot 也只能从界面走（`set-main` RPC）。负责人要主 Bot 真能管团队：清理不再需要的专业 Bot，调整谁当负责人（Main Bot）。

原产品规则是「只有用户删除 Bot」「只有用户改 Main Bot 状态」。这次由负责人决定放宽，两条规则随本设计一起改。

## 已定的行为

负责人的决定，2026-12-08：

- **删除**用新工具 `delete_bot`，仅 Main Bot 可用，一次删一个专业 Bot。顺序固定：
  1. 先把整个团队的重建清单写成 JSON（每个 Bot 的 name、role、instructions、model、effort、workDir、技能清单、所在群聊；以及 `mainBotIds`、群聊列表），返回文件路径；
  2. 再在确认卡上点名这个 Bot 和后果（聊天与任务结束、退出群聊、指向它的委托离开、记忆归档），用户同意才继续；
  3. 复用现有的 `deleteBot`（Main Bot、checkpoint 恢复未完成等拒绝保持）；
  4. 报告删除了谁、清单路径、记忆已归档。
  归档优先：普通 Bot 的记忆归档、重建清单可人工重建；私有 Bot 只由用户从界面删除（Main Bot 的工具拒绝）。
- **Main Bot 身份**用新工具 `set_main_bot`，任何 Main Bot 都可调用，不加额外确认卡：`main=true`（默认）升为 Main Bot（可带 `primary` 放到侧栏首位），`main=false` 取消角色。硬保护（拒绝时说明下一步、什么都不变）：
  - 不能降自己；
  - 还在管理专业 Bot（`managers` 含它）的 Main Bot 先交接；
  - 不能降最后一个 Main Bot；
  - 升为 Main 时清掉该 Bot 的 `managers`（Main Bot 不是任何人的专业下属）；
  - 私有 Bot、归档 Bot 交给 `setMain` 原有拒绝。
- **规则同步**（同一 PR）：`AGENTS.md` 两条规则；`docs/plans/2026-10-07-roles-and-permissions.md`；`docs/design/bot-operations.md`；`ds-bot/README.md`。

## 不做什么、已知限制

- 不重做客户端工具卡：两个工具按现有通用工具行显示，`src/client/` 不动。
- 不提供一键恢复：重建清单是给人和后续工具用的 JSON；普通 Bot 删除后只有记忆归档和这份清单，没有操作回滚。
- 降级不自动重分配 `managers`：拒绝并让调用者先用 `update_bot` 交接，避免把指向旧 Main 的引用留在线。
- 删除私有 Bot 仍只由用户完成（隐私 Bot 的边界见 [隐私 Bot](2026-10-27-private-bots.md)）。

## 变更记录

- 2026-12-08：新建。负责人决定放宽「只有用户删除 Bot」「只有用户改 Main Bot 状态」两条规则；对应已定文档就地更新，旧文案不保留。
