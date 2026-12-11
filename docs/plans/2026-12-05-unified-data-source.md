# 统一数据源：一个本地库、文件优先、可合并

- 日期：2026-12-05
- 相关：[#82](https://github.com/rml4791lol-lang/Anbot/issues/82)、[地图层](2026-12-02-superagent-architecture.md) §5、ADR-006、ADR-013、ADR-021；调研 `docs/research/2026-12-02-memory-architecture.md`、`2026-12-02-memory-sync.md`
- 状态：设计说明草案。地图层「已定的行为」逐条继承；其余为草案，待负责人确认。
- 代码：现状见下文；`library/`、`dataSource`、合并器是提案。

## 为什么

今天同一个团队的长期知识散在几处：`ds-bot/src/features/memory/host/memory.js` 的 Markdown 记忆、Bot 的 `spec` 岗位契约、项目里的 `.ds-bot/standards.json`、数据目录里的 `project-records/changes.jsonl`，术语只在仓库的 `GLOSSARY.md` 里，文档没有统一的读写口。记忆有单一写入者（ADR-006）和四种读法，但没有项目作用域，也没有跨设备合并。第 1 批要做的不是第四个库，而是一个入口、一套记录格式和一条可验证的合并路径。

## 已定的行为

出处标在每条后面。

- 记忆、术语、知识、文档在同一个本地库；作用域分层（Anbot 自己的、每个项目的）；可迁移、能互看、定期合并同步。（地图层 §5）
- 统一数据源做成插件、模块化，存储藏在接口后面，架构以后能换。（#82 范围；地图层 §5）
- 记忆只有一个写入权威；Canonical 格式是 Markdown 加追加日志；不引入向量数据库。（ADR-006）
- 外部代码采纳要版本、来源路径、许可、依赖、集成方式、测试证据、迁移与回滚、`NOTICE` 和登记（ADR-013）。术语、字段名以 `GLOSSARY.md` 与数据契约为准（ADR-021）。

## 现状（2026-12-05，只写查得到的）

- 记忆：`ds-bot/src/features/memory/host/memory.js` 是唯一写入者；目录为 `<Anbot 数据目录>/memory/bots/<botId>/`、`memory/groups/<roomId>/`、`memory/team/`；`memory/journal.jsonl` 记非私密变更，私密 Bot 另有 `journal.jsonl`；`memory/snapshots/`、`summaries/`、`archive/`、`reviewed.json` 都在数据目录。条目是一条带 `[key: value; …]` 元数据的 Markdown 列表行，`memory-entries.js` 的 `entryId` 优先读元数据里的 `id`，否则取正文哈希前 4 位；`newEntryId` 生成短 id。
- 召回：`memory-search.js` 的 `rankEntries` 在内存里按 BM25 排序；`chat-index.js` 用 SQLite FTS5 索引聊天正文，是现成的可重建索引先例。
- 没有项目作用域的记忆：`memory.js` 的 scope 只有 `team`、`group`、`bot`；`<Anbot 数据目录>/memory/` 下没有 `projects/`。
- 没有术语库：仓库根 `GLOSSARY.md` 是产品词表；运行时没有 `glossary/` 目录，也没有「先读术语」的 skill。
- 项目记录：`ds-bot/src/features/tasks/host/project-records.js` 把单账本写在 `<Anbot 数据目录>/project-records/changes.jsonl`，项目状态快照写在 `project-records/state/<hash>.json`；代码注释明确账本不写项目目录。`overview-insights.js` 只读项目里的 `.ds-bot/quality.json` 与 `.ds-bot/standards.json`。
- 没有合并器：仓库里没有多设备同步代码；`state.json` 是单机状态。

## 设计选择（草案）

本节所有条目均为「总指挥 2026-12-05 按最佳实践起草，待负责人确认」。

### 1. 插件边界与接口

- 一个插件、若干模块：`memory`、`knowledge`、`glossary`、`docs`、`index`、`sync`。第一版存储用文件系统；调用方只认接口。
- 接口是宿主上的一个服务（提案名 `dataSource`），方法只有五个：`get(scope, id)`、`put(scope, record)`、`list(scope, filter)`、`search(scope, query, limit)`、`merge(scope, records)`。删除不设第六个方法：墓碑就是 `put` 一条 `deleted: true` 的记录，由 `merge` 处理。返回值带 `id`、`contentHash`、`updatedAt`；写失败要能回滚，不半写。
- 第一版按「文件优先的 Markdown 库」：新条目一条一个文件、带稳定 ID、索引可重建；这是 #79 留给本说明的默认，不是定案（见待定第 8 条）。
- 多设备合并按四条规则：按 ID 幂等、字段级取新、冲突留文件、删除写墓碑；CRDT 不当真源（地图层草案）。
- `memory.js` 继续是记忆的唯一写入者（ADR-006）；`dataSource` 的记忆模块只做适配，不另存一份。迁移前，接口把现有 `memory/` 目录当作记忆模块的存储；迁移后，文件位置可换而接口不变。
- 知识、文档、术语由 `dataSource` 直接写；文档原文只追加，不就地改；知识条目可变，走标准记录。

### 2. 目录与一条记录

```text
<Anbot 数据目录>/library/
  INDEX.md                     # 人读的总索引，生成物，不手改
  scopes/anbot/                # Anbot 自己的
    INDEX.md  MEMORY.md        # 总索引 / 常驻摘要
    knowledge/  docs/  glossary/
  scopes/projects/<projectId>/ # 每个项目
    INDEX.md  MEMORY.md  knowledge/  docs/  glossary/
  scopes/shared/               # 跨项目共用：术语、参考文档
    INDEX.md
  conflicts/                   # 合并冲突，留给人看
  .index/                      # 可重建的检索索引
```

- 记忆的物理文件暂时仍在 `memory/`，由接口作为库的记忆模块挂载；现有 team / group / bot scope 的读写路径不变。库的 `anbot` 与 `projects` 作用域第一版只覆盖知识、文档和术语；记忆的迁移另开切片，不在这份说明里做。
- 记忆沿用现有条目格式（一条带元数据的列表行），同步器把每条条目当作一条记录视图，`id` 取元数据或内容哈希，合并结果写回列表行，不改 `memory.js` 的文件格式。新库的知识、文档、术语才是一条一个 `.md` 文件，文件名是稳定 id 加短标题，不靠标题查找。格式：

```markdown
---
id: 019a2f1e-7c3d-7d21-9e5a-2f1c0a6b8d40
type: knowledge            # memory | knowledge | doc | term | norm
scope: project:proj-a
title: 部署前先跑真实检查
created: 2026-12-05T09:00:00Z
updated:
  title: { at: 2026-12-05T09:00:00Z, device: device-a }
  body:  { at: 2026-12-05T10:00:00Z, device: device-b }
sources:
  - { kind: command, ref: "npm test" }
device: device-b
deleted: false
---

正文；一条记录只讲一件事。链接用 [[id]] 或相对路径。
```

- `id` 是稳定 ID，永不复用；新记录用 UUIDv7，迁移保留现有记忆的短 id 作为 `id` 的别名，直到该记录被重写。导入前要查重：短 id 与已有 UUID 冲突就拒绝并报告，不静默合并。`type` 决定访问策略，`scope` 决定可见范围。
- 一条记录只讲一件事；文档（`type: doc`）存原文与摘要，不把原文拆成知识条目。术语是 `type: term` 的原子条目，字段固定：`term`、`aliases`、`definition`、`domain`。
- `INDEX.md` 在根和每个 scope 各一份，由记录生成；索引过期时以文件为准重建。

### 3. 作用域与读取顺序

- 知识、文档、术语有三个作用域：`anbot`（全局，Anbot 自己）、`project:<id>`（一个项目）、`shared`（跨项目共用）。群聊和单个 Bot 的私有记忆继续由 `memory.js` 的 `group`、`bot` scope 管，不提升为库的顶层。
- 读取从最具体到最宽：`project` → `shared` → `anbot`；同 id 只取最具体的一份。写入必须显式给 scope，不能「就近猜」。
- 术语先读：领域 skill 在开工前加载 `glossary` 摘要；没有摘要时读该领域的 `GLOSSARY.md`。摘要由记录生成，不手写第二份。术语条目是独立原子记录，这是草案的默认形状。
- 项目术语的真源是项目里的 `.anbot/glossary/*.md`；`scopes/projects/<id>/glossary/` 是导入后的只读视图。项目未信任时不导入。
- 某项知识从项目提升到 `shared` 或 `anbot` 是显式动作，带来源和批准记录；不自动提升。

### 4. 索引可重建

- `.index/` 里放 SQLite FTS5（沿用 `chat-index.js` 的做法）和内容哈希；索引不是真源，删掉后从 `library/` 重建。
- 每条记录写完先落文件、再更新索引；索引更新失败不回滚文件，下一次重建补上。记录的内容哈希用于跳过未变的文件。
- 检索先按 scope 过滤，再打分；中文短词用 `memory-search.js` 的 BM25 兜底，FTS5 只做长词和英文。默认返回带 `id`、标题、摘要和路径，正文按需读。

### 5. 多设备合并（四条规则，各一个最小例子）

设备用 `device-a`、`device-b` 代表；同步器 = 传输 + 合并器，合并器只做下面的四条规则，不认机器名。

- **按 ID 幂等**：同一 id、同一 `contentHash` 的记录再次到达是空操作。例：`device-a` 把记录 `R1` 推两次，第二次不改文件、不改索引。
- **字段级取新**：逐字段比较 `updated.<field>.at`，每个字段取较新的一份。例：`device-a` 在 09:00 改 `title`，`device-b` 在 10:00 改 `body`；合并后 `title` 取 a、`body` 取 b，两边都不丢。
- **冲突留文件**：同一字段两边都改，且时间相同或无法判定新旧时，主记录取确定的一份（时间较晚，时间相同取 device id 字典序较大），另一份写 `conflicts/<id>-<device>-<at>.md`，带两边原文和 `updated`；界面标「有冲突」，人来定。例：两边都在 10:00 改 `body`，`body` 取 `device-b`，`conflicts/R1-device-a-…md` 留 `device-a` 的版本。
- **删除写墓碑**：删除不物理删文件，写 `deleted: true`、`deletedAt`、`deletedBy`；索引跳过它；合并时墓碑胜过同 id 的旧内容，除非对方有更晚的恢复记录。例：`device-a` 删 `R1`，`device-b` 没删；合并后 `R1` 是墓碑，不复活。
- Git 私有远端只做传输；合并器按上面的规则跑，冲突文件不自动删；CRDT 不参与（#82、地图层）。

## 不做什么

- 不新建第四套记忆或知识系统；`memory.js` 仍是记忆的唯一写入者（ADR-006）。
- 不把向量库或图数据库作为默认依赖；召回失败有测量后再加适配器。
- 不把 CRDT 当真源，不把索引当真源。
- 不把知识塞进系统提示；只通过 skill 和文件读取。
- 不自动把项目知识提升为全局知识。

## 已知限制

- 字段级时间戳依赖每台设备的时钟；时钟错乱时只能落到冲突文件，不能自动判新旧。
- 一条一个文件在大量小条目时目录会很大；本轮先接受，索引和分目录缓解。
- SQLite FTS5 对中文短词弱，仍需 `memory-search.js` 的 BM25 兜底；FTS5 在中文语料上的 trigram 行为要在实现时验证，不行就整段改用 BM25。
- 记忆迁移前，接口看到的是现有 `memory/` 的挂载视图；迁移本身未做，路径变更会影响外部脚本。
- 多设备合并没有真实实现，四条规则只是设计；第一次落地要拿两台设备各改一次做验收（#82）。
- 文档二进制（PDF、图片）不在 Markdown 正文里，只存路径和 sidecar；可迁移性弱于纯文本。

## 待定

要负责人拍板的，每条给一个建议默认：

1. 项目记忆放文件夹还是数据目录：推荐留数据目录，按 project id / 仓库哈希关联；随文件夹走的只有 `.anbot/` 的术语、规范、工作流。记忆迁移：本轮先挂载现有 `memory/`，还是同批搬到 `library/scopes/`。默认：数据目录 + 先挂载。
2. 接口的形态：宿主服务 `dataSource`（推荐），还是直接给 Bot 一个 skill 加文件读取。默认：服务 + skill。
3. 检索索引：SQLite FTS5（推荐，已有先例），还是继续纯内存 BM25。默认：FTS5 + BM25 兜底。
4. 作用域读取顺序：project → shared → anbot（推荐），还是 anbot 优先。默认：最具体优先。
5. 冲突判新旧：时间戳（推荐），还是内容哈希加人工确认。默认：时间戳。
6. 设备身份：安装时生成的匿名 device id（推荐），还是用户命名。默认：匿名 id。
7. `docs/` 原文是否允许就地改：只追加（推荐），还是允许覆盖。默认：只追加。
8. 第一版存储：文件优先 Markdown 库（推荐默认，不当定案），还是先做另一种后端。默认：文件优先。

## 变更

- 2026-12-05：初版（#82）。总指挥按最佳实践起草，待负责人确认。
- 2026-12-06：按 §1–§5 落地 `dataSource`（五个方法）、文件优先的 `library/`、四个合并规则与原子写入、SQLite FTS5 索引与 BM25 兜底、记忆适配；知识库登记 Anbot 自带的知识并接上页面（#82、#160）。实现说明见 `docs/dev/unified-data-source.md`。
