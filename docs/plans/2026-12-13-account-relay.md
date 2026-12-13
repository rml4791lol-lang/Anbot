# 本机账号中转站

- 日期：2026-12-13
- 相关：#307、`docs/plans/2026-12-05-accounts-and-relay.md`（官方中转站账号，和本文不是一件事）
- DSH 依据：本机没有 `deepseek-harness-rc5` 检出；下文 DSH 事实按桌面应用安装的 `@deepseek-ai/*` `0.2.2-rc.5` 包核对（`app/node_modules/@deepseek-ai/*`，包内自带 `src/`），`packages/…` 是上游路径
- DSH 路径：下文 `dsh-…/src/…` 相对 DSH 安装的 `@deepseek-ai/` 包根（本机主检出的 `app/node_modules/@deepseek-ai/`；本 worktree 未安装 app 依赖）
- Anbot 依据：`main` @ `310d5da75`，`ds-bot` 版本 `0.0.12`
- 状态：设计，未实现
- 代码：无（只新增本文档）

## 一、为什么做

owner 的问题是：

> 还有我们本地的账号中转站账号系统呢？我怎么没看到弄起来？

今天 Anbot 的模型设置是「一个 provider 一条 key」：用户把每个中转站分别加成一条 route，每条 route 一个地址、一把 key、一份模型表（`ds-bot/src/features/models/host/providers.js:354-382`）。ChatGPT 计划登录和官方中转站账号是两套特例，但都不是用户自己的多站池子。这带来四个具体问题：

| 今天的做法 | 用户实际遇到的事 |
| --- | --- |
| 一个中转站一条 route | 三家站就是三条 route、三份模型表；模型选择器里同一模型出现三次 |
| 一次请求只用一条 route | 那条 route 的 key 被限流，整个回合就失败，不会换站 |
| 额度只在上游后台 | Anbot 里看不到哪家今天用了多少、还剩多少 |
| key 分散在每条 route | 换站要重新贴 key；哪把 key 属于哪家，只有用户自己记得（`providers.js:155`） |

本机账号中转站要把这些收到一个地方：**一个本地端点、一条 DSH provider route、后面 N 个中转站账号**。DSH 只看见一条 route；中转站按优先级、健康度和当日额度选账号；一个账号 429 或 5xx，自动换下一个；每个账号的请求数、token 数、最后一次错误留在本机，设置页能看见。

它明确拒绝三件事：

1. **不做第二个 Agent Runtime。** 中转站只转发 HTTP 模型请求，不跑 Session、Turn、工具或 Agent 循环；Anbot 的 Bot 团队仍然只跑在 DSH 上（AGENTS.md 规则 1）。
2. **不让 key 离开本机。** key 只存在 DSH 的 credential store 和宿主进程内存里（`ds-bot/src/features/models/host/providers.js:155`、`:337-347`、`app/node_modules/@deepseek-ai/dsh-credentials-local/src/index.ts:61`）；不进 `state.json`、不进 `relay.json`、不进日志、不进导出文件。
3. **不改 DSH。** 只用 DSH 已有的 settings、credentials 和 provider 配置契约（`app/node_modules/@deepseek-ai/dsh-settings/src/index.ts:368`、`app/node_modules/@deepseek-ai/dsh-llm-pi-ai/src/config.ts:117-118`），不 patch 安装好的 DSH（AGENTS.md 规则 1）。

它也不是 `docs/plans/2026-12-05-accounts-and-relay.md` 里那个「官方中转站账号」：那套是登录一个远端服务、拿它发的 token、建一条它给的 route，只在配置了 `ANBOT_ACCOUNT` 的构建里启用（`ds-bot/src/features/account/host/account.js:114-123`）。本文的池子是用户自己的多个中转站账号，账号之间没有统一后台。

## 二、现状核对

### 2.1 一条 provider 长什么样

DSH 的 pi-ai adapter 把 provider 配置放在 settings 命名空间 `llm-pi-ai` 的 `providers.<id>` 下；Anbot 只是这个配置的读写界面（`ds-bot/src/features/models/host/providers.js:8`、`:378`）。一条 route 的字段：

| 字段 | 含义 | 依据 |
| --- | --- | --- |
| `displayName` | 选择器里显示的名字，缺省用 route id | `dsh-llm-pi-ai/src/config.ts:108-109` |
| `api` | 这条 route 的线上协议，三选一：`openai-completions`、`openai-responses`、`anthropic-messages` | `providers.js:13` |
| `baseURL` | 上游地址；Anbot 只要求 `http`/`https` | `providers.js:73-79` |
| `apiKeyEnv` | credential 的引用名，DSH 每次请求时通过 `ctx.credentials` 解析 | `dsh-llm-pi-ai/src/config.ts:105-107`、`:356` |
| `models` | 这条 route 提供的模型表；每项至少有 `id`，可带 `name`、上下文和输出上限 | `providers.js:384-401`、`dsh-llm-pi-ai/src/catalog.ts:604-606` |
| `compat` | 线上兼容开关 | `dsh-llm-pi-ai/src/config.ts:140` |
| `streamIdleTimeoutMs` | 流式响应允许多久没有新字节；缺省 300 秒 | `dsh-llm-pi-ai/src/config.ts:179`、`:45` |
| `retryPolicy` | 这条 route 的重试策略；缺省由 DSH 的重试插件处理 | `dsh-llm-pi-ai/src/config.ts:207`、`:541` |

Anbot 写 route 时只写它自己构造的字段：`customProfile()` 返回 `displayName?`、`api`、`baseURL`、`compat?`、`streamIdleTimeoutMs?`、`models`（`providers.js:384-401`），route id 必须匹配 `ROUTE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/`（`providers.js:9`）。自定义 route 的模型最多 500 个（`providers.js:27`）。

### 2.2 key 在哪里

| 东西 | 存在哪 | 依据 |
| --- | --- | --- |
| provider 的 key | DSH credential store，按 route 的 `apiKeyEnv` 引用 | `providers.js:155`、`:337-347` |
| credential 文件 | DSH home 下的 `.credentials.yaml` | `dsh-credentials-local/src/index.ts:61`、`:90` |
| 对外可读的信息 | `describe(ref)` 只给 `{configured, writable, masked?}` | `dsh-credentials/src/types.ts:66-72` |
| Bot 的环境 secret | `secrets.json`，是给工具用的 `DSH_SECRET_*`，不是模型 key | `ds-bot/src/features/secrets/host/secrets.js:13-20`、`:197` |
| ChatGPT 计划登录的 token | Electron safeStorage 加密文件，和模型 route 的 key 分开 | `app/src/chatgpt-store.mjs:9-14` |

