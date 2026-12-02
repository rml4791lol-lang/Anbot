# 工作树管理与 baocode（2026-12-02 调研）

- 调研执行：ZCode 调研子代理，2026-12-02；主会话存档并去掉本机路径，未逐条复核，可信度见文内标注

- 调研日期：2026-12-02（访问日期均为当天）
- 来源：各仓库 README、源码与文档（researcher 子代理，105 次工具调用）
- 可信度：见各条标注

## 结论摘要

- 找到 BaoCode = `baocode-dev/baocode`（不是「宝码」）。手机端、桌面端、SSH 远端、worktree 都有，但**手机链路不是 SSH**。
- 手机通过 iroh P2P/中继连桌面；SSH 是桌面端连其他主机，手机镜像这些会话。
- BaoCode 有两套 worktree：agent 工具 `.claude/worktrees/<name>`、分支 `worktree-<name>`；UI 在仓库旁建 `<repo>-<branch>`。公开代码未见 lock/prune 管理。
- 2026 末主流：本地一任务一 worktree，靠锁、owner 清单、非强制清理防误删；云 agent 仍用 VM/容器；手机分 relay 镜像与纯 SSH 终端两派。
- Anbot 宜复用 DSH 的 worktree 服务，别自建 git 命令层。
- **许可提醒（我补的）**：BaoCode 是 GPL-3.0-only（子包 MIT），dsh-Go 是 AGPL-3.0；Anbot 是 Apache-2.0，只能学设计，不能抄代码（AGENTS.md 硬规则 3）。

## A. baocode 候选

| 仓库 | 是什么 | 架构 | license | 活跃度 | 匹配 |
|---|---|---|---|---|---|
| baocode-dev/baocode | 手机+桌面控制面，接管 Claude Code/Antigravity | Flutter/Dart；iroh 手机链路；SSH 远端 | GPL-3.0-only，子包 MIT | 1,016★/141 fork；2026-12-02 推送；v2.0.12 | 完全 |
| baocode-dev/relay | iroh 中继 | Rust | MIT | 14★；2026-11-02 | 手机链路组件 |
| xueanxi/baocode-dsh | BaoCode 的 DSH 分支 | Dart | 未核 | 1★ | 衍生，低 |
| shuishani/ycode | 非官方 Android 客户端 | Flutter | 未核 | 12★ | 仅手机 |

作者为 org `baocode-dev`（owners @leookun、@kun6687）；创建 2026-09-23，最新版 v2.0.12（2026-12-01）。[1]

## B. BaoCode 手机端 / 电脑端要点

1. 桌面端是 Flutter/Dart 原生（Skia GPU、无 Electron），macOS/Win/Linux；`bao_agent` 说 Claude Code stream-json，优先跑已装 Claude Code/Antigravity，否则自带 agent + 任意模型。[1]（高）
2. SSH 远端：每主机一条 `ssh`；纯 Dart 服务端装到 `~/.baocode-server/<version>`；stdio JSON-RPC + 可续传 + daemon，断线接回；文件/Git/终端/LSP/Claude 都在远端跑；项目 = `ssh://host/path`。[3]（高）
3. 手机链路：QR（10 分钟一次性 token）+ 4 组 3 位安全码；Ed25519；iroh QUIC/TLS1.3，局域网直连/打洞/中继；relay 自建且 MIT；DNS-SD；端到端加密。[2]（高）
4. 会话接管：`open` 先全量后增量；`window`/`earlier` 分页、`have` 断线续传、漏条 `resync`；可 send/edit/stop/answer/choose/rename/pin/archive/keep/undo，读文件/图片/草稿。[2]（高）
5. 工作区：项目 = 文件夹（可多文件夹工作区），远程项目按 `ssh://host/path`；手机侧栏含远程项目，WorkspaceBridge 先连 `SshHost` 再读文件；公开协议无 shell/exec。[2][6]（中高）
6. worktree A（agent）：`EnterWorktree` 在 `.claude/worktrees/<name>` 建 `worktree-<name>`，base 可 `fresh/head/任意 ref`，名字 ≤64；已存在只能按 `path` 进；`ExitWorktree` keep/remove，dirty 需 `discard_changes`，remove 用 `--force` + `branch -D`。[4]（高）
7. worktree B（UI）：分支栏「New Worktree…」在仓库旁建 `<repo>-<branch>`（`/`→`-`、重名加 `-2`），会话切过去；分支被别的 worktree 占用时切到那个 worktree；Git 日志列 main/agent/missing，但未见 prune/删除 UI 或 `worktree lock`。[5]（中高）
8. 限制：手机 App 源码不在公开仓库（文档引用 `../mobile`）；手机有远程桌面，但不是 SSH 客户端。[1][2]（中）

## C. git worktree 管理最佳实践

