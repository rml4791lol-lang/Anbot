# 文件夹库：Bot 安装和下载的东西有一个固定的家

- 日期：2026-11-29
- 相关：Issue #29；[额外工作文件夹](2026-11-10-extra-folders.md) · [桌面应用](2026-10-16-desktop-app.md) · [浏览器插件](2026-10-21-browser-plugins.md) · [Windows 首次启动](2026-10-26-windows-onboarding.md)

## 为什么

Bot 干活时会 clone 开源项目、装工具（npm、pip、brew、二进制）、下载文件、生成给用户的产物。现在这些动作没有位置规则，也没有记录：

- **位置靠约定俗成。** shell 的 cwd 就是 Session 的工作文件夹（没有工作文件夹时是总工作区）；`HOME`、`~/Downloads`、`/tmp` 在工作区沙箱之外，写那里要用户在审批卡上同意一次。所以同一个 Bot 的 clone 可能落在总工作区、某个 Bot 的工作文件夹、`~/Downloads` 或 `/tmp`，同一种东西没有同一个地方。仓库代码里的证据：
  - Session 的 cwd 在建立时定下，是 Bot 的工作文件夹、群文件夹或总工作区（`ds-bot/src/features/files/host/folders.js:30`、`ds-bot/src/features/team/host/roster.js:121`、`ds-bot/src/features/team/host/roster.js:131`）。
  - 总工作区默认 `~/Anbot`（旧安装沿用 `~/DS Bot`），可随时改；数据位置默认 `~/.anbot`（旧安装沿用 `~/.ds-bot`）（`app/src/place.mjs:10`–`app/src/place.mjs:24`）。
  - 插件自己的 home 是 `DSH_HOME/bot`（`ds-bot/index.js:95`），桌面应用把 `DSH_HOME` 指到自己的数据位置并把总工作区用 `DS_BOT_WORKSPACE` 传下去（`app/src/main.mjs:628`）。
  - 在测试台实测（mock 模型、`.dsh-test-l1`）：Bot 跑 `pwd` 得到 `<bench>/bot/workspace`，`HOME=/Users/an`，`TMPDIR` 是系统临时目录；在工作区外 `mkdir ~/Downloads/...` 被沙箱拒绝并给出升级提示，用户在审批卡上批准后才写入——文件就这样散在系统各处。
- **浏览器下载同样没有统一落点。** 插件版把 Bot 浏览器的下载根设成「Bot 的工作文件夹、总工作区」（`ds-bot/src/features/browser/host/browser-plugins.js:175`–`ds-bot/src/features/browser/host/browser-plugins.js:181`），没有工作文件夹就是一个大目录；`browser-downloads/<botId>` 只在旧路径和上传白名单里出现（同文件 `:173`、`:184`）。桌面应用的页内下载根还能由页面另设（`app/src/bot-views.mjs:443`–`app/src/bot-views.mjs:451`）。应用主窗口自己的下载（更新包等）走系统另存为，默认 Downloads（`app/src/downloads.mjs:1`–`app/src/downloads.mjs:7`、`app/src/downloads.mjs:173`–`app/src/downloads.mjs:180`）。
- **没有任何记录。** 团队状态里只有 Bot、群聊、会话和站点清单；`sites.json` 只记「发布出去的产品」（`ds-bot/src/features/workbench/host/site-directory.js:1`–`ds-bot/src/features/workbench/host/site-directory.js:4`）。没有一个地方说得清：这个目录是哪个 Bot 从哪 clone 的、什么版本、什么许可证、多大、能不能删。占空间的计算只出现在记忆整理里（`ds-bot/src/features/memory/host/memory.js`）。
- **提示词和技能都没有规则。** 系统提示词讲了工作文件夹和额外工作文件夹（`ds-bot/src/host/prompt.js:17`–`ds-bot/src/host/prompt.js:23`、`ds-bot/src/features/files/host/extra-folders.js:123`–`ds-bot/src/features/files/host/extra-folders.js:141`），但对 clone、安装、下载放在哪里一字未提；全部技能里也没有这类规则（`rg` 只在 `ds-bot-maintenance` 里找到恢复 profile `node_modules` 的说明）。
- **临时文件有清理，别的没有。** 检查点和 ACP 的临时目录用完就删（`ds-bot/src/features/checkpoints/host/bot-checkpoint.js:68`、`ds-bot/src/features/checkpoints/host/bot-checkpoint.js:84`、`ds-bot/src/features/local-agents/host/local-agents/acp.js:28`–`ds-bot/src/features/local-agents/host/local-agents/acp.js:33`），但项目 clone、装好的工具、下载的文件没有同样的出路。