Anbot 判断一条 route 是否缺 key，只看 `credentials.describe(ref).configured === false`（`providers.js:243-253`）；页面也只显示「已配置/未配置」，不把 key 回读（`ds-bot/src/features/models/client/providers-page.js:1-4`）。这条约束对中转站同样适用：池子里每个账号只存一个 `keyRef`，key 本身永远走 credentials。

### 2.3 DSH 怎么选到一条 route

DSH 的模型请求按 `{provider, model}` 寻址（`dsh-llm/src/types.ts:564-567`）；provider 列表来自 `listProviders()`（`dsh-llm/src/index.ts:498`）。pi-ai adapter 拿到请求后：

1. 用 route 的 `api` 决定协议，用 `baseURL` 发请求（`dsh-llm-pi-ai/src/config.ts:110-122`）；
2. 用 `apiKeyEnv` 通过 `ctx.credentials` 取 key（`:105-107`）；
3. 失败时按 route 的 `retryPolicy` 决定是否重试（`:207`、`:541`）；DSH 默认把 `EMPTY_RESPONSE`、`RATE_LIMIT`、`SERVER`、`TIMEOUT`、`TRANSPORT` 当作可重试，`maxRetries` 默认 5（`dsh-llm/src/retry-policy.ts:19-25`、`:91`）。

Anbot 的模型目录把每条 provider 的模型拼成 `provider/model` 引用（`ds-bot/src/features/models/host/models.js:236-292`），并把缺 key 的模型从可选列表里去掉（`:306`）。所以**中转站只要是一条普通 route，DSH 不需要知道后面有池子**；池子的选择发生在 route 内部的本地端点里。

### 2.4 Anbot 能不能在运行期注册 provider

能，而且今天已经有两套做法：

- **写 settings/credentials**：模型设置页走这条，`addProvider()` 把 profile 写进 `llm-pi-ai` 的 `providers.<id>`，再把 key 写进 credentials（`providers.js:354-382`）。这条 route 对 DSH 来说就是一条可配置 provider。
- **注册 adapter**：本地 agent 路由走这条，`llm().registerAdapter(routes, adapter)` 直接注册一个实现 `stream()` 的 adapter（`ds-bot/src/features/local-agents/host/local-agents/index.js:313-324`、`adapter.js:614`），用 `replace()` 更新路由列表，用 `ctx.effect` 释放（`:335-343`）。

两条都能做中转站，但成本不同：

| 做法 | 得到什么 | 代价 |
| --- | --- | --- |
| settings route | pi-ai 已经做了 OpenAI/Anthropic 协议转换、流式解析、工具调用、错误分类和重试；route 同时出现在 Anbot 的模型设置里 | 要维护一条 settings route；端口变了要改 `baseURL` |
| `registerAdapter` | 不写 settings；池子和 DSH 在同一个进程里，连本地 HTTP 都省了 | 要自己实现 `LlmAdapter.stream()`：流式事件、工具调用、usage、错误码；等于复制 pi-ai 的一大块 |

**切片 1 选 settings route**：中转站本来就是 HTTP 服务，DSH 用 pi-ai 去连它最省代码；`registerAdapter` 留作逃生门——如果以后需要在 DSH 内部做账号级归因，再考虑。这个选择也意味着中转站的端点就是 DSH 真正使用的端点，而不是只给第三方客户端看的旁路。

pi-ai 已有的协议转换和错误分类见 `dsh-llm-pi-ai/src/stream.ts:49-70`；`registerAdapter` 的接口见 `dsh-llm/src/index.ts:416`。

### 2.5 已有的登录与刷新

| 系统 | 做什么 | 依据 |
| --- | --- | --- |
| ChatGPT 计划中转 | Electron main 起一个 loopback HTTP 服务，随机 token、`/v1/responses`、401 时刷新一次再试，route 经 IPC 交给 ds-bot 写进 settings | `app/src/chatgpt-relay.mjs:123-203`、`app/src/main.mjs:380-381`、`app/src/chatgpt-bridge.mjs:8`、`ds-bot/src/features/models/host/chatgpt.js:50-56` |
| 官方中转站账号 | 登录远端、拿 access/refresh、建一条 `anbot-account` route、读额度 | `ds-bot/src/features/account/host/account.js:17-25`、`:272-302`、`:412-472` |
| DeepSeek 直连服务 | 读 DeepSeek key，直接请求 `api.deepseek.com`，没有 OAuth | `ds-bot/src/features/deepseek-services/host/deepseek-services.js:59-132`、`:355-360` |

中转站复用的是 **ChatGPT 中转的形状**：`http.createServer`、`listen(0, '127.0.0.1')`、每次启动随机 32 字节 token、`Host` + `Bearer` 双检查、SSE 管道（`chatgpt-relay.mjs:126`、`:142`、`:183-189`、`:198-203`）。不复用它的 OAuth 刷新，因为中转站给的是静态 API key。

### 2.6 桌面端怎么起 host

桌面应用用 `app/src/profile.mjs` 的 `PROFILE = 'ds-bot'`（`:10`）启动一个自己的 DSH profile；`loadAppProfile()` 把 app 的 bundle 装进这个 profile（`:52-65`）。真正的 DSH 跑在 `app/src/host.mjs` 的 Node 子进程里：`runProfile({... args: ['--no-open', '--port', process.env.ANBOT_PORT || '0']})`（`:58-65`），插件（包括 Anbot）和 DSH 在同一个进程。桌面应用的 `DSH_HOME` 和数据目录与用户的 `~/.dsh` 分开（`app/src/host.mjs:1-4`）。

所以中转站应该住在 **host 进程（Electron 的子进程）**里，和插件同生命周期；不是 Electron main。Electron main 里的 ChatGPT 中转是另一条路：它服务的是 main 进程持有的登录态，route 再由 ds-bot 写进 DSH。

### 2.7 差距

| 需要 | 今天 | 缺 |
| --- | --- | --- |
| 一个端点 | 每个中转站一条 route、一个 `baseURL` | 没有把 N 个上游收到一个本地地址 |
| 自动换站 | 一次请求只走一条 route；回合失败后 `model-retry.js` 换的是**模型**，不是同一模型后面的账号（`ds-bot/src/features/models/host/model-retry.js:66`、`:91`） | 请求内的账号级 failover |
| 额度可见 | 只有官方中转站账号读得到 `quotaOf`（`account.js:328-333`） | 普通中转站账号的当日用量 |
| 记账 | `usage.sqlite` 按模型/Bot 记 DSH 调用（`ds-bot/src/features/usage/host/usage.js:1-20`、`:33`） | 按上游账号记请求/token/错误 |
| 本机 token | ChatGPT 中转有（`chatgpt-relay.mjs:126`、`:142`） | ds-bot host 里没有同类服务 |
| 隐藏开关 | — | 默认关、关掉完全无行为的 provider 开关 |

