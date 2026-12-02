# 记忆与知识库：方法论、真实插件、三个候选架构（2026-12-02 调研）

- 调研执行：ZCode 调研子代理，2026-12-02；主会话存档并去掉本机路径，未逐条复核，可信度见文内标注

- 调研日期：2026-12-02（访问日期均为当天）
- 来源：论文、官方文档、各插件 README（researcher 子代理，116 次工具调用）
- 可信度：论文/官方文档 = 高；插件 README = 中；未找到 = 低

## 结论摘要

1. 统一库应是「一个根目录 + 一套 schema + 一个写入入口」：**scope 放路径，type 放 frontmatter**；记忆、知识、文档、术语是四种访问策略，不是四个库。
2. 最接近「Markdown 真源 + 按需文件读」的现成范式是 **Letta MemFS / Agent Memory Repo**：根 `MEMORY.md` 常驻，子目录 `MEMORY.md` 当索引，正文按需读取，Git 合并。
3. **dsh-mnemon** 的 runtime / Project Documents / Memory Spaces 三层，与现有四种读法最贴合；**OpenViking** 适合做检索后端或目录摘要层，不适合作为唯一真源。
4. 多设备合并靠**条目级稳定 ID + append-only journal + 冲突显式呈现**；纯 Git 不能自动合并同一条目的并发改写。
5. 术语必须独立成 `glossary/` 原子条目 + 每域 `GLOSSARY.md` 摘要，并由 skill 强制先读，否则只是文档。

## 方法论表

| 方法 | 核心想法 | 擅长 | 会坏在哪 | 来源 |
|---|---|---|---|---|
| Zettelkasten / evergreen notes | 原子笔记、自己的话、链接，结构自下而上 | 长期积累、跨项目连接 | 收藏者谬误；维护贵；原子边界难定 | [1][2][3] |
| MemGPT / Letta | 上下文当虚拟内存：常驻块 + 按需 archival/文件 | 固定窗口下的长对话 | 自编辑/检索判断错；旧 archival 向量库与 MemFS 是两代 | [4][5] |
| mem0 | LLM 抽事实，ADD/UPDATE/DELETE/NOOP 合并 | 低成本个性化记忆 | 抽取/矛盾判断错；论文四操作 vs 新版 ADD-only | [6][7] |
| 记忆分层（CoALA） | working / episodic / semantic / procedural | 设计词汇完整 | 描述性分类，缺写入/遗忘机制 | [8] |
| GraphRAG | 实体关系图 + 社区摘要，global/local 检索 | 跨文档整体理解、多跳 | 建图贵、要调 prompt、静态语料 | [9] |
| Zep / Graphiti | 时序知识图：episode、实体、带有效期的边 | 事实变化、溯源、矛盾失效 | 需图数据库；抽取/写入成本高 | [10] |
| cognee | 文档/代码/对话进关系+向量+图三库 | 文档与代码知识统一 | 三库运维复杂；本体设计门槛 | [11] |
| 渐进摘要 | 原文→摘录→粗体→高亮→自写摘要，逐层 | 快速浏览、保留原文 | 丢细节；易停在低层 | [12] |
| 经验编译（WikiSkill） | 原始经验→wiki 知识→可执行 skill，三者分离 | 技能可迁移、跨模型 | 需大量经验与额外 LLM 轮次；wiki 会漂移 | [13] |
| 规格库 | planning 三文件；OpenSpec specs/changes；spec-kit constitution | 写码前对齐、可验收 | 仪式重、易过期；不是运行时记忆 | [14][15][16] |

## 真实插件表