用户要的是三件事：**固定的位置、每样都有记录、能在 Anbot 里看到和清理。** 本文给这三件事定设计。

## 能力与约束

**能力一句话**：用户和 Bot 在 Anbot 里安装、克隆、下载、生成的东西，都放进一个可配置的库根，每样有一条可查的记录，用户能在总览里看到、打开并安全清理。

**不变量**（实现必须始终成立）：

1. 库根不在数据位置里，也不与任何隐私 Bot 的文件夹互相包含；校验复用 `folders.js` 的 `guarded` 规则（`ds-bot/src/features/files/host/folders.js:75`）。
2. 条目的 `path` 要么相对库根，要么（只限 `kind: "system"`）是绝对路径；不存其他绝对路径。
3. 删除只接受「索引里登记过 + host 解析符号链接后仍在库根内」的路径；库外路径一律拒绝，且由 host 校验，不只信前端。
4. 索引原子写入；读旧文件保留未知字段；`version > 1` 整个库只读；坏文件备份后重建，绝不静默丢数据。
5. 隐私 Bot 没有库：无提示节、`library_add` / `library_list` 不登记、写库根按隐私规则拒绝。
6. 库根是每个团队 Session 的隐式可写根，不占 `extraDirs` 的 8 个名额；`workspace-write` 下文件工具写库根自动批准，shell 命令仍请用户批准。
7. 只用 DSH 插件 API，不改部署级可写目录，不读不写 `~/.dsh`、桌面应用数据位置、运行中会话的目录。
8. 换库根只换根：索引条目是相对路径，指向新根；旧根的实体文件不自动搬。

**接口**：

| 接口 | 形状 |
|---|---|
| 工具 `library_add` | `{ kind, path, source?: { url?, ref?, license?, manager? }, purpose?, move? }` |
| 工具 `library_list` | `{ kind? }` → 条目摘要 |
| 环境变量 | `DS_BOT_LIBRARY`（缺省回落 `<总工作区>/library`） |
| 数据文件 | `<DSH_HOME>/bot/library.json`；项目内 `.anbot.json` |
| 页面端点 | `library`（读）、`library-delete`、`library-purge-scratch`、`set-library-root`（`ds-bot/src/host/channel.js` 的端点表） |
| preload 桥 | `openPath`、`showItemInFolder`（`app/src/preload.cjs`） |

## 已定的取舍（维护者，2026-11-29）

以下五条由维护者拍板，实现按这版执行：

| 决定 | 理由 |
|---|---|
| 1. 库根单独可配，默认 `<根>/library`，插件版回落 `<总工作区>/library` | 和已有的「一个根」规则一致；单独的位置意味着改总工作区不会把库一起卷走，也不占额外工作文件夹的名额 |
| 2. 团队一份索引 `library.json`，每个项目里再放 `.anbot.json` 标记 | 一份权威账本让总览一次读完、删除只需一处校验；项目标记只在索引丢失或换根时用于认领，不构成第二份真相 |
| 3. 隐私 Bot 没有库 | 隐私 Bot 的文件和文字不能进入任何共享位置；共享库与这条既有边界冲突，给它开一个例外会削弱隔离 |
| 4. 系统级安装（`brew`、`npm -g`、系统 `pip`）只登记为不可删除的 `system` 条目，不搬 | 搬走会破坏 PATH、其他程序和其他 Bot 的依赖；库不是包管理器，登记是为了「找得到、知道是谁装的」，不是为了卸载 |
| 5. 旧的散落文件先发现、提示，之后由用户一次搬一个，从不自动搬 | 自动或批量搬动会弄坏正在用的项目和运行中的会话；先让用户看到再逐条决定，风险可控且可撤销 |

## 已定的行为

