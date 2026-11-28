# 团队配置清单（BotSpec）

- 日期：2026-11-27 定下「声明式清单 + 校验/差异 + 应用」
- 相关：`ds-bot/src/host/bot-spec.js`、`src/client/config-page.js`、`src/host/channel.js`（`bot-spec*` 端点）

## 为什么

此前团队配置只有一条写路径：界面的各个表单直接调 `update-bot`、`create-bot`、`set-main`、`capability-*` 等端点。这样能做到「界面上有的，接口上也有」，但没有一个地方能回答三个问题：团队现在的完整配置是什么、一次改动会改什么、同一份配置能不能搬到另一台机器。

外部客户端（脚本、CLI、其他界面）如果各写一套，就会和界面的校验慢慢分叉，还会出现「界面能改、接口改不了」的暗门。所以把「配置」本身定成一份数据：一份清单描述所有可配置项，界面、`api/bot` 通道和 HTTP 路由都只走这一份清单的读写与校验。

## 已定的行为

### 清单是唯一事实源，只有一份写路径

- 清单包含三部分：`sections`（侧边栏分组）、`bots`（每个 Bot）、`groups`（群聊）。
- 应用一份清单时，每个字段都通过设置界面用的同一个函数写入：`saveSection`、`createBot`、`updateBot`、`setFlags`、`setMain`、`createRoom`、`updateRoom`、`capabilityEndpoint`、`computerEndpoint`。没有第二套写入实现，所以清单能设的字段都是界面能设的，反过来也一样。
- Bot 的可配置字段：`name`、`role`、`color`、`avatar`、`instructions`、`model`、`effort`、`workDir`、`section`、`permission`、`private`、`main`、`pinned`、`hidden`、`capabilities`、`skills`、`computer.level`、`browserGrants`。
- 群聊的可配置字段：`name`、`members`、`admin`、`mode`、`notice`、`workDir`、`permission`、`section`。

### 校验、差异、应用是同一个计划

- 读（导出）、校验（干跑）、应用都先生成同一个「计划」：每个条目是新建还是修改，每个字段从什么变成什么。校验和应用的区别只是最后写不写。
- 拒绝时给出字段路径（例如 `spec.bots[0].model`），客户端可以直接指到那一项，不用打印整句错误。
- 未知字段直接报错，不静默忽略；`version` 不是 `1` 直接拒绝，不半读。
- 条目带 `id` 就改那个 Bot，不存在则拒绝；只带 `name` 时，名字等于现有 Bot 就改它，否则新建。所以同一份清单重复应用会收敛到同一个结果，不会建出第二个同名的 Bot。
- 群聊成员可以写 id，也可以写同一份清单里新建的 Bot 名字。
- 章节先应用，Bot 才能引用同一份清单里声明的分组。

### 只能配配置，不能配运行态

- 会话、消息、记忆、账本、任务、审批、已经给出的同意（电脑操控的应用授权、浏览器接管）都不在清单里，也不会从清单写入。
- 密钥不入清单：MCP 的密钥仍然是 `$DSH_SECRET_<NAME>` 引用，值只在密钥库。
- 私密、Main Bot、群成员这些有互相约束的字段在计划阶段就检查：Main Bot 不能私密、私密 Bot 不能留在群里、最后一个 Main Bot 不能被取消。同一份清单可以「先把 Bot 移出群、再设成私密」，写入顺序保证成立。

### 三种入口，同一种答案

- 设置 → 配置（`src/client/config-page.js`）：读、复制、校验、应用，改动按 Bot 逐字段列出。
- `api/bot` 通道：`bot-spec`（读）、`bot-spec-validate`（干跑）、`bot-spec-apply`（应用）。
- HTTP：`GET /api/bot/v1/spec` 读清单，`POST /api/bot/v1/spec` 校验或应用（`?dryRun=1` 或 body 里 `dryRun: true`）。

HTTP 路由挂在 DSH 的 `/api` 下，和 `api/bot` 用同一套认证：浏览器会话 cookie，或 DSH `/connect` 发布的 API operator。DS Bot 不另造凭据。

## 不做什么

- 不做 YAML 解析与 CLI 可执行文件：本机没有可依赖的 YAML 库，CLI 也不该另起一个 HTTP 服务；需要脚本时用 JSON 清单走 `/api/bot/v1/spec`。
- 不把运行态（会话、记忆、任务、账本）导出成配置，也不从配置恢复。
- 不做细粒度权限矩阵：`permission` 仍只是 DSH 的权限预设名。

## 已知限制

- 群聊的 `todos`、阶段 Goal、消息账本属于运行态，清单不带。
- 能力库本身（MCP、技能、能力包的定义）不在清单里，清单只引用已有能力的名字；跨机器搬运能力库还需要另做导出。
- `computer.apps` 是用户逐次给的同意，清单只带 `level`。
- Bot 的 `browserGrants` 带 `until` 时间戳，原样搬运到另一台机器时需要重新评估过期时间。

## 变更

- 2026-11-27：初版。清单、计划、三种入口；写入全部经过现有设置函数。
