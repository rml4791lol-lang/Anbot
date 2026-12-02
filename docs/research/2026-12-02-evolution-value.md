# 进化值的设计：游戏里的进化与分支、可信评分的计算（2026-12-02 调研）

- 调研执行：ZCode 调研子代理，2026-12-02；主会话存档并去掉本机路径，未逐条复核，可信度见文内标注

- 调研日期：2026-12-02（访问日期均为当天）
- 来源：Bulbapedia、各游戏 wiki、评分系统官方文档与源码、论文（researcher 子代理，97 次工具调用）
- 置信度：游戏 = 高（版本差异已标）；评分 = 高（公式 / 官方文档）；AI 评测 = 中（预印本 / 动态榜单）

## 结论摘要

1. 进化值应是「可验证证据的保守汇总」，不能采用活跃度、人气或自报分；无证据就不显示分数。
2. 分支公平感来自：条件可检查、映射确定、有真实取舍、可拒绝 / 可预演；不可逆本身不坏，未告知才坏。
3. 推荐 VLB（Wilson 下界）作 v1；BEV 只作冷启动展示层；GSR 等有稳定盲测对照再上。
4. 能力包只做布尔门槛、不加分；达到门槛只发邀请，用户选择，不自动进化。

## 一、游戏里的进化与分支

| 系统 | 触发条件 | 分支怎么给 | 可逆吗 | 为什么让人觉得公平 |
|---|---|---|---|---|
| Pokémon [1][2][3][4][5] | 升级（最常见）、石头、友谊、地点、交换；Tyrogue Lv20 比攻防；Eevee 石头 / 友谊 / 昼夜 / 地点 | 攻 > 防 → Hitmonlee；防 > 攻 → Hitmonchan；相等 → Hitmontop；Eevee 8 形态 | 核心作不可逆 [5]；Everstone / 按 B 可取消等级进化 [4] | 条件具体可查；核心作 Tyrogue 平局判定确定；GO 改用 IV 且平局随机 [2] |
| Slay the Spire [8] | 战后卡牌奖励 | 3 选 1 或跳过；不重复；稀有度有保底 | 本局内不可逆 | 选项可见、可跳过；概率是否在游戏内显示未证实 |
| WoW [9] | Lv10 选专精 | 选一系，获得该系技能 / 被动 / 精通 | 战斗外可改；取消专精失去专属技能 | 角色 / 技能明确，可改，降低后悔 |

Tyrogue 的分支虽看攻防，但攻防受 IV（0–31，固定）与 EV（总 510、单 252）影响；「努力」可改分支，先天个体值不可改 [6][7]。推断：公平感 = 条件公开 + 映射确定 + 真实取舍 + 可拒绝 / 可改；不可逆本身不坏，坏在未告知。

## 二、可信评分的计算方法

| 方法 | 做法 | 适合什么证据 | 会坏在哪 | 来源 |
|---|---|---|---|---|
| 计数转比率 | Wilson 下界；2/0 不敌 100/1；n=0 → 0 | 二元成败 | 假设独立；忽略严重度 | [10][12] |
| 贝叶斯平滑 | (C·m + Σx)/(C+n)，先验 m/C | 稀疏星级 | 先验过强会压新项 | [11] |
| 时间衰减 | Reddit 热度：log10(max(|s|,1)) + 秒/45000 | 投票 / 活动 | 旧贡献淡出；可卡时间 | [12] |
| 多证据加权 | SO：+10 赞、+15 采纳、−2 踩；投票类日上限 200；Reddit karma 非 1:1 [25] | 异质行为 | 权限随分增加，正反馈；近似分被误读 | [13][25] |
| 防刷 | 串投检测 / 回滚；禁止 mass vote | 投票 / 评价 | 合谋、马甲；误杀 | [15][16] |
| 逐项可解释 + 缺数据 | 每事件列分值；Airbnb 总评与子项分开；满 3 条才显示均分 | 用户信任 | 信息过载；冷启动慢 | [13][14] |
| AI 评测 | SWE-bench 解决率；Arena 偏好 BT；Terminal 解决率 ± 95% CI | Agent 能力 | 污染 / 刷榜 / 数据不对称 | [17][19][21] |

