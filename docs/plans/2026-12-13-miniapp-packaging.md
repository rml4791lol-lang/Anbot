# 让 Anbot 长出「轻应用」

- 日期：2026-12-13
- 相关：`docs/plans/2026-12-12-feature-manifests.md`、`docs/plans/2026-12-12-native-fusion.md`、`docs/plans/2026-12-06-plugin-architecture.md`
- DSH 依据：本机 `deepseek-harness-rc5` checkout，`dsh 0.2.2-rc.5`（commit `9c2670d3`）；下文 `packages/…` 都相对该 checkout
- Anbot 依据：`main` @ `fa6c08f0a`，`ds-bot` 版本 `0.0.12`
- 状态：设计，未实现
- 代码：无（只新增本文档）
- 参考：MiniMax Code 的公开仓库（MIT）只作对照。本文不复制它的代码、文案或资源；包格式、字段名与实现都是我们自己的（AGENTS.md 规则 3）

## 一、为什么做轻应用（背景与目标）

owner 的问题是：Anbot 能不能长出 MiniMax Code 里那种「轻应用」——一个包同时带页面、后台进程和工具，装上就能用。

今天 Anbot 的扩展面已经不少：61 个特性模块、DSH bundle、MCP、技能、原生插件 SDK。但它们都不构成一个「应用」：

- 特性模块是 Anbot 自己的源码目录，编译期进 registry，用户装不了（`ds-bot/scripts/generate-module-registry.mjs:4`）。
- DSH bundle 是 npm 包，装完常要重启；它能改宿主界面，但不带自己的后台与数据目录（`packages/boot/plugin-manager/README.md`）。
- MCP 只给工具，没有页面；技能只给提示词和文件，没有界面也没有进程。

「轻应用」真正不同的地方不是「能画页面」——`main` 槽今天就能画（`ds-bot/src/client/index.js:1712-1724`）。而是**一个包把三件事绑在一个生命周期里**：一块只属于它的页面、一个随用随起的后台、一组声明出来的工具，共享一份数据目录和一次安装/更新/卸载。

用户得到什么：

- 从插件页装一个包，侧栏出现一行，点开是一块自己的界面，数据留到下次。
- 应用的工具出现在 Bot 的工具表里，可按 Bot 开关；Bot 调用时后台自动起来。
- 卸载时页面、进程、工具一起消失；数据默认保留。

我们明确拒绝三件事：

1. **不做第二个 Agent Runtime**。应用不跑 Agent 循环、不碰 Session、不注册模型路由。要跑 Agent 就调宿主给的能力——v1 不给。
2. **不让任意 Node 代码无门禁地跑**。安装要人确认权限清单；内置/目录/用户自带分级；没有签名就先按来源分级（见 §3.6）。
3. **不改 DSH**。不 patch 安装好的 DSH，不往 DSH 的 client bundle 里塞运行时代码；只用它已有的 `ctx.webServer`、`ctx.subprocess`、`slots`、`tools` 契约（AGENTS.md 规则 1）。

## 二、现状核对

### 2.1 特性模块：编译期的「半个插件」

每个 `ds-bot/src/features/<id>/` 有一份 `module.json`。字段与规则的权威声明在 `ds-bot/scripts/check-module-manifests.mjs:1-31`：`entry`（`host.js` / `client.js` / `shared.js`）、`switch`、`also`、`off`（`{file, reads, stops}` 的开关闸）、`links`；可选 `category` / `trust` / `needs` / `api` / `tools` / `settings`。可接受的值在 `:48-50`：`CATEGORIES = ['control','orchestration','workflow','memory','skills','ui']`、`TRUSTS = ['control-plane','capability']`、`KNOWN_FIELDS` 十个键；未知顶层字段只是 warning（`:145`）。

它是**编译期**契约，不是安装包：

- `generate-module-registry.mjs` 从 61 份 manifest 生成 `ds-bot/src/host/module-registry.js`；`--check` 在 registry 过期时失败（`:4`）。`needs` 只能在手写顺序 `BASE_ORDER`（`:43`）之上前移；`HOST_LIBRARIES` 是不当安装模块的库（`:152`）。
- 宿主启动时一次性安装：`ds-bot/index.js:46` `runtime.installAll(MODULES)`，`MODULES` 来自 `ds-bot/src/host/module-registry.js:224`。
- 跨模块只能走公开入口：`ds-bot/scripts/check-module-links.mjs:1-8`。

这套东西的强项是顺序与依赖显式、可校验；弱项是**只有仓库里的人能加模块**。61 个模块今天 0 失败、128 个 gap（`docs/plans/2026-12-12-feature-manifests.md`），说明 schema 本身足够承载更多，只是入口在编译期。