| 名称 | 生态 | 存储格式 | 读写方式 | 分类与链接 | 可迁移/可合并 | license | 活跃度 | URL |
|---|---|---|---|---|---|---|---|---|
| dsh-mnemon | DSH | runtime JSON→USER/MEMORY.md；Project Documents 托管 MD+索引；Spaces 目录+Provider | 常驻注入；docs 先搜后读；spaces recall；工具/UI | runtime/docs/spaces；workspace/global/custom | ZIP + Git sync；冲突保留双版本 | MIT | 高，1187★ | [17] |
| OpenViking | DSH/Claude/Codex/Cursor | 服务端 `viking://` FS + 向量索引；MD 导出 | ls/tree/read/grep/find；session commit | resources/memories/skills；按目录 | 服务端同步；MD 可读/可合并 | AGPL 服务端；插件 Apache-2.0 | 高，43k★ | [18] |
| aumemory | — | — | — | — | — | — | — | 未找到 |
| Claude Code | Anthropic | `CLAUDE.md`、`.claude/rules`、`~/.claude/projects/<p>/memory/MEMORY.md`+主题 | 启动加载/按需读/自动记忆 | user/feedback/project/reference；user/project/local | 纯 MD 可 Git；auto memory 机器本地 | 专有 | 官方文档 2026 | [22] |
| Codex | OpenAI | `$CODEX_HOME/memories_v2/`；生成摘要+证据 | 后台生成；`/memories` 控制 | 全局 consolidation + 每 chat 开关 | 生成状态，不建议手编；迁移有限 | 专有 | 官方文档 2026 | [23] |
| Cursor | Cursor | 现文档只有 `.cursor/rules/*.mdc` | Rules 注入 | path 作用域 | Rules 纯 MD 可 Git；Memories 未找到 | 专有 | 官方文档 2026 | [28] |
| Hermes Agent | Nous | `~/.hermes/memories/MEMORY.md`+`USER.md`；FTS5 会话 | 冻结快照注入；memory 工具 add/patch/remove | personal notes vs user profile；profile | 文件可导出；单 agent/home | MIT | 高，267k★ | [24] |
| OpenClaw | OpenClaw | workspace `USER.md`/`MEMORY.md`、`memory/日期.md`、`DREAMS.md` | `memory_search`/`memory_get`；启动加载 | agent workspace；profile/user；可导入 Codex/Claude/Hermes | 纯 MD；Git/导入 | MIT | 高，395k★ | [25] |
| mem0 | 独立 | 向量库 + 可选图库 | add/search/update/delete API | user/agent/run 过滤；实体链接 | 非纯文件；迁移需 API/平台工具 | Apache-2.0 | 高，70k★ | [7] |
| Letta | 独立 | MemFS：Git 仓库，MD + YAML frontmatter | 根文件常驻、子目录按需、memory blocks 工具 | 标签/路径；每 agent + shared repos | Git 版本/跨机；shared repos | Apache-2.0 | 高，25.6k★ | [5] |
| Zep/Graphiti | 独立 | 图数据库（Neo4j/FalkorDB/Neptune） | API/MCP；episode 写入 | 实体/事实/有效期/社区 | 图导出；非纯文件 | Apache-2.0 | 高，33k★ | [10] |
| cognee | 独立 | 关系+向量+图三库 | remember/recall/improve/forget | dataset/ontology | 非纯文件 | Apache-2.0 | 高，33.8k★ | [11] |
| Basic Memory | MCP/Obsidian | 本地 MD + SQLite 索引 | MCP 工具；Obsidian 直接读写 | project/entity/observation/relation | MD 可迁移；Git/Syncthing | AGPL-3.0 | 中，4.8k★ | [27] |

dshopen 还有 **dsh-project-memory**（`.dsh-project-memory/*.json` 分片，task→project→global 提升，MIT）[19]，以及 **dsh-obsidian**（直接读写 vault，13 个工具，MIT）[21]。它们验证了「项目层 + 术语/文档层」的可行接口，但都不是 Markdown 单真源。

## 分离与作用域

分离应按**访问方式**，不按主题：常驻索引/偏好；知识 = 带 source 的原子断言；文档 = 原文 + 摘要；术语 = 稳定 ID + 别名 + 定义。现成实现：mnemon 三存储、OpenViking 三目录、Letta 根/子目录、OpenClaw 四文件。作用域：Claude Code 用户/项目/本地；Letta 每 agent MemFS + shared repos；dsh-project-memory 在 task→project→global 间提升。术语：[15] 用 `docs/glossary.md`；DS-Bot 用根 `GLOSSARY.md` + `GLOSSARY-MAP.md`，并让 domain skill 在探索前先读 [30]；OpenSpec 自己也有 glossary 文档 [15]。

## 三个候选架构

### A. Typed Markdown vault + rebuildable index（文件优先）

- 目录：`memory/{INDEX.md, communication/{MEMORY.md,knowledge,glossary}, projects/<id>/{MEMORY.md,knowledge,docs,library,glossary}, shared/{glossary,docs}}`；`.index/` 放 FTS/向量。
- 索引：每目录生成 `INDEX.md`；SQLite FTS5/BM25；可选 embedding + 内容哈希。
- 写入：单 writer 服务；每条可变记忆一文件一 ID；frontmatter 校验；journal；文档/库只读。
- 召回：常驻 INDEX/MEMORY；skill `rg`/SQL/read；BM25 自动召回；术语先查 glossary。
- 合并：Git；条目 ID；生成文件用 merge driver 重建；冲突 UI。
- 优点：1 纯文本可迁移；2 Git/Obsidian 友好；3 skill 简单；4 迁移便宜；5 索引可重建。
- 缺点：1 同条目冲突；2 索引易陈旧；3 小文件多；4 PDF/图片要 sidecar；5 语义检索弱。
- 最像：**Agent Memory Repo + Letta MemFS + Basic Memory**。

### B. Layered hub（runtime + docs + spaces）

- 目录：`memory/runtime/{USER.md,MEMORY.md}`；`scopes/<s>/{documents,spaces,glossary}`；`journal/`、`archive/`。
- 索引：runtime 常驻；docs BM25；spaces 向量/Provider；按预算。
- 写入：runtime 仅 review；docs 显式 save；spaces 抽取/合并；单 authority + revision fence。
- 召回：常驻/增量/自动/按需四模式；scope 过滤。
- 合并：ZIP/Mnemon Pack + Git sync；冲突双版本待确认。
- 优点：1 贴合现有四读法；2 预算清晰；3 类型边界清楚；4 DSH 原生；5 Provider 可选。
- 缺点：1 多存储；2 Provider 依赖；3 人工 reconciliation；4 重复；5 不是字面一源。
- 最像：**dsh-mnemon + Letta**。

