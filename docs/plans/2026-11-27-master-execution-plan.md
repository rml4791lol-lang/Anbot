# 产品线总规划与工程执行顺序

- 日期：2026-11-27
- 状态：执行草案；确认后作为 Anbot / AnPPT / Relay API / 专业 Bot 的统一施工基线
- 范围：Anbot 发布与更新、应用内支付、AnPPT 收款边界、Relay API 套餐与额度、专业 Bot 设计与预设
- 关联：`docs/product-lines.md`、`docs/vision.md`、`docs/plans/2026-10-10-bot-runtime.md`、`docs/plans/2026-11-14-bot-depth-and-prompts.md`、`docs/plans/2026-11-14-prompt-eval.md`、`docs/plans/2026-11-09-memory-layers.md`、`docs/plans/2026-11-15-task-completion.md`

## 0. 一句话结论

先把 `0.0.3` 的桌面安装、文档真相和支付 WIP 封口；再把支付从“代码已写”推进到“真实 staging 验收”；支付没过 Gate 之前不发布 `0.0.4`，不把 AnPPT 的星星积分链路硬接进 New API。专业 Bot 按 `BotSpec → CapabilityPack → Preset → EvalSet` 落地，不预置分工 Bot，不 fork harness。

## 1. 现状盘点

| 工作流 | 当前状态 | 已有的证据 | 还缺什么 |
|---|---|---|---|
| Anbot Android 更新 | 已闭环 | `v0.0.3` 12 个资产；APK SHA-256 `34f41bc4…dd66`；HK 镜像 `https://relay.an520.fun/downloads/Anbot-0.0.3-android.apk`；Release 说明含 Mirror 表 | 手机安装后的版本/图标截图未回传；仅作可选复核 |
| Anbot 桌面 `0.0.3` | 已替换本机 | `/Applications/Anbot.app` 为 `0.0.3` 热修包，app.asar `dc007d55…34d01`；旧 `0.0.2` 备份在 `Atlas/anbot-backup-0.0.2.app` | 公开 `v0.0.3` 资产仍未包含更新回退修复 |
| Anbot 发布记录 | 部分同步 | `docs/product-lines.md` 已写 `0.0.3` | 仍保留 `v0.0.1` / `v0.0.2` 旧记录和“公开包默认旧中继”旧阻塞；“下一里程碑”仍写旧内容 |
| 支付代码 | 已部署，未提交 | `DS-Bot-anbot-pay` 分支 `feat/anbot-pay`，HEAD `5b07c717`；支付切片 52/52、全量 5316 tests 通过；代理 `/opt/anbot-pay` 已重启，Caddy `/anbot-pay/*` 与 `/api/pricing` 已生效 | 本地约 30 个未提交文件；真实回调、到账、退款/对账未验收 |
| 支付契约 | 已裁决：生产走直连微信 v3 | `anbot-pay-api.md` 的 `wechat_native`；`/opt/anbot-pay` 已配置 `PAY_PROVIDER=wechat_native`，真实 Native 下单返回二维码 | `anbot-pay-contract.md` 仍保留 Epay 旧口径，需收口为历史可选方案 |
| 支付验收 | 部分通过，关键项未验证 | 公网登录、注册、`/v1/me`、`/v1/plans`、`/v1/models`、单模型对话、二维码下单、取消订单均已验证；mock 回调/查单/重复支付/跨单/额度不足/日志脱敏单测通过 | 真实扣款→回调验签→grant→60 秒内 `paid` 未验；Android `page` 收银台仍提示回桌面完成；退款/对账未做 |
| AnPPT | 独立产品，边界已查清 | `ppt.an520.xin` 的 `/recharge` 走 Cookie + CSRF；下单 `POST /api/recharge/orders`；返回 `codeUrl`；到账是 AnPPT 星星，不写 New API | 真实支付回调路径未确认；与 New API 额度没有桥接；不能直接当 Anbot 收款口 |
| Relay API | 单模型已收敛，套餐/支付已接通 | `relay.an520.fun`，New API `v1.0.0-rc.49`；`/v1/models` 与 `/api/pricing` 均只返回 `deepseek-v4.1-flash`；token 限模型、备用通道 11 映射回退；3 个 3M 套餐已创建；登录、注册、`/v1/me`、套餐、二维码下单、模型调用已验证 | 真实小额支付与到账未验；管理员 token 仍在 `/tmp`；Epay 旧契约需收口 |
| Anbot 账户 UI | 已实现，待提交 | 桌面 `anbot-pay-page.js` 重写：用户版/开发者版、登录/注册、额度/余额、套餐、二维码、开发者隐藏商业信息；移动端 `Pay.tsx` 同步视图切换、注册、额度卡与隐藏开关 | 实机视觉复核未做；约 30 个文件未提交 |
| 专业 Bot / 预设 | 方法论已成形，未落地 | 已有 `standard` 预设、能力包“只做加法”的既定设计；已有八段提示词、评测、记忆、任务完成设计 | 没有 `BotSpec` 数据对象、`CapabilityPack` 清单、岗位 `Preset`、`EvalSet` 与对应 UI/加载器；T7'/T1'/T9/T10/T2'/T4'/T11 工单未全部执行 |

