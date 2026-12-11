# 发版前真机检查

> **0.0.9 的范围**：这一版不做 Windows，按 [D-219](../agents/decisions.md) 跳过 Windows 一节；真机检查在 macOS 上做。

CI 按改动范围运行单元测试、浏览器测试、桌面打包与更新检查、手机构建等自动检查（见 `.github/workflows/test.yml`）。窗口外框、输入法、高 DPI、安装方式、Desktop 和 Web 同时开仍需真机检查。每次发版前，维护者在 Windows 上做一遍；改动涉及 macOS 时，在 macOS 上也做一遍。

每一项记「通过 / 不通过 / 备注」。不通过的截图，抄下错误原文，开 Issue。结果贴在 Release PR 的评论里。

> **v0.0.5 发布范围**：本版附 Windows 安装包（项目自签 PFX 做 Authenticode 签名；其他机器 SmartScreen 仍显示未知发布者）、macOS zip（arm64 / x64，用项目自己的证书签名、未公证；从 0.0.5 起应用可自更新，0.0.4 升到本版仍需手动替换）、Android APK（上传密钥签名），以及 `SHA256SUMS.txt`、`latest.yml`。本次不含 Linux 包（不构建 AppImage / deb，也不附 `latest-linux.yml`）：Linux 从源码构建。iOS 无可安装包（无 Apple Developer 账号），任何 iOS 检查本次不做。

## 准备

- Windows 10 / 11 x64，或 macOS（Apple 芯片）。
- 官方的 DSH Desktop，版本和 README 里写的一致（现在是 `0.2.2-rc.5`）。只从 DeepSeek Harness 官方渠道下载。
- 要发的包：在 `ds-bot/` 里运行 `npm pack`，得到 `anbot-<版本>.tgz`。
- 桌面应用的安装包：在 `app/` 里运行 `npm run dist`，得到 `app/dist-pack/Anbot-<版本>-win-x64.exe`。`app/package.json` 和 `ds-bot/package.json` 的版本号要一样。
- 也可以用发版工作流的试运行：在 GitHub 的 Actions 里选 Release → Run workflow，勾着 dry run 运行。跑完后在这次运行的页面下载 Windows 安装包和两个 Mac 的 zip（保留 7 天）。它们和 Release 里的文件在同样的 runner 上、用同样的方法打包，不发布任何东西。
- 一个能用的模型（DeepSeek API key 或账号）。测试里要填的密钥都用**假值**。
- 想保留现有数据，先备份数据目录：Windows 是 `C:\Users\<用户名>\.dsh\`，macOS 是 `~/.dsh/`。最好用一台没有自己团队数据的机器或账户来测。
- **判据只有一条**：发版工作流的「Check the macOS packages against the previous release's update size cap」一步（`app/scripts/check-update-size.mjs`，提交 682d9c7e5）。它从每个已发布 tag 的 `app/src/self-update.mjs` 里读出「那一版给自己定的一次更新上限」（`MAX_SELF_UPDATE_BYTES`，0.0.6 起是 512 MiB），取其中最小的一条，再比对两个 Mac 的 zip；超过就让这次发布失败，因为装着那一版的应用会拒收这个包，用户只能手动下载。它只在真正的 release（不是试运行）里跑，因为它要读已发布版本。用到上限 95% 以上时它会警告。
- **体积预算里已预留的一项**：社区插件 `dsh-auto-memory@1.13.0`（MIT，`npm dist.unpackedSize` 504,104 字节，解包后 lib 约 460 KB，纯 Markdown 存储、无外部服务）会作为 DSH 依赖进安装包，由「记忆模块收敛」那条线连同 lockfile 一起加到 `app/package.json`。按 504,104 字节计，最大的 mac zip 会到约 427,691,879 字节（上限的 79.7%），余量仍有约 104.1 MiB。加它的时候把实测字节补进 `app/scripts/report-package-size.mjs` 顶部那段注释，判据不用改。
- 打包时另有一行报告，不是判据：`npm run report-size` 与 macOS 打包任务里的「Report the package size」一步（`app/scripts/report-package-size.mjs`）打印每个 zip 占上限多少、还剩多少，并在用到上限 87.5%（448 MiB，即 469,762,048 字节）时警告。448 MiB 不是通过/失败线，仓库里没有这个硬数；它只是提醒「留给后面几版的余量快用完了」，超了也不会让构建失败。真要拦，就靠上面那条判据，或者把 `PACKAGE_SIZE_RATIO` 的用法改掉并写清为什么。

## 1. 安装 DSH Desktop

| # | 步骤 | 期望 | 结果 |
|---|---|---|---|
| 1.1 | 安装并启动，完成欢迎页 | 主窗口打开，普通对话能收到回复 | |

## 2. 安装插件

每种方式用一个干净的 profile，或者装完一种先卸载再装下一种。

| # | 方式 | 步骤 | 期望 | 结果 |
|---|---|---|---|---|
| 2.1 | `.tgz` | 插件 → 添加插件 → 填 `.tgz` 的完整路径（去掉引号）→ 安装 → 立即启用 | 装好；需要时提示重启 | |
| 2.2 | `.tgz` 的路径 | 用系统「复制为路径 / 拷贝路径名」得到的路径直接填；路径里有空格、中文时也试一次 | 能装 | |
| 2.3 | npm（发布后） | 填 `anbot`；再用「中国大陆镜像源」装一次 | 两种安装源都能装，版本是新版 | |
| 2.4 | GitHub（发布后，需要 Git） | 填 `github:rml4791lol-lang/Anbot#v<版本>&path:/anbot` | 能装；没装 Git 时记下错误信息 | |
| 2.5 | 命令行 | 应用菜单 → 管理 dsh 命令 → 安装；退出 Desktop；新开终端运行 `dsh --version`、`dsh plugin --profile desktop add <tgz 路径>` | 能装；重启 Desktop 后生效 | |
| 2.6 | 重启 | 完全退出（Windows：托盘图标 → 退出；macOS：⌘Q）再打开 | 团队界面出现 | |
| 2.7 | 恢复（可选） | 故意装坏一次，看恢复对话框里的「禁用第三方插件」 | 能回到普通 DSH | |

