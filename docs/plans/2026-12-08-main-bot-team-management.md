# Main Bot 管理团队：删除专业 Bot 与升降 Main Bot

- 日期：2026-12-08
- 相关：[#186](https://github.com/rml4791lol-lang/Anbot/issues/186)、[#204](https://github.com/rml4791lol-lang/Anbot/issues/204)、[#115](https://github.com/rml4791lol-lang/Anbot/issues/115)、[#79](https://github.com/rml4791lol-lang/Anbot/issues/79)（架构待定项，本次是负责人改的决定）、[角色与权限](2026-10-07-roles-and-permissions.md)、[Bot 操作](../design/bot-operations.md)
- 状态：已定（负责人 2026-12-08 在会话里决定）
- 代码：`ds-bot/src/host/tools.js`（`delete_bot` / `set_main_bot`）、`roster.js`（`setMain` 在同一次保存里清 `managers`、`deleteBot` 返回归档结果）、`approvals.js`（`bot-delete` 强制人工审批）、`constants.js`（`delete_bot` 在后台任务里隐藏）、`builtin-packs.js`（team-admin 只给 Main Bot）、`privacy.js`（隐私 Bot 拒绝）、提示词（`prompt.js`）；复用现有：`setFlags` 的软归档/恢复（界面 `set-flags` RPC 与 Bot 卡片的 restore）、`channel.js` 的 `set-main` 与 `delete-bot` RPC、`deleteBot` 的记忆归档。

## 为什么

产品描述说 Main Bot「创建、修改、删除其他 Bot」，但工具里只有 `create_bot` / `update_bot`：删只能从界面走（`delete-bot` RPC，见 #186），把一个 Bot 升成 Main Bot 也只能从界面走（`set-main` RPC）。负责人要主 Bot 真能管团队：清理不再需要的专业 Bot，调整谁当负责人（Main Bot）。

原产品规则是「只有用户删除 Bot」「只有用户改 Main Bot 状态」。这次由负责人决定放宽，两条规则随本设计一起改。

## 已定的行为

负责人的决定，2026-12-08：

- **删除**用新工具 `delete_bot`，仅 Main Bot 可用，一次删一个专业 Bot。顺序固定：
  1. 先把整个团队的重建清单写成 JSON（每个 Bot 的 name、role、instructions、model、effort、workDir、extraDirs、技能清单、spec、managers、permission、category、sectionId、createdBy、archived、private、颜色/头像、所在群聊；以及 `mainBotIds`、群聊列表），返回文件路径；这份快照在确认卡弹出时已经在盘上，批准后再覆盖写一次同一路径并记 `approvedAt`（只发生在聊天/群聊确认卡路径；外部 API/MCP 来源不弹卡，不写 `approvedAt`）；
  2. 普通聊天/群聊来源再在确认卡上点名这个 Bot 和后果，用户同意才继续；`bot-delete` 的审批一律强制人工，不走自动评审。外部 API/MCP 来源（`api:<keyId>:<runId>`；后台任务里不提供 `delete_bot`，`task.origin === 'api'` 分支只是防御，任务记录没有 token 就拒绝）跳过确认卡：token 必须带 `team:manage`（高风险 scope，创建时二次确认；撤销即失效），直接按第 3、4 步执行，响应里返回重建清单路径；
  3. **默认软归档**：复用现有的 `setFlags({ archived: true })`（就是界面卡片 restore 用的同一个标志），Bot 留在名册和群里、不接新活，可在卡片上恢复；只有用户明确要求时才传 `permanent: true` 走 `deleteBot` 永久删除。Bot 管着群、无法归档时：聊天/群聊来源的确认卡上已写明会退回永久删除；外部 API/MCP 来源没有卡，直接拒绝并提示再次调用时带 `permanent: true`；
  4. 永久删除复用现有的 `deleteBot`（Main Bot、checkpoint 恢复未完成等拒绝保持），并报告删除了谁、清单路径、记忆是否归档；软归档报告 Bot 仍在、可恢复。
  隐私 Bot 只由用户从界面删除（工具拒绝）；后台任务里不提供 `delete_bot`；外部 API/MCP 来源可以直接删（token 需带 `team:manage`，见 D-212、D-213）；已归档的 Bot 再被要求删除时，须显式 `permanent: true`。
- **Main Bot 身份**用新工具 `set_main_bot`，任何 Main Bot 都可调用，不加额外确认卡：`main=true`（默认）升为 Main Bot（可带 `primary` 放到侧栏首位），`main=false` 取消角色。硬保护（拒绝时说明下一步、什么都不变）：
  - 只降自己时先明说「唯一 Main Bot」：先升另一个 Bot，再由它来降；
  - 不能降自己（自己降自己会失去撤销用的工具）；
  - 还在管理专业 Bot（`managers` 含它）的 Main Bot 先交接；交接提示按调用者身份给两步做法：首个 Main Bot 可以直接改 `managers`，其他 Main Bot 先用 `update_bot` 把自己加进那些 Bot 的 managers、再让被降者自己用 `update_bot` 退出；
  - 升为 Main 时在 `setMain` 的同一次保存里清掉该 Bot 的 `managers`（Main Bot 不是任何人的专业下属）；界面 `set-main` RPC 走同一条路，同样生效；
  - 私有 Bot、归档 Bot 在调用前就拒绝并给出下一步（先请用户取消隐私 / 先在卡片上恢复）；最后一个 Main Bot 的兜底拒绝仍留在 `setMain`。
- **Anbot 位**：`state.mainBotIds[0]` 是 Anbot 的身份（额外能力按首位判定）；`primary: true` 把一个 Main Bot 移到首位，就是把它放到侧栏 tile、接 Anbot 的位子。Anbot 本身永不删除（D-206）。
- **规则同步**（同一 PR）：`AGENTS.md` 两条规则；`docs/plans/2026-10-07-roles-and-permissions.md`；`docs/design/bot-operations.md`；`ds-bot/README.md`。

## 不做什么、已知限制

- 不重做客户端工具卡：两个工具按现有通用工具行显示，`src/client/` 不动。
- 不提供一键恢复：默认的软归档在 Bot 卡片上恢复即可；重建清单是给人和后续工具用的 JSON，永久删除后只剩记忆归档和这份清单，没有操作回滚。
- 降级不自动重分配 `managers`：拒绝并让调用者先用 `update_bot` 交接，避免把指向旧 Main 的引用留在线。
- 删除私有 Bot 仍只由用户完成（隐私 Bot 的边界见 [隐私 Bot](2026-10-27-private-bots.md)）。
- 外部接口与后台任务：外部 API/MCP 来源可以直接删除 Bot（token 需带 `team:manage` 高风险 scope，D-212、D-213），服务端保留 Main Bot、隐私 Bot、重建清单三道保护，并在响应里返回清单路径；token 的 target range 只约束 Run 目标，不约束删除对象；后台任务里不提供 `delete_bot`。
- 群聊/委派间接链路：外部 API/MCP 的消息先进群、再由成员 Bot 的回合执行删除时，成员回合的触发源是群中继而不是 `api:`，所以仍会弹人工确认卡；只有直接回合按 token 直删。
- 审批卡由用户答：`bot-delete` 的审批强制人工，自动评审不代批。

## 变更记录

- 2026-12-08：新建。负责人决定放宽「只有用户删除 Bot」「只有用户改 Main Bot 状态」两条规则；对应已定文档就地更新，旧文案不保留。
- 2026-12-08（评审后修订）：删除默认软归档、`permanent: true` 才永久删除；`managers` 清理移入 `setMain` 的同一次保存；`bot-delete` 审批强制人工；拒绝信息给下一步；重建清单补字段并在批准后覆盖写同一路径。
- 2026-12-09：负责人澄清外部 API/MCP 可直接删除（问答选 A，D-212），随后要求外部删除需带高风险 `team:manage` scope（问答选 B，D-213）：外部来源跳过确认卡，聊天来源仍弹人工卡；后台任务仍不提供该工具。