### 2.2 运行期：feature switch、per-Bot 开关、工具前缀闸门

特性的「开关」不是模块的一部分，而是注册进插件运行时的一条元数据：

- `ds-bot/src/host/feature-plugins.js:6` `FEATURES`（25 条）逐条 `rt.plugins?.registerNative?.({ id: 'anbot:…', toolPrefixes, supportsPerBot, defaultEnabled, mount })`（`:35-36`）。`mount` 是空操作——代码早已由 registry 无条件装好，这条注册只为让开关和工具归属可见。
- `rt.featureEnabled` / `rt.featureEnabledFor`（`:49-50`）是宿主侧的唯一读法。

工具闸门在 `ds-bot/src/host/plugins/index.js`：

- `featureToolBlocked` `:943-951`：对每个 `anbot:` 前缀、`toolPrefixes` 非空的插件，`enabled[id] === false` 或该 Bot 在 `offFor[id]` 里，就挡掉匹配前缀的工具。注释写明为什么先查开关：这些工具是 Anbot 自己的核心工具，`protectedTools` 规则永远挡不住它们。
- `isPluginToolBlockedForBot` `:971-978`：feature switch → denied rules → protected/active-owned 放行 → 前缀匹配，是唯一入口。
- `featureStatesFor` `:956-968`：Bot 能看到哪些特性/工具对它关了，看不到是谁关的。

关键含义：**闸门只认 `anbot:` 开头的 native plugin id**（`:945`）。所以应用要以 `anbot:app-<id>` 注册、工具前缀 `app_<id>_`，才能原样继承这套开关、per-Bot 归属和可见性，不需要新开关系统。

### 2.3 客户端：一个 bundle + DSH 的 slot 目录

Anbot 的浏览器半边是一个构建产物 `ds-bot/client.js`，由 `ds-bot/scripts/build-client.mjs` 从 `src/client/` 打出；`ds-bot/package.json:93-96` 的 `dsh.client` 与 `./client` 导出让 DSH 认识它。`ds-bot/cordis.patch.yml` 里 `bot` 那行的注释写明：宿主半边由这行挂载，浏览器半边通过包的 `dsh.client` manifest 和 `./client` 发现。

DSH 侧，页面位置由 slot 目录定义：`packages/extensions/cordis-client-runner/src/client/slot-catalog.ts:85` `CLIENT_SLOT_API`。与本设计相关的四个：

| 槽 | 类型 | 约束 |
| --- | --- | --- |
| `main`（`:2667`） | keyed 根单元 | 每个 key 一整块主区域；`conversation` 保留给会话，其他 key 不绑 Session；来源 `packages/client/ui-layout/src/client/index.ts:75` |
| `sidebar.panellist`（`:4320`） | list | `id` 必填，`order`、`label` 可为 thunk；「每个 list id 对应同名 main 面板」 |
| `settings.section`（`:3803`） | list | `id` / `order` / `label`，owner props `{close}` |
| `plugins.tab` / `plugins.detail.section`（`:3147` / `:2993`） | list | 插件页的标签与详情段 |

Anbot 已经这样用：`ds-bot/src/client/index.js:1712-1724` 给每个 lead 注册 `main` key `lead:<id>`，`:1735-1747` 给每个 Bot 注册 `bot:<id>`；`ds-bot/src/features/team/client/bot-panels.js:85-99` 往 `sidebar.panellist` 注册同名行，`:166-191` 的 `ANBOT_PAGE_ROWS`（workbench / dex）是「一行 + 一块主区域」的最小样板；`ds-bot/src/features/settings/client/settings-sections.js:69-86` 往 `settings.section` 注册 11 个设置页。

关键限制：**客户端模块图是构建期的**。`packages/client/modules/src/index.ts:1-24` 说明它扫描 Loader 里声明了 `dsh.client` 的包、按模块图顺序合成 `window.__DSH_BOOT__` 的入口脚本；没有「运行时装一个客户端模块」的 API。所以装进来的应用页面不能作为 slot 组件加入这张图，只能 iframe。

### 2.4 DSH 今天给插件的六件事