已知的坑：

- 以前用 `link:` 按路径装过、之后又移动或删除了源码目录：DSH 卸载插件时不删 profile 里 `node_modules/ds-bot` 这个失效的链接，再装 `.tgz` 会报没有写入权限（详情里是 `EPERM … rename … node_modules\anbot`）。退出 Desktop，只删掉这个链接，再装一次。Windows：`cmd /c rmdir "%USERPROFILE%\.dsh\profiles\desktop\node_modules\anbot"`。这是 DSH 的问题，正常安装的用户不会遇到。
- 2.5 要用 Desktop 自己装的 `dsh`。npm 全局装的 `dsh` 改不了 Desktop 的 profile（`profile "desktop" is managed exclusively by the Electron application`）。两个都装了时，先用 `where.exe dsh`（macOS：`which -a dsh`）看用的是哪一个。

## 3. 窗口外框

| # | 检查 | 期望 | 结果 |
|---|---|---|---|
| 3.1 | 窗口按钮（Windows 右上角，macOS 左上角） | 都能点；没有被插件的按钮、地球按钮、抽屉盖住 | |
| 3.2 | 打开右侧详情抽屉或 Bot 浏览器后再看 3.1 | 按钮仍然能点；面板让出标题栏 | |
| 3.3 | 拖动区 | 按住顶部空白处能拖动窗口；双击能最大化 / 还原 | |
| 3.4 | 顶部的标题、搜索、新建按钮 | 能点，不会变成拖动 | |
| 3.5 | 把窗口拖窄（约 900 px，或分屏） | 侧栏、标题、按钮不重叠；侧栏收起后还能召回 | |
| 3.6 | 高 DPI（125%、150% 缩放） | 文字和图标清楚，位置不偏 | |
| 3.7 | 深色主题（设置 → Appearance → Theme） | 外框按钮和插件颜色都看得清 | |
| 3.8 | 从 Bot 模式切回 Agent 模式，再切回来 | 两边界面都完整，没有残留另一边的样式 | |

