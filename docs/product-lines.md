# 产品线开发线路

更新时间：2026-11-28

维护口径：每条产品线独立版本、独立验收、独立发布；临时分支只作为实现手段，不混入其他产品线。
核对方式：本文件里 Anbot 的版本号、资产名、大小、哈希和 workflow 编号都在 2026-11-28 按 GitHub 实际状态逐项核对过；标「未复核」的段落沿用 2026-11-27 的记录。

## 1. Anbot 客户端

- 仓库：`rml4791lol-lang/Anbot`（公开）
- 当前版本：`0.0.3`
- 版本事实（2026-11-28 核对）：`app/package.json` 与 `ds-bot/package.json` 均为 `0.0.3`；`v0.0.1`、`v0.0.2`、`v0.0.3` 三个标签的提交都在 `main` 上；`releases/latest` 指向 `v0.0.3`。

### 1.1 发布记录

| 版本 | 发布时间 (UTC) | 资产数 | Release workflow | 默认中继 | latest |
|---|---|---|---|---|---|
| `v0.0.1` | 2026-11-26 23:12:45 | 14 | `45909568677` 成功 | `wss://relay.dsbot.app/v1/link` | 否 |
| `v0.0.2` | 2026-11-27 00:22:03 | 12 | `45916298471` 成功 | `wss://relay.an520.fun/v1/link` | 否 |
| `v0.0.3` | 2026-11-27 00:55:00 | 12 | `45919532556` 成功 | `wss://relay.an520.fun/v1/link` | 是 |

`v0.0.1` 的 14 个资产比另外两版多出 `anbot-group.png` 与 `anbot-mascot.png` 两张图；`v0.0.2` 起不再附带。

### 1.2 `v0.0.3` 资产（12 个，大小与哈希逐一核对）

| 资产 | 大小 (字节) | SHA-256 |
|---|---|---|
| `Anbot-0.0.3-android.apk` | 62,646,836 | `34f41bc492bc3d00dbabceeb52abf4e7c4717ac1fd359659c481dc5be306dd66` |
| `Anbot-0.0.3-mac-arm64.zip` | 479,265,740 | `81aded042a8a1111026e94e5ddba57d17529a4b3d38f3330ea6e596e914fb169` |
| `Anbot-0.0.3-mac-x64.zip` | 495,951,302 | `8c59a431088c712c2bbf0b48ac5c74adb80422e8806fe6c682f3bad13af33ad1` |
| `Anbot-0.0.3-win-x64.exe` | 373,787,144 | `0fbb941c0aab4ca44dde76e0b2dfc09f3e37e1ad8a5b5204d31b65c6c8b1a074` |
| `Anbot-0.0.3-win-x64.exe.blockmap` | 390,060 | — |
| `Anbot-android.apk`、`Anbot-mac-arm64.zip`、`Anbot-mac-x64.zip`、`Anbot-win-x64.exe` | 同对应版本化资产 | 同对应版本化资产（旧客户端别名） |
| `ds-bot-0.0.3.tgz` | 2,844,998 | 插件包 |
| `latest.yml` | 343 | 更新源 |
| `SHA256SUMS.txt` | 700 | 覆盖 APK 与三个桌面包（含别名） |

- APK 用 upload key 正式签名，versionCode `399`（沿用发布时记录，未重新解包复核）。
- Windows：NSIS 安装包，项目自签 PFX 签名，不买商业 CA，别的机器 SmartScreen 仍提示未知发布者。
- macOS：ad-hoc 签名、未公证，不自动更新，发现新版只打开 Releases 页。
- 本次不含 Linux 包和 iOS 包：不构建、不作为资产、不写进发布说明。
- Android 国内镜像 `https://relay.an520.fun/downloads/Anbot-0.0.3-android.apk`，2026-11-28 实测 `HEAD 200`、Range 请求 `206`。

### 1.3 本机安装

- `/Applications/Anbot.app` 为 `0.0.3`，`app.asar` SHA-256 `a8ca0ab2ffbe68e10e7680af8c96d0c7c7dbec6505860a250b9ab281c19bba4e`。
- 该 asar 含 release-page 回退（可检索到 `releaseFromPage`），比公开 `v0.0.3` 资产新。
- 回退备份：`Atlas/anbot-backup-0.0.2.app`（`0.0.2`）。

### 1.4 电脑↔手机中继