| 能力 | 契约 | 能给轻应用什么 | 缺什么 |
| --- | --- | --- | --- |
| bundle 安装 | `plugin_manager` 的 `install_bundle`（`packages/boot/plugin-manager/src/tools.ts:91-97`）；npm 包，pnpm 在 profile 里跑，失败回滚 `package.json` / `pnpm-lock.yaml` | 分发、版本、`engines.dsh` 兼容检查、`approvedBuilds` | 面向 npm 包；装完常要重启；无数据目录、无进程 |
| profile 插件行 | `cordis.patch.yml` 的 `insert` / override（Anbot 自己的 `ds-bot/cordis.patch.yml`） | 声明宿主插件与服务 | profile 级，不是「一个应用」 |
| 工具 | `defineTool`（`ds-bot/src/host/tools.js:8`），注册在 Bot Session 自己的 scope（`:2486` 等） | 应用可贡献工具 | 没有应用归属、权限、生命周期 |
| 服务 | `ctx.subprocess`（`packages/subprocess/subprocess/src/index.ts:160`）、`ctx.mcpManager.register`（`packages/mcp/mcp-manager/src/index.ts:288`）、`ctx.webServer.register`（`packages/host/webserver/src/index.ts:445`） | 起进程、挂 MCP、开 HTTP 路由 | Anbot 的 `inject` 里没有它们（`ds-bot/src/host/entry.js:4`） |
| HTTP 路由 | `ctx.webServer.register({kind:'exact'|'prefix'})`（`:48`、`:445`）；`ctx.connection.fetch.register` 只收精确路径且要求 owner（`ds-bot/src/host/channel.js:1774`、`packages/client/connection/src/rpc-host.ts:215-225`） | 给页面/接口一个入口 | 无静态目录、无反向代理、无 per-app 凭据 |
| MCP / 技能 | `ctx.mcpManager.register` 与插件同生共死；`@deepseek-ai/dsh-skill-filesystem` 扫 `<name>/SKILL.md`（`packages/skill/skill-filesystem/README.md`） | 应用可自带 MCP server 与技能 | 不构成应用包 |

### 2.5 缺口，一句话

今天缺的不是「页面」（slot 能画），也不是「起进程」（`ctx.subprocess` 能起），而是四样**打包层**的东西：

1. **包格式**：一个可分发、可校验、可版本化的目录/zip，描述页面 + 进程 + 工具 + 权限。
2. **安装生命周期**：装/更/卸/回滚，以及和插件页、`state.json`、per-Bot 开关的关系。今天的 `installPlugin`（`ds-bot/src/host/plugins/index.js:1389-1491`）只处理 DSH bundle 与 MCP 条目；`state.plugins`（`ds-bot/src/host/store.js:86`）没有 `apps` 键。
3. **进程监管**：就绪、健康、重启、空闲停、日志、端口与凭据。`ctx.subprocess` 提供原语，Anbot 没有 supervisor。
4. **权限模型**：应用声明要什么，宿主只给声明的。今天只有「特性开关 + 工具前缀」，没有 per-app 能力与数据隔离；插件目录的 `kind` 也只认 `dsh` / `mcp`（`ds-bot/src/host/plugins/catalog.js:497`）。

### 2.6 对照：MiniMax Code 的 MiniApp 是怎么拼的

只看公开文档（`MiniMax-AI/MiniMax-Code-MiniApps` 的 `docs/package-contract.md`、`docs/runtime.md`、`docs/security.md`，以及 `MiniMax-AI/minimax-code` 的 Plugin V1 包格式；2026-12-13 读，仅作对照）：

| 它的一块 | 做法（我们的转述） | 我们取什么 |
| --- | --- | --- |
| 包 | `package.json` 里 `mcode.miniApp` 指向 `miniapp/miniapp.json`；清单声明 `artifacts.client` / `artifacts.node`、`runtime.entry`、`surface.path`、`mcpEndpoints`、`permissions`、`engines.mcode`；未知字段拒绝 | 「一个清单 + 明确产物列表 + 版本下界」的形状 |
| 进程 | 宿主以 ESM `file:` URL 导入入口，调用 `start(context)`；`start` 返回即就绪（没有健康路由）；`dispose()` 2 秒，之后 SIGTERM、再强杀；按需生命周期、并发上限、LRU 驱逐 | 「就绪 = 启动函数返回」「停止有 grace + 强杀」「按需 + 上限」 |
| 页面 | 页面由应用进程在 loopback 上自己服务；宿主注入每次运行的新凭据，其他请求 401；凭据在到达应用代码前被剥掉 | 「页面与后台同源」「每进程一次性凭据」 |
| 数据 | `dataDir` 是宿主创建的私有目录，持久状态只写这里；浏览器存储只放视图偏好 | 「一个 app 一个数据目录」 |
| 权限 | `agent` / `session` / `tool` / `device` / `host` / `connector` 分命名空间；声明与实际调用对不上会被检查报出 | 「能力分命名空间、清单即声明」 |
| 分发 | 仓库目录 + `catalog.json`；手工安装；zip 只 STORE、内容摘要、文件数/大小/路径上限 | 「目录 + 摘要 + 上限」 |