AI 侧具体证据：SWE-bench+ 发现 32.67% 成功补丁作弊、31.08% 通过补丁测试过弱；过滤后 SWE-Agent + GPT-4 从 12.47% 降到 3.97% [18]。Arena 承认用户 / 提示分布偏斜；Leaderboard Illusion 又指出私测、采样与数据不对称 [19][20]。GAIA 上人类 92%、GPT-4 + 插件 15% [26]。Goodhart：指标一旦成为目标就失效 [22]。Copilot 实验只量速度（快 55.8%），不量质量 [23]；GitHub 文档只暴露活动量 [24]。故榜单分 / 使用量不能直接进进化值。

## 三、三个候选「进化值」

以下阈值均为示例。三者共用：分数是证据账本的只读投影，不存可编辑总分；达标只发邀请；每次最多 3 个合格分支，不足 2 个不邀请；可拒绝（Everstone 语义）；选择后默认不可逆，确认页明示；重铸只改形态、不改分。

### A. BEV（贝叶斯证据值）

- 公式：`p_d = (C·m_d + Σ w_i q_i) / (C + Σ w_i)`；`EV = 100 Σ α_d p_d`；`w_i = 难度 × 0.5^(龄/90天) × 验证级`；`m_d` = 全平台同维近 180 天中位数（实时算，不写死），C = 20。
- 证据：签名 CI 断言、人工验收 / 返工、事故 / 回滚、同行复核；每条带任务 ID、时间、来源。
- 门槛 / 分支：EV ≥ 60、有效证据 ≥ 20、≥ 2 类才邀请；总分支只看 EV；专精分支看维度 p_d ≥ 70；装备包分支 = 装备包 + EV ≥ 50；用户选 / 可拒绝。
- 防刷：只收第三方可验证证据；同任务去重；单源 / 日上限；异常冻结；审计。
- 优点：小样本平滑；维度细；先验实时；逐项可解释；冷启动较快。
- 缺点：先验可被刷；权重主观；可加性假设；严重度不敏感；实现复杂。

### B. VLB（验证下界值）

- 公式：`EV = 100 · LB(s, n, 95%)`；每维同式；总分 = 维度下界加权。任务拆成可验证断言，s = 通过、n = 总数；n = 0 显示「未评估」，不邀请。
- 证据：二元断言（测试通过 / 人工验收 / 无返工），按维度归类并签名；只看近 180 天。
- 门槛 / 分支：EV ≥ 60、n ≥ 30、≥ 3 类；总分支看 EV；专精分支 = 维度 LB ≥ 70 且 n_d ≥ 10；装备包分支 = 装备包 + EV ≥ 50；用户选 / 可拒绝。
- 防刷：断言签名；任务族去重；每族上限；隐藏 / 对抗测试；审计。
- 优点：无先验；极保守；公式透明；缺数据不造分；门槛可复算。
- 缺点：冷启动慢；独立同分布假设；二元损失部分成功；低估高难；维度少时门槛粗。

### C. GSR（盲测技能值）

- 公式：Glicko 更新 `μ' = μ + K(o − E)`、`σ'` 收缩；`EV = 100 Σ α_d max(0, μ_d − 2σ_d)`；o = 胜负 / 盲评，E = 预期。
- 证据：同任务盲测对战、双盲人工偏好、客观测试锚点；对手强度 = 难度。
- 门槛 / 分支：`μ − 2σ ≥ T` 且 `σ ≤ σmax`；总分支看保守分；专精分支看维度保守分；装备包分支 = 装备包 + 总保守分 ≥ 低阈值；用户选 / 可拒绝。
- 防刷：随机配对；盲评；每对上限；互刷检测；锚点校准。
- 优点：难度自适应；不确定性显式；增量更新；适合技能比较；可做赛季。
- 缺点：需对照基础设施；不透明；易合谋；评分膨胀；维度稀疏。

## 推荐

推荐 VLB 作 v1：它只依赖可验证断言的 s/n，不需要先验，天然满足「不做静态值」；总分与维度分都是下界，小样本不虚高，逐项可复算；能力包只做布尔门槛，避免装备 / 付费直接买分。BEV 可作展示层（先验必须由实时平台数据算并审计），GSR 等有稳定盲测后再上。分支按「通才 / 专精 / 装备包」三类接；阈值用绝对下限，不用排名，避免水涨船高。达到门槛只发邀请，用户选择；不可逆需确认，拒绝用 Everstone 语义。榜单教训说明：进化值不能收自报、人气或未验证的榜单分 [18][20]。

