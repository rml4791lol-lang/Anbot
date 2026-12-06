# 改名迁移表：DS Bot → Anbot

- 日期：2026-12-06
- 相关：[#115](https://github.com/rml4791lol-lang/Anbot/issues/115)；[Superagent 骨架](2026-12-05-superagent-base.md)（项目里的 `.anbot/`）；[应用标识迁移](2026-11-26-app-identity-migration.md)（上一次改名，桌面应用的外壳）；ADR-001
- 状态：总指挥 2026-12-06 起草，负责人可以改。有意见就改这张表，重跑一遍改名。标「总指挥定」的是我取的读法。
- 代码：都还没改。改名分支只按本表做。

## 为什么

桌面应用的外壳已经叫 Anbot，里面还是旧名：插件包、命令、DSH 里的名字、环境变量、数据目录、手机端、MCP 工具前缀都带旧名。一个人用要记两套名字，给 Bot 的手册和给人的文档也对不上。负责人要一个名字，并且带上数据搬家。

改名是迁移，不是替换文字：环境变量和数据目录里有用户的数据。

## 规则

1. 目录和包名 `ds-bot` 改成 `an-bot`；其余名字一律用 `anbot` 一个词。
2. 数据只走新版本自己的迁移：先做能核对的备份，旧的文件夹原样留着当退路。
3. 旧名只留在三类地方：本表、来源说明、历史记录。由扫描脚本按名单查，名单外出现旧名就是必须修。
4. 别人的名字和外部地址不改：DSH 自己的 `DSH_*`、域名、上游仓库的地址、别人的应用标识。
5. 改名和产品改动分开提交。上游 DS-Bot 还用旧名，以后合并上游的改动时按改名跟踪：合并时开 `find-renames`，本机把 `merge.renameLimit` 调高。

## 名字表

处数是 2026-12-06 在主线上数出来的，不含锁文件。

### 1. 仓库和包

| 旧名 | 新名 | 在哪 |
|---|---|---|
| 目录 `ds-bot/`，包名 `ds-bot` | `an-bot/`，`an-bot` | 目录下 1,404 个文件；桌面应用对它的依赖；所有安装命令和文档链接 |
| `bin/ds-bot-cli.mjs`、`ds-bot-doctor.mjs`、`ds-bot-mcp.mjs` | `bin/anbot-cli.mjs`、`anbot-doctor.mjs`、`anbot-mcp.mjs` | 插件的命令行 |
| `ds-bot-link` | `anbot-link` | 手机链接服务 |
| `ds-bot-browser-plugins`、`ds-bot-browser-refs`、`ds-bot-browser-script`、`ds-bot-browser-task` | `anbot-browser-*`（后缀不变） | 浏览器扩展 |
| `ds-bot-test-harness` | `anbot-test-harness` | 单元测试用的 DSH 包 |
| `dsbot-mobile` | `anbot-mobile` | 手机应用 |
| `dsbot-engine` | `anbot-engine` | 桌面应用早期的窗口引擎，已从应用的配置里退役 |

生成的三个文件（`client.js`、`link.js`、`office.js`）不手改，改完源码重新构建。

### 2. DSH 里的名字

| 旧名 | 新名 | 在哪 |
|---|---|---|
| 配置名 `ds-bot` | `anbot` | `app/src/profile.mjs` 的 `PROFILE` 和包清单 |
| 配置文件夹 `profiles/ds-bot` | `profiles/anbot` | 应用自己的 DSH 主目录里；见「数据怎么搬」 |
| `ds-bot/web-search` | `an-bot/web-search` | 插件的登记 |
| 技能提供者 `ds-bot-profile` | `anbot-profile` | 同上 |
| `ds-bot-plugin-slot-`、`ds-bot-command-shield` | `anbot-plugin-slot-`、`anbot-command-shield` | 插件内部 |
| 文案的命名空间 `ds-bot` | `anbot` | 客户端 `i18n.js` |

### 3. 命令

| 旧 | 新 |
|---|---|
| `ds-bot`、`npx ds-bot` | `anbot`、`npx an-bot` |
| `ds-bot-mcp`、`ds-bot-doctor` | `anbot-mcp`、`anbot-doctor` |
| `npx -p ds-bot ds-bot-mcp` | `npx -p an-bot anbot-mcp` |
| `add ds-bot`、`path:/ds-bot` | `add an-bot`、`path:/an-bot` |

### 4. 环境变量

52 个，规则只有一条：前缀 `DS_BOT_` 或 `DSBOT_` 换成 `ANBOT_`，其余不变。

| 旧 → 新 | 旧 → 新 |
|---|---|
| `DS_BOT_HOME` → `ANBOT_HOME` | `DS_BOT_WORKSPACE` → `ANBOT_WORKSPACE` |
| `DS_BOT_SHELL_DATA` → `ANBOT_SHELL_DATA` | `DS_BOT_APP` → `ANBOT_APP` |
| `DS_BOT_APP_VERSION` → `ANBOT_APP_VERSION` | `DS_BOT_RUNTIME_DIR` → `ANBOT_RUNTIME_DIR` |
| `DS_BOT_RUNTIME_CACHE` → `ANBOT_RUNTIME_CACHE` | `DS_BOT_RUNTIME_DOWNLOAD_TIMEOUT_MS` → `ANBOT_RUNTIME_DOWNLOAD_TIMEOUT_MS` |
| `DS_BOT_PORT` → `ANBOT_PORT` | `DS_BOT_STATE` → `ANBOT_STATE` |
| `DS_BOT_CHECK` → `ANBOT_CHECK` | `DS_BOT_USER_DSH_HOME` → `ANBOT_USER_DSH_HOME` |
| `DS_BOT_SECRETS_PASSPHRASE` → `ANBOT_SECRETS_PASSPHRASE` | `DS_BOT_SECRETS_PASSPHRASE_FILE` → `ANBOT_SECRETS_PASSPHRASE_FILE` |
| `DS_BOT_UPDATE_URL` → `ANBOT_UPDATE_URL` | `DS_BOT_LIBRARY` → `ANBOT_LIBRARY` |
| `DS_BOT_API_TOKEN` → `ANBOT_API_TOKEN` | `DS_BOT_API_ENDPOINT` → `ANBOT_API_ENDPOINT` |
| `DS_BOT_PLUGIN_REGISTRY` → `ANBOT_PLUGIN_REGISTRY` | `DS_BOT_PACKAGE_MANAGER` → `ANBOT_PACKAGE_MANAGER` |
| `DS_BOT_PNPM` → `ANBOT_PNPM` | `DS_BOT_OFFICE_NODE` → `ANBOT_OFFICE_NODE` |
| `DS_BOT_COMPUTER_HELPER_HOME` → `ANBOT_COMPUTER_HELPER_HOME` | `DS_BOT_GOOGLE_OAUTH_CLIENT_ID` → `ANBOT_GOOGLE_OAUTH_CLIENT_ID` |
| `DS_BOT_GOOGLE_OAUTH_CLIENT_SECRET` → `ANBOT_GOOGLE_OAUTH_CLIENT_SECRET` | `DS_BOT_GITHUB_OAUTH_CLIENT_ID` → `ANBOT_GITHUB_OAUTH_CLIENT_ID` |
| `DS_BOT_APPLE_TEAM_ID` → `ANBOT_APPLE_TEAM_ID` | `DS_BOT_IOS_BUILD_NUMBER` → `ANBOT_IOS_BUILD_NUMBER` |
| `DSBOT_ANDROID_KEYSTORE` → `ANBOT_ANDROID_KEYSTORE` | `DSBOT_ANDROID_KEYSTORE_PASSWORD` → `ANBOT_ANDROID_KEYSTORE_PASSWORD` |
| `DSBOT_ANDROID_KEY_PASSWORD` → `ANBOT_ANDROID_KEY_PASSWORD` | `DSBOT_ANDROID_KEY_ALIAS` → `ANBOT_ANDROID_KEY_ALIAS` |
| `DSBOT_MCP_TOKEN` → `ANBOT_MCP_TOKEN` | `DSBOT_MCP_URL` → `ANBOT_MCP_URL` |
| `DSBOT_LINK_WEB_DIR` → `ANBOT_LINK_WEB_DIR` | `DSBOT_LINK_DATA` → `ANBOT_LINK_DATA` |
| `DSBOT_LINK_TRUST_PROXY` → `ANBOT_LINK_TRUST_PROXY` | `DSBOT_LINK_MAX_SOCKETS` → `ANBOT_LINK_MAX_SOCKETS` |
| `DSBOT_LINK_MAX_SOCKETS_PER_ADDRESS` → `ANBOT_LINK_MAX_SOCKETS_PER_ADDRESS` | `DSBOT_LINK_MAX_PUSHES_PER_HOUR` → `ANBOT_LINK_MAX_PUSHES_PER_HOUR` |
| `DSBOT_LINK_MAX_NEW_DEVICES_PER_HOUR` → `ANBOT_LINK_MAX_NEW_DEVICES_PER_HOUR` | `DSBOT_LINK_MAX_MB_PER_HOUR` → `ANBOT_LINK_MAX_MB_PER_HOUR` |
| `DSBOT_LINK_MAX_LINKS` → `ANBOT_LINK_MAX_LINKS` | `DSBOT_LINK_DEVICE_TTL_DAYS` → `ANBOT_LINK_DEVICE_TTL_DAYS` |
| `DSBOT_LINK_FCM_ALLOWED_HOSTS` → `ANBOT_LINK_FCM_ALLOWED_HOSTS` | `DSBOT_LINK_FCM_SERVICE_ACCOUNT` → `ANBOT_LINK_FCM_SERVICE_ACCOUNT` |
| `DSBOT_LINK_FCM_PROJECT_ID` → `ANBOT_LINK_FCM_PROJECT_ID` | `DSBOT_RUN_COOKIE` → `ANBOT_RUN_COOKIE` |
| `DSBOT_TEAM_DIR` → `ANBOT_TEAM_DIR` | `DSBOT_PLUGIN_DIR` → `ANBOT_PLUGIN_DIR` |
| `DSBOT_OWN_PID` → `ANBOT_OWN_PID` | `DSBOT_CLEAR_FOREIGN_LOCK` → `ANBOT_CLEAR_FOREIGN_LOCK` |

旧名留不留别名（总指挥定，负责人可改）：只有人在应用外面可能设过的名字继续认，共 9 个——`HOME`、`WORKSPACE`、`SHELL_DATA`、`UPDATE_URL`、`API_TOKEN`、`MCP_TOKEN`、`MCP_URL`、`API_ENDPOINT`、`PLUGIN_REGISTRY`。其余 43 个是应用自己传给子进程、或只在 CI 里设的，两端一起改，不留别名。别名集中放在一个小模块里读，0.0.8 删。清理环境变量时旧前缀也要一起剥掉。

### 5. MCP

| 旧名 | 新名 |
|---|---|
| 服务名 `dsbot` | `anbot` |
| 前缀 `mcp__dsbot` | `mcp__anbot` |
| 工具 `dsbot_list_bots`、`dsbot_list_groups`、`dsbot_send_to_bot`、`dsbot_send_to_group`、`dsbot_get_run`、`dsbot_cancel_run`、`dsbot_respond_run`、`dsbot_read_history`、`dsbot_read_memory`、`dsbot_write_memory`、`dsbot_emit_event` | 同名，前缀换成 `anbot_` |
| 资源地址 `dsbot://…` | `anbot://…` |
| 请求头 `x-dsbot-status`、`x-dsbot-run-id` | `x-anbot-status`、`x-anbot-run-id` |
| 插件工具 `prepare_ds_bot_issue`、`publish_ds_bot_issue` | `prepare_anbot_issue`、`publish_anbot_issue` |

外面按旧工具名写好的配置要自己改：旧名不留别名。

### 6. 技能

| 旧名 | 新名 |
|---|---|
| `ds-bot-manual` | `anbot-manual` |
| `ds-bot-plugin-dev` | `anbot-plugin-dev` |
| `ds-bot-maintenance` | `anbot-maintenance` |
| `report-ds-bot-issue` | `report-anbot-issue` |

文件夹、提供者名和文字里的叫法一起改。

### 7. 桌面应用内部

两端一起改，外面看不到，不留别名。

| 旧名 | 新名 | 在哪 |
|---|---|---|
| 通信频道前缀 `ds-bot:`（60 个频道） | `anbot:` | 主进程和预加载脚本 |
| 启动参数 `--ds-bot-origin`、`--ds-bot-caption`、`--ds-bot-material`、`--ds-bot-start` | `--anbot-*` | 主进程 |
| 页面全局 `dsBotApp`、`dsBotStart` | `anbotApp`、`anbotStart` | 预加载脚本、页面 |
| 样式类前缀 `dsb-`（60 个类名） | `bt-`（Anbot 现有的前缀，没有重名） | 窗口外壳的样式和脚本 |
| 服务名 `dsBotPlugins`、`dsBotBrowser` | `anbotPlugins`、`anbotBrowser` | 插件接口 |
| 类和函数 `DsBotRemote`、`DsBotNotifyHelper` 一类的 `DsBot*`、`publishDsBotIssue`、`prepareDsBotIssue`、`syncDsBotPackage` | `Anbot*`、`publishAnbotIssue`、`prepareAnbotIssue`、`syncAnbotPackage` | 宿主、手机原生代码、打包脚本 |
| 请求头 `DS-Bot-Plugin-Catalog/1` | `Anbot-Plugin-Catalog/1` | 插件目录 |
| 网站构建占位 `__DSBOT_VERSION__` | `__ANBOT_VERSION__` | 网站脚本 |
| 投影里的键 `dsBotAnchor` | `anbotAnchor` | 宿主 |

### 8. 存储里的键

| 旧名 | 新名 | 怎么迁 |
|---|---|---|
| 页面本地存储 `ds-bot:` 开头的 14 个键（未读、表情、草稿、偏好、侧栏、通知、浏览器宽度等） | `anbot:` 开头，后面不变 | 沿用现成的迁移（`storage.js` 的 `migrateStorage`）：把 `ds-bot:` 加进旧前缀名单，第一次打开时读旧键、写新键 |
| `ds-bot.browser.v2` | `anbot.browser.v2` | 同上，加进旧浏览器键的名单 |
| 手机网页的数据库 `dsbot.web.storage` | `anbot.web.storage` | 应用标识换了，手机上是一次新安装，不迁 |
| 手机的键 `dsbot.identity`、`dsbot.computer`、`dsbot.computers`、`dsbot.prefs`、`dsbot.lastChat`、`dsbot.seenAt`、`dsbot.noticeCursors`、`dsbot.link` | `anbot.*` | 同上，不迁 |

### 9. 手机端

| 旧名 | 新名 |
|---|---|
| 项目名（Expo slug）`dsbot` | `anbot` |
| 链接 scheme `dsbot` | `anbot`，同时继续认 `dsbot` |
| 链接 `dsbot://pair`、`dsbot://open` | `anbot://pair`、`anbot://open` |
| 应用标识 `io.github.fei2411.dsbot`（安卓包名、iOS 标识） | `io.github.rml4791lol-lang.anbot`（和桌面应用一样是自己的标识） |
| 系统服务包 `…dsbot.system`、文件提供者 `….dsbot.apkprovider`、广播动作 | 换成 `…anbot.*` |
| 通知渠道 `dsbot_needs_you`、`dsbot_replies`、`dsbot_background` | `anbot_*` |
| 偏好文件 `dsbot_native_notifications`，图标 `ic_dsbot_notification`，路径表 `dsbot_update_paths` | `anbot_native_notifications`、`ic_anbot_notification`、`anbot_update_paths` |
| 原生类 `DsBotNotifyHelper` 等 12 个，9 个文件 | `Anbot*` |

应用标识换掉的后果（总指挥定，负责人可改）：手机上这是一次新的安装，不能覆盖旧的。手机里的数据（配对、偏好、已读位置）不迁，重新扫一次码就好。保留旧标识可以在原地迁，但那个标识带着别人的名字和旧产品名。

### 10. CI、Docker、GitHub

| 旧名 | 新名 |
|---|---|
| 镜像标签 `ds-bot:test`、`ds-bot:dev-test`、`ds-bot:local`、`ds-bot:dev` | `anbot:*` |
| 构建产物 `ds-bot-image`；任务输出 `ds_bot`、`RUN_DS_BOT` | `anbot-image`；`anbot`、`RUN_ANBOT` |
| 编排里的服务名 `ds-bot` | `anbot` |
| 打包文件 `ds-bot.tgz`、安装标记 `ds-bot.release` | `an-bot.tgz`、`anbot.release` |
| 标签 `agent/dsbot`、`reviewed-by/dsbot`，分类值 `dsbot` | `agent/anbot`、`reviewed-by/anbot`，`anbot`；标签在 GitHub 上就地改名，历史还挂在这 |

### 11. 用户看得见的名字

界面文案（英文源和 7 份翻译）、两份 README、`docs/` 下的说明、给 Bot 的手册里，产品名 `DS Bot` 一律写成 `Anbot`。留下的只有「旧名留在哪些文件里」那一张单子。

## 不改的名字

| 名字 | 为什么 |
|---|---|
| DSH 自己的 `DSH_HOME`、`DSH_SECRET_*` 等 | 是 DSH 的，不是我们的 |
| 域名：登录用的客户端地址、手机中继和下载页的域名 | 是外部服务的地址，换域名要在仓库外面注册，不在这张表里做。列给负责人：要不要换成 Anbot 自己的域名 |
| 上游的插件登记表地址 | 外部仓库的地址。Bot 市场以后从 `Anbot-hub` 取，到那时再定 |
| `@deepseek-ai/ds-bot` | 上游的包名。留作别名，DSH 按这个名字找插件时还找得到 |
| 安装包的替换名单里的两个旧版包名 | 新安装包靠它替换旧安装 |
| 上一次改名留下的旧版名字（更早的产品名和包名） | 兼容读法，这次不碰 |
| 上游仓库的地址 | 历史和出处 |
| 遥测的字段 `dsBot` 和表的列 `ds_bot` | 接收端已经部署在线上，改字段要动部署。界面上显示成 Anbot |
| 进程保护名单里的 `dsbot` | 旧安装还在的机器上要继续认 |
| 录下来的测试样本和验收证据 | 改了就不是当时的记录 |
| 复用登记里的字段 `existingDsBot` | 快照，改了就不是证据 |

## 旧名留在哪些文件里（扫描名单）

扫描脚本（`scripts/scan.mjs`）照上一次改名的做法加规则：每个旧名一条，出现就是必须修。只放过两类地方。

**整份文件放过的名单：**

- 本表。
- 来源说明：`NOTICE`、`docs/reuse/`、`CODE_REUSE_MAP.md`、`THIRD_PARTY_COMPONENTS.md`、`THIRD_PARTY_NOTICES.md`。
- 历史记录：`CHANGELOG.md`、上一次改名的记录、`docs/research/` 和 `docs/superpowers/plans/` 里带日期的材料。
- 录下来的样本和验收证据。

**写明是旧版的那一行**（行里带「旧版」或 legacy，任何文件都行）。认旧数据的代码靠这一条，每一行都要写明：`app/src/legacy.mjs`、`app/src/place.mjs`、`app/src/updates.mjs` 的回退、`storage.js` 的旧键名单、插件登记里的上游别名、安装包的替换名单、环境变量别名模块、本表的扫描规则。讲出处时提到上游仓库地址的那几行也一样。

其余文档都算活的：路径和链接改成新的，产品名改成 Anbot。设计说明和决策记录也在其内——它们是现在还要照着做的东西，读的人不该看到两个名字。`docs/research/` 和 `docs/superpowers/plans/` 留到全仓清理那一轮再决定删不删。

## 数据怎么搬

应用的数据目录就是它自己的 DSH 主目录（`main.mjs` 把它交给 `DSH_HOME`），里面有团队数据（`bot/` 下的名册、密钥、群、记忆、学习）、台账、会话记录、应用自己的配置文件夹。

| 情况 | 做法 |
|---|---|
| 默认安装，数据在 `~/.ds-bot` | 上一个版本沿用了旧位置，外壳数据里的 `locations.json` 记的就是它（`app/src/first-run.mjs` 的 `chooseLocations`）。新版本第一次启动：记住的位置是旧的默认主目录，并且 `~/.anbot` 还不存在，就用现成的搬数据逻辑（`app/src/move-data.mjs` 的 `copyData`：先在旁边拼出完整的一份，拼好了才改叫新名字）复制到 `~/.anbot`，核对清单，把 `locations.json` 改指新位置，再像「换个位置」那样自己重启。旧文件夹一个字节不动，留在原地当退路。`~/.anbot` 已经被占着就不搬，照旧用旧位置，在启动页上说一句。 |
| 用户自己选过位置 | 文件夹名字不是旧名，不搬。下面的步骤在原地做。 |

复制的时候同时做三件事，这是「能核对的备份」：

1. 给旧文件夹写一份清单：每个文件的相对路径、大小、sha256，存到新位置的 `archive/pre-anbot-rename-<时间>/manifest.json`。
2. 复制完逐个文件对清单，全对上才算搬完；有一个对不上就停下，不动旧文件夹。
3. 写一页 `RESTORE.txt`：怎么退回去（装回上一个版本，它还认旧文件夹）。

搬完以后，在新位置里做四步改名，每步都先记进同一个 `archive/` 文件夹：

| 步 | 做什么 | 怎么核对 |
|---|---|---|
| 配置文件夹 | `profiles/ds-bot` 改名成 `profiles/anbot`，清单里的包名和包清单一起改 | 应用能加载自己的包，少一个就报错不启动（现成的检查） |
| Bot 浏览器的登录状态 | 分区名从 `ds-bot-browser-<哈希>` 换成 `anbot-browser-<哈希>`（`app/src/bot-browser.mjs` 的 `partitionOf`），并把硬盘上对应的文件夹改名，在开任何窗口之前做。文件夹存在哪里由 Electron 定，实现时先核对 | 改了几个记一行；改名只是换目录名，退回去再改回来 |
| 页面本地存储 | 客户端第一次打开时按旧前缀名单迁 | 现成的测试 |
| 数据里记下的路径 | 名册、项目记录、位置记录里指向旧位置的绝对路径，逐条改指新位置 | 改之前那份就在 `archive/` 里；改完每条都能打开 |

安装脚本 `install-local.sh` 的默认值改成 `/Applications/Anbot.app` 和 `~/.anbot`。旧的备份不动，新的备份写到 `~/.anbot/archive/`。

## 旧工作区怎么认

- 默认工作文件夹：新的叫 `~/Anbot`，旧的 `~/DS Bot` 留在原地，照旧认（现成的逻辑）。
- 数据目录：新位置 `~/.anbot`；旧位置按上面搬。
- 项目里的 `.ds-bot/`（检查结果、标准、集成、规则、改动记录）：新版本先读 `.anbot/`，没有再读 `.ds-bot/`；写只写 `.anbot/`。用户项目里的旧文件夹不改名——那是别人仓库里的文件（总指挥定，负责人可改）。
- 外壳数据 `…/Application Support/DS Bot` 一类是上一次改名的事，这次不碰。

## 旧手机端怎么认

- 手机和电脑握手时带 `clientVersion`。低于改名那一版的，电脑端显示「手机端有新版本」和发布页的链接；在换好之前照常能用。
- 新应用同时认 `anbot://` 和 `dsbot://`，以前发出去的链接和二维码还能打开新应用。
- 电脑端生成的新链接用 `anbot://`，旧应用不认。所以旧手机端要先装新应用，再重新扫码。
- 应用标识换了，手机上新旧并存：新的配对好以后，在 设置 → 手机 里把旧的配对去掉，再删旧应用。

## 旧团队怎么处理

对所有用户生效，在新版本第一次启动时做一次，做完在团队状态里记一个标记，不再做第二次。只在 DSH 里装插件、没装桌面应用的，由插件第一次加载时做同样的事。

1. **完整备份。** 把旧团队完整复制到 `<数据目录>/archive/pre-anbot-rename-<时间>/team/`：名册、每个 Bot 的配置和记忆、群、工单、目标、任务、台账、治理记录。带清单（路径、大小、sha256）和退回说明。默认安装的机器上，旧数据文件夹本身也原样留着。
2. **清掉旧 Bot。** 名册里的成员和主 Bot 全部移除。
3. **建 Anbot。** 像第一次运行那样建好 Anbot 自己的 Bot。
4. **建一个负责人 Bot。** 它是第二个主 Bot，名字先叫「负责人」。
5. **用户改过、还在用的 Bot 留下来，转成专业 Bot**（这是读法，给负责人过目）。怎么认「改过」和「还在用」，用代码判断，不问模型：
   - 改过：名字、指令、岗位、模型或思考强度和它来自的预设不一样，或者它是用户自己建的而不是从预设复制的。
   - 还在用：最近 30 天有对话（总指挥定）。
   - 留下来的归到新的负责人下面，类别跟它的预设走（没有预设的归通用），工作文件夹、记忆、指令都保留。专业 Bot 不和用户对话，它们以前的聊天不再出现在左栏，记录还在。
6. **负责人自己的旧 Bot 全清。** 迁移那一页有一个开关「保留我改过还在用的 Bot」，默认开着；负责人在自己的机器上关掉它。

旧对话都还在盘子上，迁完能读。哪些要在界面上看得到、放在哪，等界面那一段定。

## 负责人 Bot 的名字

- 迁移建出来的负责人 Bot 先显示「负责人」。
- 名字是一处设置，改一处全文生效。
- 候选（人类职业名，安静耐看，不像专业 Bot 的名字）：守塔人、领航员（负责人留的两个）；引水员、舵手、点灯人、守夜人、向导、领事（负责人给的起头）；瞭望员、掌灯人、观星者、航标员（我补的）。定下来以后改默认值。

## 做完的标准和怎么验

| 标准 | 怎么验 |
|---|---|
| 旧名只在扫描名单里 | 扫描脚本的规则；名单外为零 |
| 测试、lint、冒烟全绿 | 门禁和冒烟；三个生成的文件是构建结果 |
| 桌面端能启动并读到旧数据 | 台架上用上一个版本的包生成一份数据，复制一份再升级：文件夹搬到位、清单逐个对上、Bot 浏览器的登录还在、旧对话能读 |
| 旧团队：备份在、旧 Bot 清掉、负责人 Bot 在 | 同一次升级里看；再把备份交给上一个版本打开一次，确认能恢复 |
| 手机端 | 新包装得上、扫得上码；`dsbot://` 的链接还能打开新应用 |
| 退路 | 上一个版本仍能打开原样的旧文件夹 |

台架用的是副本，不碰任何人正在用的数据。

## 改名分支怎么做

1. 脚本做机械部分：按上表替换文字（长的先换），文件夹和文件用 `git mv`。一步一个提交。
2. 重新构建三个生成的文件。
3. 迁移代码：桌面应用（搬数据、四步改名、旧团队）和插件（DSH 里单独装的那条路）。
4. 扫描规则。
5. 文档扫一遍：链接、路径、产品名。
6. 测试、冒烟、台架升级一遍。
7. 发版，在 #115 说一声。

## 变更

- 2026-12-06：初版。总指挥起草，负责人可以改。