我们**不取**的部分：它的 MCP 统一入口、Electron 页面宿主、它的具体字段名与状态机、它的安全模型假设（那套模型有宿主级沙箱，我们 v1 没有）。所以下面是我们自己的格式，但把上表的教训写进约束里。

## 三、设计

### 3.1 包格式：`anbot-app.json`

一个应用就是一个目录（或同构的 zip），根上有 `anbot-app.json`：

```json
{
  "apiVersion": 1,
  "id": "notes",
  "name": "Notes",
  "version": "1.0.0",
  "description": "…",
  "icon": "icon.png",
  "publisher": "…",
  "minDsh": ">=0.2.2-rc.5 <0.3.0-0",
  "minAnbot": ">=0.0.12",
  "entry": { "page": "page/index.html", "host": "server/index.mjs" },
  "page": { "slot": "main", "title": "Notes", "sidebar": { "label": "Notes", "order": 40 } },
  "process": {
    "runtime": "node",
    "command": ["node", "server/index.mjs"],
    "ready": { "path": "/health", "timeoutMs": 10000 },
    "idleStopMs": 900000,
    "lifecycle": "on-demand"
  },
  "tools": [
    { "name": "note_add", "description": "…", "input": { "type": "object", "properties": {} }, "path": "/tools/note_add" }
  ],
  "permissions": { "network": [], "files": ["data"], "credentials": [], "agent": false, "session": "none", "storageMb": 50 }
}
```

规则：

- `id` 为 `^[a-z][a-z0-9-]{1,40}$`，全机唯一；插件 id 为 `anbot:app-<id>`（理由见 §2.2），工具名前缀 `app_<id>_`。
- `entry.page` 与 `entry.host` 至少一个。只有 page 的是静态应用；有 host 的页面由应用进程自己服务（§3.4）。
- `process.command` 是 argv 数组，不经过 shell；`cwd` 固定包根；`ready.path` 相对应用自己的监听地址。
- `tools[].name` 写短名（`^[a-z][a-z0-9_]{0,40}$`，包内唯一）；宿主注册成 `app_<id>_<name>`。`input` 是 JSON Schema，注册时转成 `plainToolSchema`（`ds-bot/src/host/tool-schema.js`，`tools.js:24` 已在用）。
- 未声明字段**拒绝**（比 `check-module-manifests.mjs:145` 的 warning 更严：装的是外部代码，不能猜）。
- 路径必须是包内相对路径；禁止 `..`、绝对路径、符号链接；zip 解压后逐条校验 realpath 在包根内（zip-slip）。
- 上限（我们自己的数字）：zip ≤ 32 MiB、≤ 512 个文件、单文件 ≤ 8 MiB、路径 ≤ 200 字节且 ≤ 12 段。
- `minDsh` / `minAnbot` 用 semver range，安装与每次宿主启动都检查（§3.8）。

### 3.2 安装：文件夹/zip → 校验 → 注册 → 启用

1. **暂存**：复制到 `<home>/apps/.staging/<id>-<version>/`，不直接进正式目录。
2. **校验**：schema、路径安全、大小上限、`minDsh` / `minAnbot`、`id` 未占用、工具名不与现有工具冲突（含 `app_` 前缀）、`path` 不越界。
3. **落盘**：`<home>/apps/<id>/versions/<version>/`，整包只读；写 `current.json`（`{version, lastGoodVersion, disabledReason}`），并在 `state.apps[id]` 记来源、版本、摘要与权限清单。
4. **注册**：`rt.plugins.registerNative({ id: 'anbot:app-<id>', category: 'data', toolPrefixes: ['app_<id>_'], supportsPerBot: true, defaultEnabled: <builtin ? true : false>, mount })`（`ds-bot/src/host/plugins/index.js:1794`、`sdk.js:56`）。应用立刻出现在插件页，拿到 per-Bot 开关，工具被 `isPluginToolBlockedForBot` 管住（`:971`）。
5. **启用**：`store.enabled['anbot:app-<id>'] = true`（复用 `state.plugins.enabled`，`store.js:86`）。
6. **失败**：任一步失败回滚暂存目录与 state，错误原文进插件页。

安装只从两处发起：插件页（owner 的界面），或聊天里的确认卡（owner 点了确认）。`/api/bot` 的 fetch 路由本身要求 owner（`packages/client/connection/src/rpc-host.ts:215-225`），所以安装入口天然是控制面。**不给 Bot `app_install` 工具**：安装是控制面动作，不是能力。