## 2. 目标与非目标

### 目标

1. `0.0.3` 三端可验证：桌面实际安装、Android 可更新、Mac/Windows 资产可下载且哈希一致。
2. 支付有一条真实可验收链路：下单 → 支付 → 回调/查单 → 入账 → 订单状态 → 对账，不靠 mock 冒充完成。
3. Relay API 具备可售套餐：账号登录、套餐展示、支付、额度到账、自动建 Key、单模型调用可用。
4. Relay 对外只提供一个模型：`deepseek-v4.1-flash`（DeepSeek Flash 4.1）；`deepseek-v4.1-flash-eco` 只作为内部回退，不进入公开模型目录。
5. AnPPT 保持独立收款；只有明确需要跨产品权益时，才增加“购买 → 兑换码/额度桥”，不混入主支付链路。
6. 专业 Bot 有可复制的岗位契约、能力包、预设和评测，不靠堆 prompt。
7. 每条产品线独立版本、独立验收、独立发布；临时分支只作为实现手段。

### 不做

- 不做 iOS `.ipa`、Linux 包、云端 Bot 托管、第二套 Agent Runtime、第二套任务系统、第二套记忆库。
- 不把支付 WIP、临时脚本或其他产品线改动混入 Anbot 发布提交。
- 不把商户密钥、`nap_`、`sk-`、管理员 token 放进客户端、git 或日志。
- 不预置“写手 / 程序员 / 研究员”等分工 Bot；预设按需安装或克隆，harness 仍只有 `standard`。
- 不用轮数、token 数、Bot 数量当专业能力的主指标。

## 3. 工程规则

1. **一条产品线一个负责人、一个 worktree、一个发布节奏。** 同一 worktree 不并行写；跨线依赖单独记录。
2. **分支从最新 `dev` 开，PR 回 `dev`。** 分支名只使用 `fix/<issue>-<name>`、`feat/<issue>-<name>`、`docs/<name>`、`chore/<name>`；不使用 `dev/` 前缀。Anbot 自己的发布仓按它的 `main` 发布线走。
3. **只 merge，不 rebase、不 force-push。** 需要同步时用 `scripts/merge-dev.sh`；`client.js` 冲突取 dev 后重建。
4. **每个 PR 一个主题。** 大功能拆成“契约/核心 → 客户端接线 → 验收/文档”多个 PR，不做一个超大混合 PR。
5. **Gate 不过不进入下一阶段。** 代码 Gate：`npm test`、`build --check`、`npm run lint`；涉及 host/index 再加 smoke；支付加支付切片与 staging 验收；发布加资产/哈希/更新检查。
6. **完成必须有证据。** 文件路径、命令输出、哈希、截图、订单号、HTTP 状态；无法验证就写“未验证 + 缺什么”，不写“应该没问题”。
7. **改动前先读设计。** 行为变更看 `docs/plans/` 对应文档；接口变更看 `docs/design/ui-standard.md`；已定设计要改，先和维护者确认。
8. **每个阶段留回滚方式。** 代码回滚到上一个 merge commit；发布回滚到上一版资产；支付关闭功能开关并保留订单数据；Bot 预设回滚到上一版本。