- `link/` 的加密 Relay Server、配对、推送与测试完成；已部署香港服务器 `43.161.198.195`，`anbot-link.service` 监听 `127.0.0.1:8791`，Caddy 在 `relay.an520.fun` 挂 `/v1/link*`，数据在 `/var/lib/anbot-link`。
- 网络侧启用 BBR + fq、TCP Fast Open 与 MTU probing；HostLink 重连上限 20 秒，手机退避 2/4/8/15 秒；手机从后台返回时重建链路，Host 45 秒无心跳结束半开连接。
- 公网加密环回：配对、加密 RPC、消息往返成功；小包 RTT p50 84ms / p95 303ms，128KB 往返 1.4–4 秒；瓶颈是香港上行与本机代理路径，不是协议。
- 社区页：`CODE_OF_CONDUCT.md` 已在 `main`（`6b24baa3`）。

### 1.5 当前阻塞

1. **更新回退修复没进公开仓。** `5115efecc Fall back to the release page when the GitHub API is rate-limited` 只在本地分支 `fix/update-feed-fallback`、`feat/local-agents-health`、`feat/mac-self-update` 上，既不在 `anbot/main`，也没推到任何远端。公开 `v0.0.3` 资产因此不含它；带它发布前要先把该提交合进 `main`。
2. **README 仍写 `v0.0.1`。** `README.md` 与 `README.zh.md` 的 release 徽章是 `v0.0.1`，正文也按 `0.0.1` 的资产名写（"The first public release, v0.0.1"），与 `latest = v0.0.3` 不一致；按 `CONTRIBUTING.md` 的发版流程这里应随版本更新。
3. **Mac/Windows 资产没有国内镜像。** 两者只在 GitHub Release，国内可达性未验证；Android 已有镜像。
4. **手机扫码配对未用真实设备验证。** 公网环回跑的是服务器侧链路，不是真机扫码。

### 1.6 下一里程碑

1. 把 `5115efecc` 合进 `main`，在 `0.0.4` 发布时带上；同时把 README 徽章与正文升到当前版本。
2. 真机跑一次公网配对、后台恢复、断线重连、消息往返。
3. 匿名下载校验：Mac / Windows / Android 三个资产哈希一致、更新检查可识别；如需要再补国内镜像。
4. 如要浏览器远程，再构建 `mobile` web 并给 relay 配 `DSBOT_LINK_WEB_DIR`；当前只部署原生中继，`/web/` 不是 relay 服务。

## 2. AnPPT

- 站点：`https://ppt.an520.xin`
- 当前状态（沿用 2026-11-27 记录，未复核）：
  - 公开可访问，主站是 AnPPT；已有 `/recharge` 购买与兑换页，页面里存在订单、支付相关字段。
  - 下单、支付回调、订单状态查询接口尚未提取，未验证是否可复用。
- 下一里程碑：
  1. 提取 `/recharge` 的实际支付 API 和订单状态机。
  2. 判断能否作为 Anbot 的收款链路，或只作为独立产品收款。
  3. 明确到账后如何写回 New API 订阅额度。
- 阻塞：需要确认真实收款路径、商户配置和回调地址。

## 3. Relay API / 套餐

- 实例：`https://relay.an520.fun`
- 当前状态（沿用 2026-11-27 记录，未复核）：
  - New API `v1.0.0-rc.49`；公开 `/v1/models` 与 `/api/pricing` 只返回 `deepseek-v4.1-flash`。
  - 生产支付走直连微信 v3（`wechat_native`），`/opt/anbot-pay` 返回 Native `code_url` 二维码；Epay 仅作历史可选。
  - 账号、额度、套餐、自动建 Key、内嵌支付代理已联调；真实扣款→回调→grant 未验收。
- 目标口径：
  - 对外只提供一个模型：`deepseek-v4.1-flash`；`deepseek-v4.1-flash-eco` 只做内部回退，不进公开目录、定价页和模型选择器。
  - 回退只在 429、5xx、连接失败或首包超时触发，最多 2 次；4xx 不重试，SSE 已开始输出不切换；一次请求只落一次账。
  - 验收：`/v1/models` 恰好 1 条；禁用主通道时连续 50 次对话全走备用成功；24h 可用性 ≥99.5%；无重复扣费。
- 当前阻塞：
  1. **支付代码未提交。** worktree `Atlas/DS-Bot-anbot-pay`，分支 `feat/anbot-pay`，HEAD `5b07c717`，工作区 58 个未提交改动。
  2. 真实回调、补单、退款/对账未验收。
  3. Android `page` 收银台仍提示回桌面完成。
  4. `ppt.an520.xin` 的收款路径能否复用未确认。

## 4. 本地 CLI 路由（Anbot 桌面端）

对应 `docs/plans/2026-11-27-master-execution-plan.md` 的 P8。