## 三、进程模型

三个候选：

| 方案 | 做法 | 优点 | 缺点 |
| --- | --- | --- | --- |
| A. host 进程内 `http.createServer` | 在 Anbot host（也就是 DSH 进程）里监听 loopback | key 不离开进程；生命周期就是插件 fiber；不需要端口交接；和 ChatGPT 中转同一套写法 | 插件热重载要自己关干净；DSH 进程死了它就死了（它本来也只服务 DSH） |
| B. `ctx.subprocess.spawn` | 起一个独立 Node 子进程跑中转站 | 和 host 隔离；插件重载不打断服务 | 要管生命周期、端口交接、崩溃重启、key 怎么给子进程；多一个失败域 |
| C. `ctx.webServer.register` | 把路由挂到 DSH 的 UI 服务器上 | 不用自己监听 | Anbot 的 `inject` 里没有 `webServer`（`ds-bot/src/host/entry.js:4`）；和 UI 同 origin、同端口，鉴权和来源都混在一起 |

**推荐 A。** 理由：

- 中转站的唯一客户端就是同一个进程里的 DSH；把它拆出去，等于为一个不需要隔离的 I/O 服务增加进程管理。
- key 已经在 host 进程的 credentials 里；方案 A 不需要把 key 通过环境变量或管道交给子进程。
- 生命周期可以直接挂在插件上：`ctx.effect` 释放监听、`server.closeAllConnections()` 关掉在途连接（ChatGPT 中转的 `close()` 就是这两步，`chatgpt-relay.mjs:200-203`）。
- 方案 C 的 `webServer` 路由和 UI 共享监听（`dsh-host-webserver/src/index.ts:445`），而中转站需要一个只给本机模型请求用的独立端口和独立 token；混在 UI 端口上不划算。

### 3.1 失败模式

| 事件 | 会发生什么 | 设计怎么处理 |
| --- | --- | --- |
| 插件热重载 | 旧实例的监听和在途请求要被释放，否则每重载一次漏一个监听 | 在 `ctx.effect` 的 dispose 里 `abort` 在途上游请求、`closeAllConnections()`、`server.close()`；新实例重新 bind、重新写 route |
| DSH/host 重启 | 进程退出，端口消失；settings 里的 `baseURL` 还是旧端口 | 新进程启动时先 bind，拿到新端口，再写 route；写 route 发生在第一次模型请求之前 |
| 桌面应用休眠 | 监听还在，但 socket 可能被挂起；上游可能超时 | 上游空闲超时（建议 120 秒）到点就 abort，返回 504；DSH 侧看到 `TIMEOUT`；不做唤醒补偿 |
| 端口冲突 | `listen(0, '127.0.0.1')` 由内核分配，不会冲突；每次启动端口会变 | 每次启动重写 route 的 `baseURL`；不学 `app/src/host-port.mjs` 的固定端口，因为中转站没有 origin 要求，固定端口反而会和另一个 host 撞 |
| 同一个 `DSH_HOME` 开两个 host | 两个进程都会加载插件 | 只有拿到 state 锁、`readOnly() === undefined` 的那个启动中转站（`ds-bot/src/host/store.js:289`、`:303-310`）；另一个只显示状态，不 bind、不写 route |
| 崩溃 | 监听消失，route 指向旧端口；内存里的健康状态丢失 | 下次启动重写 route；健康状态重置；计数最多丢一个 flush 周期（10 秒） |
| 启动时 relay 起不来 | 比如端口 bind 失败、settings 暂不可用 | 不写 route（或把已有 route 移除），让 DSH 继续用别的 provider；在设置页/日志里留一条错误 |

### 3.2 在途请求

- 浏览器/DSH 断开：`res.on('close')` 时 abort 对应的上游请求，别让上游继续烧额度（`chatgpt-relay.mjs:136-139` 是同一处理）。
- 插件重载/进程退出：先 abort 所有在途上游，再关服务器；已经写出响应头的流直接 destroy，客户端看到的是截断；还没写响应头的返回 502 JSON。
- 已经提交给 DSH 的流**不能换账号重放**：模型请求不是幂等的，重放会把同一段输出再算一次钱。换账号只发生在「上游还没返回第一个字节」之前，见 §6.4。

### 3.3 为什么不是子进程

`ctx.subprocess` 在 DSH 里是有的（`dsh-subprocess/src/types.ts:77-107`、`src/index.ts:160`），但 Anbot 的 `inject` 没有它（`entry.js:4`），要用得先加注入或 `ctx.get`；更要紧的是，子进程方案必须回答：key 怎么给、端口怎么交接、崩溃谁重启、插件卸载后子进程还活着吗。切片 1 没有这些需求。等中转站需要「DSH 关了还继续服务第三方客户端」时再考虑，本文不预留。

## 四、协议与鉴权

### 4.1 端点

本地地址固定为 `http://127.0.0.1:<port>/v1`，只 bind loopback。最小面：

| 方法/路径 | 用途 | 说明 |
| --- | --- | --- |
| `GET /v1/models` | 列出这条 route 能服务的模型 | 返回 OpenAI 的 `{object:'list', data:[{id, object:'model', owned_by:'anbot'}]}`；列表就是 route 的 `models` |
| `POST /v1/chat/completions` | 模型请求 | OpenAI Chat Completions；`stream:true` 时原样转 SSE |
| `POST /v1/messages` | 切片 3 的 Anthropic 入口 | 先转成上游的 OpenAI 请求；切片 1 不实现 |
| 其他 | 404 | 不代理文件、图片、TTS、搜索等非模型流量 |

请求体上限 32 MiB，超过返回 413（ChatGPT 中转用同一个上限，`chatgpt-relay.mjs:125`、`:159-162`）；只接受 `application/json`，否则 415；JSON 解析失败 400。所有响应都是 JSON 或 SSE，不压缩，避免缓冲。

### 4.2 鉴权

