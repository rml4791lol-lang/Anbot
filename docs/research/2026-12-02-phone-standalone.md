# 手机独立运行 DSH / Anbot 的可行路线（2026-12-02 调研）

- 调研执行：ZCode 调研子代理，2026-12-02；主会话存档并去掉本机路径，未逐条复核，可信度见文内标注

- 调研日期：2026-12-02（访问日期均为当天）
- 来源：各仓库 README 与源码、Android 与 Apple 官方文档（researcher 子代理，53 次工具调用）
- 可信度：仓库事实高；续航与稳定性多为作者自述，中

## dsh-go 是什么（同名至少 4 个）

最有名的 `dsh-Go` 不是 Go 写的，是 Flutter/Dart；`JopenChen/dsh-go` 才是 Go，但不是手机 App。

| 项目 | 内核位置 | 界面 | 配对与认证 | 许可/活跃度 |
|---|---|---|---|---|
| [ccch1mneyyy/dsh-Go](https://github.com/ccch1mneyyy/dsh-Go) | 本机：Android PRoot Ubuntu 24.04；iOS NodeMobile 24.22.1 + 可选 iSH；也能连远端 | Flutter 原生页，非 WebView；Bot/群聊/详情为 `bot_chat`/`room_chat`/`bot_details`/`room_details` 原生页；插件走 native view 协议 | 本机解析 `dsh web` token→30 天 cookie；远端扫二维码、核对指纹、电脑输 8 位码，Noise IK/SSH | AGPL-3.0；36.6k★；2026-12-02 仍活跃 |
| [xiazhi88/dshgo](https://github.com/xiazhi88/dshgo) | 远端：PC 插件把 3081 转发到 `dsh web` 3080 | WebView 载 DSH 页 + 原生解锁/通知 | 可选密码（scrypt，浏览器记 30 天，App 首输后走指纹/人脸）；注入 launch token、改写 Host/Origin，cookie 始终绑定 loopback | MIT；70★；2026-09-18 后停更 |
| [just-a-FA-for-name/DSHgo](https://github.com/just-a-FA-for-name/DSHgo) | 远端 | WebView + APK 内嵌 Tailscale | Tailscale 登录、Android Keystore；PC 插件 + `tailscale serve` | MIT；396★；活跃 |
| [sorsama/deepseek-harness-mobile](https://github.com/sorsama/deepseek-harness-mobile) | Android 本机 proot（beta）；iOS 仅远端 | Kotlin Compose 原生，不跑插件 UI 代码 | 粘贴带 token 的 `dsh web` 链接；relay 扫码 + 证书 pin | MIT；383★；活跃 |
| [JopenChen/dsh-go](https://github.com/JopenChen/dsh-go) | 无手机端；纯 Go 进程内参考实现 | 无 | 无 | MIT；27★；2026-09 |

## 手机本机运行 DSH 内核的项目

| 仓库 | 平台 | Node 和 DSH 怎么跑 | 插件安装 | 文件/沙箱 | 限制 | 许可 |
|---|---|---|---|---|---|---|
| [kelai141/dsh-mobile-apk](https://github.com/kelai141/dsh-mobile-apk) | Android 8+ | APK 内嵌 Termux 运行时快照，WebView 显示 DSH | DSH 插件机制（README 未展开） | App 内 + SAF 目录桥 | 150–160MB；首启解压数分钟；前台保活、耗电 | MIT |
| [woaiys3/deepseek-harness-android-app](https://github.com/woaiys3/deepseek-harness-android-app) | Android | APK 内置 Node v26 + DSH 0.2.2-rc.5，WebView | 本地目录/npm/GitHub | `/sdcard/DeepSeekHarness`；全文件权限；Shizuku/root 可选 | 194MB；无真 PTY；非安全沙箱 | MIT |
| [Soodok/Deepseek-Harness-Local-Android](https://github.com/Soodok/Deepseek-Harness-Local-Android) | Android 8–16 | bionic Node 原生直启；可选 seccomp 容器（Alpine/Ubuntu） | DSH 插件，共用 `$DSH_HOME` | App 沙箱；全文件；三档权限 | 161MB→418MB；OEM 杀后台；明确"不是安全沙箱" | MIT + runtime license |
| [ccch1mneyyy/dsh-Go](https://github.com/ccch1mneyyy/dsh-Go) | Android + iOS beta | Android PRoot Ubuntu；iOS 同进程 NodeMobile | 市场、本地 `.tgz`、原生桥 | App 沙箱；约 1GB | iOS 需 Mac 签名、无公开 IPA；后台受限 | AGPL-3.0 |
| [imsai-sh/fish-pocket](https://github.com/imsai-sh/fish-pocket) | iOS/iPadOS | nodejs-mobile Node 24 + 原生 Python/libgit2/FFmpeg；无线程外子进程 | npm/索引源；抽样 42/50 可用 | App 容器；`native/root` 路径视图 | 已上 App Store；后台受限；带编译扩展的包难 | MIT + 商用附加条款 |
| [ErEbusE/dsh-termux](https://github.com/ErEbusE/dsh-termux) | Android/Termux arm64 | 官方 linux-arm64 Node 跑在 glibc-runner 上，不用 proot | DSH 插件 | Termux home；外存储只读 | 需 Termux；phantom 32 进程；浏览器需前台 | MIT |

## 2026 年跑 Node agent 的现状

Android（均带源）：
- Termux 仍最成熟（[66k★](https://github.com/termux/termux-app)），[proot-distro](https://github.com/termux/proot-distro) 3.7k★、活跃；`glibc-runner` 可让官方 linux-arm64 Node 不改内核直接跑。
- 嵌入式 bionic Node 成主流：Soodok 冷启 2.3 秒，woaiys3 直接带 Node 26；比 proot 快但要自建补丁。
- Android 12+ 有 phantom process 上限：AOSP 默认 `MAX_PHANTOM_PROCESSES = 32`，超了按 oom adj 杀（[源码](https://github.com/aosp-mirror/platform_frameworks_base/blob/master/services/core/java/com/android/server/am/ActivityManagerConstants.java)）。
- Android 14+ 强制 FGS 类型；Android 15 的 `dataSync` 每 24 小时最多 6 小时，且 `BOOT_COMPLETED` 不能拉起多类 FGS（[文档](https://developer.android.com/about/versions/15/behavior-changes-15)）。
- 16KB 页：targetSdk 35 的 Play 更新须在 2027-02-01 前支持，Node 的 `.so` 要 16KB 对齐（[文档](https://developer.android.com/guide/practices/page-sizes)）。

iOS：
- App Review 2.5.2 明确禁止下载/安装/执行会改变功能的代码，且不能读写容器外数据（[指南](https://developer.apple.com/app-store/review/guidelines/)）——所以只能内嵌 Node、解释器或越狱。
- nodejs-mobile 官方最新 release 仍是 18.20.4（2024-10），但 Fish Pocket 已用自建 Node 24 跑通完整引擎。
- iSH 是 x86 用户态模拟（[README](https://github.com/ish-app/ish)）；UTM SE 用线程解释器、无 JIT（[README](https://github.com/utmapp/UTM)），都慢。
- 后台：进后台约 5 秒后挂起，`beginBackgroundTask` 只给有限收尾时间；iOS 26 的 `BGContinuedProcessingTask` 可跑分钟级但仍可被系统拒绝/取消（[Apple 文档](https://developer.apple.com/documentation/backgroundtasks/performing-long-running-tasks-on-ios-and-ipados)）。
- 上架可行：Fish Pocket 已上 App Store；但"从 npm 装插件"与 2.5.2 的关系没有官方解释，是审核风险点。

## 给"手机独立运行 Anbot"的 5 条路线

1. **Android 原生 UI + PRoot 本机内核（dsh-Go 模式）**：Bot/群聊/详情体验最好；但 AGPL、PRoot 重、两套 UI 要长期维护。
2. **Android 内嵌 bionic Node + DSH WebView（Soodok/woaiys3 模式）**：启动快、插件 UI 全；但 APK 大、移动端 WebView 体验差、无沙箱。
3. **Android Termux/glibc 打包（ErEbusE 模式）**：内核改动最少、官方 Node；但依赖 Termux、受 phantom 32 与厂商保活限制。
4. **iOS nodejs-mobile + SwiftUI 原生（Fish Pocket 模式）**：可上架、Bot 私聊/群聊/详情原生；但工程量大、无子进程、原生扩展插件受限。
5. **iOS iSH/UTM SE Linux + WKWebView（everettjf 模式）**：真 Linux、全插件；但慢、GPL/上架难，只适合实验。

对 Anbot 最直接可学的是 Fish Pocket 的 Bot 模式：用 DS Bot 接口，SwiftUI 原生重写私聊/群聊/详情；dsh-Go 的 `bot_chat`/`room_chat` 也是同一思路。

## 没查清的点

- dsh-Go iOS 无公开 IPA，真机后台与稳定性未独立验证；其 DS Bot 原生页是否兼容 Anbot 当前版本未验证。
- Fish Pocket 如何向 App Store 解释 npm 插件下载，未见官方说明（2.5.2 潜在冲突）。
- kelai141 的插件安装细节 README 未写；Soodok/woaiys3 的续航、温控只有作者数据。
- "dsh-go"命名混乱，可能还有新同名项目；以上是 2026-12-02 GitHub 搜索快照。
- Android 16/17 与各 ROM 的 phantom/后台策略未逐机实测。