### C. Context filesystem（目录摘要 + 分层）

- 目录：`viking://resources/<project>/{docs,src}`；`user/<id>/{memories,resources,skills,peers}`；每目录 `.abstract.md`/`.overview.md`。
- 索引：L0/L1/L2；目录内向量检索；URI。
- 写入：session commit 抽记忆；compile 成 wiki；服务端版本化。
- 召回：ls/tree/摘要→读 L2；find 限定子树；skills。
- 合并：服务端同步；MD 导入导出/人工。
- 优点：1 scope 即子树；2 摘要省 token；3 agent 自然导航；4 检索可限定；5 skill 同库。
- 缺点：1 服务/向量依赖；2 AGPL 边界；3 摘要漂移；4 摄入成本；5 合并绑服务。
- 最像：**OpenViking**。

## 推荐

推荐 **A 为骨架**，吸收 B 的预算/日志和 C 的目录摘要。它满足 Markdown 真源、多设备 Git、skill/file read，且复用现有 Agent Memory Repo 与 BM25，不引入第二 authority。落地顺序：统一根 + schema → 每条可变记忆一文件 + 稳定 ID + 生成 INDEX → 单 writer + journal → SQLite FTS5 可重建 → Git sync/冲突 UI → glossary 原子条目 + 每域摘要 + skill。向量/图只在召回失败有测量后加。

## 冲突与空白

- **mem0**：论文写 ADD/UPDATE/DELETE/NOOP，2026 OSS README 写 v3「ADD-only」；是版本差异，不是矛盾，但选型要按当前版本验。
- **Cursor**：`cursor.com/docs/context/memories` 现重定向到 Rules 页；未找到 Memories 文档，旧功能是否保留未证实 [28]。
- **aumemory**：GitHub、npm、dshopen 均无可靠命中；可能是内部名或拼写不同。
- **OpenViking**：README 说 session 可「inspect, edit, and merge」，但多设备冲突语义无细节；AGPL 服务端与 Apache 插件边界需 spike [18]。
- **dshopen 活跃度**：星标/下载是信号，不是质量证据；多数插件为单点方案。
- **术语使用**：有仓库约定和 skill 指令，但没有量化证据证明 agent 长期遵守；需 lint/引用检查。
- **WikiSkill**：摘要只给结论，具体 wiki 结构与失败案例未展开 [13]。

## 参考来源

访问日期均为 2026-12-02。

1. Zettelkasten 入门 — https://zettelkasten.de/introduction/
2. Evergreen notes — https://notes.andymatuschak.org/Evergreen_notes
3. Collector's fallacy — https://zettelkasten.de/posts/collectors-fallacy/
4. MemGPT — https://arxiv.org/abs/2310.08560
5. Letta MemFS / Memory — https://docs.letta.com/concepts/memfs ；https://docs.letta.com/agent-sdk/memory
6. mem0 论文 — https://arxiv.org/abs/2504.19413
7. mem0 仓库 — https://github.com/mem0ai/mem0
8. CoALA — https://arxiv.org/abs/2309.02427
9. Microsoft GraphRAG — https://microsoft.github.io/graphrag/
10. Zep 论文 / Graphiti — https://arxiv.org/abs/2501.13956 ；https://github.com/getzep/graphiti
11. cognee 架构 — https://docs.cognee.ai/core-concepts/architecture
12. Progressive summarization — https://fortelabs.com/blog/progressive-summarization-a-practical-technique-for-designing-discoverable-notes/
13. WikiSkill — https://arxiv.org/abs/2608.27454
14. planning-with-files — https://github.com/OthmanAdi/planning-with-files
15. OpenSpec / glossary — https://github.com/Fission-AI/OpenSpec ；https://github.com/Fission-AI/OpenSpec/blob/main/docs/glossary.md
16. spec-kit — https://github.com/github/spec-kit
17. dsh-mnemon — https://github.com/omdsh-dev/dsh-mnemon
18. OpenViking — https://github.com/volcengine/OpenViking
19. dsh-project-memory — https://github.com/00080000/dsh-project-memory
20. dsh-knowledge-vault — https://github.com/HHHHK1/dsh-knowledge-vault
21. dsh-obsidian — https://github.com/mingzeng21/dsh-obsidian
22. Claude Code memory — https://code.claude.com/docs/en/memory
23. Codex memories — https://learn.chatgpt.com/docs/customization/memories
24. Hermes memory — https://hermes-agent.nousresearch.com/docs/user-guide/features/memory
25. OpenClaw memory — https://docs.openclaw.ai/concepts/memory
26. Agent Memory Repo — https://github.com/AgentMemoryRepo/agentmemoryrepo
27. Basic Memory — https://github.com/basicmachines-co/basic-memory
28. Cursor docs（重定向到 Rules）— https://cursor.com/docs/context/memories
29. dshopen 插件索引 — https://dshopen.org/index.json
30. DS-Bot 领域文档/术语约定 — `docs/agents/domain.md`、`GLOSSARY.md`（Anbot 仓库）