| 系统 | 命名/登记 | 锁/并发 | 清理 | 已知坑 |
|---|---|---|---|---|
| Claude Code [7] | `.claude/worktrees/<name>`，分支 `worktree-<name>`；未命名自动生成；PR→`pr-N`；baseRef fresh/head；`.worktreeinclude` | `git worktree lock`；stale-lock sweep；另一会话在用时保留 | 退出查 dirty/untracked/submodule/commits；干净的未命名自动删，命名会问；`-p` 不清理 | ignored 的 `.env` 不算改动，可能丢；LFS/partial clone/symlink；git 元数据指向主 checkout 则拒绝 |
| Codex CLI/Desktop [9] | `~/.codex/worktrees/<4hex>/<repo>`；detached at base；`codex-thread.json` 记 owner | owner 记录防抢占 | remove 拒 ignored/当前 worktree；Desktop 保留最近 15；CLI 默认不自动清 | 分支为 detached，需自建分支；macOS 写 `.metadata_never_index` 防 Spotlight |
| Cursor/Grok Build [10] | Agents Window root + `.cursor/worktrees.json`；TUI `~/.grok/worktrees/<repo>/<name>` | cap 25/6h；只跳过 <10min、被窗口持有、有 agent | 按数量删，**不读 git status**，dirty/未推送也删；TUI gc 保留 dirty/未推送/untracked | 官方明说不要 symlink 依赖到 worktree；相对路径构建会坏 |
| Devin Local [11] | `~/.windsurf/worktrees/<repo>/<random>`；仅会话开始时选 | 无锁/无上限 | 删会话不删；手动 `git worktree remove`，分支保留 | 相对路径/共享库易坏；会话中不能换 |
| DSH [12] | `.agents/worktrees/<name>`；生成 `dsh-<8hex>-<4hex>`；enter 按 pool 名 | archive 非 force；dirty/untracked/locked/detached/submodule/分支不符都保留 | 分支保留；restore 可重建；linked-worktree grant | 不复制 ignored/未提交文件；不装依赖；Git 版本要求 |
| OpenHands [13] | 每会话 Worktree runtime；base ref、branch prefix 可配 | 未见 | 未查到文档 | 与 Docker 容器二选一 |
| 云侧 [18][19][20] | Codex Cloud/Cursor Cloud/Devin Cloud：每任务一个独立的工作区（虚机或容器），不是 worktree | 平台回收 | 无分支隔离 | Devin 可 `devin ssh` 进 VM |

## D. 手机经 SSH / 中继驱动电脑 agent

| 项目 | 传输 | 配对 | 会话接管 | 能做什么 |
|---|---|---|---|---|
| BaoCode [1][2] | iroh QUIC，P2P/中继，E2E | QR+安全码 | `open`+增量/分页/断线 resync | 聊天、审批、停止/编辑、文件/图片、远程 SSH 项目、远程桌面 |
| Happy [14] | 自建/托管 relay，E2E | QR 一次性公钥 | 同一 session 的 DEK 镜像、历史回放 | Claude Code/Codex/Grok 多会话、语音、推送、多人共享 |
| Claude Remote Control [8] | Anthropic 中继 | claude.ai 账号+URL/QR | 同一本地 session，多端同步 | 消息/图片/文件、看子 agent、推送；电脑需开机；转录存 Anthropic |
| DSH Mobile [15] | QR relay 或 SSH 本地转发；HTTP RPC+WS | QR 或 SSH key/主机指纹 | 按模式独立会话缓存 | 聊天、审批、会话列表；agent 在电脑 |
| Termius/Blink/a-Shell/Code App [16] | 直连 SSH；Blink 加 Mosh | 密钥/密码，无配对 | 原生 shell；持久性靠远端（如 tmux） | 终端、SFTP/端口转发、编辑器；无 agent 级接管 |

## E. 给 Anbot 的 5 条建议

1. 直接挂 DSH `@deepseek-ai/dsh-experimental-worktree` + `tool-worktree`，复用 pool、session log、archive cleanup 和 linked-worktree grant。[12]
2. 自建也要「固定 pool + 生成名 + 会话日志/owner 清单」，不要只靠目录名判断归属。[9][12]
3. 活跃会话一律 `git worktree lock`，清理非 force，dirty/untracked/未推送/locked/detached/submodule 全保留。[7][12]
4. 不要按数量/年龄无检查删除；Cursor/Grok 的反例说明会误删未提交工作，上限只做磁盘压力阀。[10]
5. 手机走 relay+E2E+QR/安全码+会话增量 mirror+resync，另留 SSH 本地转发模式；手机只做桌面会话的视图/控制器，不另起 runtime。[2][14][15]

## F. 没查清

- BaoCode 手机端源码不公开；手机能否直接开 SSH 终端（公开协议无 exec）未验证。
- BaoCode 是否把 lock/prune 交给内嵌 Claude Code，代码里未见。
- OpenHands worktree 的清理/锁文档缺失。
- Cursor 文档现在以「Grok Build」品牌呈现（cursor.com/docs 返回 Grok Build），是否改名/迁移未确认。
- Codex CLI worktree 细节多来自源码；DSH worktree 仍 experimental。

## 来源（访问 2026-12-02）

[1] https://github.com/baocode-dev/baocode
[2] https://github.com/baocode-dev/baocode/blob/main/docs/mobile-link.md
[3] https://github.com/baocode-dev/baocode/blob/main/docs/ssh-remote.md
[4] https://github.com/baocode-dev/baocode/blob/main/packages/bao_agent/lib/src/engine/worktrees.dart
[5] https://github.com/baocode-dev/baocode/blob/main/lib/workspace/chat_branch_bar.dart
[6] https://github.com/baocode-dev/baocode/blob/main/lib/link/workspace_bridge.dart
[7] https://code.claude.com/docs/en/worktrees
[8] https://code.claude.com/docs/en/remote-control
[9] https://github.com/openai/codex/tree/main/codex-rs/worktree
[10] https://docs.grok.com/build/agents-window/configuration/worktrees
[11] https://docs.devin.ai/desktop/devin-local/worktrees
[12] https://github.com/deepseek-ai/deepseek-harness/blob/main/docs/subsystems/worktrees.md
[13] https://docs.openhands.dev/openhands/usage/agent-canvas/backend-setup/docker-execution.md
[14] https://happy.engineering/docs/how-it-works/
[15] https://github.com/yukiykchen/deepseek-harness-mobile
[16] https://termius.com ; https://github.com/blinksh/blink ; https://github.com/holzschu/a-shell ; https://github.com/thebaselab/codeapp
[18] https://learn.chatgpt.com/docs/cloud
[19] https://cursor.com/docs/cloud-agent
[20] https://docs.devin.ai/cli/ssh