- 每次启动生成 32 字节随机 token，base64url 编码（`chatgpt-relay.mjs:126`）。
- 请求必须同时满足：`Host` 等于 `127.0.0.1:<port>`，`Authorization: Bearer <token>` 用 `timingSafeEqual` 比较（`chatgpt-relay.mjs:142`）。两条都查，是为了挡掉本机其他进程和 DNS rebinding。
- token 存在 DSH credentials 里，引用名就是 route 的 `apiKeyEnv`。Anbot 的 `addProvider()` 会按 `keyRefFor()` 推导出 `ANBOT_RELAY_API_KEY`（`providers.js:58`、`:354-382`），所以本地 token 的 ref 是 `ANBOT_RELAY_API_KEY`；DSH 每次请求时通过 `ctx.credentials` 解析（`dsh-llm-pi-ai/src/config.ts:105-107`）。
- token 不写 `relay.json`、不写 `state.json`、不进日志、不进导出文件；设置页只显示 `configured`/`writable`，不回读值（`providers.js:282-326`、`dsh-credentials/src/types.ts:66-72`）。
- 关闭中转站时，用 `rt.removeProvider('anbot-relay')` 移除 route 并 unset 这把 key（`providers.js:487-504`）。

### 4.3 请求处理

1. 校验 token 和 `Host`，不通过返回 401，body 用 OpenAI 错误形状。
2. 解析 JSON，取 `model`；模型不在 route 的 `models` 里返回 404 `model_not_found`，不进入选账号。
3. 交给路由（§6）选一个账号，把请求转发到账号的 `baseURL`。
4. 转发时只换 `Authorization: Bearer <账号 key>`；`model`、`messages`、`tools`、`temperature`、`max_tokens`、`stream` 等原样保留；丢掉客户端的 `Authorization`、`Cookie`、`Host`，不带任何 DSH 内部头。
5. 上游 3xx 不跟随，返回 502 `relay_redirect_refused`，避免把 key 带到另一个 host（ChatGPT 中转这样做，`chatgpt-relay.mjs:178-181`）。
6. 上游 2xx：非流式把 JSON 原样回传并读 `usage`；流式把 SSE 字节原样管道给客户端，边转发边解析 `usage`（如果上游给）。
7. 上游 401/403：先分清是谁的鉴权失败。401 或错误体不涉及额度时，是**账号**的 key 坏了，标记 `auth`；403 且错误体含 `quota`/`insufficient` 时按 `quota`（§6.4）。无论哪种都换下一个；不要把这个 401 直接回给 DSH，否则 DSH 会以为是本地 route 的鉴权失败（pi-ai 把 401/403 分类为 `AUTH`，`dsh-llm-pi-ai/src/stream.ts:51`）。

### 4.4 流式

- 请求里有 `stream:true` 就按 SSE 转发：设置 `Content-Type: text/event-stream`、`Cache-Control: no-cache`、`Connection: keep-alive`，拿到上游响应头就 flush。
- 不聚合成完整响应再发；不重写事件，除了在需要时补一个 `data: [DONE]`（如果上游没发）。
- 客户端断开时 abort 上游（`chatgpt-relay.mjs:136-139`）。
- 上游在流中途断开：把已经写出的部分留给客户端，然后 destroy；DSH 会把它当作截断的流（pi-ai 归类为 `TRANSPORT`，`stream.ts:69`），不会把它当成正常完成。

### 4.5 归因

中转站只知道「这次请求选了哪个账号」，不知道是哪个 Bot、哪个 Session；DSH 的请求里只有 `provider` 和 `model`，没有账号字段（`dsh-llm/src/types.ts:564-567`），也不应该由客户端自报。所以：

- 每个请求只归因到一个账号，记在 `relay-usage.json` 的该账号下。
- 按 Bot 的归因仍然由 Anbot 的 usage ledger 负责（`usage.js:1-20`）；两者维度不同，不混。
- 不信任 `X-Anbot-Account` 之类的客户端头；如果测试需要指定账号，用只在本机测试里开的 query 参数或注入，不进入公开协议。

### 4.6 状态码与 DSH 的错误分类

中转站返回什么状态，决定 DSH 怎么理解失败（`dsh-llm-pi-ai/src/stream.ts:49-70`）：

| 中转站返回 | 什么时候 | DSH 看到 |
| --- | --- | --- |
| 400/404/413/422 | 请求本身有问题（模型不存在、body 太大、上游 400） | `INVALID_REQUEST`，不重试 |
| 401 | 只有本地 token 不对 | `AUTH` |
| 429 | 有账号，但都在冷却或额度用完 | `RATE_LIMIT`，可重试 |
| 502 | 上游鉴权全失败、上游 5xx 用尽、上游重定向 | `SERVER` |
| 503 | 没有配置任何账号 | `SERVER` |
| 504 | 上游空闲超时 | `TIMEOUT` |
| 流中途断开 | 已经提交响应头后上游断了 | `TRANSPORT` |

这个映射是有意的：不要用 401 表示「上游 key 坏了」，也不要用 400 表示「所有账号都限流了」。

## 五、账号池数据

### 5.1 存在哪里

账号配置放 `<home>/relay.json`，`home` 就是 `rt.home`（默认 `<DSH_HOME>/bot`，`ds-bot/index.js:22-24`）。不放进 `state.json`：

- `state.json` 是 Bot 团队文件，有锁、有 revision、每次保存整份重写（`ds-bot/src/host/store.js:86`、`:1109-1133`）；账号是低频配置，放进去只会让团队文件变大、让每次保存更重。
- 中转站是可选特性；单独一个文件可以在关掉特性后保留数据，也方便导出/导入。
- 写入用「临时文件 + rename」的原子替换，和 `state.json` 的保存方式一致（`store.js:1112-1133`）；文件权限按本机配置处理，不把 key 放进去。

`relay.json` 的形状：

```json
{
  "version": 1,
  "enabled": false,
  "accounts": []
}
```

`enabled` 是切片 1 的隐藏开关：默认 `false`，关着的时候不监听、不写 route、不写 token、不记账。切片 2 把它接到设置页。

### 5.2 账号记录

```json
{
  "id": "station-a",
  "label": "中转站 A",
  "baseURL": "https://relay-a.example/v1",
  "keyRef": "ANBOT_RELAY_ACCOUNT_STATION_A_KEY",
  "models": ["gpt-5.2", "claude-sonnet-4.5"],
  "concurrency": 2,
  "dailyRequests": 200,
  "priority": 10,
  "enabled": true,
  "createdAt": "2026-12-13T10:00:00.000Z",
  "updatedAt": "2026-12-13T10:00:00.000Z"
}
```