### 3.3 进程：谁拉起、怎么算就绪、怎么停

supervisor 放 `ds-bot/src/host/apps/supervisor.js`；`ds-bot/src/host/entry.js:4` 的 `inject` 加 `subprocess`（`dsh-base` 已挂 `@deepseek-ai/dsh-subprocess-local`，`packages/bundle/base/cordis.patch.yml:235-236`；Anbot 桌面 profile 也带 `dsh-base`，`app/src/profile.mjs:19`）。

- **拉起**：宿主先 `net.Server.listen(0)` 取空闲端口并立即关闭，再 `ctx.subprocess.spawn({ argv: ['node', entry], cwd: appRoot, stdio: { stdout: 'collect', stderr: 'collect' }, graceMs: 2000, env: { ANBOT_APP_PORT, ANBOT_APP_TOKEN, ANBOT_APP_ROOT, ANBOT_APP_DATA, ANBOT_APP_ID } })`。`SubprocessSpawnSpec` 形状见 `packages/subprocess/subprocess/src/types.ts:77-86`；provider 会剥掉环境里的凭据与 `DSH_*`（`packages/subprocess/subprocess/README.md`），所以 env 里只放应用需要的那几个值。
- **就绪**：轮询 `GET http://127.0.0.1:<port><ready.path>`，带 `Authorization: Bearer <token>`，直到 200 或超时；超时则 `terminate()` 并记 `failed`。不等 stdout 打印 ready——日志不是协议。
- **健康**：进程存活期间每 20 s 探一次；连续 3 次失败 → 重启。退避 1 s / 2 s / 4 s，5 分钟内最多 3 次，之后停在 `failed` 并保留最后一次错误。
- **停**：`handle.terminate()` → `waitForExit()`（`types.ts:183-221`）；2 s 优雅退出后强制。宿主退出时对每个运行中的应用做同样的事，用 `ctx.effect` 的 dispose 串起来，避免孤儿。
- **空闲停**：`on-demand` 在 `idleStopMs` 内无页面请求、无工具调用就停；页面可见时由心跳续命（iframe 每 30 s `GET /health`）。`always` 只在应用被至少一个 Bot 或用户启用时启动。
- **并发**：默认同时最多 3 个进程，超出按 LRU 停（只停 on-demand 且无页面、无调用的）；被拒绝的启动返回 `BUSY`，不排队。
- **日志**：`collected` 的 stdout/stderr 写 `<home>/apps/<id>/logs/app.log`，2 MiB × 3 轮转；详情页显示最后 200 行。不给应用 stdin，也不允许拿 stdout 当协议。
- **端口与凭据**：每次启动生成新的 32 字节随机 token 与端口，旧 token 立即失效；token 只经宿主到页面，不写 manifest、不进日志。

### 3.4 页面：永远不在 DSH 的 origin 里执行

这是本设计最重要的一条安全边界。

- **有 `entry.host` 的应用**：页面由应用进程在 `127.0.0.1:<port>` 上自己服务；`main` 单元渲染一个跨源 iframe，URL 带一次性 token，`sandbox="allow-scripts allow-forms allow-same-origin"`。这里的 `allow-same-origin` 只让 iframe 保住它**自己的** loopback origin（自己的存储、自己的 fetch），它相对父页面仍是跨源，碰不到 DSH 的 DOM、cookie、localStorage。父子之间只通过 `postMessage` 传非敏感状态。
- **只有 `entry.page` 的静态应用**：宿主用 `ctx.webServer.register({ kind: 'prefix', path: '/apps/<id>/<token>/' })`（`packages/host/webserver/src/index.ts:48`、`:445`）服务包内静态文件，iframe **不带** `allow-same-origin`——因为这块页面和 DSH 同源，给它同源就等于给它 DSH 的 cookie 和 DOM。响应带 `Access-Control-Allow-Origin: *` 与 `Cache-Control: no-store`，让不透明 origin 的页面还能取自己的静态 JSON。
- 为什么不用 slot 组件直接渲染：客户端模块图是构建期的（`packages/client/modules/src/index.ts:1-24`），运行时加不进去；iframe 是唯一不改 DSH 的做法。

桌面端窗口加载 `${origin}/`（`app/src/main.mjs:1886-1904`），页面是 http origin，iframe 到 `127.0.0.1` 不是混合内容。远程 HTTPS 访问下这条会被混合内容策略拦，v1 不支持（见已知限制）。

### 3.5 工具：清单即契约

