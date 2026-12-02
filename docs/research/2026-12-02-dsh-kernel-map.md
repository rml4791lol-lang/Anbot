# DSH 0.2.2-rc.5 内核能力表（2026-12-02 调研）

- 调研执行：ZCode 调研子代理，2026-12-02；主会话存档并去掉本机路径，未逐条复核，可信度见文内标注

- 调研日期：2026-12-02
- 来源：`ds-bot/dev/harness/node_modules/@deepseek-ai/*/README.md`（Explore 子代理只读，29 次工具调用）
- 可信度：每条结论出自对应包的 README；README 没写的标「未写」

## 1. Runtime 与会话

| 能力 | 包 | 内核原生提供 | 可接的配置/接口 |
|---|---|---|---|
| 活 Agent 句柄 | dsh-agent | create/resume、followup/steer/inject、cancel、whenIdle，per-agent 作用域 | 未写配置；`ctx.agents`、Agent/model |
| 回合驱动 | dsh-agent-loop | 模型→工具→持久历史的标准 loop；声明式启动 | `config.agents[]`: id/provider/model/reasoningEffort/maxTokens/cwd/sessionId |
| 会话日志 | dsh-session | append-only 事件记录、派生历史、fork、flush | 未写配置；`ctx.sessions.create/get/list/fork` |
| 持久化 | dsh-session-persistence, -jsonl | 后端无关持久化 API；每会话 JSONL（zstd 或 plain） | `root`(必填)、`compression`、`listConcurrency` |
| 投影 | dsh-session-projection, -cache | 事件同步折叠为会话状态、快照/变更；可 checkpoint | `ProjectionDefinition{key,stateSchema,apply,wire,stateVersion}`；cache: `writeEveryEvents/writeIntervalMs` |
| 摘要压缩 | dsh-compaction, -basic | 旧历史压成摘要保留近期；/compact、溢出重试 | basic: `thresholdRatio/headroomTokens/retainRatio/retainTokens/summarizationProvider/auto` |
| 压缩辅助 | dsh-compaction-image-offload, -tool-result-pruner | 旧图替换为路径；超长工具结果裁头尾 | 前者无配置；pruner: `thresholdChars/headChars/tailChars` |
| 溢出暂存 | dsh-spill, -local, -policy | 超长文本落盘并返回 locator；超预算改预览 | local: `root/cleanupPeriodDays`；policy: `maxInlineTokens` |
| 历史查询 | dsh-session-query, -sqlite | list/filter/read/trace；SQLite FTS5 排名检索 | sqlite: `path/openAt/journalMode/defaultLimit/maxLimit` |
| 耐久检查点 | dsh-session-checkpoint-policy | model/tool/step 前 flush，失败即停 | 无配置字段 |
| 无头运行 | dsh-headless | 单任务 CLI 后退出；JSON 事件流；续会话 | `task/sessionId/json/permissionMode` |
| SDK | dsh-sdk-app, -protocol, -jsonrpc-server, -minimal | stdio JSON-RPC 驱动 agent；每 session 一 agent | jsonrpc: `maxTokensAsSuccess`；minimal 用初始化请求选模型 |

## 2. 委派

| 能力 | 包 | 内核原生提供 | 可接的配置/接口 |
|---|---|---|---|
| 委派服务 | dsh-subagent | 命名 provider 的受管委派；本地子会话可续，外部一次性 | provider 名；Host 设置 `maxDepth`(默认 1) |
| 本进程后端 | dsh-subagent-spawn-in-process, -fork-in-process | spawn 空上下文；fork 复制父已完成回合 | 未写；由 tool 的 agentOptions/agentPreset 覆盖 |
| 委派工具 | dsh-tool-subagent | 调子 agent，立即返回名字，完成通知 | `provider/toolName/modelSelection/agentOptions/agentPreset/allowedAgentPresets/maxDepth` |
| 子 agent 控制 | dsh-tool-subagent-control | send_message/interrupt/wait/list | 未写；`interrupt:false` |
| 团队 | dsh-agent-team, dsh-tool-agent-team | 子 agent 树上的持久共享任务板、CAS 归属、成员消息 | `maxTasks`(256)、`defaultEnabled`(false)；tool 无配置 |
| 工作流 | dsh-workflow, -ptc, dsh-tool-workflow | JS 脚本 agent()/parallel()/pipeline()/phase() 编排子 agent | tool: `toolName/maxResultChars/enableRunInBackground`；ptc: `provider/maxConcurrentAgents/maxTotalAgents` |
| 代码运行时 | dsh-ptc-runtime, -node | 模型程序调用宿主异步函数；Node 隔离 | `executionMode/timeoutMs/maxOutputBytes/maxOldGenerationSizeMb` 等 |
| ACP | dsh-acp, -app | ACP stdio：建/恢复会话、选模型、挂 MCP、取消 | `provider/model/sessionListPageSize` |

