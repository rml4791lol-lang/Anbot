# 多设备记忆与知识的合并同步（2026-12-02 调研）

- 调研执行：ZCode 调研子代理，2026-12-02；主会话存档并去掉本机路径，未逐条复核，可信度见文内标注

- 调研日期：2026-12-02（访问日期均为当天）
- 来源：官方文档、源码、论坛、插件 README（researcher 子代理，162 次工具调用）
- 置信度：一手官方文档/源码 = 高；论坛帖与插件 README = 中；标「推断」的 = 低

## 结论

- 主流 agent 记忆仍是单机或厂商云，未发现成熟的「Markdown 真源 + 多端自动合并」产品。
- 可复用模式来自笔记软件：Markdown 文件夹 + git/云传输 + 三方合并或冲突副本。
- DSH 生态已有 git + keep-both / UID-LWW 插件，但新、低星、未经审计；官方不提供统一记忆服务。

## 对比表

| 系统 | 存储格式 | 传输 | 加密 | 合并方式 | 冲突处理 | 可迁移 |
|---|---|---|---|---|---|---|
| Claude Code | CLAUDE.md；项目 `memory/MEMORY.md`（Markdown） | 无；远程会话可从任意设备查看，memory 不同步 | 无 | 无 | 无 | 可（拷目录） |
| Codex | AGENTS.md；`$CODEX_HOME/memories_v2`（本地，默认关） | 无；与 ChatGPT 云记忆分离 | 本地盘 | 无 | 无 | 可（拷 CODEX_HOME；无导出流程） |
| ChatGPT | 厂商云 saved memories，与聊天分开 | 厂商云 | 厂商 | 未公开 | 未公开 | 部分（导出 ZIP 有聊天 JSON；是否含 memories 未写明） |
| Cursor（现跳 Grok） | `.cursor/rules`；Grok 为 `memory/journal.jsonl` | 无；规则走 git | 无 | 无（journal 只追加） | 无；共享 journal 可能串话 | 部分（拷项目状态） |
| Hermes | `MEMORY.md`、`USER.md`，每 profile 一套 | 无实时；整机 zip / Hermes Cloud 迁移 | zip 含 `.env`/登录，需自保 | 无 | 多写同一 home 会叠加 | 可（整机 zip） |
| OpenClaw | workspace 的 `MEMORY.md`、`USER.md`、`memory/YYYY-MM-DD.md` | 单 Gateway 为真源；手机/电脑是 node | 未说明 | 无 | 无 | 可（拷 workspace） |
| Obsidian | Markdown vault | Sync（E2EE 云）/ Git / 文件夹 | Sync 默认 E2EE；Git 明文 | Markdown 用 diff-match-patch；其他 LWW；JSON 键覆盖 | 可选自动合并/冲突文件；自动合并可能重复文本 | 可（拷 vault） |
| Logseq | Markdown graph | 官方 Sync（E2EE、AWS、beta、付费）/ 文件夹 | age E2EE | 未公开 | 未公开；文件同步要求单写 | 可（拷 graph） |
| AnyType | 加密 CRDT DAG 对象（非 Markdown 真源） | Anytype 网络 / 自托管 / 局域网 P2P | E2EE | CRDT，多 head 自动合并 | 收敛；导出 Markdown | 部分（导出 Markdown/Any-Block） |
| DSH 生态 | Markdown / JSONL sessions | git / HTTP / WebDAV | git 明文或 age | 三方 keep-both；UID+LWW | fork 文件；覆盖前备份 | 可（git 仓库） |

## 合并技术小结

- **Git 三方/行级**：适合同文件不同区域；同一文件尾部追加会冲突。`merge=union` 两边都留，但顺序随机且可能重复，需人工校验。Joplin 用 base+diff3，相邻行冲突就落冲突笔记。
- **CRDT（Yjs/Automerge/Loro）**：自动收敛、离线友好；Yjs 更新可交换/幂等且不回收删除内容，Automerge 可用 `getConflicts()` 保留败者，Loro Map 为 LWW、败者是否保留未说明。适合实时协同，不适合当唯一审计真源；同一条事实两端各写一次仍会保留两份（推断）。
- **追加账本 + UUID + 向量时钟/LWW**：UUID 当幂等键（Stripe 建议 V4 UUID）；向量时钟检测并发（Riak 产生 siblings；关掉则时间戳 LWW 可能丢写）；删除用墓碑。字段级 LWW 简单，但会丢并发更新。
- **事件溯源**：顺序追加 + 快照加速重放；本身不解决去重，跨实例顺序必须保持。文件夹同步只会生成冲突副本（Syncthing `.sync-conflict-*`），活动 SQLite 不要放 Dropbox/iCloud（Anytype 已警告）。

## 现成开源项目表