- manifest 的 `tools` 是唯一来源。安装时校验：短名合法且不重复、`input` 可解析；工具注册进每个 Bot Session 的 scope（`ds-bot/src/host/tools.js:2434` 的 `shareBotTools`），注册名是 `app_<id>_<name>`。
- 能不能调用由 `tools.js:2902` 在 execute 时查 `isPluginToolBlockedForBot` 决定，和特性工具同一条路径：应用关了、或对该 Bot 关了，调用就被挡。`featureStatesFor`（`plugins/index.js:956`）同时把该应用的工具清单给 Bot 自己的视图。
- 调用：宿主 `POST http://127.0.0.1:<port><path>`，带 token 与工具调用的 `AbortSignal`，默认超时 60 s；应用没起就按需起（§3.3），起不来返回结构化错误（`app_unavailable` + 最后错误），不静默成功。
- 不做运行时自注册工具：应用不能在启动后告诉宿主「再加一个工具」。改工具就发新版本。

### 3.6 权限与信任

三级来源，能力清单相同，审核强度不同：

| 级别 | 来源 | 默认 | 校验 |
| --- | --- | --- | --- |
| `builtin` | 仓库内 `ds-bot/apps/<id>/` | 启用 | 评审 + 测试，随版本发布 |
| `catalog` | 插件目录条目 `kind: 'app'` + `sha256` | 安装时询问 | 摘要匹配 + 目录审核；签名列 v2 |
| `user` | 文件夹 / zip | 安装时询问，默认停用 | schema + 大小/路径；权限清单逐条展示 |

执行程度要写清楚，不能含糊：

- **强制**：`tools`（只注册声明的，且只在启用它的 Bot 上）、`agent` / `session`（v1 恒为 false / none，宿主根本不注入）、`credentials`（只注入声明且用户填写过的环境变量）。
- **声明但不强制**：`network`、`files`。v1 没有 OS 沙箱，进程以用户身份运行、能访问用户能访问的一切。安装 UI 必须原样显示这两项并写明「未强制」。这是本设计最大的诚实缺口。
- 应用**永远拿不到**：Bot roster、Session、prompt、审批、插件管理器、shell。它只有 HTTP 契约和五个环境变量。这是「控制面 vs 能力」的边界：控制面（团队、Bot、权限）不可授予，能力（页面、进程、工具、数据目录）按清单授予。

per-Bot 启用不需要新机制：`supportsPerBot: true` + `store.offFor['anbot:app-<id>']`，`featureToolBlocked`（`:943-951`）已经实现。默认全局关，由用户开；开了之后可按 Bot 关。

### 3.7 数据目录

`<home>/apps/<id>/` 下：

- `versions/<version>/`：只读包体。
- `data/`：应用唯一可写目录，经 `ANBOT_APP_DATA` 给出；安装时创建，升级不动，卸载默认保留。
- `logs/app.log`：§3.3 的日志。
- `current.json`：当前版本、`lastGoodVersion`、`disabledReason`。

配额先做软限制：启动时 `du` 一次 `data/`，超过 `permissions.storageMb`（默认 50）就拒绝启动并在插件页提示。不做硬配额（没有可移植的配额 API）。

### 3.8 更新与卸载

- **更新**：新版本进 `versions/<v>` → 停旧进程 → 切 `current.json` → 起新进程 → 健康通过才算成功；失败自动切回 `lastGoodVersion` 并报错。保留最近 2 个版本。
- **卸载**：停进程 → `unregisterNativePlugin('anbot:app-<id>')`（`plugins/index.js:1810`）→ 删 `versions/` 与 `current.json` → 保留 `data/`，除非勾「同时删除数据」。
- **版本漂移**：每次宿主启动逐个检查已装应用的 `minDsh` / `minAnbot`。不满足的应用**禁用并给出原因**（不是静默跳过），工具随之不可见。宁可少一个应用，不可半死不活。
- **回滚**：`current.json` 切回上一版 + 重启；数据 schema 的向后兼容由应用自己负责（manifest 不承诺迁移，README 要写）。

### 3.9 它怎么落在现有机器上