## 3. 长时工作

| 能力 | 包 | 内核原生提供 | 可接的配置/接口 |
|---|---|---|---|
| 目标 | dsh-goal, -round-driver, dsh-tool-goal | 跨回合/恢复的单一目标；空闲自动续跑；round 上限 | goal: `defaultMaxGoalRounds`(256)；tool: `blockedAfterConsecutiveRounds`(3) |
| 后台作业 | dsh-jobs, -local, dsh-tool-jobs | owner 作用域的后台任务、输出、完成通知 | local: `maxConcurrentJobsPerOwner/retainBytes`；tool: `waitTimeoutMs/completionDelivery/maxConsecutiveWakes` |
| 定时 | dsh-schedule, -tool-schedule | 定点/重复把指令投递到会话；重启保留 | `deliveryHistoryDays/deliveryHistoryRecords/newSessionIntervalSeconds`；tool 无配置 |
| 待办 | dsh-tool-todo | 结构化 todo，跨回合与重开会话保留 | `allowParallelInProgress`(必填) |
| Ralph | dsh-tool-ralph | 同一目标多轮全新子 agent，仅传上轮报告 | `subagentProvider/maxRounds/maxHandoffChars/maxResultChars` |

## 4. 上下文与知识

| 能力 | 包 | 内核原生提供 | 可接的配置/接口 |
|---|---|---|---|
| 技能 | dsh-skill, -filesystem, dsh-tool-skill | 多源技能目录（SKILL.md/扁平 md），按需加载全文 | fs: `providerName/includeDefaultRoots/dshHome/agentsHome/customSkillDirs/watch`；tool: `catalogDescriptionMaxLength` |
| 指令 | dsh-agent-instructions | 用户全局+项目 AGENTS.md/CLAUDE.md 链，按预算 | `maxBytes`(必填)、`projectRootMarkers/maxSourceBytes` |
| 系统提示 | dsh-system-prompt | 有序 section、变量、工具 schema、运行时上下文；agent 级覆盖 | `ctx.systemPrompt.section/getSectionOrder/getContextOrder/refreshContext` |
| 人格 | dsh-persona | 每 agent 前缀/后缀，可成完整提示 | `prefix`(必填)、`suffix/complete/includeRuntimeContext` |
| 时钟 | dsh-time-context | 每步附加时钟、浏览器时区、间隔 | `timeZone/refreshIntervalMs` |
| 附件 | dsh-attachment, -local | 图片/文件持久附件；模型读只读路径 | local: `maxImageBytes/maxImagesPerMessage/maxImagePixels` 等 |
| 运行时依赖 | dsh-tool-workspace-dependencies | 返回内置 Python/Node/pnpm 路径 | `source`(必填)、`root` |

## 5. 工作区与安全

| 能力 | 包 | 内核原生提供 | 可接的配置/接口 |
|---|---|---|---|
| 工作区 | dsh-workspace | 持久项目目录列表、会话分组、pin/archive | 依赖 storage；`WorkspaceRegistry` API；未写字段 |
| 回合变更 | dsh-workspace-changes | 每回合改动文件/行数与 turn 前后对比 | 未写 |
| 工作目录 | dsh-working-directory, dsh-tool-working-directory | 会话 cwd 可切且重放保留 | 未写 |
| worktree | dsh-experimental-worktree, -tool-worktree | 从本地提交建隔离 checkout，同会话继续 | 未写 |
| 沙箱 | dsh-sandbox, -local, -windows-acl | 子进程 read-only/workspace-write/danger；无法强制则失败 | local: `runnerCommand/runnerFailureSignatures/probeTimeoutMs`；acl: `AclSandbox` API |
| 沙箱策略 | dsh-sandbox-policy | 统一约束 bash/fs/terminal；会话可切换 | `mode/workspaceRoot/additionalWritableRoots`；`registerWritableRoot(session,dir)` |
| 文件服务 | dsh-fs, -local, -sandbox, -observation-policy | 读写/编辑/补丁/移动/监听；沙箱写入；先读后写 | local: `cwd/diffBasisMaxBytes`；observation 无配置 |
| 权限预设 | dsh-permission-presets | 命名预设捆绑 sandbox+approval | `presets/defaultPreset` |
| 审批 | dsh-user-approval | 一次性审批，ask/never，失败关闭并审计 | `policy`(默认 ask)；`approval/request` 监听 |
| Shell | dsh-shell, dsh-tool-bash | 前台/后台命令、bash 工具、沙箱升级 | shell 设置命名空间；tool `enableRunInBackground` |
| 凭据 | dsh-credentials, -local | 配置只放 key 名；本地私有凭据文件，固定优先级 | local: `path/dshHome/watch/debounceMs` |
| 密钥遮罩 | dsh-client-ui-secret-mask | UI 绘制时遮罩已识别密钥（不改文本/模型输入） | 未写 |

