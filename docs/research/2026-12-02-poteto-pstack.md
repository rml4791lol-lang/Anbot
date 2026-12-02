# 土豆姐（Lauren Tan, @poteto）与 pstack 方法论（2026-12-02 调研）

- 调研执行：ZCode 调研子代理，2026-12-02；主会话存档并去掉本机路径，未逐条复核，可信度见文内标注

- 调研日期：2026-12-02（访问日期均为当天）
- 来源：GitHub、X、Grok 官方页、中文二手转述（researcher 子代理）
- 可信度：标注在每条后

## 结论

**已找到。** 土豆姐是 **Lauren Tan（@poteto）**，xAI **Grok Bot** 团队成员；其方法论为 **pstack**（入口 `/poteto-mode`）。「生产级」不是她的原话，中文媒体也无此措辞。

## 关于 土豆姐 与方法论

- **身份**：GitHub bio「Software Engineer @xai-org & @react compiler core team」；中文稿称「土豆姐」、Grok Bot 工程师，部分称 engineering lead。https://github.com/poteto ；https://finance.sina.cn/tech/2026-11-27/detail-inkacksq7900228.d.html —— 已核实（身份）；昵称源自 poteto≈potato 属推测。
- **产品语境**：Grok Bot 官方定义「AI teammates that get work done」，Premium（$30/月）起含；Grok Build 为「Describe it. Grok builds it.」。她 2026-11-14 发 AIE 演讲「how the grok @bot team ships so quickly without compromise on quality」；12-01 称 @build 团队约 30 人在单一多人项目中重写。https://grok.com/product/grok ；https://x.com/poteto/status/2121673563489140863 ；https://x.com/poteto/status/2127626859857002670 —— 已核实。
- **方法名**：pstack，Cursor / Claude Code 插件，MIT；官方口径 24 条原则、22 个 playbook、35 个 skills，中文稿写 58 skills / 23 playbooks（版本差异）。https://github.com/cursor/plugins/tree/main/pstack —— 已核实。
- **核心约束**：先给目标、验收标准、证据而非步骤，先让 agent 复述；一次只问一个问题挖隐性规则；对真实产物验证，「not a proxy, self-report, or 'it compiles.'」；小步可验证；独立复核，每次改动重新检查；纠错按「架构 > 类型 > lint > CI > 测试 > 文档」固化，同一错误两次才加规则；窄 PR；仅不可逆动作需人批。https://github.com/backnotprop/pstack —— 已核实（官方 README 镜像原文）。
- **中文转述的交付规则**：交活附证据（截图、链接、前后对比），每步可叫停；「5 个窄 PR 胜过 1 个胖 PR」；「别把流程当目标」。https://lingzhanskill.com/articles/github/hyafkya9th ；https://www.woshipm.com/ai/6490740.html —— 中文二手，中等置信。
- **流程**：`/setup-pstack` → `/correct` → `/automate-me` → `/poteto-mode` → `/loop` → `/show-me-your-work`；Grok Bot 侧为「单 bot → 技能 → 专家团队 → routine → 闭环 → 改环境」。
- **「生产级」含义**：她只说「throughput without quality is not a goal i aspire to」，落到可复算、有证据、可审计、非自审；属需求方措辞的映射，非原文。
- **平台**：X、GitHub 有公开活动；未找到 B 站、小红书、微信公众号、知识星球官方账号。
- **公开仓库**：`cursor/plugins/pstack`（MIT）；`poteto/verification-skill-example`（未见 license）；`poteto/noodle`（MIT）。

## 相关开源项目

| 名称 | 做什么 | license | URL |
|---|---|---|---|
| pstack | 技能 + 原则 + playbook 的 agent 工程工作流 | MIT | https://github.com/cursor/plugins/tree/main/pstack |
| OpenSpec | 先写变更规格再编码 | MIT | https://github.com/Fission-AI/OpenSpec |
| spec-kit | 规格驱动开发工具包，含 constitution | MIT | https://github.com/github/spec-kit |
| BMAD-METHOD | 敏捷多 agent 开发框架 | MIT | https://github.com/bmad-code-org/BMAD-METHOD |
| Agent OS | 注入代码库标准、改进 spec | MIT | https://github.com/buildermethods/agent-os |
| Superpowers | agent 技能框架与开发方法论 | MIT | https://github.com/obra/superpowers |
| Kiro | 规格驱动 IDE（requirements/design/tasks） | 专有商业产品 | https://kiro.dev/docs/specs/ |
| promptfoo | prompt/agent 评测、红队、进 CI | MIT | https://github.com/promptfoo/promptfoo |
| Inspect | LLM 评测框架 | MIT | https://github.com/UKGovernmentBEIS/inspect_ai |
| BAML | 类型化输出与输出契约 | Apache-2.0 | https://github.com/BoundaryML/baml |

## 没查清

- 她原始 Grok Bot 指南原文链接与发布日期未定位，仅有中文转述和本人 X 帖。
- 「Grok Build 桌面版」未证实；官方页只写「描述即构建」，未见桌面客户端说明。
- 未找到名为 `grokbot` 的独立开源项目；Grokbot 应指 Grok Bot 产品。
- pstack 首个发布日期未确认（可见最早提交 2026-10-19）；58 与 35 个 skills 口径差异未核清。
- 「土豆姐」昵称首次出现来源未找到。

## 主会话补充

- 许可：pstack 是 MIT，Anbot（Apache-2.0）可以复用其原则与 playbook，按 AGENTS.md 硬规则 3 注明出处并写进 `NOTICE`。
- 与 Anbot 现有规矩的一致处：「子代理的结果是自述」「独立复核」「窄 PR」「只有不可逆动作才找人批」「先定验收再动手」都已在本仓库的开发流程 skill 与 ADR-010（一条审批策略、追加式治理记录）里；pstack 多出来的是：让 agent 先复述目标、一次只问一个问题挖隐性规则、纠错按「架构 > 类型 > lint > CI > 测试 > 文档」固化、同一错误两次才加规则、`/show-me-your-work` 这类交付证据的仪式。