## 4. 分阶段执行

### P0：现状封口与文档纠偏（0.5–1 天）

产物：更新后的 `docs/product-lines.md`、本规划、决策记录。

任务：

- P0-1 盘点四条线：Anbot 发布、支付 worktree、AnPPT 收款、Relay API；把“已完成 / 已实现未验收 / 阻塞 / 未开始”写清楚。
- P0-2 给 worktree 打标签：`release`（Anbot link）、`payment`（Anbot pay）、`platform`（DS-Bot 主仓）、`bot`（专业 Bot），禁止混用。
- P0-3 修正 `docs/product-lines.md`：
  - 把 `0.0.3` 的 12 个资产、Android 镜像、Release workflow `45919532556`、APK 哈希写进发布记录；
  - 删除/归档 `v0.0.1`、`v0.0.2` 的重复段落，只保留历史摘要；
  - 把“公开包仍默认旧中继”改为“`0.0.3` 公开资产已使用 `wss://relay.an520.fun/v1/link`”；
  - 把桌面“已打包未安装”、支付“已实现未提交”、Relay“未联调”写成当前阻塞，不写成下一步愿景。
- P0-4 写决策记录：支付 provider、AnPPT 边界、预设范围、发布顺序。

Gate：文档中的版本、资产、哈希、路径与仓库/Release 实际一致；没有未记录的阻塞。

### P1：Anbot `0.0.3` 收口（0.5 天）

任务：

- P1-1 用 `0.0.3` 桌面包替换 `/Applications/Anbot.app`；先备份 `0.0.2`，安装后核对 `CFBundleShortVersionString` 与 `app.asar` 哈希，启动、聊天、更新检查各一次。
- P1-2 手机端用镜像完成一次 `0.0.1 → 0.0.3` 更新；记录安装后版本、图标、通知栏图标；如果用户已确认可用，此步只做证据归档。
- P1-3 匿名验证 Mac arm64、Mac x64、Windows 安装包可下载且 `SHA256SUMS.txt` 一致；国内网络不可达的资产补进 `relay.an520.fun/downloads`，并在 Release 说明加 Mirror。
- P1-4 更新 Release 说明与产品线文档，确认 `latest` 指向 `v0.0.3`。

Gate：三端版本均为 `0.0.3`；桌面实际安装；Android 更新成功；至少 Mac/Windows 哈希一致。未过则不发 `0.0.4`。

### P2：支付代码冻结与合并（2–4 天）

任务：

- P2-1 在 `DS-Bot-anbot-pay` 把 30 个文件拆成可审的提交：
  1. `pay/` 代理核心、配置、订单、回调、入账；
  2. host 侧 `anbot-account.js` 与 `channel.js` 端点；
  3. 桌面支付页与 Android `Pay.tsx`；
  4. i18n、测试、compose、文档。
- P2-2 先裁决 **D-PAY-01**：生产走 Epay 还是直连微信 v3。
  - 若走 Epay：以 `anbot-pay-contract.md` 为准，默认 `PAY_PROVIDER=epay`，二维码从网关页面提取，`page` 降级路径必须可用；
  - 若走直连微信：以 `anbot-pay-api.md` 为准，补齐商户号/APIv3/证书/平台公钥，Epay 仅保留兼容；
  - 两份文档只能有一份作为“生产合同”，另一份标为“备选/历史”。
- P2-3 处理 D5：如果生产使用 `page` 态，Android 补应用内 WebView；如果生产只走 `wechat_native` 二维码，修订契约，明确 Android `page` 态降级为桌面完成，并加测试防回归。
- P2-4 处理 D13：用管理员 token + 测试账号核对 admin 直发订阅、兑换码端点字段；未核对前不把 admin 直发当唯一入账路径，保留兑换码降级。
- P2-5 跑支付切片、全量测试、lint、`build --check`；确认没有密钥、证书、订单数据被跟踪。
- P2-6 开 PR 回 `dev`；支付文档与代码同一 PR；不混入 Anbot 发布分支。