## 4. 快捷键和输入

| # | 按键 | 期望 | 结果 |
|---|---|---|---|
| 4.1 | 点一下侧栏，然后直接打字 | 打开搜索，打的字在搜索框里 | |
| 4.2 | 输入框里 `Enter` / `Shift+Enter` | 发送 / 换行 | |
| 4.3 | 中文输入法打字时按 `Enter` 选字 | 只选字，不发送 | |
| 4.4 | `Esc` | 关掉对话框、菜单、抽屉 | |
| 4.5 | 复制粘贴（`Ctrl` / `⌘` + `C` / `V`） | 在对话和输入框里都能用 | |
| 4.6 | Bot 提问时（问题卡片在输入框上方）按字母键 | 选中对应字母的选项 | |
| 4.7 | 应用菜单里列出的 DSH 自带快捷键 | 在团队界面里也能用；被插件挡住的记下来 | |

## 5. 团队

| # | 检查 | 期望 | 结果 |
|---|---|---|---|
| 5.1 | 第一次打开 | 让你给 Main Bot「Chief」选模型，选好后它打招呼 | |
| 5.2 | 让 Chief 建一个 Bot | 新 Bot 出现在侧栏，并打招呼 | |
| 5.3 | 在 Bot 详情里换模型、改思考强度 | 下一条消息用新设置 | |
| 5.4 | 设置总控台：打开默认落到 Overview，按 `⌘K` / `Ctrl+K` 搜一个设置项和 Bot；进 Appearance 改主题/强调色/布局 | Overview 显示正常，搜索可直达目标页或 Bot，Appearance 实时预览生效且不崩 | |
| 5.5 | 设置 → Team → Bots → 在 Main Bot 下拉框里换一个 Bot | 新的 Main Bot 排在侧栏最上面；原来的不再是 Main Bot（Bot 详情里的开关则可单独添加多个 Main Bot） | |
| 5.6 | 侧栏右键一个 Bot 或群 → Pin，再 Unpin；把侧栏拖窄再看一次 | 置顶后出现小图钉，取消后消失；窄栏时图钉在头像右上角 | |
| 5.7 | 设置 → Usage | 有总量、走势、Bot 和模型排行、活跃度；切换时间范围，数字跟着变；点一个 Bot 打开它的页面，返回箭头回到总览 | |
| 5.8 | Bot 详情 → 记忆 | 能看到、改、删记忆；让 Bot「记住」一件事后这里出现 | |
| 5.9 | 异步工作与单连续对话：给忙碌 Bot 发一条新消息；检查 Bot 详情与菜单 | 忙碌回合自动转后台，前台可继续接话，顶栏灵动岛与详情 Tasks 标签可见并可停止；Bot 没有会话列表，只有详情里的一行「新起一段」 | |
| 5.10 | Bot 详情 → Manage → 新起一段 | 会话尾部出现「整理记忆，换到新对话」，聊天跳到空白新段，开头是交接包（笔记 + 最近消息）；旧段仍能在 `read_own_chat` 里搜到 | |

## 6. 群聊

| # | 检查 | 期望 | 结果 |
|---|---|---|---|
| 6.1 | 建一个三人群，设管理员，发一句话 | 管理员回复，需要时把活派给成员 | |
| 6.2 | `@` 一个成员 | 被 `@` 的成员直接回复 | |
| 6.3 | 让一个成员干一件要用工具的活 | 群里、侧栏和它自己的聊天里能看到进度；做完后结果回到群里 | |
| 6.4 | 设置 → Team → Group chats → 点一个群 | 能改名、公告、谁来回答、成员和管理员、工作文件夹、置顶、删除 | |
| 6.5 | 两个群同时干活 | 各群的消息和进度不串到另一个群 | |