| 字段 | 规则 | 说明 |
| --- | --- | --- |
| `id` | `[a-z][a-z0-9-]{0,31}`，唯一 | 用于 key ref 和日志；归一化后不能和另一个 id 撞 |
| `label` | 1–60 字 | 只用于显示 |
| `baseURL` | `http`/`https`，以 `/v1` 结尾 | 上游的中转站地址；不跟随重定向 |
| `keyRef` | 由 id 推导：`ANBOT_RELAY_ACCOUNT_<ID>_KEY` | 只是引用名，不是 key；`<ID>` 是大写、非字母数字转 `_` |
| `models` | 非空数组，每项是模型 id | 该账号允许的模型；route 的模型表是它们的并集 |
| `concurrency` | 1–8，默认 2 | 同时最多几个在途请求 |
| `dailyRequests` | ≥0，0 表示不限，默认 0 | 按本地日计数的请求上限 |
| `priority` | 整数，越小越先，默认 100 | 同优先级再按最久未用 |
| `enabled` | 布尔，默认 true | 关掉只是不选它，不删配置 |

路由的模型表 = 所有启用账号的 `models` 并集，最多 500 个（沿用 `providers.js:27`）。某个模型只被 A 支持时，B 永远不会被选来跑这个模型。

健康状态、冷却和计数**不在**账号记录里：它们分别是运行时状态（§5.4）和用量文件（§7）。账号记录只存配置，删掉账号不会连带删掉历史计数（计数按 id 留着，直到手动清理）。

切片 1 的 key 入口是启动 host 前的 `ANBOT_RELAY_ACCOUNT_KEY`（§8），切片 2 才是设置页；两种方式都只写 credentials，不写 `relay.json`。

### 5.3 key

- 账号 key 通过 `credentials.set(keyRef, key)` 写入（`providers.js:337-342`），写入前用 `checkKey()` 检查空格、引号、`NAME=value` 这类粘贴错误（`providers.js:64-71`）。
- 读取只用 `describe(keyRef)` 的 `{configured, writable, masked?}`（`dsh-credentials/src/types.ts:66-72`）；任何接口都不返回 key 明文。
- 删除账号时 `credentials.unset(keyRef)`（`providers.js:344-347`）；如果同一个 ref 还被别的账号引用（正常不会，ref 按 id 派生），先拒绝删除。
- `relay.json` 里只有 `keyRef`；即使文件被看到，也拿不到 key。

### 5.4 健康状态

健康状态只放内存，进程重启就重置：

| 字段 | 含义 |
| --- | --- |
| `state` | `ok`、`cooling`、`auth`、`quota`、`disabled` |
| `cooldownUntil` | 到这个时间之前不选它 |
| `consecutiveFailures` | 连续 5xx/传输失败次数，用于熔断 |
| `lastError` | 最近一次失败的 `{at, status, code}`，只用于显示和记账 |

不入盘的理由：冷却时间很短，重启后沿用旧冷却反而会误伤；计数单独持久化，见 §7。`auth` 不自动恢复，换 key 或手动「测试」后清除。

### 5.5 导入/导出（切片 3）

导出文件：

```json
{
  "version": 1,
  "exportedAt": "2026-12-13T10:00:00.000Z",
  "accounts": [
    { "id": "station-a", "label": "中转站 A", "baseURL": "https://relay-a.example/v1", "keyRef": "ANBOT_RELAY_ACCOUNT_STATION_A_KEY", "models": ["gpt-5.2"], "concurrency": 2, "dailyRequests": 200, "priority": 10, "enabled": true }
  ]
}
```

- 包含 `keyRef`（它只是本地引用名），**不包含 key 值、健康状态、计数、token、cookie**。
- 导入到另一台机器时，`keyRef` 指向的 credential 不存在，导入结果里列出 `needsKey`，让用户重新输入；不尝试从导出文件恢复 key。
- 导入不覆盖同 id 账号，除非显式 `replace: true`；先校验 id、`baseURL`、`models`，有一条不合法就整批不写。

### 5.6 上限

| 项 | 上限 | 依据 |
| --- | --- | --- |
| 账号数 | 20 | 本设计；超过没有实际收益，UI 也放不下 |
| 模型并集 | 500 | 沿用 `providers.js:27` |
| 请求体 | 32 MiB | 沿用 ChatGPT 中转（`chatgpt-relay.mjs:125`） |
| 账号 id | 32 字符 | 保证 key ref 不超长 |

## 六、路由与失败语义

### 6.1 候选账号

一次请求的候选集是同时满足这些条件的账号：

- `enabled === true`；
- `models` 包含请求的 `model`；
- 健康状态不是 `auth`、不是 `disabled`；
- `cooldownUntil` 已过；
- 当前在途请求数 `< concurrency`；
- `dailyRequests === 0`，或今天的请求数 `< dailyRequests`。

### 6.2 选谁

候选集按这个顺序排：

1. `priority` 小的先；
2. 同优先级，`lastUsedAt` 早的先（最久没用过的先）；
3. 再相同，按 `id` 字典序，保证结果稳定。

这就是「先按优先级，再按最久未用」：用户可以把便宜/稳定的站设成低 priority；同优先级的账号自然轮转，不会总打第一个。

### 6.3 尝试

- 一次请求最多尝试 `min(3, 候选数)` 个账号，每个账号最多一次；每次失败后重新计算候选集（冷却、并发、额度可能变了）。
- 每次尝试占用账号的一个并发槽；请求结束（成功、失败、客户端断开）释放。
- 所有候选都失败时，按 §6.5 决定返回什么。
- 不在同一个账号上重试同一个请求（除了上游明确要求重试且没有副作用的情况，本设计不做）。

### 6.4 上游错误怎么处理

| 上游结果 | 动作 | 冷却 |
| --- | --- | --- |
| 429 | 记一次失败；按 `Retry-After` 冷却（封顶 15 分钟），没有就 60 秒；换下一个 | 是 |
| 401/403 | 401 标记 `auth`；403 先看错误体是否含 `quota`/`insufficient`，是则按 `quota`，否则 `auth`；不自动恢复；换下一个 | 直到换 key 或手动测试（`auth`）/ 到下一个本地日（`quota`） |
| 402 / 额度类错误 | 标记 `quota`；换下一个 | 到下一个本地日，或按 `Retry-After` |
| 5xx | `consecutiveFailures += 1`；冷却 30 秒起，按 2 的幂递增，封顶 15 分钟；连续 3 次进入熔断 | 是 |
| 超时/连接失败 | 同 5xx，但冷却固定 30 秒 | 是 |
| 400/404/413/422 | 请求本身有问题，直接回给客户端，不换账号 | 否 |
| 3xx | 502 `relay_redirect_refused`，不跟随 | 否 |

成功一次就把 `consecutiveFailures` 清零、`cooldownUntil` 清掉、`lastUsedAt` 更新。

