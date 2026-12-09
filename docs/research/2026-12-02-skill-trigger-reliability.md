# 技能漏触发：成因、检测与修复（2026-12-02 调研）

- 调研执行：ZCode 调研子代理，2026-12-02；主会话存档并去掉本机路径，未逐条复核，可信度见文内标注

- 调研日期：2026-12-02
- 来源：各产品官方文档、Anthropic skill-creator、Claude Code issue、论文、DSH 源码（researcher 子代理，88 次工具调用）
- 置信度：产品机制高（均读原文）；漏触发成因中高；量化比例低

## 结论摘要

- 主流产品都只预载技能名与描述，隐式激活由模型按描述判断；`/name`、`$skill`、`@id` 是确定性旁路。
- 厂商文档已承认「欠触发」（undertrigger）与目录预算裁剪：技能多时先删描述、再删条目，触发词被挤掉。
- 单看使用率无法区分「不需要」与「没触发」；需要任务级 needed 标签，或强制加载的反事实对照。
- 熟练度应条件于「实际加载」，触发召回单独计；混算会把触发失败误判成技能差。
- Anbot 已有 5 条技能短名单与每轮 `skill` 调用台账，缺的是 offered 层、needed 标签、反事实对照。

## 技能激活机制

| 产品 | 模型预先看到 | 谁决定激活 | 文档写明的失效模式 | 来源 |
|---|---|---|---|---|
| Claude Code | 名称 + 描述（+ `when_to_use`），合并截断 1,536 字符；正文按需加载 | 模型按描述隐式；`/skill-name` 显式 | 列表预算为上下文 1%，溢出时按「调用最少」先丢描述；YAML 坏 → 空元数据无法匹配；列表可能迟到或整场缺失 | [1][20] |
| Codex | 名称 + 描述 + 文件路径；列表预算 2% 上下文或 8,000 字符，上限 10,000 tokens | 模型隐式；`$skill` 或 `/skills` 显式；`allow_implicit_invocation:false` 可关 | 技能多时先缩短描述，再整条省略并告警；重名不合并、都出现在选择器 | [5] |
| Cursor Rules | Always 全量；Auto 按 glob；Agent Requested 按描述；Manual `@`；正文置于上下文开头 | 规则类型决定：机械 / 模型 / 用户 | 缺 `description`、glob 不匹配、`.md` 被忽略；引用文件不内联 | [6] |
| OpenCode | 每步列 id、名称、描述 | 模型调 `skill` 工具；`@skill-id` 显式 | 无描述不展示；V2 不限制描述长度；同名后注册者覆盖 | [7] |
| Gemini CLI | 启动时全部名称 + 描述注入 system prompt | 模型调 `activate_skill`，用户确认 | 全量注入；需 `/skills disable` 管理；该页称免费 / Google One 用户已于 2026-06-18 转 Antigravity CLI | [8] |
| DSH | 首步 user 消息 catalog，仅名称 + 描述，单条 500 字符截断，按名排序 | 模型调 `skill`；`/name` 由 host 直接注入全文 | 无总预算、无 shortlist / 选择步骤；`whenToUse` 不渲染；发现不完整或 DS-Bot mask 失败会禁用 loader（大目录无告警属推断） | [9][10][11] |

## 「漏触发」证据与成因

- Anthropic 自己的 skill-creator 写道：Claude「has a tendency to undertrigger skills」，建议把描述写得「pushy」，并用 20 条 should / should-not 查询优化触发。[3]
- Claude Code #90071：技能全程在 available-skills 提醒里，描述与任务几乎逐字匹配，模型仍手写轮询脚本；报告明确称这是 selection failure，不是 discoverability。[20]
- #100813：`/skills` 显示已加载，主 agent 却收不到列表或迟到，模型回退到通用工具；#9716、#85207 是同类「目录未到达」。[20]
- 目录膨胀有机制性代价：Claude Code 按「最少调用」丢描述，Codex 先缩描述再省略条目——被挤掉的正是触发词。[1][5]
- 检索层面同样未解决：SkillRet 16,129 个技能，NDCG@10 仍有大幅提升空间；ToolRet 43k 工具、7.6k 任务，强 IR 模型也表现差，且低召回拉低下游通过率。[16][15]
- MetaTool 专测「是否用工具、用哪个」，摘要称多数模型仍难以有效选择；BFCL 把 `irrelevance`、`live_relevance` 单列为类别。[14][13]

## 检测与修复

| 做法 | 怎么做 | 能区分「不需要」和「没触发」吗 | 成本 | 来源 |
|---|---|---|---|---|
| 注入断言 | 比对会话中 catalog 的条目 / hash 与应可见技能集 | 能，先分出「未提供」 | 低 | [9][20] |
| 三态任务标签 | 标 needed+loaded / needed+miss / not-needed | 能 | 中（人工或 judge） | [3] |
| 强制加载 A/B | 抽样未触发任务，强制加载与不加载各跑，比较通过率 / 纠正率 | 能：有 Δ = 漏触发；无 Δ = 不需要 | 中高 | [2] |
| 描述优化 | 20 条查询（8–10 正、8–10 近邻负），算 precision / recall 并迭代 | 只覆盖触发侧 | 中 | [3] |
| 轨迹断言 | promptfoo `skill-used` / `trajectory:tool-used` / `not-`；LangSmith `strict` / `subset`；Claude `tool_used: Skill` + 无插件基线 | 有期望标签时能 | 低 | [17][18][2] |
| 生产遥测 | OTel `skill.name`、`tool_result`；`/skill-doctor` 未调用清单；DS-Bot ledger 按轮记技能名 | 单独不能，只给使用率 | 低 | [19][12] |
| 事后审计 | LLM judge 或人审三态；LangSmith LLM-as-judge | 能，但有噪声 | 高 | [18] |