Gate：工作树干净；测试全绿；支付契约只有一份生产口径；D5/D13 有结论；无密钥。

### P3：Staging 真实验收（3–5 天，凭证到位后）

前置凭证（缺一项就停在 mock，不进入生产）：

- New API 管理员 token（仅服务端）；
- 普通测试账号 + `nap_` access token；
- 测试 `sk-`；
- Epay 商户号/密钥/网关地址，或微信商户号/AppID/APIv3 密钥/证书序列号/私钥/平台公钥；
- 公网回调域名与 TLS；
- 服务器 SSH/进程管理入口。

任务：

- P3-1 部署 staging 代理（建议 `pay-staging.an520.fun` 或独立端口），复用 Caddy/TLS；配置全部走环境变量/0600 文件。
- P3-2 测试矩阵：
  - 登录成功/失败；套餐字段；下单 30 秒复用；二维码/pay 页面；
  - 真实小额支付 → 回调验签 → 入账 → 60 秒内 `paid`；
  - 回调丢失 → 主动查单兜底；
  - 重复支付、跨单同流水、金额不符、`appid/mchid` 空串；
  - 取消、15 分钟过期、`paid_pending_grant`、手动 `grant-retry`；
  - 额度耗尽 402/403 映射；断网/5xx 映射；
  - 桌面与 Android release 包各一条链路。
- P3-3 对账：订单表、上游订阅记录、代理日志三方一致；日志不含令牌/签名/二维码 payload。
- P3-4 写 staging 验收报告，附订单号、时间、状态迁移、截图/命令输出。

Gate：至少一笔真实（或商户沙箱）支付完成并到账；查单兜底、重复/冲突、取消/过期全部有证据；未过不生产。

### P4：生产部署与 Anbot `0.0.4`（1–2 天）

任务：

- P4-1 生产代理部署：DNS/TLS、systemd/Docker、健康检查、日志轮转、备份、告警；先灰度一个测试账号。
- P4-2 `0.0.4` 版本号、Release 说明、支付入口开关；桌面/Android 都只连代理，不直连 New API。
- P4-3 发布前跑 release checklist；APK 用同一 upload key；Mac/Windows 资产哈希；国内镜像按需补齐。
- P4-4 生产小额支付 + 到账 + 订单查询 + 失败回滚演练。

Gate：生产一笔真实支付完成；关闭支付开关后客户端可正常降级；回滚到 `0.0.3` 可用。

### P5：Relay API 产品化（3–5 天）

任务：

- P5-1 用测试账号打通 `GET /api/subscription/plans`、`GET /api/subscription/self`、`POST /api/subscription/epay/pay`（或直连微信）与模型 `sk-` 创建；核对字段形状，更新 `pay/src/newapi.mjs` 映射。
- P5-2 账号、套餐、额度、自动建 Key、订单状态在代理侧形成闭环；客户端只拿视图，不拿上游 token。
- P5-3 Relay 对外模型目录收敛为单模型 `deepseek-v4.1-flash`（DeepSeek Flash 4.1）：
  - `/v1/models`、公开定价/套餐文案、Anbot 模型选择器只出现这一个 ID；其余模型不进入公开面。统一出口优先放在 `pay` 代理：`/v1/models` 返回单条，`/v1/chat/completions`、`/v1/responses` 只接受该 ID，未知 ID 返回 400，客户端不感知回退模型。
  - 回退链：先切同模型 `deepseek-v4.1-flash` 的备用通道/Key；仍失败再内部降级 `deepseek-v4.1-flash-eco`（同家族，不公开）。只对 429、5xx、连接失败或首包超时触发，最多 2 次；400/401/402/403 不重试；SSE 已开始输出后不切换。
  - 一次请求只落一次账；回退不把备用模型名暴露给客户端；记录 `primary / fallback / upstream request id`，便于对账与追责。
  - 5 分钟一次 `max_tokens=1` 探活；主通道连续 3 次失败熔断 5 分钟，直接走备用；恢复后半开探测。
  - 验收：`/v1/models` 恰好 1 条；禁用主通道时连续 50 次对话全部经备用成功；24h 可用性 ≥99.5%；p95 首包 ≤2s；无 4xx 误重试；无重复扣费。
  - 当前阻塞：New API 管理员 token 或统一出口代理才能隐藏其余模型；真实 `sk-` 未到位前只能做 mock/离线验收。
