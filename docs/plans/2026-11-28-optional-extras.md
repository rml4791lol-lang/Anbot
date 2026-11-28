# 可选增强项：首装勾选、按需安装、只改被勾中的配置

- 日期：2026-11-28
- 相关：`app/src/first-run.mjs`、`app/src/start-window.mjs`、`app/src/start/`、`ds-bot/src/host/extras.js`、`ds-bot/src/host/capabilities.js`、`ds-bot/src/host/store.js`、`ds-bot/src/host/skill-catalog.js`
- 设计参照：`docs/plans/2026-10-26-start-window.md`（卡片与阶段）、`docs/plans/2026-11-04-local-agents.md`（本地 CLI 路线）

## 为什么

1. **安装不依赖任何编程 Agent CLI。** Anbot 的目标用户不必然装过 Claude Code 或 Codex CLI。今天的首装流程从头到尾没有引用它们，但也没有说明这一点，用户看到「本地 Agent」页面为空会以为装坏了。
2. **能力要能被分发。** 团队的能力（库文档 skill、Context7）应当随插件更新到达每个用户，而不是让每个人手动配一遍。
3. **可选的东西必须可选。** 装 CLI、连外部 MCP 这类动作有真实副作用，不能默认执行。用户勾了就装好并配好；没勾就什么都不装、不改配置。

## 已定的行为

### 1. 两份清单，一处真相

| 层 | 文件 | 内容 |
|---|---|---|
| 桌面端 | `app/src/extras-choice.mjs` | 首装卡片展示的条目：id、标题、一句说明、`on` 默认值 |
| 插件 | `ds-bot/src/host/extras.js` | 同一批 id 的能力定义：skill 正文来自 `src/host/skills/`，MCP 定义是数据，CLI 条目写安装命令 |

两边用同一组 id。桌面端不 import 插件（打包后两者在不同 asar 层），所以清单是**两处数据、同一组 id**；插件对未知 id 一律丢弃，桌面端对未知 id 也丢弃，因此两边漂移时只会少装，不会装错。

### 2. 首装卡片

- 在第一阶段（选择数据位置）之后、引擎启动之前问，因为引擎启动时就要读这份答案。
- 卡片是一组复选框：
  - `library-docs`、`context7`：默认勾选，不依赖本机任何东西。
  - `claude-code`、`codex-cli`：默认不勾。本机没有对应命令时仍然显示，勾选只是记录「希望用它」，真正安装走「设置 → 能力」里的安装按钮。
- 〔继续〕写 `extras.json` 到数据文件夹根目录；正文由插件读取后**立即删除**，所以只生效一次。
- 不勾任何一项也会写文件（`{"chosen": []}`），表示「一个都不要」，与「没有答案」区别对待；没有答案时插件用自己的默认值。
- 关窗、退出、换位置重来：不写文件，插件走默认值。

### 3. 插件侧：合并视图，不写用户状态

- 插件的保存状态里只多一个 `extras: { chosen: string[], removed: string[] }`。
- **能力条目本身不写进 `state.json`**。`capabilities.js` 的 `library()` 在读的时候把选中的内置条目合并在用户已保存的条目**下面**，用户保存的同名条目覆盖它。
  - 好处：插件升级后新版本的内置条目自动生效，不需要任何迁移；用户从未选过也天然拥有默认项。
  - 代价：界面上「共享能力」里会出现用户没保存过的条目；删除它们不是删文件，而是记录到 `extras.removed`。
- 用户在设置里删掉一个内置条目 → 记 `removed`；再次选中 → 移除该记录。

### 4. 勾选与取消的实际副作用

| 动作 | 写入 | 不改动 |
|---|---|---|
| 勾选 `library-docs` | 插件合并出该 skill；若为本机首个启用，自动挂到每个 Bot 的 `capabilities` | 其他 Bot 设置、其他能力 |
| 勾选 `context7` | 合并出 MCP 定义，Bot 下一次消息即可用（免登录，`approved: true`） | 无需审批卡、不改 secrets |
| 勾选 CLI 条目 | 只记录选择；本机没有该命令时页面显示「未安装」，提供安装按钮（需要 npm） | 不装任何东西、不改 PATH、不改 `~/.claude` 或 `~/.codex` |
| 取消任意项 | 从合并视图移除；自动挂上的 Bot 附件一并撤销 | 用户自己保存的同名条目不被删除 |

### 5. 安装按钮

- 只在 `findExecutable('npm')` 存在时出现。
- 运行 `npm install -g <包名>`，无 shell，命令是固定数据，不接受用户输入。
- 超时 5 分钟，输出只保留尾部 2 KB 且不写日志。
- 安装完成后重新扫描本地 Agent 列表；CLI 的登录仍由用户自己在终端完成（沿用既有 `Sign in` 复制命令的交互）。

### 6. 设置页

「设置 → 能力」新增「可选增强项」区块：每个条目一行，开关 + 状态（已安装 / 未安装 / 安装中 / 需要 npm）。与首装卡片读同一份 `extras-list`，写同一个 `extras-set`。

## 不做什么

- 不把 CLI 设为任何 Bot 的默认路线；本地 Agent 仍由用户在选择模型时显式选。
- 不自动登录任何 CLI。
- 不改用户自己的 `~/.claude`、`~/.codex`（那是本机其他工具的配置）。
- 不在首装卡片里执行安装：卡片只记录选择，副作用发生在「设置」里用户再点一次。
- 不引入新的依赖包。

## 验证

- `ds-bot/test/extras.test.js`：合并视图、删除纪念、未知 id、应用答案只读一次。
- `ds-bot/test/extras-no-cli.test.js`：空 PATH 的子进程能启动团队并回答 `state` / `local-agents` / `extras-list`；缺失 CLI 时报告未安装、安装被拒绝。
- `app/test/extras-choice.test.mjs`：卡片条目、规范化、写入原子性、空答案语义。
- `app/test/start-page.test.mjs`、`app/test/start-window.test.mjs`：新卡片与 `extrasOption` 动作在 allowlist 内，仅卡片视图接受。
- `npm test`（插件）与 `npm test`（app）通过；`npm run build` 后 `client.js` 同步。

## 已知限制

- 桌面端与插件各存一份清单，新增条目要改两处；漏改一处的后果是「桌面端不展示」或「插件忽略」，都不会造成错误安装。
- 首装卡片只在**首次**启动出现；已装过的用户通过设置页修改。
- 安装 CLI 走全局 npm，遇到需要 sudo 的 npm 前缀会失败，错误只显示尾部输出。