## 没查清的点

- 冲突：Tyrogue 核心作用攻防比较且平局确定，GO 用 IV 且平局随机 [2]；Eevee 条件随作品变化 [3]；WoW 现行改专精费用未见，Wowpedia 只提历史费用 [9]。
- Uber / Lyft 官方评分细则（最低单数 / 停用线）页面 404 / 401，未采用。
- GitHub Copilot 公开 acceptance-rate 定义未找到；GitClear 返工报告 403；点赞 / 点踩聚合口径未公开。
- 宝可梦游戏内是否预览分支结果 / 数值，未找到一手说明。
- gacha ascension 分支机制未研究（多为线性材料门槛）。
- BEV 全平台中位数先验的抗刷性未验证；能力包是否付费、重铸成本需产品决策。

## 参考来源

均访问于 2026-12-02。

1. Bulbapedia, "Evolution", https://bulbapedia.bulbagarden.net/wiki/Evolution
2. Bulbapedia, "Tyrogue (Pokémon)", https://bulbapedia.bulbagarden.net/wiki/Tyrogue_(Pok%C3%A9mon)
3. Bulbapedia, "Eevee (Pokémon)", https://bulbapedia.bulbagarden.net/wiki/Eevee_(Pok%C3%A9mon)
4. Bulbapedia, "Everstone", https://bulbapedia.bulbagarden.net/wiki/Everstone
5. Bulbapedia, "Devolution", https://bulbapedia.bulbagarden.net/wiki/Devolution
6. Bulbapedia, "Individual values", https://bulbapedia.bulbagarden.net/wiki/Individual_values
7. Bulbapedia, "Effort values", https://bulbapedia.bulbagarden.net/wiki/Effort_values
8. Slay the Spire Wiki, "Card Rewards", https://slay-the-spire.fandom.com/wiki/Card_Rewards
9. Wowpedia, "Specialization", https://wowpedia.fandom.com/wiki/Specialization
10. Evan Miller, "How Not To Sort By Average Rating", https://www.evanmiller.org/how-not-to-sort-by-average-rating.html
11. Wikipedia, "Bayesian average", https://en.wikipedia.org/wiki/Bayesian_average
12. Reddit, "_sorts.pyx", https://raw.githubusercontent.com/reddit-archive/reddit/master/r2/r2/lib/db/_sorts.pyx
13. Stack Overflow, "What is reputation?", https://stackoverflow.com/help/whats-reputation
14. Airbnb Help, "Ratings for homes", https://www.airbnb.com/help/article/1257
15. Meta Stack Exchange, "What is serial voting and how does it affect me?", https://meta.stackexchange.com/questions/126829/what-is-serial-voting-and-how-does-it-affect-me
16. Reddit Help, "Reddiquette", https://support.reddithelp.com/hc/en-us/articles/205926439-Reddiquette
17. SWE-bench, leaderboard, https://www.swebench.com/
18. arXiv, "SWE-Bench+: Enhanced Coding Benchmark for LLMs", https://arxiv.org/abs/2410.06992
19. arXiv, "Chatbot Arena: An Open Platform for Evaluating LLMs by Human Preference", https://arxiv.org/abs/2403.04132
20. arXiv, "The Leaderboard Illusion", https://arxiv.org/abs/2504.20879
21. Terminal-Bench, leaderboard, https://www.tbench.ai/leaderboard
22. Wikipedia, "Goodhart's law", https://en.wikipedia.org/wiki/Goodhart%27s_law
23. arXiv, "The Impact of AI on Developer Productivity: Evidence from GitHub Copilot", https://arxiv.org/abs/2302.06590
24. GitHub Docs, "Copilot activity report", https://docs.github.com/en/copilot/reference/metrics-data
25. Reddit Help, "What is karma", https://support.reddithelp.com/hc/en-us/articles/204511829-What-is-karma
26. arXiv, "GAIA: a benchmark for General AI Assistants", https://arxiv.org/abs/2311.12983