- P5-4 **AnPPT 决策 D-APP-01**：
  - 默认：AnPPT 保持独立，星星积分为主，不写 New API；
  - 如确需跨产品权益，另立 `feat/anppt-credit-bridge`，用“AnPPT 订单成功 → 生成 New API 兑换码/额度”的服务端桥，幂等、审计、可回滚；不改造 `/recharge` 主链路。
- P5-5 更新产品线文档：Relay 的“已上线”与“可售”分开写；缺凭证仍写阻塞。

Gate：普通测试账号能完成“登录 → 选套餐 → 支付 → 额度到账 → 建 Key → 调 `deepseek-v4.1-flash`”；主通道故障时回退可用；AnPPT 边界有明确结论。

### P6：专业 Bot 与预设（1–2 周，按小 PR 推进）

顺序：`BotSpec → CapabilityPack → Prompt 八段 → Preset → EvalSet → Ledger/switchback`。

- P6-1 `BotSpec`：把岗位契约变成数据，不只写 prompt。
  - 字段：`domain`、`notResponsible`、`triggers`、`inputs`、`deliverables`、`dod`、`tools`、`dataScope`、`escalation`、`stopRules`。
  - 存储进 Bot 配置；UI 只编辑必要字段；旧 Bot 缺字段时按空值兼容。
- P6-2 `CapabilityPack`：能力包清单化。
  - 目录：`capability.json` + `SKILL.md` + `references/` + `scripts/` + `templates/`；
  - 清单字段：`id`、`version`、`source`、`license`、`tools`、`permissions`、`requires`、`evalRefs`；
  - 加载按需，不每轮全量注入；重名、缺文件、越界路径在挂载时校验。
- P6-3 Prompt 八段：身份边界 / 工作循环 / 证据 / 停止 / 交付 / 协作 / 记忆 / 失败处理；per-bot instructions 只放角色 + DoD + 领域知识；先做 T9，再做 T10。
- P6-4 岗位 `Preset`：`preset.json` = `BotSpec` + 能力包引用 + `EvalSet` + 默认模型/思考强度/权限/工作区 + 版本/维护人/来源/许可证；不携带记忆和用户数据；记录 `presetId + version + overrides`。
- P6-5 `EvalSet`：每个预设 20–50 条真实任务；`expect` + 机械 `checks`；结果层、质量盲评、线上纠错率三层；日志由 host 写，独立裁判 + 人批准，不允许模型自评自改。
- P6-6 先做 2–3 个岗位预设（建议从真实工作量最大的 coding / research / ops 中选），每个都必须有评测和回滚；不做几十个“看起来专业”的模板。
- P6-7 接现有工单：T7'（度量/ledger）→ T1'（deliver kind）→ T9/T10（提示词）→ T2'（噪音轮）→ T4'（能力按需注入）→ T11（纠错率复核）。

Gate：`BotSpec` 可存可读；能力包可挂载/卸载；2–3 个预设通过各自 EvalSet；无第二套 runtime/task/memory；线上纠错率不升。

### P7：加固与持续改进（长期）

- 观测：订单成功率、回调成功率、入账时延、对账差异、支付失败原因；Bot 的完成率、证据完整率、纠错率、工具失败率、p90。
- 运维：备份、日志轮转、证书轮换、密钥轮换、订单归档、隐私删除。
- 发布：每月一次产品线复盘；每季度只保留经过评测的预设；不按零散分支临时改动。
- 文档：每个 PR 同步产品线文档；`CHANGELOG.md` 不手改；发布后回填资产与哈希。

### P8：本地 CLI 路由的可用性（2026-11-28 事故后新增）

#### 事故记录