## 7. 能力和连接器

| # | 检查 | 期望 | 结果 |
|---|---|---|---|
| 7.1 | 设置 → Tools → Capabilities：给一个 Bot 切换某项能力的三档（常驻 / 清单 / 关） | 保存成功；常驻从下一条消息生效，清单项进入功能包清单 | |
| 7.2 | 让 Bot 加一个本地 MCP 命令 | 运行前先请你批准 | |
| 7.3 | 设置 → Connect → Connectors → GitHub（用一个只读的测试 token） | 连接后显示账号；断开后状态回到 off | |

## 8. 密钥

| # | 检查 | 期望 | 结果 |
|---|---|---|---|
| 8.1 | 在一个 Bot 的私聊里说「用 request_secret 要一个叫 TEST_TOKEN 的密钥」 | 出现密钥卡片；输入内容被遮住 | |
| 8.2 | 填一个 8 位以上的假值，选「只给这个 Bot」，保存 | 卡片变成已保存；对话里看不到值 | |
| 8.3 | 让 Bot 在终端里打印这个变量（Windows：`echo $env:DSH_SECRET_TEST_TOKEN`；macOS：`echo $DSH_SECRET_TEST_TOKEN`） | 工具结果里是 `[secret:TEST_TOKEN]`，不是原值 | |
| 8.4 | 再要一个 `TEST_PIN`，填 4 位假数字，让 Bot 打印 `pin` 加这个变量 | 能保存；结果是 `pin [secret:TEST_PIN]`；别处含这 4 位数字的长数字不受影响 | |
| 8.5 | 设置 → Tools → Secrets | 列出 TEST_TOKEN；能改范围、换值、删除 | |
| 8.6 | 看数据目录里的 `bot/secrets.json` 的权限（Windows：右键 → 属性 → 安全；macOS：`ls -l`） | 记下哪些用户能读 | |

## 9. Bot 浏览器

DSH Desktop 和桌面应用各做一遍。

| # | 检查 | 期望 | 结果 |
|---|---|---|---|
| 9.1 | 私聊标题栏右侧的地球按钮 | 打开这个 Bot 的浏览器面板 | |
| 9.2 | 地址栏输入一个 https 网页 | 能打开；后退、前进、刷新能用 | |
| 9.3 | 让 Bot「读一下我打开的页面」 | Bot 用 `read_browser` 读出标题和正文 | |
| 9.4 | 选中一段文字，再让 Bot 读 | Bot 读到选中的文字 | |
| 9.5 | 拖面板左边缘 | 能调宽度；关掉再开，宽度保留 | |
| 9.6 | 切到另一个 Bot | 面板换成那个 Bot 的；登录状态互不相通 | |
| 9.7 | 在一个要登录的网站登录，退出再开 | 记住的地址还在；DSH Desktop 里要重新登录，桌面应用里还是登录状态 | |

## 10. Desktop 和 Web 同时开

| # | 步骤 | 期望 | 结果 |
|---|---|---|---|
| 10.1 | Desktop 开着；另开终端运行 `npx @deepseek-ai/dsh@<DSH 版本> plugin --profile web add <tgz 路径>`，再 `npx @deepseek-ai/dsh@<DSH 版本> web` | Web 能打开 | |
| 10.2 | 在 Web 里看团队 | 同一个团队；Bot 列表上方有只读说明 | |
| 10.3 | 在 Web 里改一个 Bot 的名字 | 被拒绝，提示 open in another dsh | |
| 10.4 | 在 Desktop 里改名 | Web 几秒内跟着变 | |
| 10.5 | 退出 Desktop，在 Web 里再改名 | Web 接手，改名成功 | |
| 10.6 | 重新打开 Desktop | Desktop 变成只读，显示说明 | |