### 6.5 什么时候换，什么时候直接报错

- **换账号**：429、401/403、402、5xx、超时/连接失败，并且**还没有向下游写出第一个字节**。
- **直接报错**：400/404/413/422（换账号也没用）、模型不在 route 里（404）、所有账号都不可用（429/502/503，按 §4.6 选状态）。
- **不能换**：已经写出响应头或第一个 SSE 字节后，上游再出错只能截断；不重放，不静默换账号。
- **快速失败**：没有配置账号（503）、本地 token 不对（401）、请求模型不支持（404），不进入尝试循环。

### 6.6 并发

- 每个账号一个信号量，上限 `concurrency`（1–8，默认 2）；流式请求一直占到流结束。
- 全局并发上限 32，保护 host 进程和本机网络。
- 候选都满时等待一个槽，最多等 30 秒；等到就发，等不到返回 429 `relay_busy`，带 `Retry-After: 5`。
- 排队不占账号的日额度；真正发出才计数。

### 6.7 额度

- `dailyRequests` 按本地日计数（`YYYY-MM-DD`），跨日第一次请求时惰性重置。
- 额度用尽的账号状态记为 `quota`，当天不再选；第二天自动恢复。
- 上游 429 不算额度用尽，只算冷却；否则一次限流会把账号误判成没额度。

### 6.8 和 DSH 重试的关系

中转站的 route 建议写 `retryPolicy: { mode: 'normal', maxRetries: 0 }`：DSH 不再对这条 route 重试，避免「DSH 重试 5 次 × 中转站换 3 个账号 = 15 次上游请求」的放大。`maxRetries: 0` 在 schema 里合法（`dsh-llm/src/retry-policy.ts:89-93`）。

代价是：流已经提交后断开，DSH 不会自动重试这一回合。这个取舍是有意的——已提交的流重放会重复计费；但 DSH 对「已提交流」到底怎么处理，本文没有实测，**待核实**。如果实测发现 DSH 只在没有输出时重试，可以改成 1；切片 2 再定。

### 6.9 例子

| 场景 | 结果 |
| --- | --- |
| A 429，B 正常 | A 冷却 60 秒，本次请求转 B，成功 |
| A、B 都 429 | 两个都冷却；返回 429，`Retry-After` 取两个冷却的较小值（至少 5 秒） |
| A 连续 3 次 500 | A 熔断 15 分钟；期间只选 B |
| A 401，B 正常 | A 标记 `auth`，本次转 B；A 不再被选，直到换 key |
| 模型只有 A 支持，A 在冷却 | 没有候选，429 `relay_cooling`，不把请求发给 B |
| 所有账号 `auth` | 502 `relay_auth`，消息里列出账号 label，不返回 401 |
| 没有账号 | 503 `relay_no_account` |

## 七、记账

### 7.1 记什么

每个账号在 `<home>/relay-usage.json` 里有一份计数：

```json
{
  "version": 1,
  "day": "2026-12-13",
  "accounts": {
    "station-a": {
      "today": { "requests": 12, "ok": 11, "failed": 1, "tokensIn": 0, "tokensOut": 0, "tokensKnown": false },
      "total": { "requests": 1200, "ok": 1180, "failed": 20, "tokensIn": 0, "tokensOut": 0, "tokensKnown": false },
      "lastUsedAt": "2026-12-13T10:00:00.000Z",
      "lastError": { "at": "2026-12-13T09:59:00.000Z", "status": 429, "code": "RATE_LIMIT" }
    }
  }
}
```

| 字段 | 含义 |
| --- | --- |
| `requests` / `ok` / `failed` | 尝试次数、成功次数、失败次数 |
| `tokensIn` / `tokensOut` | 上游返回 `usage` 时累加；没有就保持 0，`tokensKnown` 为 false，不估算 |
| `lastUsedAt` | 最近一次成功的开始时间，用于 LRU |
| `lastError` | 最近一次失败的 status 和 code，消息不落盘（避免把上游返回的敏感文本写进文件） |

### 7.2 写盘

- 内存里是权威值；每 10 秒 debounce 一次写盘，进程退出时再写一次。
- 写盘用临时文件 + rename（`store.js:1112-1133` 的同一手法）；写失败只 warn 一次，不影响请求。
- 崩溃最多丢 10 秒计数；这对「看用量」足够，不做逐请求 WAL。
- 日切：读文件时如果 `day` 不是今天，把 `today` 清零、`day` 更新；`total` 不清。

### 7.3 页面（切片 2）

设置页新增一节 `Account relay`，位置在 `Model routes`（order 11）和 `Appearance`（order 12）之后，取 order 13（`ds-bot/src/features/settings/client/settings-sections.js:14-28`）。页面内容：

| 区域 | 内容 |
| --- | --- |
| 顶部 | 开关、端点地址（可复制）、token 状态（只显示「已配置」）、当前端口 |
| 账号表 | label、host、状态徽标、模型数、今日请求/上限、今日 token、总请求、最后错误时间 |
| 操作 | 添加/编辑/删除、启用/停用、测试连接、重置计数 |
| 空状态 | 说明「至少添加一个中转站账号」和 key 只存本机 |

没有图表；这是运维表，不是分析页。数字来自 `relay-usage.json`，页面不自己算。

### 7.4 为什么不用 `usage.sqlite`

`usage.sqlite` 记的是 DSH 的模型调用，按模型/Bot/时间槽（`usage.js:1-20`、`:33`），回答「谁用了多少」；中转站要回答「哪个上游账号被用了多少、失败在哪」，维度不同。混在一起要么改 schema，要么把两类记录塞进一张表，查询和清理都会变复杂。两份数据各自简单，切片 2 如需汇总，在页面上做 join，不合并存储。

## 八、切片

| 切片 | 交付 | 默认状态 |
| --- | --- | --- |
| 0 | 本文档 | — |
| 1 | host 账号池 + 本地端点 + 一个账号 + 计数 + 隐藏开关 | 关 |
| 2 | 多账号路由/冷却 + 设置页 | 关 |
| 3 | Anthropic 入口 + 导入/导出 | 关 |

### 切片 0：设计

- **改动**：只新增本文档。
- **依赖**：无。
- **测试**：文档评审；逐条核对 `path:line`；未核实的标 `待核实`。
- **回滚**：revert 本文档。
- **风险**：设计写完代码时事实变了；实现前重新核对一次。

### 切片 1：一个账号先跑通