| 名称 | 做什么 | license | 活跃度 | URL |
|---|---|---|---|---|
| Basic Memory | Markdown 知识库 + MCP；云 push/pull 只增不删 | AGPL-3.0 | 4.8k★，每日更新 | github.com/basicmachines-co/basic-memory |
| Obsidian Git | Obsidian 自动 commit/pull/push，编辑器内解冲突 | MIT | 12.4k★，活跃 | github.com/Vinzent03/obsidian-git |
| GitSync | Android 端 git 同步 Obsidian | GPL-3.0 | 2.6k★，活跃 | github.com/ViscousPot/GitSync |
| Logseq | Markdown graph + E2EE Sync（beta/付费） | AGPL-3.0 | 45.8k★，活跃 | github.com/logseq/logseq |
| Joplin | E2EE 多后端同步；三方自动合并/冲突笔记 | AGPL-3.0-or-later | 57.4k★，活跃 | github.com/laurent22/joplin |
| AnyType/any-sync | CRDT P2P E2EE；导出 Markdown | 协议 MIT；客户端 source-available | 1.8k★，活跃 | github.com/anyproto/any-sync |
| Syncthing | 通用文件同步，冲突副本 | MPL-2.0 | 91k★，活跃 | github.com/syncthing/syncthing |
| dsh-session-sync | DSH 会话 git 镜像；append-only keep-both | Apache-2.0 | 49★，2026-12 新项目 | github.com/PerryLink/dsh-session-sync |
| Interharness | 跨 harness 本地记忆；设备 JSON + LWW/墓碑 | MIT | 0★，新项目 | github.com/zehank/interharness-sharing-memory |

★ 为 2026-12-02 访问 GitHub 时的近似值。

## 建议

1. 一实体一文件，frontmatter 带 `id/type/project/updated_at/device/deleted`；索引自动生成，避免单一大 `MEMORY.md` 或日志文件。依据：dsh-memory-git 的「一篇一事实」与 Joplin 行级冲突说明。
2. 合并器以 `id` 为幂等键，字段级 LWW，冲突保留双份/冲突文件，删除写墓碑，先 content hash 去重。依据：Interharness、dsh-cloud-memory-sync、Stripe。
3. git 私有远端 + 每设备独立 snapshot 文件或分支，服务端只做 base/ours/theirs 合并，冲突落 `.conflict-*`，绝不 force-push；可选 age/SOPS。依据：dsh-session-sync、Obsidian Git。
4. 不要把 CRDT 当唯一真源；实时协同用 Yjs/Automerge/Loro，长期知识仍落 Markdown，并定期快照/导出。依据：Yjs 不 GC、Automerge 保留冲突值。
5. 手机端别依赖 Obsidian Git（官方称 mobile「very unstable」）；独立 app 直连 git/API 或走 E2EE 同步，导出 Markdown+附件+manifest。依据：Obsidian Git、Obsidian Sync、AnyType 导出。

## 没查清的点

- ChatGPT 导出 ZIP 是否包含 saved memories：官方导出页和 memory FAQ 都未写明。
- Cursor 旧 Memories 的现状/存储：官方页已消失并跳转 Grok；论坛只说聊天记录本机（2025-12），无官方确认。
- Logseq Sync 的文件级冲突策略：官方文档未写；DB sync 的 rebase 只见源码/测试。
- DSH 生态插件合并语义多为 README 自述、星数低且多为 2026 下半年新项目，未经独立审计；官方明确无统一 memory 服务。

## 主要来源

1. Claude Code memory — https://code.claude.com/docs/en/memory ；远程会话 — https://code.claude.com/docs/en/claude-code-on-the-web ；同步请求 #26045 — https://github.com/anthropics/claude-code/issues/26045
2. Codex memories — https://learn.chatgpt.com/codex/customization/memories
3. ChatGPT 导出 — https://help.openai.com/en/articles/7260999-how-do-i-export-my-chatgpt-history-and-data ；memory FAQ — https://help.openai.com/en/articles/8590148-memory-faq
4. Cursor 跨设备讨论 — https://forum.cursor.com/t/is-cross-device-sync-possible/147030 ；Grok memory — https://docs.grok.com/build/agents-window/agent-sdk/reference/memory
5. Hermes memory — https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/features/memory.md ；backup — https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/backup-and-transfer.md
6. OpenClaw memory — https://docs.openclaw.ai/concepts/memory
7. Obsidian 冲突 — https://github.com/obsidianmd/obsidian-help/blob/master/en/Obsidian%20Sync/Troubleshoot%20Obsidian%20Sync.md ；安全 — https://github.com/obsidianmd/obsidian-help/blob/master/en/Obsidian%20Sync/Security%20and%20privacy.md ；Git 插件 — https://github.com/Vinzent03/obsidian-git
8. Logseq Sync — https://github.com/logseq/docs/blob/master/pages/Logseq%20Sync.md ；跨设备 — https://github.com/logseq/docs/blob/master/pages/How%20to%20sync%20your%20Logseq%20graph%20across%20devices.md
9. AnyType 协议 — https://github.com/anyproto/tech-docs/blob/main/any-sync/overview.md ；同步/备份 — https://github.com/anyproto/docs/blob/main/data/sync-and-backup/README.md
10. DSH 官方说明 — https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/archived/feature/2026-07-31-third-party-memory-mcp-examples.md ；dsh-session-sync — https://github.com/PerryLink/dsh-session-sync ；Interharness — https://github.com/zehank/interharness-sharing-memory
11. Basic Memory cloud CLI — https://github.com/basicmachines-co/basic-memory/blob/main/docs/cloud-cli.md ；Joplin auto-merge — https://github.com/laurent22/joplin/blob/dev/readme/dev/spec/conflict_auto_merge.md
12. Git attributes — https://git-scm.com/docs/gitattributes ；Yjs updates — https://docs.yjs.dev/api/document-updates ；Automerge conflicts — https://automerge.org/docs/reference/documents/conflicts/ ；Loro map — https://loro.dev/docs/tutorial/map ；Riak — https://docs.riak.com/riak/kv/latest/learn/concepts/causal-context/ ；Stripe — https://docs.stripe.com/api/idempotent_requests ；event sourcing — https://microservices.io/patterns/data-event-sourcing.html ；Syncthing — https://docs.syncthing.net/users/syncing.html