## 11. 卸载和升级

| # | 步骤 | 期望 | 结果 |
|---|---|---|---|
| 11.1 | 插件页卸载 `anbot`，重启 | 回到普通 DSH；数据目录里的 `bot/` 还在 | |
| 11.2 | 重新安装 | 原来的团队、对话、记忆、密钥都在 | |
| 11.3 | 从上一个发布版本升级到这一版 | 团队、主题、颜色、浏览器宽度和标签页都保留 | |

## 12. 桌面应用（Windows）

发布 Release 时不勾「Set as the latest release」。工作流的最后一个任务「Download table, checksums and Latest」等所有安装包都传完，最后一步才把它标为 Latest。工作流跑完后确认：Release 里有 `SHA256SUMS.txt` 和不带版本号的文件（如 `Anbot-win-x64.exe`），说明开头是「下载 / Download」表，Release 标着「Latest」。有任务失败时，在这次运行里重跑失败的任务（Re-run failed jobs）；不要手动标为 Latest，那样 Release 就没有校验和和下载表。

12.7 和 12.8 要等整个 Release 工作流跑完、Release 页上显示「Latest」之后再做：Windows 的自动更新只看标为 Latest 的 Release，在那之前它会一直说没有新版本。Release 里还要有安装包、它的 `.blockmap` 和 `latest.yml`。上一个发布版本没有安装包时，跳过这两项。

| # | 步骤 | 期望 | 结果 |
|---|---|---|---|
| 12.1 | 运行安装包，选安装位置，安装 | 不要管理员权限；只装给当前用户；开始菜单里有 Anbot | |
| 12.2 | 第一次打开：启动窗口出现（盘够时没有位置行）；有 DSH 团队时选复制 | 团队、对话、模型设置都在；DSH 里原来的团队不变 | |
| 12.3 | 给一个 Bot 发消息；再打开设置 → 关于 Anbot | 收到回复；Anbot 一行写「随 Anbot 应用一起更新。」 | |
| 12.4 | 看窗口：拖标题栏，双击标题栏，点最小化、最大化、关闭；切换浅色和深色 | 没有系统边框；拖得动，双击会最大化，最大化后顶部没有缝；三个按钮都能用，底色和下面的界面一样；Windows 11 上侧栏透出 Mica，Windows 10 上标题栏和侧栏同色 | |
| 12.5 | 按 `Ctrl+Alt+B` | 侧栏收起，再按一次展开 | |
| 12.6 | 设置 → 通用 →「位置」：把总工作区换到另一个文件夹，给 Bot 发消息；再把数据位置换到一个空文件夹 | 总工作区换完，Bot 的下一轮在新文件夹里；数据复制完 App 自己重启，团队和对话都在，「位置」里是新的数据位置，旧文件夹还在 | |
| 12.7 | 装上一个发布版本的 App，打开它，等它提示新版本已经下载好，选「立即重启」 | App 关掉后自己装好新版并重新打开；关于页里是新版本号；团队都在 | |
| 12.8 | 再装一次上一个版本，等下载好的提示，选「先不重启」，从托盘退出 App，等半分钟再打开 | 打开的是新版 | |
| 12.9 | 右键安装包 → 属性 → 数字签名（或 PowerShell 运行 `Get-AuthenticodeSignature`） | 签名存在；带 RFC 3161 时间戳；发布者名称如实记录在结果里（当前为自签证书，对外仍显示未知发布者，见 [release-signing.md](release-signing.md)） | |
| 12.10 | 装上一个发布版本的 App，等新版下载好，选「先不重启」；把更新缓存目录里的安装包（`%LOCALAPPDATA%` 下 `pending` 文件夹里的 exe）删掉或改名，再从托盘退出 App；再打开 App | 退出时没有装上任何东西；重开 App 时出现「上次更新到 X 没有装好」卡片（这一种没有原因可记，卡片写「没有记下原因」），给出「重试」和「手动下载」；手动下载打开当前版本的发布页；App 仍在旧版本上，团队和对话可用 | |