| 应用概念 | 复用什么 | 怎么接 |
| --- | --- | --- |
| id / 名称 / 描述 / 图标 | 原生插件描述符 | `registerNative({ id: 'anbot:app-<id>' })`（`plugins/index.js:1794`） |
| 工具与归属 | `toolPrefixes` + 现有闸门 | 前缀 `app_<id>_`；`isPluginToolBlockedForBot` 直接生效 |
| 按 Bot 开关 | `supportsPerBot` + `store.offFor` | 不改代码，插件页现成 UI |
| 页面 | `main` + `sidebar.panellist` | 每个已装应用一个 key/一行（`ds-bot/src/client/index.js:1719` 同款） |
| 插件页详情 | `plugins.tab` / `plugins.detail.section` | 应用详情、日志、权限、更新/卸载 |
| 安装入口 | `pluginEndpoint` 的动作表（`plugins/index.js:1826`） | 加 `app-install` / `app-update` / `app-remove` / `app-rollback` |
| 目录 | `parsePluginRegistry` 的 `kind`（`catalog.js:497`） | 加 `'app'`，条目带 `sha256` 与 `install.url` |
| 可选宿主模块 | `module.json` 语义 | 应用内 `host/` 若有 `module.json`，用 `check-module-manifests.mjs --root <app>/host` 校验（该模式跳过 registry 检查，`:28-31`）；**v1 不加载**，只校验 |
| 数据与日志 | `<home>`（`ds-bot/index.js:27`） | `<home>/apps/<id>/…` |

一句话：**不建平行系统**。应用是一种新的「包装」，落地成现有插件运行时里的一个 native plugin、一个 iframe 页面、一个受管进程。

## 四、最小切片

### 切片 0：格式与校验器（不装任何东西）

- 改动：`anbot-app.json` schema 与 `ds-bot/scripts/check-app-package.mjs`（纯 Node，不 import DSH）；fixtures。
- 测试：合法包、未知字段、`..` 路径、符号链接、超大文件、重复工具名、`minDsh` 不匹配。
- 回滚：纯新增，删文件即可。
- 风险：schema 定太早；用两个真实应用（一个 page-only、一个带进程）反推字段。

### 切片 1：从文件夹安装一个 page-only 应用

- 改动：`<home>/apps` 布局、安装/启用/卸载、`state.apps`、插件页入口、`main` + `sidebar.panellist` 的 iframe 单元、静态前缀路由；`inject` 加 `webServer`。
- 依赖：`ctx.webServer`（`packages/host/webserver/src/index.ts:445`）。
- 测试：装/卸幂等；iframe 拿不到父页面 cookie；前缀路由旧 token 404；卸载后侧栏行消失。
- 回滚：`state.apps` 不参与团队逻辑，删键 + 删目录即恢复。
- 风险：静态页没有后台，价值感低；但它同时证明「包 → 页面」这条最长的链路。

### 切片 2：带进程的应用 + 一个工具

- 改动：supervisor、端口/token、就绪/健康/重启/空闲停/日志、工具转发、示例 `ds-bot/apps/notes/`（一页 + 一个注册名 `app_notes_add` 的工具）；`inject` 加 `subprocess`。
- 依赖：`ctx.subprocess`（`packages/subprocess/subprocess/src/index.ts:160`）。
- 测试：就绪超时 → `failed`；崩溃 → 重启且退避封顶；工具调用自动拉起；`idleStopMs` 后停；宿主 dispose 后无子进程。
- 回滚：`config.apps === false` 时 supervisor 完全不加载。
- 风险：进程泄漏与端口占用；每个用例独立 `DSH_HOME`，用进程计数断言。

### 切片 3：目录、更新、回滚

- 改动：`kind: 'app'` 的目录条目、`sha256` 校验、更新/回滚、`disabledReason`；`PLUGIN_CATEGORIES`（`sdk.js:8`）视需要加一个 `app` 分组。
- 测试：摘要不匹配拒绝；更新失败回滚；`minDsh` 不满足时禁用且工具不可调用。
- 回滚：目录接口只增字段；旧版本忽略 `kind: 'app'` 条目。
- 风险：目录托管与审核成本；v1 只接受我们自己的目录源。

### 合入前的验收门槛（切片 0–2 全绿）

1. 校验器：20 条 fixture 全过；任何安全用例（zip-slip、符号链接、越界路径）必须拒绝。
2. 安装：同一包重复安装幂等；装坏包后 `state.apps` 与磁盘无残留。
3. 页面：iframe 内脚本读 `parent.document` 抛错、`document.cookie` 为空；旧 token 返回 404。
4. 进程：示例应用启动到就绪 < 3 s；杀掉子进程后 5 s 内重启；连续崩溃 3 次后停在 `failed` 且错误可见。
5. 工具：应用停着时调用会自动拉起；`failed` 时返回 `app_unavailable` 而不是超时；关掉应用后该 Bot 调 `app_notes_*` 被拒，`featureStatesFor` 里该应用 `on: false`。
6. 生命周期：`runtime.dispose()` 后 `ps` 里没有残留的 `server/index.mjs`。
7. 版本：`minDsh` 不满足时应用禁用、原因可见，其他应用不受影响。

