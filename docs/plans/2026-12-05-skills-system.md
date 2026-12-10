# 技能系统：命名、图标、配装与漏触发

- 日期：2026-12-05
- 相关：[#88](https://github.com/rml4791lol-lang/Anbot/issues/88)、[地图层](2026-12-02-superagent-architecture.md) §6、§7、ADR-007、ADR-013、ADR-018；调研 `docs/research/2026-12-02-skill-trigger-reliability.md`、`docs/design/bot-operations.md`
- 状态：设计说明草案。地图层「已定的行为」逐条继承；其余为草案，待负责人确认。
- 代码：现状见下文；名称库、图标、运行时台账、熟练度是提案。

## 为什么

技能现在有目录、有五条短名单和按轮的调用记录，但没有统一的命名、图标、配装格式，也没有把「该用没用上」当成独立问题。厂商文档已经承认技能会欠触发，单看使用率分不清「不需要」和「没触发」，把触发失败算进熟练度会把技能本身误判。第 3 批要先把语言和计量定清楚。

## 已定的行为

出处标在每条后面。

- 技能要形象化；技能名和 Bot 只是有关联，不贴职业（像口袋妖怪的技能名）。（地图层 §6、§7）
- 配装 = 技能 + MCP + 可拉取的开源能力来源。（地图层 §7）
- 漏触发是独立的问题；熟练度可以有，但漏触发要单独检测和修，并结合开源项目。（地图层 §7）
- 技能名、称号、标签的名称库由产品内置、市场上架登记、进化时系统自动取。（地图层 §6）
- 普通对话不创建、不更新技能，也不弹技能审批；只有明确要求才走技能流程。（working-rules）
- 外部代码和能力来源按 ADR-013 走版本、来源、许可、依赖、测试、回滚、`NOTICE` 与登记。

## 现状（2026-12-05，只写查得到的）

- 技能目录：`ds-bot/src/features/skills/host/skill-catalog.js` 把 DSH 的 `ctx.skills.list()` / `snapshot()` 与 Anbot 的能力技能合并，按来源标注；`ds-bot/src/features/skills/host/capabilities.js` 按 Bot 挂载能力技能，并做短名单遮罩。
- 短名单：`ds-bot/src/features/skills/host/skill-shortlist.js` 最多 5 条，每条 `{ name, purpose }`，`purpose` 最多 160 字；名字规则是 `[a-z][a-z0-9]*(?:[-_.][a-z0-9]+)*`、最多 64 字；`prompt.js` 只把名字和那一行放进提示。
- 调用记录：`ds-bot/dev/ledger.mjs` 按会话事件把每轮的 `skill` 调用名记进 turn；它是开发工具，不是运行时台账。
- 学习：`ds-bot/src/features/memory-tidy/host/learning.js` 有技能提案、触发说明、证据门槛（`skillEvidenceMin`）和用户明确要求才起草的路径。
- 市场/登记：`ds-bot/src/host/plugins/catalog.js` 的 `parsePluginRegistry` 只接受 `kind: 'dsh' | 'mcp'`；条目有 `id`、`name`、`description`、`author`、`version`、`category`、`slot`、`verified`、`tags`、`toolPrefixes`、`install`、`homepage`、`repository`、`locales`、`sourceId`，没有 `license`、`sourceCommit`、`icon`。
- 名称库：不存在。`GLOSSARY.md` 是产品词表，不是技能名库。
- 图标：`ds-bot/assets/` 有 persona、marks、stickers；技能没有图标位，也没有技能图标的清单或校验脚本。
- 漏触发：没有运行时三态台账，没有 `needed` 标签，没有触发召回，没有反事实抽样；`docs/design/bot-operations.md` 记的是开发期实测（目录注入 0 次 `skill` 调用），不是持续指标。

## 设计选择（草案）

本节所有条目均为「总指挥 2026-12-05 按最佳实践起草，待负责人确认」。

### 1. 命名规则与首批内容

- 能力包和 DSH 的 skill 统一叫技能；每个技能一个好名字加一句实话，名字只是门面，能力以 `SKILL.md` 为准（地图层草案）。
- 技术名：沿用 `skill-shortlist.js` 的规则（小写、连字符、最多 64 字），在全部技能目录里唯一、稳定；改名等于新技能，旧名保留别名直到迁移完成。
- 显示名：来自名称库；名称库覆盖人格与称号、技能名、标签名三类，库里不重名。技能显示名可以和职业无关，不贴岗位。
- 一句实话：`description` 说「什么时候用、做什么」，不写营销词；短名单的 `purpose` 从它压缩，不超过 160 字。描述要「推」到触发侧：写清具体任务词和近邻负例（调研：skill-creator 的 20 条查询法）。
- **名称库还没有：不编名字，首批内容等负责人定。** 在名称库落地前，首批只登记现有内置技能的技术名和已有描述，不新增好听的显示名；界面显示技术名，并标明「名称待定」。
- 技能名和 Bot 的关系只通过配装与短名单表达，不在名字里写职业。

### 2. 图标的规格

- 每个技能一个图标，原创，不用表情符号、不复制其他产品。
- 首选 SVG：正方形画板 256×256，透明背景，四周至少 24px 安全区；描边或色块都行，颜色取自 UI 变量；不放文字、不嵌位图。PNG 兜底 256×256 与 512×512，透明背景。
- 存放：`ds-bot/assets/skills/<技术名>/icon.svg`（或 `icon.png`），同目录 `manifest.json` 记 `id`、`file`、`sha256`、`license`、`source`、`author`、`version`；清单进资产库，随技能包分发（地图层草案）。
- 缺图标时用通用占位，不伪造；图标文件按内容哈希去重（沿用头像库的做法，`ds-bot/src/features/avatars/host/avatar-library.js`）。
- 校验：一个脚本检查尺寸、透明、哈希、清单与文件一致；没有这条脚本前不批量加图标。

### 3. 配装的数据格式

```yaml
loadout:
  skills:
    - { name: "anbot-debugging", source: "builtin", version: "1", enabled: true }
    - { name: "anbot-code-review", source: "project", hash: "sha256:…", enabled: true }
  mcp:
    - { id: "docs-search", registryId: "…", source: "official", version: "1.2.0", trust: "verified" }
  sources:
    - { id: "some-lib", kind: "repo", url: "https://…", commit: "…", license: "MIT", gate: "registered" }
```

- `loadout` 是完整配装，存在 Bot 上；`skillShortlist` 只是「哪五条进提示」的选择，不是完整配装，二者不混。现有 `packs`、`capabilities` 映射进 `loadout`，不另存一份。
- 预设给默认配装；用户只能在允许范围内增减（允许范围由预设和市场门禁给出），不能把未过门禁的来源加进来（地图层草案）。
- 每一样都过权限规则（#81）和市场信任门禁；MCP 的 secret 只存引用，不存正文（`plugins/catalog.js` 的 `expandSecretValue`）（地图层草案）。
- 项目里的 `.anbot/mcp.json` 只在文件夹被信任后加载（#81）。

### 4. MCP 与开源能力来源的登记、门禁

- 用一个登记表，不建第二个市场：扩展现有插件登记（`parsePluginRegistry`）到 `kind: 'skill'`，并加字段 `license`、`sourceUrl`、`sourceCommit`、`requires`、`icon`；schema 升版，旧条目原样可读。
- 门禁按 ADR-013：版本 / commit、来源路径、许可审查、依赖审查、集成方式、测试证据、迁移与回滚、`NOTICE`、登记。缺少任何一项不入库。
- 信任级：官方登记 `verified: true` 只由官方源给出；第三方源显示「社区」并给警告；用户自己的 `file://` 或本地包标「本地」。
- 安装 spec 必须钉版本；MCP 配置必须过 `validateMcpConfig`，禁止内联密钥；工具名漂移（`toolPrefixes`）与 DSH 版本一起重验。
- 开源能力来源按「只学设计 / 提取模块 / 直接依赖」三档登记；GPL / AGPL 只学设计，不进产品（地图层许可表）。

### 5. 漏触发的闭环

- **三态台账**：每轮写一行到 `<Anbot 数据目录>/ledger/skills-<YYYY-MM-DD>.jsonl`，字段 `at`、`botId`、`sessionId`、`turn`、`offered`（当轮目录与短名单里给了哪些名字）、`loaded`（实际 `skill` 调用名）、`outcome`（`pass` / `fail` / `unjudged`）、`needed`（`yes` / `no` / `unknown`）、`basis`（`judge` / `user` / `rule`）。只追加，参数和正文不入账。
- **本该用标签**：任务结束后由 judge 或用户标 `needed`；标 `yes` 才进入触发召回的分母。没有标签的轮次只进使用率，不进召回。
- **抽样对照**：每周从「`needed=yes` 且 `loaded` 为空」里抽一小批，重跑一次强制加载、一次不加载，比较通过率与返工率；有正差就是漏触发，无差就是不需要。成本有上限，先小样本。借 `promptfoo`（MIT）的 `skill-used` / `tool-used` 轨迹断言与 `Inspect`（MIT）的评测结构；采纳前按 ADR-013 登记 registry 与 `NOTICE`。当前仓库的 `ds-bot/dev/eval/judge.mjs` 可以做成对比较。
- **触发召回**：`needed=yes` 里 `loaded` 非空的比例，按技能和类别各算一份；和熟练度分开显示，不混成一个分数。
- **描述迭代**：每个技能用 20 条查询（8–10 正例、8–10 近邻负例）测 precision / recall，改 `description` 与 `purpose` 后重测；方法借调研里的 skill-creator，不复制它的文字。
- **连续漏的类别升为强制预载**：同一类别连续 3 次 `needed=yes` 且未加载，默认把该类别加入该 Bot 的 `mustPreload`，会话开始就加载正文；连续 5 次加载后通过验收再降回目录。阈值可调，记录在台账里。
- 目录预算：单条描述与总目录都设上限，超限告警而不是静默裁掉（调研：主流产品的目录预算会先丢描述、再丢条目）。

### 6. 熟练度的算法

- 样本只取 `needed=yes` 且 `loaded` 非空的轮次；`outcome=pass` 记 1，`fail` 记 0；`unjudged`、`dropped`、`needed=no` 都不进。
- 每个技能一个 `samples` 与 `successes`，用单侧 95% Wilson 下界作为熟练度，与进化设计 §3 同一口径；少于 5 个样本显示「未评」，不显示 F 或 0；5 是显示门槛，不是品级线。
- 返工、验收证据失败、用户纠正都算 `fail`；模型自述、没跑成的检查不算 pass。
- 熟练度不进 Bot 的品级（#87 是另一套证据）；它只回答「这个技能加载后表现如何」。触发召回、漏触发永远不扣熟练度。
- 每个数字能点回台账行；不能手改。

## 不做什么

- 不编技能名、称号或标签；名称库没有就等负责人。
- 不用表情符号当技能图标，不复制图标。
- 不在普通对话里自动创建或更新技能（working-rules）。
- 不把漏触发算进熟练度，不用使用率冒充召回。
- 不把技能正文塞进常驻提示；只给名字和一句描述，正文用 `skill` 加载。
- 不把 GPL / AGPL 代码或图标搬进产品。

## 已知限制

- 名称库不存在，首批显示名和称号无法定稿；界面只能显示技术名并标「名称待定」。
- 目录预算由 DSH 的目录提供，Anbot 只能在描述和短名单上做预算；总目录的裁剪规则要随 DSH 升级重验。
- `needed` 标签依赖 judge 或人，噪声存在；抽样对照成本高，只能小批量。
- 熟练度的样本会很少；5 个样本的默认门槛可能长期显示「未评」。
- 技能图标的校验脚本和资产清单还没有；先有规格，后批量生产。
- 市场登记表加字段会改变 schema；旧条目要能原样读，升级要有迁移测试。
- 上下文里中文短词的召回弱于英文，描述迭代的两组查询要按语言分开做。

## 待定

要负责人拍板的，每条给一个建议默认；标了「实现选择」的负责人可不拍：

1. 名称库的具体名字与命名风格（来源和不可改名已由 #79 定）：等负责人（推荐，本文不编）。默认：名称库先行，技能显示名后补。
2. 图标格式（实现选择）：SVG 为主 + PNG 兜底（推荐），还是只收 PNG。默认：SVG + PNG。
3. 登记表（实现选择）：扩展现有插件登记（推荐），还是新建技能登记表。默认：扩展，schema 升版。
4. 强制预载阈值（实现选择）：连续 3 次漏触发（推荐），还是 5 次。默认：3 次。
5. 熟练度门槛（实现选择）：5 个样本（推荐），还是 10 个。默认：5 个。
6. `needed` 标签谁给（实现选择）：judge 为主、用户抽检（推荐），还是只由用户标。默认：judge + 用户抽检。
7. 抽样对照的频率（实现选择）：每周一次、小批量（推荐），还是每月。默认：每周，成本封顶。

## 变更

- 2026-12-05：初版（#88）。总指挥按最佳实践起草，待负责人确认。
- 2026-12-07：技能台账落地（#84）：轮次文件、三态、熟练度、漏触发和页面。§5 的 `needed`/`basis` 现在只有 `rule`（`expect_skills`），judge 和用户标注没有写入者；§6 的熟练度门槛取「待定」第 5 项的默认 5 个样本。