## 给 Anbot 的三个候选方案

| 方案 | 机制 | 熟练度计量（不惩罚漏触发） | 修触发 | 5 优点 | 5 缺点 |
|---|---|---|---|---|---|
| A. 三态台账 + 反事实 | 每轮记 offered / loaded / outcome；对未触发样本抽样强制加载对照 | 只用「needed 且 loaded」的轮次算通过率或 with / without Δ；未触发单列 trigger recall | 用 20 条标注集重写 description / purpose；连续 miss 的类别升为强制预载 | ①直接回答「需不需要」②复用现有 ledger ③不改 DSH ④标签可积累 ⑤每技能可行动 | ①对照实验贵 ②judge 噪声 ③长尾样本少 ④强制加载改变行为 ⑤需人工治理标签 |
| B. 分层短名单 + 路由器 | 保留 5 条精选；每轮用关键词 / embedding 从全库召回 top-k 追加为候选，记录 top-k 与最终加载 | 条件于加载；router 另算 recall@k，不混入技能分 | 调 router、扩 k、精确名 / 别名强制包含；miss 归因到 router 或 model | ①目录更小 ②分层归因 ③可扩展 ④可测 recall@k ⑤省 token | ①router 漏则彻底不可见 ②需 DSH 每步换 catalog ③延迟 / 成本 ④5 条已小、收益有限 ⑤embedding 漂移 |
| C. 预检硬门 + 审计 | pre-step 注入「先列出适用技能或写 none」；关键类别命中即强制 load；事后 judge 三态 | 仅 loaded+needed 计；审计标签只进 trigger recall | 改描述；must-hold 规则移入 hook / pre-step；重复 miss 升级硬门 | ①漏触发可见 ②产出标签 ③模型无关 ④可硬保关键流程 ⑤实现简单 | ①每轮 token ②清单可敷衍 ③judge 贵 ④误报「需要」⑤「none」不可信 |

## 推荐

以 A 为主，B 只做 offered 分层（不替换 catalog），C 做抽样审计。理由：Anbot 已有 5 条短名单和按轮 `skill` 台账，缺的正是 needed 标签与反事实；Claude #90071 证明描述几乎逐字匹配仍可不调用，单改描述不够。熟练度只算「加载后」的结果，触发召回独立；描述用 skill-creator 式 20 条标注优化，目录用 Codex / Claude 式预算告警防膨胀。

## 没查清的点

- Braintrust 是否有原生 tool-called 断言未核实；LangSmith 只核实 trajectory match，未核实 tool-selection evaluator。
- Cursor 文档 308 重定向到 `docs.grok.com`（Grok Build），品牌归属与 Cursor 原页差异无法确认。
- 「描述完美匹配仍未调用」只有 #90071 个案，无公开比例。
- DSH 公开 npm 文档与本地 0.2.2-rc.1 是否一致未核对；大目录总预算 / 告警无文档。
- 「不需要」的真值仍依赖人工或对照，无法纯日志推断。

## 参考来源

访问日期均为 2026-12-02。

1. Claude Code Skills — https://code.claude.com/docs/en/skills
2. Claude Code plugin evals — https://code.claude.com/docs/en/plugin-evals
3. skill-creator SKILL.md — https://raw.githubusercontent.com/anthropics/skills/main/skills/skill-creator/SKILL.md
4. Anthropic Agent Skills — https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills
5. Codex Build skills — https://learn.chatgpt.com/docs/build-skills（由 developers.openai.com/codex/skills 重定向）
6. Cursor Rules — https://docs.grok.com/build/agents-window/rules（由 cursor.com/docs/context/rules 308）
7. OpenCode Skills — https://opencode.ai/docs/skills/
8. Gemini CLI Agent Skills — https://geminicli.com/docs/cli/skills
9. DSH 技能子系统 — `DSH 仓库的 docs/subsystems/skills.md`
10. DSH `dsh-tool-skill` — `DSH 仓库的 packages/skill/tool-skill/src/index.ts`
11. DS-Bot 短名单 — `ds-bot/src/features/skills/host/skill-shortlist.js`（Anbot 仓库）
12. DS-Bot 技能运维与度量 — `docs/design/bot-operations.md`（Anbot 仓库）
13. BFCL 类别 — https://raw.githubusercontent.com/ShishirPatil/gorilla/main/berkeley-function-call-leaderboard/TEST_CATEGORIES.md
14. MetaTool — https://arxiv.org/abs/2310.03128
15. ToolRet — https://aclanthology.org/2025.findings-acl.1258/
16. SkillRet — https://arxiv.org/abs/2605.05726
17. promptfoo assertions — https://www.promptfoo.dev/docs/configuration/expected-outputs/
18. LangSmith trajectory evals — https://docs.langchain.com/langsmith/trajectory-evals
19. Claude Code monitoring — https://code.claude.com/docs/en/monitoring-usage
20. Claude Code issues #90071、#100813、#9716、#85207、#87915 — https://github.com/anthropics/claude-code/issues/90071 ；https://github.com/anthropics/claude-code/issues/100813