**不做**：应用内跑 Agent、读 Session、设备权限、应用自带二进制、运行时 `npm install`、签名基础设施、市场/发布流、Android/iOS、Windows 进程树（待核实）。

## 五、风险与回滚

| 风险 | 表现 | 缓解 | 回滚 |
| --- | --- | --- | --- |
| 第二个进程失控 | 崩溃循环、端口泄漏、孤儿进程 | 退避 + 上限 + `ctx.effect` dispose + `waitForExit` | `config.apps = false` 整体关；进程随宿主退出 |
| 权限被高估 | 用户以为 `network` / `files` 被限制 | 安装 UI 明示「未强制」；v1 只推荐可信来源 | 卸载应用 |
| 版本漂移 | DSH / Anbot 升级后应用半坏 | `minDsh` / `minAnbot` 每次启动检查，失败即禁用 | 切回旧版本或禁用 |
| DSH 契约变化 | `webServer` / `subprocess` 形状变了 | 只用文档化 API；版本范围写进 `minDsh`；升级先跑应用回归 | 应用格式不依赖 DSH 内部结构，最坏是禁用 |
| 用户装到恶意包 | 进程以用户身份跑 | 来源分级、权限清单、默认停用、目录摘要；**承认 v1 无沙箱** | 卸载 + 删数据 |
| 页面同源污染 | 应用脚本读 DSH DOM / cookie | iframe 不透明 origin（静态页）或跨源 loopback（进程页） | 设计上已消除 |

## 六、未决问题（每条给默认答案）

1. **允许包内带 `node_modules` 吗？** 默认：允许随包携带，安装时计入文件数/大小上限，落盘后只读；不允许运行时 `npm install`（要网络 + 任意代码）。
2. **允许自带二进制吗？** 默认：v1 不允许，只跑 `node`；二进制等签名与平台矩阵成熟后再说。
3. **页面 origin 方案？** 默认：有进程的应用用独立 loopback origin；纯静态页由宿主以不透明 sandbox 提供。两者都不进 DSH origin。
4. **签名？** 默认：v1 只做 `sha256` + 目录审核；Ed25519 签名与公钥分发列 v2（Anbot 目前没有应用签名密钥，待核实）。
5. **应用能读 DSH 的 credentials 吗？** 默认：不能。只注入 manifest 声明、用户安装时填写的环境变量。
6. **常驻进程上限？** 默认：同时最多 3 个；`always` 只在被启用时启动；其余按需。
7. **应用能调 Agent 吗？** 默认：v1 不能；`permissions.agent` 字段先留着，不给实现。
8. **卸载是否删数据？** 默认：保留，单独勾选删除。
9. **工具名前缀？** 默认：`app_<id>_`，强制，避免与现有工具冲突。
10. **目录托管在哪？** 默认：复用现有插件目录（加 `kind: 'app'`），不自建市场。
11. **Windows？** 默认：v1 只保证 macOS / Linux；Windows 的进程树终止与端口释放待核实。
12. **包上限？** 默认：32 MiB / 512 文件 / 单文件 8 MiB（可调，不照抄参考实现）。

## 不做什么

- 不做第二个运行时、第二个客户端 bundle、第二个工具注册表。
- 不改 DSH、不 patch 安装好的 DSH、不往 `window.__DSH_BOOT__` 里塞运行时代码。
- 不做应用市场、评分、付费、发布流水线。
- 不做应用内 Agent 循环、Session 读取、跨应用数据访问。
- 不做「应用改宿主 UI」（slot 组件级扩展）——那是 DSH bundle 的活。

## 已知限制

- v1 无 OS 沙箱：`network` / `files` 只是声明与展示，不是强制。
- 远程 HTTPS 访问下，iframe 到 `127.0.0.1` 会被混合内容策略拦；v1 只支持本机与桌面。
- 应用页面用不了 DSH 的 cookie / localStorage；跨 iframe 通信只有 `postMessage`。
- 客户端 slot 是构建期图，应用的「一行 + 一块主区域」由 Anbot 的 bundle 代渲染，应用不能自己注册 slot。
- 目录审核是人工的；`sha256` 只保证「装到的就是审核过的」，不保证「审核过的是安全的」。

## 变更

- 2026-12-13：初稿。核对 61 份 `module.json`、插件运行时、DSH 的 `webServer` / `subprocess` / slot 目录，以及 MiniMax Code 公开的 MiniApp 包契约与运行时文档（只作对照，未复制）。