### 1. 文件夹库是一个单独的位置（Library）

- **库根（library root）** 是设置页「通用 → 位置」里的第三个位置，和总工作区、数据位置并列。默认值遵守已有的「一个根」规则：根 R 下并排 data、workspace、library 三个文件夹（`app/src/place.mjs:143`–`app/src/place.mjs:170`），即默认 `~/Anbot/library`；旧安装沿用 `~/DS Bot/library`。
- 桌面应用把库根通过新环境变量 `DS_BOT_LIBRARY` 交给插件，和 `DS_BOT_WORKSPACE` 的做法相同（`app/src/main.mjs:628`）。没有该变量时（纯 DSH 插件版），库根默认 `<总工作区>/library`。库根不存在时按需创建。
- 改库根和改总工作区一样立即生效、不重启：新的空目录建好，旧目录和里面的东西原地不动，索引里的路径都是相对路径，条目随库根走。改库根前在设置页提示「库里的文件不会搬」。
- 库根和工作文件夹、额外工作文件夹、隐私 Bot 的文件夹一样受已有的目录校验约束（`ds-bot/src/features/files/host/folders.js:75`–`ds-bot/src/features/files/host/folders.js:83`）：不能落在 DSH 或团队数据里，不能和隐私 Bot 的文件夹互相包含。库根**不放进**数据位置，因为那份位置对 Bot 是只读的（`ds-bot/src/features/files/host/folders.js:69`）。

### 2. 目录结构

库根下只有五个分类目录，名字和用途固定：

| 目录 | 放什么 | 命名 |
|---|---|---|
| `projects/` | clone 下来的源码 | `<owner>-<repo>/`，来自本地路径时用目录名；重复加 `-2`、`-3` |
| `tools/` | Bot 自己装、且装在库里的程序和虚拟环境 | `<manager>/<name>@<version>/`，如 `npm/playwright@1.49.0`、`uv/<env-name>/` |
| `downloads/` | Bot 下载的文件（浏览器、curl、wget） | `<yyyy>/<mm>/<bot>-<原文件名>` |
| `outputs/` | Bot 生成、指名给用户的文件（报告、文档、图片） | `<bot>/<yyyy-mm-dd>/<文件名>` |
| `scratch/` | 可以随时删的中间产物 | `<bot>/<sessionId>/<文件名>` |

- 系统级安装（`brew install`、`npm i -g` 装到系统前缀、`pip install` 装到系统 Python）不搬进库：只记录一条「系统安装」条目，路径写实际安装位置，UI 标「系统」并不能删。理由：搬动它们会破坏 PATH 和其他程序；库不是包管理器。
- 条目路径一律存**相对库根的路径**，只有「系统安装」条目存绝对路径。
- 每个 Bot 的 `outputs/`、`scratch/` 子目录第一次写入时才建。

### 3. 记录（索引）

- 索引是团队数据里的一份文件 `library.json`（`<DSH_HOME>/bot/library.json`），由 host 维护，格式学 `sites.json`（`ds-bot/src/features/workbench/host/site-directory.js:23`、`ds-bot/src/features/workbench/host/site-directory.js:138`）：顶层 `{ version: 1, entries: [] }`。
- 每条条目：

| 字段 | 含义 |
|---|---|
| `id` | 稳定 id（UUID），界面操作和删除都用它 |
| `kind` | `project` / `tool` / `download` / `output` / `scratch` / `system` |
| `path` | 相对库根的路径（`system` 例外，绝对路径） |
| `source` | `{ url?, ref?, license?, manager? }`：clone 的 URL、提交或版本、许可证；下载的来源 URL；安装用的包管理器 |
| `addedBy` | 放置它的 Bot id；用户界面直接放的为 `null` |
| `addedAt` | 时间 |
| `purpose` | 一句话用途，Bot 填 |
| `sizeBytes` / `sizeAt` | 最近一次统计的大小和时间，可为空 |
| `git` | `{ branch?, revision?, dirty? }`，只有 `project` 有，最近一次检查的结果 |
| `missing` | 路径在磁盘上找不到时置 true，条目保留，界面提示 |