## 6. 扩展

| 能力 | 包 | 内核原生提供 | 可接的配置/接口 |
|---|---|---|---|
| 插件管理 | dsh-plugin-manager | 启停/安装/移除 bundle，运行中生效 | `pnpmCommand/registry/fallbackRegistries/inspectTimeoutMs` 等 |
| 插件市场 | dsh-plugin-market, dsh-plugin-package-inventory-deepseek | 读用户配置索引、兼容性、安装参数、详情；官方请求带包清单 | market: `indexes/fetchTimeoutMs/maxBytes/cacheTtlMs`；inventory 未写 |
| 官方 bundle | dsh-official-bundles | 各 profile 启停/按需安装的数据 | 仅数据，非 cordis 行 |
| Agent 预设 | dsh-agent-preset, -registry | 每 agent 子插件组合，会话选择预设 | preset: `id/plugins/name/order`；registry: `default` |
| MCP | dsh-mcp-client, -manager, -resources | 每 server 工具/资源；动态增删；资源读取工具 | client: `serverName/transport/command/args/env/cwd`；manager: `servers`、`register()` |
| 浏览器插件 | dsh-client-modules | 把 `dsh.client` 声明装载为 `/plugins` bundle，懒加载 | `dsh.client{platform,external}`、`fetchBundle()` |
| 客户端 UI | dsh-client-ui-* | slot/Factory、主题、侧栏 tab、设置页扩展点；插件写 React 组件 | `ctx.slots.inject`、`renderFactorySlot`、`ctx.theme.register`、`ctx.sidebarRightTabs` |
| Cordis | cordis, cordis-plugin-loader, -include, -group, -timer | DI 插件框架；YAML 载入树、include、分组、timer | loader entry `{id,name,config,group,disabled,inject}`；include `{path,initial,patches}`；`ctx.timeout/interval` |

## 7. 可观测

| 能力 | 包 | 内核原生提供 | 可接的配置/接口 |
|---|---|---|---|
| 轨迹 | dsh-client-ui-trajectory | turn/step 账本、时间概览、记录检查器 | `maxResultsPerSession`(1000) |
| 导出 | dsh-session-log-export | 会话 Markdown/ZIP（含子会话、附件） | `compressionLevel` |
| 统计 | dsh-session-stats | 全会话 turn/step、LLM/工具耗时 | 未写 |
| 遥测 | dsh-session-telemetry, -otel, dsh-otel | 有序会话副本；后端 emit/flush/shutdown；redact 瀑布；OTel 通道 | backend 三方法；otel: `mode(FEEDBACK_ONLY/DISABLED)/exporter/processor` |
| Token 计量 | dsh-token-meter | 回放日志估算 tokenUsage/contextPressure，不做决策 | 未写；读投影值 |
| 输出保留 | dsh-output-retention | Item/TextRetainer 截断并报省略量 | 库 API，非 cordis 行 |
| 插件清单 | dsh-host-plugin-inventory | `pluginInventory/list` 只读快照（含预设组成） | 只读；无变更订阅 |

## 8. 账户与模型

