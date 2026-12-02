# 各家 agent 产品的文件夹隔离做法（2026-12-02 调研）

- 调研执行：ZCode 调研子代理，2026-12-02；主会话存档并去掉本机路径，未逐条复核，可信度见文内标注

- 调研日期：2026-12-02
- 来源：各产品官方文档（researcher 子代理）
- 注意：`cursor.com/docs` 已 308 跳转 `docs.grok.com`，Cursor 独立文档不可得；下表合并 Agents Window 的 `.cursor/` 与 TUI 的 `.grok/` 记录

## 对比表

| 系统 | 文件夹布局 | 按文件夹隔离什么 | 隔离机制 | 回滚与清理 |
|---|---|---|---|---|
| Claude Code [1] | `CLAUDE.md`、`.claude/{rules,skills,agents,settings.json}`、`.mcp.json` | 指令五级拼接；技能 / 子代理 / MCP 项目级；记忆按 git repo；设置分层合并 + `additionalDirectories` | 子代理 `isolation: worktree`；云会话 VM；Seatbelt / bubblewrap 沙箱 | 检查点 100 个 / 约 30 天；漏 Bash、多数子代理、外部改动 |
| Codex CLI / cloud [2] | `AGENTS.md` / `AGENTS.override.md`、`.codex/config.toml`、`.agents/skills` | 指令 root → cwd；技能项目 / 全局；MCP 仅受信项目；沙箱可写根 = 工作区 | 每 chat / 定时任务 worktree；云每任务 VM；Seatbelt / Landlock | 保留最新 15 个 worktree；云状态 7 天 |
| Cursor [3] | `.cursor/rules/*.mdc`、嵌套 `AGENTS.md`、`.cursor/{mcp,hooks}.json`、`.agents\|.cursor/skills` | 规则团队 → 项目 → 用户；技能 / MCP 项目级；云不读全局 MCP / hooks；Memories 未验证 | 云 Agent 独立 VM；本地 worktree `~/.grok/worktrees` | 结束保留 worktree；6h GC 清 7 天前树 |
| OpenCode [4] | `AGENTS.md`（`CLAUDE.md` 回退）、`opencode.json(c)`、`.opencode/{skills,agents}` | 指令逐级；配置近者优先；技能 / MCP 项目 + 全局；权限按工具 / agent | 未见 worktree / 容器隔离文档 | 仅 session revert；无快照文档 |
| Gemini CLI [5] | `GEMINI.md`、`.gemini/settings.json`、`.gemini\|.agents/skills` | 指令 global → workspace → JIT；技能 user / workspace；MCP settings；trusted folders 门禁 | Docker / Podman / Seatbelt；`--worktree` 建 `.gemini/worktrees/` | shadow git `~/.gemini/history`，默认关；`/restore` |
| Goose [6] | `AGENTS.md` / `.goosehints`、`.agents/skills`、`.goose/{recipes,memory}` | hints 全局 + 本地；技能项目 / 全局；MCP 仅全局；记忆项目 / 全局 | 无隔离文档 | 无回滚文档 |
| Hermes Agent [7] | `AGENTS.md` / `.hermes.md`、`~/.hermes/{memories,skills}`、`.worktrees/` | 项目上下文单链；技能 / MCP / 记忆均全局；写路径白名单 | Docker / SSH / Modal / Daytona；`-w` 一次性 worktree | opt-in shadow store；`/rollback`；24/72h 清理 |
| Cline [8] | `.clinerules/`、`.cline/{rules,skills,hooks}`、`AGENTS.md`、`memory-bank/` | 规则项目 + 全局；技能全局优先；MCP 仅全局；记忆 bank 项目内 | 无 worktree 隔离；shadow git | 快照跨会话；无保留期文档 |
| Kilo Code [9] | `.kilo/rules`、`kilo.jsonc`、`.kilo/{skills,worktrees}` | 规则 / 技能项目 > 全局；MCP 项目 / 全局；记忆仅项目按 repo | Agent Manager 每 session worktree | 每 worktree 独立快照；7 天 GC |
| Windsurf / Devin Desktop [10] | `AGENTS.md`、`.devin/{rules,skills,mcp_config.json,hooks.v1.json}`；legacy `.windsurf/*` | 规则 / 技能 / MCP / hooks 项目 + 用户；legacy 仅回退；记忆无文档 | 本地无隔离文档；云为 Devin VM | 无文档 |
| OpenHands [11] | `.agents/skills`、legacy `.openhands/`、`AGENTS.md` | 技能项目 / 用户 / 公共；MCP 未验证 | Docker sandbox server；local 可访问宿主 FS | 无快照文档 |
| Devin cloud [12] | 无仓库配置目录；Knowledge 按 repo pin | 组织 / 企业 Knowledge；repo-pinned 恒生效 | 每会话云桌面（shell / IDE / browser）；VM 细节缺失 | 未找到 |
| Vibe Kanban / Claude Squad [13] | Vibe workspace = 分支 + 终端 + dev server；CS `~/.claude-squad/config.json` | 每任务 worktree | Vibe 应用临时目录；CS tmux 会话 | Vibe 清 orphan / 过期；CS 手动 reset |