## 13. 桌面应用（macOS）

13.2–13.6 在 Apple 芯片和 Intel Mac 上分别做一次。13.6 要上一个发布版本有这台 Mac 的 zip；没有时跳过。macOS 的签名方式（ad-hoc、无公证）与 Gatekeeper 提示的含义见 [release-signing.md](release-signing.md)，下面 13.2–13.6 的判定标准不变。

| # | 步骤 | 期望 | 结果 |
|---|---|---|---|
| 13.1 | 发布 Release，等工作流传完文件 | Release 里有 arm64 和 x64 两个 zip | |
| 13.2 | 用 Safari 从 Release 页下载这台 Mac 的 zip（Safari 会自动解压），把 Anbot 拖到「应用程序」，第一次打开 | Gatekeeper 拦下，不说「已损坏」；到「系统设置 → 隐私与安全性」点「仍要打开」后能打开 | |
| 13.3 | 第一次打开：启动窗口出现（盘够时没有位置行）；有 DSH 团队时选复制；给一个 Bot 发消息 | 团队、对话、模型设置都在；收到回复；关于页写「随 Anbot 应用一起更新。」 | |
| 13.4 | 设置 → 通用 →「位置」：把总工作区换到另一个文件夹，给 Bot 发消息；再把数据位置换到一个空文件夹 | 总工作区换完，Bot 的下一轮在新文件夹里；数据复制完 App 自己重启，团队和对话都在，「位置」里是新的数据位置，旧文件夹还在 | |
| 13.5 | 关闭窗口，再从托盘或 Dock 重新打开；最后从托盘选「退出 Anbot」 | 第一次关窗提示留在托盘继续运行，确认后窗口隐藏、引擎照常；点 Dock 图标或托盘「打开 Anbot」窗口回来；托盘「退出 Anbot」才完全退出 | |
| 13.6 | 装上一个发布版本的 App 并打开，等新版提示后点「下载」 | 打开这次 Release 的发布页；应用不自己安装新版 | |
| 13.7 | 装上一个发布版本的 App，把 `ANBOT_UPDATE_URL` 指向一份坏更新（zip 里没有 `Anbot.app`，或 `Anbot.app` 没有签名；把 `.sig` 改坏只会让下载失败，不出这张卡片），等它下载完、退出安装，再打开 App | 退出后旧版本仍在（换包脚本不删旧包）；重开时卡片写明失败原因（更新包不完整 / 签名没过），给出「重试」和「手动下载」；打开的是当前版本；「重试」会重新检查 | |

## 14. 手机 App（Android）

APK 用上传密钥签名（alias `upload`，v1 JAR + v2 + v3），密钥放在仓库的 `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS` 三个 secret 里。以后的每个 APK 都要用同一把密钥，否则 Android 不让覆盖安装。上传密钥的生成、base64 入库和本地出包步骤见 [release-signing.md](release-signing.md)。

| # | 步骤 | 期望 | 结果 |
|---|---|---|---|
| 14.1 | 发布 Release，等工作流传完文件 | Release 里有 `Anbot-<版本>-android.apk`，下载表里有 Android 一行 | |
| 14.2 | 在电脑的 Anbot 里打开 设置 → Connect → Phone，打开「手机访问」 | 服务器是 `wss://relay.an520.fun/v1/link`，状态变成已开 | |
| 14.3 | 在一台没装过 Anbot 的 Android 手机上，从 Release 页下载 APK 并安装，打开后用相机扫电脑上的二维码 | 能装上；扫码后配对成功，进入团队 | |
| 14.4 | 关掉 Wi-Fi，用移动数据给一个 Bot 发消息；打开一张聊天里的照片 | 收到回复；照片先显示预览，点开后显示原图 | |
| 14.5 | 装着上一个发布版本的 APK 时，装这一版 | 直接覆盖安装，配对还在 | |