- **改动**：
  - 新特性模块 `ds-bot/src/features/relay/`：`module.json`、`host.js`、`host/relay.js`、`host/store.js`。只做 host 半边，不做客户端。
  - 在 `ds-bot/scripts/generate-module-registry.mjs` 的 `BASE_ORDER` 里把 relay 放在 `providers` 之后（`providers.js` 当前在 order 9，`generate-module-registry.mjs:53-55`），保证 `rt.addProvider` 已存在。
  - `relay.json` 的读写（§5.1），`enabled` 默认 false；只有可写 host（`rt.readOnly() === undefined`）做事：关着时不监听、不写 route、不写 token，只做一次清理——如果 `providersView` 里还有 `anbot-relay`，说明上次没清干净，移除它。
  - 打开时：bind `127.0.0.1:0` → 生成 token → `rt.addProvider({ provider: 'anbot-relay', custom: true, name: 'Anbot relay', api: 'openai-completions', baseURL, key: token, models, streamIdleTimeoutMs: 120000 })` → `rt.patchRoute('anbot-relay', { retryPolicy: { mode: 'normal', maxRetries: 0 } })`。`addProvider` 负责写 profile、`apiKeyEnv` 和 credential（`providers.js:354-382`）；`patchRoute` 只补没有的字段（`providers.js:206-220`）。如果 credential 写失败，`removeProvider` 回滚 route 并报错，不留下缺 key 的 route。
  - 一个账号：从 `relay.json` 读第一个账号；切片 1 的 key 入口是启动 host 前的环境变量 `ANBOT_RELAY_ACCOUNT_KEY`，host 启动时若该账号的 `keyRef` 还没有 key，就 `credentials.set(keyRef, value)`，随后从 `process.env` 删除；`relay.json` 里只有 `keyRef`。切片 2 的设置页取代它。
  - 有账号且 key 已配置时才写 route（`addProvider` 要求至少一个模型，`providers.js:384-401`）；没有账号时不写 route，端点可以启动但只用于测试，`/v1/models` 为空，请求返回 503。
  - 端点：`GET /v1/models`、`POST /v1/chat/completions`、token/Host 校验、SSE 管道、错误映射（§4）。
  - 计数：`relay-usage.json`（§7），以及一个 host 侧 `relay.status()` 供测试读。
  - 关闭：dispose 时 abort 在途、`closeAllConnections()`、`server.close()`；`rt.removeProvider('anbot-relay')` 移除 route 并 unset token。
- **依赖**：`settings`、`credentials`（通过 `rt.addProvider` 的 `seams()`，`providers.js:143-147`）；`rt.home`、`rt.readOnly`（`store.js:1370-1381`）；`store` 和 `models` 的安装顺序。
- **测试**：
  - `ds-bot/test/relay.test.js`，用 `test/providers.test.js:1-60` 那套假 settings/credentials，加一个本地假 OpenAI 上游（`node:http`；`dev/mock-llm.mjs` 只有 `GET /v1/models` 和 `POST /v1/messages`，`dev/mock-llm.mjs:1139`、`:1144`，不适合）。
  - 关：不监听、不写 route、不写 credentials；如果先手动造一条 stale route，关着启动会把它移除。
  - 开：设 `ANBOT_RELAY_ACCOUNT_KEY`，启动后 route 写进 `llm-pi-ai`、`baseURL` 是 127.0.0.1、`apiKeyEnv` 是 `ANBOT_RELAY_API_KEY`、key 已配置，`process.env` 里不再有该变量。
  - 没有账号：不写 route；端点 `/v1/models` 为空，请求 503。
  - `/v1/models` 返回账号的模型；无 token 401；错误 Host 401。
  - 非流式 200；流式 SSE 字节一致；客户端断开后上游 abort。
  - 计数增加；关闭后 route 和 key 都没了。
  - `npm test`、`node scripts/build-client.mjs --check`、`npm run lint`。
- **回滚**：把 `enabled` 设回 false 或删掉 `relay.json`；下一次安装会移除 route 和 token。删掉特性模块时如果 route 还在，手动在模型设置里删 `anbot-relay`，或在 `relay.json` 里留 `enabled:false` 让清理逻辑跑一次。
- **风险**：Anbot 的模型设置页会多一条 `anbot-relay`（`providersView` 会列出它，`providers.js:282-326`）；`anbot-relay` 是保留 id，用户手动建的同名 route 会被清理逻辑当成 stale 移除；端口每次启动变，route 要重写；一个账号时 429 没有 failover，和今天一样失败。

### 切片 2：池子与页面

- **改动**：
  - `host/routing.js`：候选、优先级/LRU、尝试循环、429/401/402/5xx/超时、冷却、熔断、并发信号量、日额度（§6）。
  - 多账号 CRUD：`relay.putAccount/removeAccount/setKey/testAccount`；`relay.json` 的原子写；模型并集变化时 `rt.saveProviderModels('anbot-relay', models)`（`providers.js:448-483`），并集为空时改为 `rt.removeProvider('anbot-relay')`，不写空模型表。
  - 设置页 `src/features/relay/client/relay-page.js`，在 `SETTINGS_SECTIONS` 注册 `{ id: 'relay', order: 13, label: 'Account relay', page: 'relay', icon: 'models' }`（`settings-sections.js:14-28`），在 `settings.js` 的 page 分支里渲染（`settings.js:810` 是 models 的先例）。
  - 客户端动作：添加/编辑/删除、启停、测试、重置计数；key 输入只走 input→host（`providers-page.js:1-4` 的同一约束）。
  - `relay.status()` 返回账号表、健康、计数、端点、token `configured`。
- **依赖**：切片 1；`credentials` 的 `describe` 掩码；`settings` 的 revision。
- **测试**：
  - 路由单测：优先级、LRU、429 冷却、401 标记、5xx 熔断、额度、并发上限、候选为空的状态码。
  - 假的多个上游：一个 429、一个 500、一个正常，断言换站顺序和冷却。
  - 页面渲染/动作测试按现有设置页测试的写法；不新增浏览器依赖。
  - 导出/导入在切片 3 测，这里只测字段校验。
- **回滚**：关掉 `enabled`；设置页 section 可以保留但显示「已关闭」，或在下一次安装时移除；账号数据留在 `relay.json`。
- **风险**：路由 bug 导致请求打到错误账号；冷却时间算错导致长时间不可用；key 在页面/日志里泄露；模型并集变化触发 DSH 目录刷新，短时间模型列表抖动。

### 切片 3：Anthropic 与搬运