| 能力 | 包 | 内核原生提供 | 可接的配置/接口 |
|---|---|---|---|
| DeepSeek 账户 | dsh-deepseek-account | 系统浏览器登录，凭据存本地凭据库 | `platformOrigin/inferenceOrigin/requestTimeoutMs/balanceTimeoutMs` 等 |
| API Key | dsh-llm-deepseek-api-key | `deepseek-official` 鉴权、模型发现/官方列表 | `apiKeyEnv`(默认 DEEPSEEK_API_KEY)、`models` |
| pi-ai | dsh-llm-pi-ai | 多 provider、OpenAI 兼容网关、自托管；OAuth 或 key | `providers{apiKeyEnv,baseURL,reasoning,图片预算,retryPolicy}` |
| 匿名 ID | dsh-anonymous-user-id | 每 harness home 一个 UUID | `getOrCreateAnonymousUserId()` |
| 设置 UI | dsh-client-ui-settings-models, -account | 模型/密钥/provider 编辑页；账户登录页 | `settings.models.provider-card/footer` slots |
| 默认模型 | dsh-agent-default-model | 新 agent 默认 provider/model | `provider/model/reasoningEffort` |

## 9. 客户端与远程

| 能力 | 包 | 内核原生提供 | 可接的配置/接口 |
|---|---|---|---|
| Web 应用 | dsh-web-app | 浏览器聊天、设置、历史 profile | `openBrowser/printUrl/surfaceContext/publicUrl`；`--host/--port/TLS` |
| 远程访问 | dsh-api-remote-access | 非 owner Peer 的方法/事件授权 | `registerPolicy(kind,policy)`、`allows()` |
| RPC | dsh-api-gateway, dsh-api-remotes | Host/Client Typert RPC、多路流；BFF 装载 remote | `ctx.typertGateway` / `ctx.remote.$mount/$on` |
| Liveshare | dsh-experimental-liveshare, -protocol | 共享会话：查看/受限写/可选 fork，owner host 强制 | 共享地址、`LIVESHARE_*` env；协议帧 |
| Web 服务器 | dsh-host-webserver | http(s) 命名路由/upgrade/fallback | `host/port/tls/compression`；`register/registerUpgrade` |

## 内核没有提供的（就这些 README 所见）

- 记忆/知识库：未提供。`dsh-skill` 只是技能指令目录，不是记忆库。
- 持久 todo：提供。`dsh-tool-todo`，跨回合与重开会话保留（经 `dsh-session-projection`）。
- 成本或 token 预算：成本/花费预算未提供；token 计量与上下文压力由 `dsh-token-meter` 提供，单请求输出上限见 `dsh-agent` 的 `maxTokens`，预算执行未写明。
- Bot/团队/组织概念：团队提供（`dsh-agent-team`、`dsh-tool-agent-team`，子 agent 树+共享任务板）；Bot 身份/组织概念未提供。
- 术语/词汇表：未提供（未见 glossary/terminology 相关包）。
- 每文件夹 MCP 配置：未提供。配置粒度是 profile `config.servers`/Settings（`dsh-mcp-manager`）或调用方 scope（`dsh-mcp-client`），`cwd` 只是 server 工作目录。
- 工作区注册表：提供。`dsh-workspace` 的 `WorkspaceRegistry`（项目目录、会话分组、pin/archive）。

## 和 Anbot 设计相关的 5 个发现

1. Bot 身份应直接建在 `dsh-agent`：create/resume、durable inbox、followup/steer/inject、cancel 与 per-agent 模型选择已齐；`dsh-agent-loop` 的声明式 agents 可把身份、模型、cwd、sessionId 一次固定，不应另造 runtime。
2. 专业 Bot 放在子 agent 树：`dsh-tool-subagent` 可用 `agentPreset/allowedAgentPresets/maxDepth/modelSelection` 为每个专家固定组合与路由；`dsh-agent-preset`+`dsh-persona` 给每个专家独立插件与人格；`dsh-agent-team` 再提供持久任务板与 CAS 归属，Main Bot 只做入口和调度。
3. 人类总览接投影而非回放日志：`dsh-session-projection` 的 `ProjectionDefinition.wire`、`snapshot(asOfSeq)`、`onChanged` 正好承载 todo/goal/统计等视图；`dsh-session-stats` 与 `dsh-client-ui-trajectory` 已按此出数，`-cache` 解决冷启动。
4. 每文件夹隔离接 `dsh-workspace` + `dsh-sandbox-policy`：前者持久项目目录并分组会话，后者每 session 有 mode/workspaceRoot，`registerWritableRoot(session,dir)` 按 agent 作用域授权；`dsh-fs-sandbox` 负责实际写边界。
5. Main Bot 的主动长时行为接 goal/jobs/schedule：`dsh-goal` 跨 resume/fork 保存目标，`dsh-goal-round-driver` 空闲续跑，`dsh-jobs` 完成通知可唤醒 idle owner，`dsh-schedule` 定时投递且重启保留；不要在产品层自建定时器或目标状态。