- **每个项目目录里另放一份 `.anbot.json` 标记**，内容 `{ id, source, addedBy, addedAt }`。它只是恢复用的线索：索引丢了或换了库根，可以按标记把项目认领回来；索引始终是权威，标记和索引冲突时以索引为准，界面提示。
- **旧版本读新版本写的字段**：`library.json` 的读取和 `state.json` 一样只做加法——未知字段原样保留（`ds-bot/src/host/store.js:292`、`ds-bot/src/host/store.js:307`），未知 `kind` 的条目在界面只读显示、不能删；缺 `id` 或 `path` 的条目跳过并记一条警告。`version` 大于 1 时整个库判为只读，提示「这份库由更新的 Anbot 保存，请更新」。
- 索引写入走已有的原子写（`ds-bot/src/features/files/host/files.js` 的 `replaceFile`），一次只写一个文件，不加第二套存储。

### 4. 怎么让 Bot 遵守

只用插件 API 做得到的办法（AGENTS.md 规则 1），三层：

1. **系统提示词**：新增一节「Your library」（`order` 在额外文件夹之后，`interpolate: false`，与 `ds-bot/src/features/files/host/extra-folders.js:136` 的做法相同）。内容：库根的绝对路径、五个分类和命名规则、装/下/交付时用哪个目录、登记用 `library_add`。没有库的 Session（隐私 Bot、群转发）没有这一节。
2. **新工具** `library_add` 和 `library_list`，登记进团队工具目录（`ds-bot/src/host/constants.js:75`）：
   - `library_add { kind, path, source, purpose, move? }`：登记一次安装、下载或产物；`path` 必须落在库根里（`system` 可给绝对路径）；`move: true` 时把 `path` 指的文件/目录移进对应分类目录再登记（同一磁盘重命名，跨盘复制后删源，失败回滚）。
   - `library_list { kind? }`：列出条目和大小，Bot 用来回答「装了什么、在哪」。
   - 两个工具都只对团队 Bot 开放，隐私 Bot 没有（见第 7 节）。
3. **审批**：Bot 往库里写和写额外工作文件夹用同一条规则（`ds-bot/src/features/files/host/extra-folders.js:97`–`ds-bot/src/features/files/host/extra-folders.js:121`）——Session 是 `workspace-write` 时，文件工具写库根下的路径由 Anbot 自动批准，不弹卡；shell 命令里的路径在运行前读不准，照常请用户批准（`2026-11-10-extra-folders.md` 已定的同一条理由）。`library_add` 本身不另设批准：它只记账，真正落盘的那次写入已经按上面的规则批准过了。
   - 库根对每个 Session 都是隐式可写根，不需要用户逐个 Bot 添加，也不会算进 `extraDirs` 的 8 个上限。

### 5. 用户在界面上看到什么

- **团队总览新增「Library」标签页**，与 Projects / Agents / Published 并列（`ds-bot/src/features/team-board/client/team-overview.js:226`–`ds-bot/src/features/team-board/client/team-overview.js:232`）。列表按分类分组，列：名称、分类、来源（URL 或版本）、放置的 Bot、时间、大小、状态（可更新 / 有未提交改动 / 缺失 / 系统）。
- **操作**：
  - 打开所在文件夹、在文件管理器里显示、复制路径。桌面应用通过 preload 新增 `openPath` / `showItemInFolder` 两个桥方法（`app/src/preload.cjs`，和 `dataLocation` 同一层）；插件版复制路径，另给一个「在用系统里打开」的提示。
  - 按大小、按时间排序，按分类筛选。
  - `projects/` 条目：检查 Git 状态、拉取更新（有未提交改动时拒绝，只在界面明确点击时执行）。
  - 删除：两次确认；**只删除索引里登记过、且路径确实落在库根内的条目**，库外路径一律拒绝并由 host 端二次校验（不只信前端）。桌面应用删除进系统废纸篓（`shell.trashItem`），插件版移进库根下的 `.trash/<日期>/`，30 天后可清。`system` 类条目不能删，只能「从列表隐藏」。
  - 「清理 scratch」一键按钮：列出 `scratch/` 下超过 30 天未改动的目录和大小，确认后按上面同一条删除路径执行。