| 时间 | 事实 | 证据 |
|---|---|---|
| 2026-11-27 21:23 | 装好 CLI 后，`ClaudeEngine` 真回合通过 | `text: READY → done` |
| 2026-11-27 23:34:47 | `/opt/homebrew/lib/node_modules/@anthropic-ai/` 被清空 | 目录 mtime |
| 2026-11-27 23:30 起 | Bot 连续报 `LOCAL_AGENT_MISSING` / `Claude Code is not installed` | App 截图、`main.log` |
| 2026-11-28 00:40–00:44 | `mo clean` 实跑 866 项 / 15.28GB，按 clean-list 删除了 `.vscode/extensions/anthropic.claude-code-*` | `~/Library/Logs/mole/operations.log` |
| 2026-11-28 00:5x | 重装 `@anthropic-ai/claude-code@2.1.332`，稀疏 PATH 下探测与引擎 E2E 恢复 | `claude --version`、`findExecutable`、引擎回合 |

**23:34 那次删除没有日志**：npm debug 日志无 uninstall，mole 该时段只有 dry-run，shell history 与共享 agent bash 日志均无匹配命令。删除者不可还原。

#### 一阶结论

CLI 没装好或被删；确认二进制、确认全局目录、重装。DS Bot 的 `discover.js` 在稀疏 PATH 下能正确找到 `/opt/homebrew/bin`，无需改动。

#### 二阶结论（要改的）

1. **单点故障被放大。** 一个 Bot 选了 CLI 路由后，聊天、记忆复盘、定时任务全部挂在同一个可执行文件上；文件一丢不只是这一轮失败，是整个 Bot 变哑。缺少“这个路由不可用”的一等状态。
2. **失败不透明。** 界面只说“这一轮运行失败了”，技术详情里才有 `LOCAL_AGENT_MISSING`；用户看到的是 Bot 坏了，不是“缺一个程序”。
3. **没有降级出口。** 缺 CLI 时没有“切回内置模型先干活”的路径，用户只能自己去修机器。
4. **重试变噪音。** `main.log` 里记忆复盘每 3 分钟重试一次同样的失败，无退避、无熔断，写日志也不产生信息量。
5. **清理工具面太宽。** `mo clean` 按 `clean-list.txt` 删，清单里可以出现 `node_modules` 与 `@anthropic-ai`；没有把“已配置为运行时的 CLI”纳入保护。
6. **诊断顺序错了。** 排障时先假设“代码/发现逻辑坏了”，实际环境在脚下变了两次（23:34 与 00:40）。以后遇到同类症状，先确认机器上有没有别的东西在动这些路径。

#### 任务

- P8-1 **路由健康状态**：把本地 CLI 的可用性提升为一等状态（`missing` / `signed-out` / `ok` / `unknown`），在 Bot 详情与聊天失败卡片上直接用这个状态，不再依赖解析错误消息。
- P8-2 **失败卡片说人话**：`LOCAL_AGENT_MISSING` 显示“这台 Mac 上找不到 Claude Code”，附重装命令与“重新检测”按钮；不要把 provider 原文当唯一信息。
- P8-3 **降级出口**：提供“临时切回内置模型继续这一轮”的显式动作，并在切回后说明后续如何切回 CLI 路由。不改 `servedRoutes` 的既有语义（注册的路由不因 CLI 消失而自动移除）。
- P8-4 **后台任务退避熔断**：记忆复盘等后台模型调用在 `LOCAL_AGENT_MISSING` / `LOCAL_AGENT_SIGNIN` 下按指数退避，连续失败 N 次后暂停并在界面标出原因，直到路由健康状态变化再恢复。
- P8-5 **清理工具保护**：把 CLI 运行时路径加入 `~/.config/mole/whitelist`；并在 `mo clean --dry-run` 生成的 `clean-list.txt` 里检查 `node_modules` / `@anthropic-ai` / 已配置 CLI 的路径。这是本机运维动作，不进仓库。
- P8-6 **不 bundle CLI 的边界仍然成立**：不为绕开这个问题把 Claude Code 打进安装包；自愈优先于打包（与 `docs/plans/2026-11-04-local-agents.md` 一致）。

