# 改名迁移表：DS Bot → Anbot

- 日期：2026-12-06
- 相关：[#115](https://github.com/rml4791lol-lang/Anbot/issues/115)；[Superagent 骨架](2026-12-05-superagent-base.md)（项目里的 `.anbot/`）；[应用标识迁移](2026-11-26-app-identity-migration.md)（上一次改名，桌面应用的外壳）；ADR-001
- 状态：总指挥 2026-12-06 起草，负责人可以改。有意见就改这张表，重跑一遍改名。标「总指挥定」的是我取的读法。
- 代码：页面本地存储的迁移已经在 0d4f7df8d（2026-12-10）落地；包名和插件文件夹仍叫 `ds-bot`（87c0592d2）。下面标「待实现」的是还没做的部分，其余写的是仓库里已有的做法；改名分支只按本表做。

## 为什么

桌面应用的外壳已经叫 Anbot，里面还是旧名：插件包、命令、DSH 里的名字、环境变量、数据目录、手机端、MCP 工具前缀都带旧名。一个人用要记两套名字，给 Bot 的手册和给人的文档也对不上。负责人要一个名字，并且带上数据搬家。

改名是迁移，不是替换文字：环境变量和数据目录里有用户的数据。

## 规则

1. 目录和包名 `ds-bot` 改成 `an-bot`；其余名字一律用 `anbot` 一个词。
2. 应用不碰负责人正在用的数据。只有两个例外：升级时的改名，和旧团队数据的搬；两件都只走新版本自己的逻辑，都先做备份。搬数据的，旧的文件夹原样留着当退路；在原地改的，动手之前先做一份能核对的备份（见「数据怎么搬」）。
3. 旧名只留在三类地方：本表、来源说明、历史记录。由扫描脚本按名单查，名单外出现旧名就是必须修。
4. 别人的名字和外部地址不改：DSH 自己的 `DSH_*`、域名、上游仓库的地址、别人的应用标识。
5. 改名和产品改动分开提交；改名分支不改产品行为，三层安排不在里面。上游 DS-Bot 还用旧名，以后合并上游的改动时按改名跟踪：合并时的改名识别是 `merge.renameLimit`，本机把它调高；看 diff 时加 `-M`。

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
| 配置名 `ds-bot` | 配置名 `anbot`（配置文件夹 `profiles/anbot`）；包名 `an-bot`（`BUNDLES` 和配置清单） | `app/src/profile.mjs` 的 `PROFILE`、`BUNDLES` |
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

52 个，新名的规则只有一条：前缀 `DS_BOT_` 或 `DSBOT_` 换成 `ANBOT_`，其余不变。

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

旧名留不留别名（总指挥定，负责人可改）：人在应用外面（包括自己部署的中继和 CI）可能设过的名字继续认，共 24 个，逐个列出——`DS_BOT_HOME`、`DS_BOT_WORKSPACE`、`DS_BOT_SHELL_DATA`、`DS_BOT_UPDATE_URL`、`DS_BOT_API_TOKEN`、`DS_BOT_API_ENDPOINT`、`DS_BOT_SECRETS_PASSPHRASE`、`DS_BOT_SECRETS_PASSPHRASE_FILE`、`DS_BOT_PLUGIN_REGISTRY`、`DSBOT_MCP_TOKEN`、`DSBOT_MCP_URL`、`DSBOT_LINK_DATA`、`DSBOT_LINK_WEB_DIR`、`DSBOT_LINK_TRUST_PROXY`、`DSBOT_LINK_MAX_SOCKETS`、`DSBOT_LINK_MAX_SOCKETS_PER_ADDRESS`、`DSBOT_LINK_MAX_LINKS`、`DSBOT_LINK_MAX_NEW_DEVICES_PER_HOUR`、`DSBOT_LINK_MAX_MB_PER_HOUR`、`DSBOT_LINK_MAX_PUSHES_PER_HOUR`、`DSBOT_LINK_DEVICE_TTL_DAYS`、`DSBOT_LINK_FCM_SERVICE_ACCOUNT`、`DSBOT_LINK_FCM_PROJECT_ID`、`DSBOT_LINK_FCM_ALLOWED_HOSTS`。其余 28 个由应用自己传给子进程、或只在仓库内部的脚本里用，两端一起改，不留别名。别名集中放在一个小模块里读，0.0.8 删；发版说明里写明旧名只认到 0.0.8。清理环境变量时旧前缀也要一起剥掉。

### 5. MCP

| 旧名 | 新名 |
|---|---|
| 服务名 `dsbot` | `anbot` |
| 前缀 `mcp__dsbot` | `mcp__anbot` |
| 工具 `dsbot_list_bots`、`dsbot_list_groups`、`dsbot_send_to_bot`、`dsbot_send_to_group`、`dsbot_get_run`、`dsbot_cancel_run`、`dsbot_respond_run`、`dsbot_read_history`、`dsbot_read_memory`、`dsbot_write_memory`、`dsbot_emit_event` | 同名，前缀换成 `anbot_` |
| 资源地址 `dsbot://…` | `anbot://…` |
| 请求头 `x-dsbot-status`、`x-dsbot-run-id` | `x-anbot-status`、`x-anbot-run-id` |
| 插件工具 `prepare_ds_bot_issue`、`publish_ds_bot_issue` | `prepare_anbot_issue`、`publish_anbot_issue` |

外面按旧工具名写好的配置要自己改：旧名不留别名（总指挥定，负责人可改）。

### 6. 技能

| 旧名 | 新名 |
|---|---|
| `ds-bot-manual` | `anbot-manual` |
| `ds-bot-plugin-dev` | `anbot-plugin-dev` |
| `ds-bot-maintenance` | `anbot-maintenance` |
| `report-ds-bot-issue` | `report-anbot-issue` |

文件夹、提供者名和文字里的叫法一起改。

### 7. 桌面应用内部

两端一起改，外面看不到，不留别名（总指挥定，负责人可改）。

| 旧名 | 新名 | 在哪 |
|---|---|---|
| 通信频道前缀 `ds-bot:`（2026-12-06 在 `app/src/` 数出 66 个完整的频道名；另有一个拼接用的前缀 `ds-bot:app-picker-`，`app/src/preload.cjs:249` 用它拼出四个名字，这四个在主进程里各有一条，已经算在 66 里） | `anbot:` | 主进程和预加载脚本 |
| 启动参数 `--ds-bot-origin`、`--ds-bot-caption`、`--ds-bot-material`、`--ds-bot-start` | `--anbot-*` | 主进程 |
| 页面全局 `dsBotApp`、`dsBotStart` | `anbotApp`、`anbotStart` | 预加载脚本、页面 |
| 样式类前缀 `dsb-`（60 个类名） | `bt-`（Anbot 现有的前缀，没有重名） | 窗口外壳的样式和脚本 |
| 服务名 `dsBotPlugins`、`dsBotBrowser` | `anbotPlugins`、`anbotBrowser` | 插件接口 |
| 类和函数 `DsBotRemote`、`DsBotNotifyHelper` 一类的 `DsBot*`、`publishDsBotIssue`、`prepareDsBotIssue`、`syncDsBotPackage` | `Anbot*`、`publishAnbotIssue`、`prepareAnbotIssue`、`syncAnbotPackage` | 宿主、手机原生代码、打包脚本 |
| 请求头 `DS-Bot-Plugin-Catalog/1` | `Anbot-Plugin-Catalog/1` | 插件目录 |
| 网站构建占位 `__DSBOT_VERSION__` | `__ANBOT_VERSION__` | 网站脚本 |
| 投影里的键 `dsBotAnchor` | `anbotAnchor` | 宿主 |

`app/src/host-process.mjs` 已经有 `anbot:work-activity`（以及它的 `anbot:work-activity-result`）；改名后的频道不要和它们重名。

### 8. 存储里的键

| 旧名 | 新名 | 怎么迁 |
|---|---|---|
| 页面本地存储 `ds-bot:` 开头的 14 个键（未读、表情、草稿、偏好、侧栏、通知、浏览器宽度等） | `anbot:` 开头，后面不变 | 沿用现成的迁移（`ds-bot/src/client/storage.js` 的 `migrateStorage`）：把 `ds-bot:` 加进旧前缀名单，第一次打开时读旧键、写新键。`migrateStorage` 只走 `STORAGE` 这份名单，里面是其中 12 个；另外两个写在别处——`ds-bot:notify`（`notify.js` 的 `NOTIFY_KEY`）和 `ds-bot:settings-tour-v1`（`settings-tour.js` 的 `TOUR_SEEN_KEY`）——要并进这份名单一起迁，否则通知的开关和「看过引导」的标记丢了。`ds-bot:` 前缀已经加进 `LEGACY_PREFIXES`（0d4f7df8d）；这两个键还没并进 `STORAGE`，这一半**待实现** |
| `ds-bot.browser.v2` | `anbot.browser.v2` | 整个值从旧键搬到新键，不解析。`ds-bot/src/client/storage.js` 的 `migrateBrowsers` 只认 v1 的一页一 Bot，把 v2 加进 `LEGACY_BROWSER_KEYS` 会被当成 v1、写回一个空标签；第一次打开时原样搬，测试见「做完的标准」。已实现：`LEGACY_BROWSER_V2`（`ds-bot/src/client/storage.js:27`）在 `migrateBrowsers` 里原样搬（`:40-51`），不再是待实现 |
| 手机网页的数据库 `dsbot.web.storage` | `anbot.web.storage` | 应用标识换了，手机上是一次新安装，不迁 |
| 手机的键 `dsbot.identity`、`dsbot.computer`、`dsbot.computers`、`dsbot.prefs`、`dsbot.lastChat`、`dsbot.seenAt`、`dsbot.noticeCursors`、`dsbot.link` | `anbot.*` | 同上，不迁 |

### 9. 手机端

| 旧名 | 新名 |
|---|---|
| 项目名（Expo slug）`dsbot` | `anbot` |
| 链接 scheme `dsbot` | `anbot`，同时继续认 `dsbot` |
| 链接 `dsbot://pair`、`dsbot://open` | `anbot://pair`、`anbot://open` |
| 旧的应用标识（安卓包名、iOS 标识；带着上游作者的个人账号名，这里不写出来） | `io.github.rml4791lol-lang.anbot`（和桌面应用一样是自己的标识） |
| 系统服务包 `…dsbot.system`、文件提供者 `….dsbot.apkprovider`、广播动作 | 换成 `…anbot.*` |
| 通知渠道 `dsbot_needs_you`、`dsbot_replies`、`dsbot_background` | `anbot_*` |
| 偏好文件 `dsbot_native_notifications`，图标 `ic_dsbot_notification`，路径表 `dsbot_update_paths` | `anbot_native_notifications`、`ic_anbot_notification`、`anbot_update_paths` |
| 原生类 `DsBotNotifyHelper` 等 12 个，9 个文件 | `Anbot*` |

应用标识换掉的后果（这是要负责人认的代价，总指挥定，负责人可改）：手机上这是一次新的安装，不能覆盖旧的；手机里的数据（配对、偏好、已读位置）不迁，也没有备份，手机要重新扫一次码。保留旧标识可以在原地迁，但那个标识带着别人的名字和旧产品名。

### 10. CI、Docker、GitHub

| 旧名 | 新名 |
|---|---|
| 镜像标签 `ds-bot:test`、`ds-bot:dev-test`、`ds-bot:local`、`ds-bot:dev` | `anbot:*` |
| 构建产物 `ds-bot-image`；任务输出 `ds_bot`、`RUN_DS_BOT` | `anbot-image`；`anbot`、`RUN_ANBOT` |
| 编排里的服务名 `ds-bot` | `anbot` |
| 打包文件 `ds-bot.tgz`、安装标记 `ds-bot.release` | `an-bot.tgz`、`an-bot.release`（`docker/dev-supervisor.mjs` 里写死的 `node_modules/ds-bot`、`ds-bot.release` 一起改） |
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
- 历史记录：`CHANGELOG.md`、上一次改名的记录、`docs/research` 和 `docs/superpowers/plans` 里带日期的材料。
- 录下来的样本和验收证据。

**写明是旧版的那一行**（行里带「旧版」或 legacy，任何文件都行）。认旧数据的代码靠这一条，每一行都要写明：`app/src/legacy.mjs`、`app/src/place.mjs`、`app/src/updates.mjs` 的回退、`storage.js` 的旧键名单、插件登记里的上游别名、安装包的替换名单、环境变量别名模块、本表的扫描规则。讲出处时提到上游仓库地址的那几行也一样。

其余文档都算活的：路径和链接改成新的，产品名改成 Anbot。设计说明和决策记录也在其内——它们是现在还要照着做的东西，读的人不该看到两个名字。`docs/research` 和 `docs/superpowers/plans` 留到全仓清理那一轮再决定删不删。

## 数据怎么搬

应用的数据目录就是它自己的 DSH 主目录（`main.mjs` 把它交给 `DSH_HOME`），里面有团队数据（`bot/` 下的名册、密钥、群、记忆、学习）、台账、会话记录、应用自己的配置文件夹。

| 情况 | 做法 |
|---|---|
| 从旧版本升上来的默认安装，数据还在 `~/.ds-bot` | 今天的默认位置已经是 `~/.anbot`（`app/src/place.mjs` 的 `DEFAULT_DATA_HOME`）；`defaultPlaces()` 只在 `~/.anbot` 不存在、而旧默认位置（`~/.ds-bot` 数据文件夹或 `~/DS Bot` 工作文件夹）还在时，才回退到旧位置。新版本第一次启动时，`locations.json` 记住的（`app/src/first-run.mjs` 的 `chooseLocations`）或回退到的数据目录还是 `~/.ds-bot`，而 `~/.anbot` 不存在，就用现成的搬数据逻辑（`app/src/move-data.mjs` 的 `copyData`：先在旁边拼出完整的一份，拼好了才改叫新名字）复制到 `~/.anbot`，核对清单，把 `locations.json` 改指新位置，再像「换个位置」那样自己重启。旧文件夹一个字节不动，留在原地当退路。`~/.anbot` 已经被占着就不搬，照旧用旧位置，在启动页上说一句（总指挥定，负责人可改）。这条第一次启动的搬数据路线**待实现**：现在 `copyData` 只在用户点「换个位置」时走（`app/src/main.mjs:1335-1393`）。 |
| 位置不是旧默认名（用户自己选的，或升级前就已经在 `~/.anbot`） | 文件夹名字不是旧名，不搬，四步在原地做。原地改没有那份不动的旧文件夹当退路，所以动手之前先做同样能核对的备份（总指挥定，负责人可改）。要改名或改动内容的东西在两个地方：数据文件夹里的（`profiles/ds-bot`、名册、项目记录、位置记录），和外壳数据里的（`locations.json`、`host-port.json`、Electron 放 Bot 浏览器登录状态的分区文件夹，以及页面本地存储的 `Local Storage`）。两个地方各写一份清单（每个文件的相对路径、大小、sha256），把这些要动的东西各复制一份进数据文件夹的 `archive/pre-anbot-rename-<时间>/`（外壳数据来的放在它下面的 `shell/`，按原来的相对路径），复制完逐个对清单，全对上才开始第一步。`Local Storage` 必须在团队窗口第一次打开之前备份：`migrateStorage` 把 `ds-bot:` 开头的键复制成新键后删掉旧键（`ds-bot/src/client/storage.js:59-66`），`ds-bot.browser.v2` 也会搬走；不备份，退回去时上一个版本找不到这些键。两个版本只有用同一个端口时才是同一个 origin：端口记在外壳的 `host-port.json` 里，`hostPort()` 启动时只在记下的端口还空着时沿用它，被占就另选一个空闲端口并写回文件（`app/src/host-port.mjs:30-38`）。所以 `host-port.json` 也要备份；退回去时把它一起放回，页面就在文件记的地址 `http://127.0.0.1:<端口>` 打开，同一份 `Local Storage` 才能还给上一个版本。不放回、或那个端口又正好被占着，应用会再换一个端口，页面存储跟着换到新 origin，旧键就读不到。有一个对不上就什么都不改，照旧用旧名启动，在启动页上说一句。 |

搬数据的时候同时做四件事，这是「能核对的备份」。这四步说的是搬数据那条路，只有一份清单；原地改的那条路见上表，两个地方各有一份清单，备份都在数据文件夹的 `archive/` 里：

1. 给旧文件夹写一份清单：每个文件的相对路径、大小、sha256，存到新位置的 `archive/pre-anbot-rename-<时间>/manifest.json`。
2. 复制完逐个文件对清单，全对上才算搬完；有一个对不上就停下，不动旧文件夹。
3. 把外壳数据的 `Local Storage` 文件夹复制进新位置的 `archive/pre-anbot-rename-<时间>/shell/`，行里带 `shell/` 前缀列进同一份清单：它不在旧数据文件夹里，`copyData` 不会带上；新客户端第一次打开会把 `ds-bot:` 的键搬成新键并删掉旧的（`ds-bot/src/client/storage.js:59-66`），`ds-bot.browser.v2` 也在内。这一步和 `locations.json` 的备份都在重启、新客户端打开之前做。
4. 写一页 `RESTORE.txt`，按顺序：**先把应用退出**（`Local Storage` 是 LevelDB，开着的时候复制不算数）；把新文件夹挪到一边；从挪到一边的文件夹里的 `archive/pre-anbot-rename-<时间>/` 把 `locations.json` 和 `host-port.json` 放回外壳数据，把 `shell/Local Storage` 放回外壳数据；把 Bot 浏览器的分区文件夹改回旧名（`app/src/bot-browser.mjs:13` 的 `partitionOf` 只换前缀；`Partitions/` 下的子路径实现时先核对）；装回上一个版本——它打开的是没动过的旧文件夹，页面在 `host-port.json` 记的地址打开。

原地改的那条路写的是原地版的 `RESTORE.txt`，按顺序：把改过名的文件夹和文件改回旧名（数据文件夹里的 `profiles/anbot` 改回 `profiles/ds-bot`，外壳数据里 Bot 浏览器的分区文件夹改回旧名）；从 `archive/pre-anbot-rename-<时间>/` 把改过内容的那几份放回原处，外壳数据来的（`shell/` 下的，含 `locations.json`、`host-port.json` 和 `Local Storage`）放回外壳数据；装回上一个版本。放回 `Local Storage` 前应用要退出：它是 LevelDB，开着的时候复制不算数。

在改 `locations.json` 之前，先把它和 `host-port.json` 复制进 `archive/pre-anbot-rename-<时间>/`（搬数据的都放在根上，页面 `Local Storage` 的副本在 `shell/` 下；原地改的都放在 `shell/` 下，和其余外壳数据的副本在一起）：退回去的时候要把它们放回外壳数据（上一个版本先读 `locations.json`，读不到时又会先认已经存在的 `~/.anbot`；`host-port.json` 决定页面在哪个地址打开）。默认安装时，真正能回去的是那个原封不动的旧文件夹——新版本不再写它；新位置这份副本（带 `archive/` 里的清单）是第二份，供核对和找回单个文件。

四步改名在备份做完之后才做，每做一步记进同一个 `archive/` 文件夹。第一步（配置文件夹）要提前：新版本第一次加载配置之前必须做完——搬数据的，在副本还在旁边拼的时候就改；在原地的，备份做完、启动时先改再加载。`app/src/main.mjs` 的 `boot()` 一上来就建 `profiles/<PROFILE>`（`profileDir()`），晚一步就会用一个空的 `profiles/anbot` 顶掉旧的——不能等重启以后再做。其余三步仍按表里的时机做。

| 步 | 做什么 | 怎么核对 |
|---|---|---|
| 配置文件夹 | `profiles/ds-bot` 改名成 `profiles/anbot`，清单里的包名 `ds-bot` 改成 `an-bot`；在副本还在旁边拼的时候做（不搬的在启动时先做） | 应用能加载自己的包，少一个就报错不启动（现成的检查） |
| Bot 浏览器的登录状态 | 分区从 `persist:ds-bot-browser-<哈希>` 换成 `persist:anbot-browser-<哈希>`（`app/src/bot-browser.mjs` 的 `partitionOf`），并把硬盘上对应的文件夹改名，在开任何窗口之前做。这个文件夹在外壳数据里：Electron 的会话数据目录就是外壳数据（`app/src/legacy.mjs` 把两者设成同一处）；里面的子路径由 Electron 定，实现时先核对 | 改了几个记一行；改名只是换目录名，退回去再改回来 |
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

## 旧团队怎么搬

旧团队原样保留，不重建（总指挥定，负责人可改）：搬数据的机器上，它跟着整份复制到新位置（见「数据怎么搬」）；其余机器上，它就留在原来的数据目录里。名册、每个 Bot 的设置和记忆、群、工单、目标、任务、台账、会话，全都在。Bot 的 id 不变，所以不需要新旧 id 的映射。不删任何 Bot，不建任何 Bot；第一个主 Bot 还是第一个主 Bot。

把 Bot 分成三层（Anbot、负责人、专业 Bot）是产品改动，属于「Super-agent 层对表」（`docs/plans/2026-12-06-superagent-layer.md`，随 #145 进主线，这个分支上还没有）：在改名之后单独做，自己带备份，做之前先给负责人看（总指挥定，负责人可改）。这个改名不建 Bot，也不改 Bot 的名字。

旧对话都还在盘子上，迁完能读。哪些要在界面上看得到、放在哪，等界面那一段定。

## 负责人 Bot 的名字（留给后面的三层安排）

- 三层安排那一步建出来的负责人 Bot 先显示「负责人」；这次改名不建 Bot，也不改任何 Bot 的名字。
- 名字是一处设置，改一处全文生效。
- 候选（人类职业名，安静耐看，不像专业 Bot 的名字）：守塔人、领航员（负责人留的两个）；引水员、舵手、点灯人、守夜人、向导、领事（负责人给的起头）；瞭望员、掌灯人、观星者、航标员（我补的）。定下来以后改默认值。

## 做完的标准和怎么验

| 标准 | 怎么验 |
|---|---|
| 旧名只在扫描名单里 | 扫描脚本的规则；名单外为零 |
| 测试、lint、冒烟全绿 | 门禁和冒烟；三个生成的文件是构建结果 |
| 旧布局升级样本 | 用旧 `state.json`、`locations.json`、`profiles/ds-bot`、`ds-bot.browser.v2` 和 `Local Storage` 的样本，在旧默认位置和自选位置各升一次：旧 Bot 的会话、群、工单都找得到，Bot 浏览器的标签还在，页面的未读、草稿和偏好也还在；按 `RESTORE.txt` 退回去以后，上一个版本能打开原来的数据，页面的旧键也在 |
| 桌面端能启动并读到旧数据 | 同一份旧布局样本升级后：文件夹搬到位、清单逐个对上、Bot 浏览器的登录还在、旧对话能读 |
| 旧团队原样搬过去 | 同一次升级里看：名册、群、工单、目标、任务、会话都还在，每个 Bot 的 id 不变 |
| 环境变量别名 | 跑别名测试，24 个旧名逐个测，不是只抽三个：改名后每个旧名仍能读到 |
| 手机端 | 新包装得上、扫得上码；`dsbot://` 的链接还能打开新应用 |
| 退路：搬数据的 | 旧默认布局的副本上走一遍新版本的第一次启动：数据搬到新位置、清单和 `locations.json` 对上、旧文件夹没动过；按搬数据版的 `RESTORE.txt` 退回，上一个版本打开的是旧文件夹，页面在 `host-port.json` 记的地址打开，Bot 浏览器的登录还在，页面的未读、草稿、偏好都回来了 |
| 退路：原地 | 数据文件夹和外壳数据各一份副本，照原地版的 `RESTORE.txt` 走一遍；上一个版本打开的是两份副本，两处的备份清单逐项对上（只核对清单里的文件，不是整份文件夹），页面在 `host-port.json` 记的地址打开，页面的未读、草稿、偏好都回来了 |

### 回退演练的台架怎么搭

- **样本是台架自己做的一份一次性数据。** 用上一个版本（回退时要装回的那个版本）在终端第一次启动生成；数据、工作文件夹和外壳数据都落在样本文件夹里，不从任何人在用的数据上复制。样本里不建指向样本外面的项目文件夹（`state.json` 的 `workDir`、`extraDirs` 都在样本里）。
- **样本必须是一个用过的团队，不是空白的第一次启动。** 空白样本只有空状态（`ds-bot/src/host/store.js:42`，没有 `workspaceId`，也没有 `roomBatches`；`store.js:305-338` 的 `adopt` 只补默认值），没有会话、群批次和浏览器登录，表里的「旧布局升级样本」「旧团队原样搬过去」和 `settleRoomBatches` 都走不到。建队和第一次启动用同一套一次性环境（下面那组变量），任何一步都不打开真实数据；模型用 mock：另起 `MOCK_PORT=<端口> node ds-bot/dev/mock-llm.mjs`，启动环境里 `DEEPSEEK_BASE_URL=http://127.0.0.1:<端口>/v1`、`DEEPSEEK_API_KEY=mock-key`，不设任何真实密钥：
  1. 让应用自己建出第一个主 Bot（空白团队的 `bootstrap` 会建，`ds-bot/src/features/team/host/roster.js:1725-1736`），在它的对话框里聊一句，留下一个 Bot 会话。
  2. 对主 Bot 发两次 mock 的 `创建 一个 叫 <名字> 的 bot`（一次只建一个 Bot，见 `ds-bot/dev/mock-llm.mjs`，不需要密钥），建出 <A> 和 <B>；再发 `建群 <群名>: <主 Bot>, <A>, <B>`，留下群和群会话。
  3. 在群里留下一个批次：在主 Bot 的对话框里发 `群发回报 <群名>: @<B> 干活 60，@<A> 说一句`。这一行同时点名两个成员，落在同一批里（mock 的 `讨论` 只让成员回文本，`batch.worked` 不会为真，别用它）。B 被派了 60 秒的活：先调一次工具（算工作），60 秒后才回「干完了」；A 没有活，只回一句文本，马上算完成。看到 A 的回话后，先看 `state.json` 里这一批的 `worked` 已是真（B 的工具调用跑过了）再退出应用，别等 B 回完（一分钟以内）：那一批里有完成的 A、B 还是 `pending`、`answered` 为假（`ds-bot/src/features/team/host/groups.js:1024-1060`、`:1162-1205`）。下次启动时 `pruneBatchPending` 先把不在运行的 B 移出 `pending`（`:1064-1067`），`settleRoomBatches` 再叫醒这一批（`:1188` 的条件，`:1191` 发唤醒）。B 也回完了，就重新做一次。
  4. 给一个 Bot 打开浏览器，访问一个本地测试页并让它设一个 cookie；不要登录任何真实账号。页面放在样本里，用 `python3 -m http.server <空闲端口>` 从样本目录起。记下分区文件夹的名字（`app/src/bot-browser.mjs:13` 的 `partitionOf`），回退时核对它改回了旧名。
  建完退出应用，让 `state.json`、会话文件和外壳数据落盘；`inflight.json` 空着即可（复制后反正会拿掉）。
- **样本的第一次启动这样隔离。**
  - `HOME=<样本>/home`（Windows 上是 `USERPROFILE`）：`defaultPlaces()` 用 `os.homedir()`，`~` 落在样本里（`app/src/place.mjs:20-24`）。默认数据文件夹是 `<样本>/home/.anbot`，默认工作文件夹是 `<样本>/home/Anbot`。
  - `ANBOT_SHELL_DATA=<样本>/shell`，旧名 `DS_BOT_SHELL_DATA` 也设：`configureIdentity` 用它当外壳数据，不去发现已安装的应用（`app/src/legacy.mjs:17-25`）。不设时它用 Electron 给这个构建的 `userData`（只有名字和已安装应用对上时才是已安装应用的那份）；只有没设 `ANBOT_HOME`、且当前 `userData` 里没有 `locations.json` 时，才去 `appData` 找旧产品名的外壳（`legacy.mjs:16-23`）；`startKind()` 会看到那里的 `locations.json`，`chooseLocations` 跟着它打开真数据（`app/src/main.mjs:316`、`app/src/first-run.mjs:130-137`）。
  - `ANBOT_TELEMETRY=0`：不发送使用统计（`ds-bot/src/host/telemetry.js:122`）。
  - `ANBOT_UPDATE_URL`、`DS_BOT_UPDATE_URL` 清掉：继承来的地址会让应用去检查那个源（`app/src/updates.mjs:15`、`app/src/main.mjs:1427-1429`）。样本外壳数据里先放一份 `<样本>/shell/update-prefs.json`（`{"autoUpdate": false}`）：自动更新开关缺省是开的（`app/src/update-prefs.mjs:7-14`），这一份只关样本自己的。
  - `ANBOT_HOME`、`DS_BOT_HOME` 清掉：设了就算后来的启动，`chooseLocations` 直接返回它、不写 `locations.json`（`app/src/first-run.mjs:131-132`、`app/src/main.mjs:316`）；样本要这份 `locations.json`。
  - `ANBOT_WORKSPACE`、`DS_BOT_WORKSPACE` 清掉：第一次启动的工作文件夹只看 `defaultPlaces()`，`chooseLocations` 只在有 `ANBOT_HOME` 时读 `ANBOT_WORKSPACE`（`app/src/first-run.mjs:131-132`）。插件自己不一样：没有工作区登记时，`folders.js:26` 的 `rt.config.workspace` 之后就是 `ANBOT_WORKSPACE`（改名后；现在读 `DS_BOT_WORKSPACE`），有没有 `ANBOT_HOME` 都读；演练里要把它指到副本。
  - `DSH_HOME` 清掉：应用用它找用户自己的 DSH，找到团队就会在第一次启动的页面上问导入（`app/src/import.mjs:29-33`、`app/src/first-run.mjs:84-90,138-140`）；清掉后它落在样本的 `HOME` 下。
- 第一次启动之后，`<样本>/shell/locations.json` 记着样本里的两处。`app.getPath('userData')` 是样本外壳，Host 的 `DSH_HOME` 是样本数据（`app/src/main.mjs:644`）；应用自己的数据文件都落在这两处下面。
- **旧默认布局的样本另做一份。** 先建一个空的 `<样本>/home/DS Bot`，再按上面的方式第一次启动：`defaultPlaces()` 看到旧工作文件夹、看不到 `.anbot`，回退到旧默认位置（`app/src/place.mjs:20-24`），数据在 `<样本>/home/.ds-bot`，工作文件夹在 `<样本>/home/DS Bot`。这一份也要按上面的建队步骤建出团队、会话、群批次和浏览器登录；它演练搬数据，前一份（`.anbot`）演练原地。

**副本**

- **每个演练复制整个样本文件夹一份**：`<演练>/home`（数据和工作文件夹）、`<演练>/shell`（外壳数据）。外壳数据就是样本第一次启动写出来的那份，没有别的来源。
- **复制以后、启动之前拿掉三样。**
  - `bot/inflight.json`：里面有记录时，主机启动 3 秒后接着跑中断的回合（`ds-bot/src/features/context/host/resume.js:25,1586-1587`）。
  - `bot/state.lock`：留着它，下一个 Host 会当成有人正拿着锁，最多 60 秒只读（`ds-bot/src/host/home-lock.js:36` 的 `staleMs` 默认值；锁文件由 `ds-bot/src/host/store.js:242-247` 的 `claimLock` 拿）。副本是台架自己的，直接删掉。
  - DSH 的凭据文件：默认在数据副本里的 `.credentials.yaml`（位置可配置，样本不配置；DSH 的 `dsh-credentials-local` README）。凭据存储还读启动环境、项目 `.env` 和 harness-home 的 `.env`，所以环境里不带密钥变量，从没有 `.env` 的目录启动。
- **副本的 `locations.json` 还记着原样本的路径。** 原地演练两个版本都带 `ANBOT_HOME`，`chooseLocations` 先返回它，不读这份 `locations.json`（`app/src/first-run.mjs:131-132`）。搬数据演练故意不带 `ANBOT_HOME`，读的就是副本的这份；`locations.json` 的键是 `dataDir`、`workspace`（和可选的 `freeAtStart`，`app/src/first-run.mjs:98-107` 的 `saveLocations`），复制后把前两个改成副本自己的两处，不改，应用会去搬原样本的文件夹；`freeAtStart` 留着无妨，它只影响空间提示。
- **工作文件夹先看数据里的登记。** 样本建过团队以后，`ensureWorkspace` 通常已经写下一个 `workspaceId`（建 Bot、会话时，`roster.js:87-97`）；有它且 DSH 的工作区登记还在，用的就是登记里的路径（`ds-bot/src/host/folders.js:24`、`roster.js:87-97`）；登记在数据副本里，路径是原样本的绝对路径。
- **登记缺了才看环境变量。** 顺序是 `folders.js:26` 的 `rt.config.workspace`、`DS_BOT_WORKSPACE`（改名后 `ANBOT_WORKSPACE`；应用把选定的工作文件夹放在这个环境变量里，`app/src/main.mjs:644`）、`<数据>/bot/workspace`。
  - 要让工作文件夹落在副本里，启动前把副本 `bot/state.json` 的 `workspaceId` 删掉；`ensureWorkspace` 会按 `defaultTeamFolder()` 重新登记到副本（`roster.js:87-97`），登记写进数据副本的 `storages/workspace.json`（`ds-bot/README.md:238`）。不删也只碰原样本——台架自己的，不是任何人在用的。

**两个版本都从终端启动**

- 用回退时要装回的那个版本和改名后的版本各一份构建，不先装进应用目录。每个版本在自己的 checkout 里：
  ```sh
  (cd ds-bot && npm ci && npm run build)
  (cd app && npm ci && node --input-type=module -e "import { syncDsBotPackage } from './scripts/before-pack.mjs'; await syncDsBotPackage({ appDir: process.cwd() })")
  (cd app && ./node_modules/.bin/electron .)   # Windows: node_modules\.bin\electron.cmd .
  ```
  应用读 `app/node_modules/ds-bot` 里的插件，构建后先同步；Linux 的开发树还要 `npm run runtime`（`app/build/runtime`，打包后的应用不需要）。两个版本各跑各的，不装进 `/Applications`。
- 原地演练，两个版本都带（每个值指副本）：
  - `HOME=<演练>/home`。
  - `ANBOT_HOME`、`DS_BOT_HOME`：数据副本。
  - `ANBOT_WORKSPACE`、`DS_BOT_WORKSPACE`：工作文件夹副本。
  - `ANBOT_SHELL_DATA`、`DS_BOT_SHELL_DATA`：外壳数据副本。
  - `ANBOT_TELEMETRY=0`。
- 搬数据演练，两个版本都不带 `ANBOT_HOME`、`DS_BOT_HOME`（要让 `locations.json` 决定数据文件夹），只带 `HOME=<演练>/home`、`ANBOT_SHELL_DATA`、`DS_BOT_SHELL_DATA` 和 `ANBOT_TELEMETRY=0`；工作文件夹来自副本的 `locations.json`。
- 两处都清掉 `ANBOT_UPDATE_URL`、`DS_BOT_UPDATE_URL`，也清掉 `DSH_HOME`（同样本的第一次启动）。清的时候在启动命令前逐个去掉名字（`env -u ANBOT_UPDATE_URL -u DS_BOT_UPDATE_URL -u DSH_HOME … <命令>`；Windows 用 `Remove-Item Env:NAME`，或从启动环境里去掉）；别只设成空字符串，别处的读取不保证按「没设」处理。
- 原地演练里，数据、工作文件夹、外壳数据这三个名字的新名和旧名都设；搬数据演练只设外壳数据的两个名字，数据和工作文件夹由 `locations.json` 决定。两个版本各读各的；现在这份代码两个都读（`app/src/legacy.mjs:10-12`），改名后旧名留别名。
- 带 `ANBOT_HOME` 的运行是一次性的：不设更新地址就不检查更新（`app/src/main.mjs:1427-1429`），也不读 `locations.json`（`app/src/first-run.mjs:131-132`）。

**两条演练**

- **原地。** 新版本在副本上启动，做四步原地改名；顺着原地版的 `RESTORE.txt` 改回去（`shell/Local Storage` 放回外壳数据）；装回上一个版本，带同一套环境启动，确认它打开的是两份副本、页面的未读、草稿和偏好都在。核对按原地备份清单逐项做：这份清单只列要动的东西（数据文件夹和外壳数据两处，见「数据怎么搬」），不是整份文件夹。
- **搬数据。** 旧默认布局的副本上，新版本第一次启动（带 `locations.json`，`startKind` 算后来的启动，`app/src/main.mjs:316`）：`chooseLocations` 读副本的 `locations.json`，拿到 `<演练>/home/.ds-bot`；搬数据逻辑复制到 `<演练>/home/.anbot`，改写 `locations.json`，重启。核对旧文件夹没被动过、新文件夹和搬数据清单（旧文件夹的每个文件，外加 `shell/Local Storage`）对上、`locations.json` 指新位置。
  - 退回按搬数据版的 `RESTORE.txt`：新文件夹挪到一边，从挪到一边的新文件夹的 `archive/` 放回 `locations.json` 和 `shell/Local Storage`，把 Bot 浏览器的分区文件夹改回旧名，装回上一个版本；确认它打开的是没动过的旧文件夹、页面的旧键都在。
  - 这条练 `copyData` 和 `locations.json` 的改写，不练原地那条路的备份；原地那条不练搬数据。
  - 它要改名后的版本把搬数据接进第一次启动、并在重启前备份 `Local Storage` 才跑得起来；这两件在现在这个分支的代码里都还没有（`copyData` 只在用户点「换个位置」时走，`app/src/main.mjs:1335-1393`）。**待实现。**

**演练里还会写什么**

- 启动收尾照常跑。`inflight.json` 空或没有时走快速那一支：`rt.load()`、`reconcileTasksAfterRestart`、`settleRoomBatches`、`settleRoomReports`（`ds-bot/src/features/context/host/resume.js:1580-1595`）；`resumeAll` 只在有中断记录时才跑（`resume.js:1581-1587`）。`rt.load()` 读到旧布局要迁移时，会把 `state.json` 写回数据副本（`store.js:782-795`）。
- `settleRoomBatches` 可能叫醒一个 Bot：它在群里发一条唤醒，也可能写 `state.json`（`ds-bot/src/features/team/host/groups.js:1162-1205`，唤醒在 `:1191`）。这些都在数据副本里。样本里没有本地模型，被叫醒的回合又没有密钥，第一步就失败；它的会话记录也在数据副本里（`DSH_HOME`）。
- 外壳副本里，应用自己会写 `host-port.json`、`bot-views.json`、`start-frame.json`（`app/src/main.mjs:91`）、`logs/main.log`（`app/src/main.mjs:214`）和 Electron 的会话数据（`app/src/main.mjs:338,379`；`app/src/legacy.mjs:26` 把 `sessionData` 设成外壳数据，里面是 `Local Storage` 和 `Partitions`）；演练的 `archive/` 也写在数据副本里。核对只按备份清单，不按整份外壳。
- 工作文件夹副本只有真的跑起来的回合才写；没有密钥的回合跑不起来。登记若还指原样本，删掉 `workspaceId` 就不指了。

## 改名分支怎么做

1. 脚本做机械部分：按上表替换文字（长的先换），文件夹和文件用 `git mv`。一步一个提交。
2. 重新构建三个生成的文件。
3. 迁移代码：桌面应用（搬数据、四步改名）；装在用户自己 DSH 里的插件只改插件自己的文件夹，先备份、旧文件夹留着，从不改用户的会话和设置。
4. 扫描规则。
5. 文档扫一遍：链接、路径、产品名。
6. 测试、冒烟、台架升级一遍。
7. 发版，在 #115 说一声。

## 变更

- 2026-12-06：初版。总指挥起草，负责人可以改。
- 2026-12-06：按审阅意见修：旧团队原样搬，不建也不删 Bot；补旧环境变量名单、配置名和包名、浏览器 v2 的搬法、数据搬的顺序与退路；更正频道数、安装标记和合并选项。
- 2026-12-06：按第二轮评审意见修：原地改名的那条路也先做能核对的备份，并写原地版的 `RESTORE.txt`，验收的「退路」两条路各验一次；频道数写明是 66 个完整名字加一个拼接前缀；更正安装标记那处脚本的写法、旧应用标识带着的名字、Super-agent 层对表的标题。
- 2026-12-06：按第三轮评审意见修：原地备份写明分两个地方各有一份清单（数据文件夹、外壳数据），外壳数据来的副本放在 `shell/` 下；原地版的 `RESTORE.txt` 和「退路」的验收都带上外壳数据，核对时除去 `archive/` 自己。
- 2026-12-06：按第四轮评审意见修：原地版的回退演练写明副本里的 `locations.json` 仍指向真实的数据文件夹，演练前要把它改指副本，否则装回上一个版本会打开真实数据；`locations.json` 的备份位置在两条路上各写清楚；三步备份标明是搬数据那条路的；浏览器登录状态文件夹的位置由「待核对」改成「在外壳数据里，子路径待核对」。
- 2026-12-06：按第五轮评审意见修：回退演练改成两个版本都带着环境变量启动、指向副本，不再改写 `locations.json`（改写会让最后的清单核对失败）；台架只从一次性样本上复制，样本里没有指向外面的路径；复制后、启动前拿掉 `bot/inflight.json` 和凭据文件，否则装回的版本会接着跑中断的回合、写进别人正在用的文件夹；演练里关掉自动更新和使用统计；分区的名字写成代码里的样子。
- 2026-12-06：按第六轮评审意见修：回退演练拆成「台架怎么搭」一节。写明团队的工作文件夹由数据里的工作区登记决定，不由 `ANBOT_WORKSPACE` 决定，演练时落在原样本的工作文件夹里；不再说「没有回合能跑起来」，改成：启动时的收尾照常跑，被叫醒的回合没有密钥就失败；凭据文件的位置和它还会读环境变量、`.env` 这一点写准；本地存储的 14 个键里有 2 个不在 `migrateStorage` 的名单里，要并进去；别名测试写成 24 个逐个测；演练里清掉继承的更新地址（`ANBOT_UPDATE_URL`、`DS_BOT_UPDATE_URL`）。
- 2026-12-06：按第七轮评审意见修：样本的第一次启动改用一次性的 `HOME`、`ANBOT_SHELL_DATA` 和样本自己的 `update-prefs.json`，`ANBOT_HOME` 不设，`locations.json` 写在样本里，更新地址清掉；搬数据另做旧默认布局的样本，第一次启动不带 `ANBOT_HOME`，先把副本的 `locations.json` 改指副本；工作文件夹写清是登记先、`ANBOT_WORKSPACE` 只是没有登记时的回退；启动收尾写成空 `inflight.json` 的快速分支，`settleRoomBatches` 可能叫醒 Bot，写的是数据副本；验收的「退路」拆成搬数据和原地两行，只按备份清单逐项核对。
- 2026-12-06：按第八轮评审意见修：两条回退路径补上页面 `Local Storage` 的备份和放回（`migrateStorage` 搬完删旧键），搬数据的路径补上 Bot 浏览器分区文件夹改回旧名；演练样本改成有主 Bot、会话、群批次和浏览器登录的团队，写明在一次性环境里的建队步骤；`ANBOT_WORKSPACE` 和 `configureIdentity` 的 `userData` 说法按代码更正；复制准备加 `bot/state.lock`；文档里的保留目录名不再带斜杠。
- 2026-12-13：按 #163 的复核意见修：备份清单和 `RESTORE.txt` 加上 `host-port.json`，写明放回后页面在哪个地址打开；演练样本写明一次只建一个 Bot、怎么造出被叫醒的批次；存储迁移的两行标出哪一半已实现、哪一半待实现；顺带把演练里移过位置的源码路径改对。