- **设置页「通用 → 位置」新增 Library 一行**：显示当前库根，提供「更改…」，交互和总工作区一致（`ds-bot/src/features/settings/client/settings.js:401`–`ds-bot/src/features/settings/client/settings.js:432`）；设置页搜索关键词加 `library 库 下载 安装 clone`（`ds-bot/src/features/settings/client/settings-palette.js:16` 附近同样格式）。

### 6. 已经散落各处的旧东西

- 第一阶段只做**发现并提示**，不做搬运：界面提供「扫描」，范围限定在总工作区顶层、各 Bot 的工作文件夹顶层、旧 `browser-downloads/<botId>` 目录；对看起来是东西的目录（有 `.git`、有 `package.json`/`pyproject.toml`、或大文件）列出候选，标注「未登记」，用户可以单条「搬进库」或「忽略」。
- 「搬进库」的第二阶段规则：只搬 `projects/` 和 `outputs/` 两类；入口要求目标不是任何 Bot 的工作文件夹、不是群的文件夹、不在任何运行中 Session 的 cwd 里；git 项目要求工作区干净（有未提交改动就拒绝并说明原因）；搬运是同一磁盘的原子重命名，跨盘先复制校验再删源；每批写一条 `library-moves.jsonl` 日志，支持按日志撤销。绝不自动搬、绝不批量搬，一条一确认。
- 永远不扫描、不读 `~/.dsh`、桌面应用数据位置和正在运行的会话目录（AGENTS.md 规则 5 同样约束这个功能）。

### 7. 和现有概念的关系

| 概念 | 是什么 | 和库的关系 |
|---|---|---|
| Bot 工作文件夹（`bot.workDir`） | 一个 Bot 的 Session 默认在的目录，可写、可换（换段） | 干活的地方；库是它之外共享的存放处 |
| 群文件夹（`room.workDir`） | 群里所有成员共同的工作目录 | 同上；群成员都写同一个库 |
| 额外工作文件夹（`extraDirs`） | 工作文件夹之外再列几个可写目录，最多 8 个，文件工具写入自动批准 | 库根相当于每个 Bot 自动拥有的第 0 个额外文件夹，但不占名额、不用逐个添加 |
| 总工作区（team workspace） | 团队的数据之外的公共目录，默认全部 Session 的 cwd | 库默认在它旁边（`<根>/library`），也可以另设；把库当总工作区用不禁止，但不推荐 |
| DSH_HOME / 数据位置 | DSH 和团队的内部数据 | Bot 不能写，库也不放在里面 |
| DSH Session 的 cwd | 一段对话当前所在的目录，建立时定下 | 只是执行位置，和库存放无关 |

- 隐私 Bot 没有库：它的文件和文字不能进共享位置。隐私 Bot 的提示词没有「Your library」节，`library_add`/`library_list` 不登记；它写库根的路径按隐私规则拒绝。把 Bot 设为隐私 Bot 时如果它在库里有条目，条目保留但标「原 Bot 已转私有」，界面提示用户手动处理，不自动删。

## 不做什么

- 不做包管理器：不卸载系统安装、不管理 Homebrew/npm 全局前缀、不解决 `node_modules` 去重。
- 不自动搬、不自动删任何东西；删除和搬动都要用户逐条确认。
- 不做通用文件浏览器，不做库内文件的预览和编辑。
- 不替代工作文件夹或额外工作文件夹；不改变浏览器下载已定的落点规则（`2026-10-21-browser-plugins.md`）。浏览器下载要让文件进 `downloads/`，只能由 Bot 用 `library_add` 带 `move` 登记，第一阶段不自动做。
- 不碰 `~/.dsh`、桌面应用数据位置、用户正在运行的会话目录。
- 不改 DSH 的部署级可写目录（`additionalWritableRoots`），理由和额外工作文件夹相同。

## 已知限制

- shell 命令写库根仍要用户批准一次；模型会按提示词优先用文件工具，但不能保证。
- 大小统计是按需的 `du` 式遍历，大库第一次打开会慢；结果缓存 `sizeAt`，不后台常扫。
- Git 更新只做快进合并；分叉或冲突时只报告，不处理。
- 库根换位置后旧条目按相对路径指向新根，旧库里的实体文件需要用户自己搬；第二阶段「搬进库」可以搬过来。
- 本地 Agent CLI 的 Bot 由 CLI 自己管权限，没有额外文件夹（已定）；库同样只通过提示词和 `library_add` 引导，Anbot 不能替它自动批准写入。