Gate：拔掉 CLI（临时改名）后，Bot 显示明确原因、可一键降级继续工作、后台任务不刷屏；恢复 CLI 后无需重启即自动回到可用；`npm test`、`build --check`、`lint` 通过。

## 5. 合并顺序

| 顺序 | 分支 / PR | 内容 | 依赖 | Gate |
|---|---|---|---|---|
| 1 | `docs/product-lines-truth` | 修正 `0.0.3` 记录、阻塞、下一里程碑 | 无 | 文档与 Release 一致 |
| 2 | `docs/master-execution-plan` | 本规划 + 决策记录 | 1 | 用户确认 |
| 3 | `feat/anbot-pay-core` | `pay/` 代理、订单、回调、入账、测试、支付文档 | 2 | 支付切片 + lint + 无密钥 |
| 4 | `feat/anbot-pay-client` | host 端点、桌面支付页、Android 支付页、i18n | 3 | 客户端测试 + 构建 |
| 5 | `feat/anbot-004` | `0.0.4` 版本、发布说明、入口开关 | 3/4 + P3 Gate | 真实 staging 验收 |
| 6 | `feat/relay-subscription` | 套餐、额度、自动 Key、模型网关联调 | 3/4 + 测试账号 | 测试账号端到端 |
| 7 | `feat/bot-spec` | `BotSpec` 数据与 UI | 2 | 兼容旧 Bot |
| 8 | `feat/bot-capability-pack` | 能力包清单、挂载校验、按需注入 | 7 | 重名/越界/缺文件测试 |
| 9 | `feat/bot-presets` | 岗位预设、版本、克隆/升级 | 7/8 | 2–3 个预设 |
| 10 | `feat/bot-eval` | EvalSet、ledger、digest、盲评 | 9 | 效果层 + 质量层 |

支付和 Anbot 发布不在同一 PR；AnPPT 桥接不排进主链路，只有 D-APP-01 明确需要时另开分支。

## 6. 验收记分卡

| 线 | 指标 | 目标 | 证据 |
|---|---|---|---|
| Anbot 发布 | 三端版本、资产、哈希 | 全部 `0.0.3`；12 资产；哈希一致 | Release、`SHA256SUMS.txt`、安装截图 |
| Anbot 更新 | 国内可更新 | Android 镜像成功；Mac/Win 可下载 | 手机版本页、下载日志 |
| 支付 | 真实链路 | 下单→支付→回调/查单→入账→`paid`；60 秒内 | 订单号、状态迁移、代理日志、上游订阅 |
| 支付安全 | 密钥边界 | 0 密钥进 git/客户端/日志 | `git ls-files`、日志抽查、代码审查 |
| Relay | 可售套餐 | 登录→套餐→支付→额度→Key→模型 | 测试账号录屏/命令输出 |
| AnPPT | 边界 | 不混入主链路；如需桥接，幂等可回滚 | 决策记录、桥接验收 |
| Bot | 专业能力 | 2–3 预设；EvalSet 通过；纠错率不升 | 评测报告、ledger、盲评 |
| 工程 | 可回滚 | 每阶段有回滚点 | PR 说明、发布记录 |

## 7. 待裁决项

| ID | 问题 | 建议默认 | 不裁决的后果 |
|---|---|---|---|
| D-PAY-01 | 生产走 Epay 还是直连微信 v3 | 以实际商户能力为准；有直连商户则直连，否则 Epay | 两套代码/文档同时“正确”，无法验收 |
| D-PAY-02 | Android `page` 态 | 若生产用 Epay 则补 WebView；若只用二维码则契约降级 | D5 一直开放，Android 可能无法付款 |
| D-APP-01 | AnPPT 是否桥接 New API | 默认不桥接；需要时做兑换码桥 | 把星星积分和模型额度混在一起，对账不可追 |
| D-REL-01 | Relay 的套餐/额度字段 | 以真实测试账号响应为准，代码 defensive 映射 | 上线后套餐/额度错位 |
| D-BOT-01 | 首批岗位预设 | 从真实工作量选 2–3 个（coding / research / ops） | 做出一堆没有评测的模板 |
| D-REL-02 | 生产部署位置 | relay 主机旁挂代理；拿不到 SSH 再独立主机 | 回调不可达或密钥进客户端 |
| D-REL-03 | Relay 公开模型范围 | 只暴露 `deepseek-v4.1-flash`；`deepseek-v4.1-flash-eco` 仅内部回退，不公开 | 多模型扩大支持面、成本和对账复杂度，回退不可控 |
| D-CLI-01 | 本地 CLI 缺失时的默认行为 | 明确报因 + 一键临时切回内置模型；不自动迁移 Bot 的路由 | Bot 静默变哑，用户以为产品坏了（见 P8） |