- 运行方式：Bot 的模型路由可以指向本机 CLI（Claude Code、Codex、Devin CLI、Cursor CLI、ACP 自定义 agent），由 `ds-bot/src/host/local-agents/` 负责发现、启动和协议转换。DSH 原生模型仍是默认。
- 不 bundle CLI：不把 Claude Code 或 Agent SDK 打进安装包；CLI 由用户自己安装，DS Bot 只负责发现与调用。
- 当前状态：
  - 发现逻辑本身可用：稀疏 PATH（dock 启动）下 `findExecutable('claude')` 能找到 `/opt/homebrew/bin/claude`；`ClaudeEngine` 真回合 E2E 通过（`text: READY → done`）。
  - 2026-11-27 21:23 首次装好并验证；**23:34 全局包被清空**（`/opt/homebrew/lib/node_modules/@anthropic-ai/`），Bot 从 23:30 起连续报 `LOCAL_AGENT_MISSING`。
  - 23:34 那次删除无日志可查：npm debug 日志无 uninstall、mole 该时段只有 dry-run、shell history 与共享 agent bash 日志均无匹配。删除者不可还原。
  - 2026-11-28 00:40–00:44 `mo clean` 实跑 866 项 / 15.28GB，按 `clean-list.txt` 删除了 `.vscode/extensions/anthropic.claude-code-*`。
  - 2026-11-28 00:5x 重装 `@anthropic-ai/claude-code@2.1.332`（bin 366MB 原生二进制），探测与引擎回合恢复；`~/.npmrc` 已写 `allow-scripts=@anthropic-ai/claude-code`。
- 已确认的问题（P8-1..P8-6）：
  1. 单点故障被放大：聊天、记忆复盘、定时任务全挂在同一个可执行文件上，文件一丢整个 Bot 变哑。
  2. 失败不透明：界面只说「这一轮运行失败了」，`LOCAL_AGENT_MISSING` 藏在技术详情里。
  3. 无降级出口：缺 CLI 时没有「临时切回内置模型继续」的动作。
  4. 重试成噪音：`main.log` 里记忆复盘每 3 分钟重试同一失败，无退避、无熔断。
  5. 清理工具面太宽：`mo clean` 照 `clean-list.txt` 删，清单里会出现 `node_modules` / `@anthropic-ai`。
  6. 诊断顺序：遇到该症状应先查二进制和全局目录，再怀疑 DS Bot 的发现逻辑。
- 下一里程碑：
  1. P8-1 路由健康状态（`missing` / `signed-out` / `ok` / `unknown`）作为一等状态。
  2. P8-2 失败卡片写清楚缺的是哪个 CLI，附重装命令与「重新检测」。
  3. P8-3 一键临时切回内置模型，不自动迁移 Bot 的路由（D-CLI-01）。
  4. P8-4 后台模型调用指数退避与熔断。
  5. P8-5 本机运维：CLI 运行时路径加入 `~/.config/mole/whitelist`，跑 `mo clean --dry-run` 后先看 `clean-list.txt` 再执行。
- 阻塞：
  - 23:34 的删除者无法确定，白名单只能挡住已知的清理工具。
  - P8-5 是本机运维动作，不进仓库，也不随发布分发给其他用户。

## 工程开发线路（沉淀索引）

不另起一套，按仓库已有沉淀走：

- 方向：`docs/vision.md`
- 设计：`docs/plans/`（日期命名的设计文档；新设计随 PR 提交）
- 架构决策：`ARCHITECTURE_DECISIONS.md`
- 代码复用：`CODE_REUSE_MAP.md`
- 协作与 issue：`AGENTS.md`、`CONTRIBUTING.md`、`docs/agents/`
- 已知问题：`docs/known-issues.md`
- 安全：`SECURITY_MODEL.md`
- 发布：`docs/dev/release-checklist.md`；Anbot 另有 `docs/dev/release-signing.md`
- 第三方：`THIRD_PARTY_COMPONENTS.md`、`THIRD_PARTY_NOTICES.md`、`NOTICE`
- 变更记录：`CHANGELOG.md`，不手改

执行顺序：vision → plan/ADR → issue/branch → tests/lint/build check → release checklist → 资产与更新检查 → known issues/changelog。

## 跨产品线规则

- 每个需求先归入产品线、版本和验收标准，再改代码。
- 发布前检查：版本号一致、资产齐全、签名正确、更新检查可识别、文档同步。
- 不把支付 WIP、临时脚本或其他产品线改动混入 Anbot 发布提交。
- 一条产品线一个发布节奏；跨线依赖单独记录，不靠临时分支串行。