## 验收

每条都能由命令或测试判定，不给「正确」「安全」这类没有证据的说法。

| 编号 | 场景 → 动作 → 预期 | 禁止 | 判定方式 | 阶段 |
|---|---|---|---|---|
| AC-001 | Bot 调用 `library_add` 登记一个已在库根内的文件 → 返回条目 id，`library_list` 能看到它，`library.json` 里有对应条目 | 写到索引以外的路径 | 单元测试 `ds-bot/test/library.test.js` | 1 |
| AC-002 | `library_add` 给库外路径（非 `system`）→ 返回错误，索引不变 | 写入、移动任何库外文件 | 单元测试 | 1 |
| AC-003 | `library_add` 带 `move: true` → 文件出现在对应分类目录，原路径不存在，条目指向新路径 | 跨盘时复制失败后留下半份 | 单元测试（含模拟失败回滚） | 1 |
| AC-004 | 索引 JSON 损坏 → 进程启动后备份为 `library.json.broken-<时间>` 并重建空索引，日志有一条警告 | 静默清空、崩溃 | 单元测试 | 1 |
| AC-005 | 旧索引含未知字段和未知 `kind` → 未知字段写回后仍在，未知条目只读、删除请求被拒绝 | 丢弃未知字段 | 单元测试 | 1 |
| AC-006 | 索引 `version: 2` → `library_add` 和删除都返回只读错误，列表仍可读 | 改写文件 | 单元测试 | 1 |
| AC-007 | 隐私 Bot 的 Session → 系统提示无「Your library」节，调 `library_add` 被拒绝 | 往库根写 | 单元测试 | 1 |
| AC-008 | 容器测试里设 `DS_BOT_LIBRARY=/x` → 库根为 `/x`；不设 → 为 `<总工作区>/library` | — | 单元测试 | 2 |
| AC-009 | 设库根为数据位置内部、或与隐私 Bot 文件夹互相包含的路径 → 返回错误，库根不变 | 部分生效 | 单元测试 | 2 |
| AC-010 | 改库根 → 下一回合起新写入落在新根，旧条目按相对路径指向新根，旧根文件未被移动 | 搬动、删除旧文件 | 单元测试 | 2 |
| AC-011 | `workspace-write` Session 用 `write` 写库根内路径并请求升级 → 审批被 Anbot 自动批准，不弹卡 | 自动批准库外路径 | 单元测试（沿用 `extra-folders` 的测试形态） | 3 |
| AC-012 | 同一 Session 用 `bash` 写库根 → 仍产生审批卡 | 自动批准 shell | 单元测试 | 3 |
| AC-013 | 总览 Library 标签 → 按分类分组、可按大小/时间排序、缺失条目有标记 | 显示库外未登记文件为库内条目 | 视图模型单元测试 + 手动界面检查 | 4 |
| AC-014 | 删除已登记条目 → 两次确认后文件进废纸篓（应用内）或 `.trash/<日期>/`（插件版），条目移除 | 一次确认就删；删库外路径 | 单元测试（host 拒绝库外路径）+ 手动检查 | 5 |
| AC-015 | 清理 scratch → 只列出并删除超过 30 天未改动的目录，其余不动 | 删除 `projects/`、`outputs/` | 单元测试 | 5 |
| AC-016 | Git 项目有未提交改动 → 更新按钮拒绝并说明原因；干净 → 快进合并 | 覆盖本地改动 | 单元测试 | 6 |
| AC-017 | 扫描 → 只在允许范围（总工作区顶层、Bot 工作文件夹顶层、旧 `browser-downloads`）产生候选，运行中的 Session 目录和 `~/.dsh` 永不出现 | 读数据位置 | 单元测试 | 7 |

测试全部是 mock 单元测试，不访问网络，不读真实数据目录；界面项（AC-013、AC-014）另做一次手动检查并记录截图。

## 分几步做

每一步是一个能单独合并的 PR，先小后大。