## 最佳实践

1. 跨工具统一 `AGENTS.md` + `.agents/skills/`，Codex、Gemini、Goose、Kilo、OpenHands、Cursor 已兼容。https://learn.chatgpt.com/docs/build-skills
2. 指令按目录树拼接、近者优先，不要假设严格覆盖。https://learn.chatgpt.com/docs/agent-configuration/agents-md
3. MCP 放项目配置但按信任门禁加载，云端不要继承用户全局。https://code.claude.com/docs/en/mcp
4. 每任务建 worktree，放应用自有目录，显式复制 setup 文件并归档脏工作。https://raw.githubusercontent.com/NousResearch/hermes-agent/main/website/docs/user-guide/git-worktrees.md
5. 快照存项目 `.git` 外，只作会话恢复，并声明 Bash / 子代理盲区。https://code.claude.com/docs/en/checkpointing
6. 项目记忆按 repo 哈希存项目外，全局只放用户偏好。https://code.claude.com/docs/en/memory
7. 边界用 hooks / permissions 强制，规则文件只是上下文。https://raw.githubusercontent.com/cline/cline/main/docs/customization/hooks.mdx

## 常见坑

1. 把 rules / `CLAUDE.md` 当强制配置：官方称其为 context，not enforceable configuration。https://code.claude.com/docs/en/memory
2. 以为检查点能撤销一切：纯 Bash 改动不跟踪，子代理编辑通常不捕获。https://code.claude.com/docs/en/checkpointing
3. worktree 复制 `node_modules`、构建产物、本地数据库，磁盘成倍增长。https://kilo.ai/docs/automate/agent-manager
4. 在不受信仓库自动加载项目 settings / hooks / MCP；Gemini 用 trusted folders 专门防此风险。https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/trusted-folders.md
5. 假设全局 MCP 会进入云会话：Cursor 明确 Cloud Agents 不读 `~/.cursor/mcp.json`。https://docs.grok.com/build/agents-window/mcp

## 没查清的点

- Cursor Memories 当前无公开文档（旧 URL 404 / 跳转）。
- Devin 云 VM 规格、快照与清理。
- OpenCode 是否有隐藏快照 / worktree 隔离。
- Goose 权限模式与沙箱（文档页多次拉取失败）。
- Windsurf 合并后 Memories 是否仍存在；Gemini 项目记忆具体路径未写明。

## 主会话补充：对 Anbot 工作区插件的直接影响

- `.anbot/` 放在项目文件夹里，和 Claude Code、Codex、Cursor 等的做法同构；行业已经收敛到「项目目录里一个小配置文件夹」。
- **信任门禁必须有**：项目文件夹里的 `.anbot/`（技能、MCP、hook 规则）在文件夹被信任之前不加载——和 Gemini 的 trusted folders、Codex 的「MCP 仅受信项目」一样。不然 clone 一个仓库就等于执行它的配置。
- 每任务一个 worktree，放在 Anbot 自己的池目录里；不复制 `node_modules` 和构建产物；脏工作归档而不是删。
- 规则文件（AGENTS.md、`.anbot/` 里的规则）只是上下文，边界靠治理（`dsh-permission-rules` + guard）强制——与 R9 的结论一致。
- 项目记忆可以按 repo 哈希存在 Anbot 数据目录里（Claude Code 的做法），也可以随文件夹走（可迁移性的要求）；这是统一数据源的设计要定的点。

## 来源（访问 2026-12-02）

[1] https://code.claude.com/docs/en/memory ｜ [2] https://learn.chatgpt.com/docs/agent-configuration/agents-md ｜ [3] https://docs.grok.com/build/agents-window/rules ｜ [4] https://opencode.ai/docs/rules/ ｜ [5] https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/gemini-md.md ｜ [6] https://goose-docs.ai/docs/guides/context-engineering/using-goosehints/ ｜ [7] https://raw.githubusercontent.com/NousResearch/hermes-agent/main/website/docs/user-guide/which-file-does-what.md ｜ [8] https://raw.githubusercontent.com/cline/cline/main/docs/customization/cline-rules.mdx ｜ [9] https://kilo.ai/docs/automate/agent-manager ｜ [10] https://docs.devin.ai/desktop/cascade/memories ｜ [11] https://docs.openhands.dev/overview/skills.md ｜ [12] https://docs.devin.ai/product-guides/knowledge ｜ [13] https://raw.githubusercontent.com/BloopAI/vibe-kanban/main/README.md