- **改动**：
  - `POST /v1/messages`：接收 Anthropic Messages 请求，转成上游 OpenAI Chat Completions；流式事件转回 Anthropic SSE（`message_start`、`content_block_delta`、`message_stop` 等）。
  - 账号可以声明上游协议；切片 3 只支持「Anthropic 入、OpenAI 出」，不支持 Anthropic 上游。
  - 导入/导出（§5.5）：设置页按钮，导出 JSON；导入校验、`needsKey` 列表。
- **依赖**：切片 2 的路由和账号 CRUD；协议转换的 fixture。
- **测试**：
  - 固定的 Anthropic 请求 → OpenAI 请求的字段对照；工具调用和 `tool_result` 的往返。
  - 流式事件序列的 fixture；错误事件映射。
  - 导入/导出 round-trip；缺 key 的导入结果。
- **回滚**：关掉 `/v1/messages`（route 仍用 `openai-completions`）；导入前先导出备份。
- **风险**：协议转换的边角（并行工具调用、图片、thinking）丢字段；Anthropic 客户端把中转站当官方端点，错误语义不一致；导入覆盖账号。

### 合入门槛

- 切片 1：`npm test`、`--check`、`npm run lint` 全绿；开关关着时 `relay.json` 不存在也不产生任何 route/监听；开关打开后一个真实中转站账号能完成一轮非流式和流式请求；关闭后 route 和 key 都清除。
- 切片 2：路由单测覆盖 §6 的每一行；页面能看见今日/总计数；key 不出现在 DOM、日志、导出。
- 切片 3：协议 fixture 全绿；导入不覆盖同 id（除非显式 replace）；导出不含 key。

## 九、未决问题

| 问题 | 默认答案 |
| --- | --- |
| 端口固定还是每次随机？ | 随机（`listen(0)`），每次启动重写 route；需要稳定地址的第三方客户端不在切片 1。 |
| 开关放哪里？ | 切片 1 放 `relay.json.enabled`，默认 false，不进设置页；切片 2 移到设置页，仍默认关。 |
| 账号 key 存哪里？ | DSH credentials，按账号 id 派生 ref；不用 `secrets.json`，不写 `relay.json`。 |
| 额度按请求还是 token？ | 先按请求数（`dailyRequests`）；上游稳定返回 `usage` 后再加 token 上限。 |
| 日切时区？ | 宿主本地时区的午夜；不按 UTC，否则用户看到的「今天」对不上。 |
| 429 冷却多久？ | 有 `Retry-After` 用它（封顶 15 分钟），没有就 60 秒。 |
| 5xx 熔断阈值？ | 连续 3 次，冷却 30 秒起、2 的幂、封顶 15 分钟；成功清零。 |
| 401/403 自动恢复吗？ | 不自动；换 key 或手动「测试」后清除 `auth`。 |
| 流已提交后能换账号吗？ | 不能；截断，让 DSH 看到 `TRANSPORT`。 |
| 要不要关掉 DSH 的重试？ | 关，route 写 `maxRetries: 0`，由中转站负责换站；已提交流的 DSH 行为待核实后再定。 |
| 用 settings route 还是 `registerAdapter`？ | 切片 1 用 settings route；`registerAdapter` 留作需要 DSH 内部归因时的逃生门。 |
| 同一 `DSH_HOME` 两个 host 怎么办？ | 只有持锁的 host 启动中转站；另一个只读状态。 |
| 账号/模型上限？ | 20 个账号、500 个模型（沿用 `providers.js:27`）。 |
| 导入带 `keyRef` 吗？ | 带（只是引用名）；key 值永不导出，导入后缺 key 的列出来。 |
| 支持非 OpenAI 上游吗？ | 切片 1 只支持 OpenAI-compatible 上游；Anthropic 上游和更多协议待核实。 |
| 页面入口？ | `settings.section` 新页 `Account relay`，order 13（`settings-sections.js:14-28`）。 |
| 日志记什么？ | 账号 id、状态码、耗时、错误 code；不记 prompt、响应正文、key、token。 |
| 桌面应用退出时在途请求？ | abort 上游，已写头的流 destroy，未写头的 502；和 host 进程一起结束。 |

## 十、不做什么与已知限制

### 10.1 不做什么

- 不做第二个 Agent Runtime、Session、Turn、工具执行或模型路由重写；中转站只转发 HTTP 模型请求。
- 不代理非模型流量：图片生成、TTS、ASR、搜索/抓取都不走这个端点。
- 不做账号自动注册、充值、登录或 cookie 维护；中转站账号由用户自己准备 API key。
- 不做跨设备同步或云端中转；端点只在本机 loopback。
- 不 patch DSH，不改 pi-ai 包；只用 settings、credentials、provider 契约（AGENTS.md 规则 1）。
- 不把 key 写进任何配置文件、日志、导出或页面；不提供「显示 key」按钮。
- 不做按 token 的精确计费：上游不返回 `usage` 时只记请求数。
- 不做多租户、团队共享或远程访问。
- 不做 Anthropic 上游（切片 3 只做 Anthropic 入、OpenAI 出）。
- 不做自动发现模型：账号的 `models` 由用户填；切片 1 不调用上游 `/v1/models`。

### 10.2 已知限制

- 插件热重载会打断在途请求；重载后端口变，route 要重写。
- DSH/host 重启后，旧 `baseURL` 在启动前是无效的；如果启动失败且清理也没成功（route 还在），DSH 会看到连接失败，直到下次启动或手动关闭 route。
- 桌面应用休眠时，监听还在，但网络可能挂起；请求可能以 504 结束。
- 同一个 `DSH_HOME` 开两个 host 时，只有一个能服务中转站；另一个只显示状态。
- 健康状态和冷却不持久化，重启后清零；计数最多丢 10 秒。
- 一个账号一个 `concurrency`；流式请求占满并发时，新请求要排队 30 秒，然后 429。
- 上游协议只覆盖 OpenAI Chat Completions 的常用字段；中转站自己的扩展字段不保证透传。
- 路由的模型表是并集：一个模型只有部分账号支持时，其他账号不会被选；用户需要自己保证模型 id 在各站一致。
- 切片 1 没有 UI，账号通过 `relay.json` 配置，key 只能从启动环境变量 `ANBOT_RELAY_ACCOUNT_KEY` 进来；这是开发预览，不是给最终用户的入口。
- DSH 对「已提交流」的重试行为没有实测，**待核实**；这决定 `maxRetries` 最终是 0 还是 1。
- 本机没有 `deepseek-harness-rc5` 检出，DSH 行号按安装包 `0.2.2-rc.5` 的 `src/` 核对；上游 commit `9c2670d3` 未在本机验证。

## 变更

- 2026-12-13：初稿。