**第 1 步：索引和两个工具（几天内）** · 验收 AC-001…AC-007
- 文件：新增 `ds-bot/src/features/team/host/library.js`；`ds-bot/index.js` 的 `MODULES` 注册；`ds-bot/src/host/tools.js` 注册 `library_add`、`library_list`；`ds-bot/src/host/constants.js` 进 `TEAM_TOOLS`；`ds-bot/src/host/prompt.js` 或 `extra-folders.js` 式的新提示节。
- 测试：`ds-bot/test/library.test.js`——登记/列出、库外路径拒绝、`system` 允许、索引原子写与坏文件恢复、未知字段保留、隐私 Bot 拒绝。
- 用户看到：Bot 被要求「装/下/交付时登记」，回答「装了什么」有据可查；界面上暂时看不到列表（`state` 视图里带出摘要）。

**第 2 步：库根位置** · 验收 AC-008…AC-010
- 文件：`app/src/place.mjs`（`LIBRARY_DIR` 与根规则）、`app/src/main.mjs`（`DS_BOT_LIBRARY`、位置行、搬迁时的提示）、`app/src/first-run.mjs`（记录到 `locations.json`）、`ds-bot/src/features/files/host/folders.js`（`libraryRoot()` 与校验）、设置页位置卡片与 `team-workspace` 同款 endpoint（`ds-bot/src/host/channel.js:776`，新增 `set-library-root`）。
- 测试：位置默认值、根规则、改库根立即生效、落在数据位置/隐私文件夹时拒绝、插件版回落到 `<总工作区>/library`。
- 用户看到：设置页「位置」多一行 Library，可以改。

**第 3 步：写库自动批准** · 验收 AC-011、AC-012
- 文件：`ds-bot/src/features/files/host/extra-folders.js`（把库根并入 `covered` 判断的来源，不改它的审批顺序）、提示词里的写法说明。
- 测试：文件工具写库根不弹卡、写库外仍弹、shell 仍弹、只读 Session 仍弹。
- 用户看到：Bot 往库里放文件不再每次问。

**第 4 步：总览里的 Library 列表（只读）** · 验收 AC-013
- 文件：`ds-bot/src/features/team-board/client/team-overview.js`（新标签）、新 `ds-bot/src/client/library-page.js`、`channel.js` 的 `library` 读 endpoint、`app/src/preload.cjs` 与 `app/src/main.mjs` 的 `openPath`/`showItemInFolder`、i18n。
- 测试：视图模型（分组、排序、缺失标记）；preload 桥的单元测试。
- 用户看到：能看到所有登记过的项目/工具/下载/产物，打开和复制路径。

**第 5 步：删除与清理 scratch** · 验收 AC-014、AC-015
- 文件：`ds-bot/src/features/team/host/library.js`（删除、回收站、30 天清理）、`channel.js` 的 `library-delete`、`library-purge-scratch`、客户端确认卡。
- 测试：只删登记过的库内条目、库外路径 host 侧拒绝、两次确认、系统条目不可删、scratch 清理清单。
- 用户看到：能安全删除和清理。

**第 6 步：Git 状态与更新** · 验收 AC-016
- 文件：`ds-bot/src/features/team/host/library.js`（借 `bot-worktree.js` 的 git 调法）、客户端操作。
- 测试：干净时才快进、脏工作区拒绝、离线错误提示。
- 用户看到：项目能看版本、能一键拉更新。

**第 7 步：扫描与搬进库** · 验收 AC-017
- 文件：`ds-bot/src/host/library-scan.js`、`channel.js` 的 `library-scan` / `library-adopt`、客户端候选列表与撤销。
- 测试：只扫描允许的范围、拒绝运行中的目录、脏仓库拒绝、跨盘复制校验、日志撤销。
- 用户看到：旧东西被找出来，可以逐条搬进来。

## 变更

- 2026-11-29：初版。
- 2026-11-29：按 `ecc:product-capability` 补「能力与约束」（不变量和接口表），按 `ecc:intent-driven-development` 把验收改成可判定条目（AC-001…AC-017）并按阶段对应。
- 2026-11-29：维护者拍板五条取舍（库根、索引、隐私 Bot、系统安装、旧文件），写入「已定的取舍」。