## 8. 风险与回滚

| 风险 | 触发 | 处置 |
|---|---|---|
| 支付凭证不到位 | 无商户/测试账号 | 停在 P3 mock，不发布 `0.0.4`；不伪造“已支付” |
| 支付 provider 选错 | Epay/直连混用 | 回到 D-PAY-01；保留旧版本，关闭支付开关 |
| 桌面 `0.0.3` 异常 | 安装后无法启动/更新 | 恢复 `0.0.2` 备份；不删除旧包 |
| 回调丢失/重复 | 网络/上游重试 | 主动查单 + 幂等键 + 手动 `grant-retry`；订单表保留 |
| 密钥泄漏 | 日志/客户端/提交 | 立即轮换；删除泄漏源；审计订单；不把密钥写进文档 |
| Bot 预设漂移 | 无评测就上线 | 回滚 `presetId + version`；只保留有 EvalSet 的预设 |
| worktree 冲突 | 两条线改同一文件 | 一个 worktree 一个写者；冲突取 dev 后重建 `client.js` |
| 本地 CLI 被删或降级 | 清理工具、系统更新、用户手改 | 路由健康状态 + 一键降级（P8）；先查二进制，不改发现逻辑 |

## 9. 目标提示词（可直接用于下一轮执行）

```text
你是 DS-Bot 的工程负责人。目标不是继续讨论，而是按
docs/plans/2026-11-27-master-execution-plan.md 的 P0–P8 逐阶段落地。

硬约束：
1. 不引入第二套 Agent Runtime、任务系统或记忆库；DSH 仍是唯一 Runtime，Markdown 仍是记忆唯一写入源。
2. 支付 WIP 不混入 Anbot 发布；AnPPT 不默认接入 New API 主链路；没有真实凭证就不进入生产。
3. 每阶段只做一个主题，从最新 dev 开分支，PR 回 dev；只 merge，不 rebase、不 force-push；client.js 由 src/client 重建。
4. 任何事实断言必须有证据：路径、命令输出、哈希、订单号、HTTP 状态、截图。无法验证就写“未验证 + 缺什么”。
5. 不提交密钥、令牌、证书、订单数据；不读取或写入用户自己的 DSH 数据。

执行顺序：
P0 现状封口与文档纠偏 → P1 Anbot 0.0.3 收口 → P2 支付代码冻结与合并 →
P3 staging 真实验收 → P4 生产与 0.0.4 → P5 Relay API 产品化 →
P6 BotSpec / CapabilityPack / Preset / EvalSet → P7 加固与复盘 →
P8 本地 CLI 路由的可用性。

每阶段结束交付：
- 变更文件与分支/PR；
- 验收证据与未决项；
- 回滚点；
- 对 docs/product-lines.md 的同步。

Gate 不过就停在当前阶段，不进入下一阶段；不要用“应该没问题”代替验收。
```

## 10. 变更

- 2026-11-27：初版。把 Anbot `0.0.3`、支付、AnPPT、Relay API、专业 Bot 与预设收敛为 P0–P7；明确支付 provider 矛盾、D5、AnPPT 边界和预设范围四个待裁决项。
- 2026-11-28：新增 P8（本地 CLI 路由的可用性）。记录 11-27 23:34 全局包被删、11-28 00:40 `mo clean` 实跑的事故证据；把「单点故障、失败不透明、无降级出口、重试无退避、清理工具面太宽、诊断顺序」写成二阶结论与 P8-1..P8-6 任务；新增 D-CLI-01 待裁决项与对应风险行。
