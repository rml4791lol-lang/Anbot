# Anbot 存储空间页：占用盘点、provider 契约与页面设计

日期：2026-12-10　基线：converge tip 46c1d37c1　分支：feat/auto-20261210-b1bbe125

一句话：这个页面不是「一个大插件去读所有目录」，而是「核心只定义契约与汇总，每个模块在自己的公开入口登记一条存储描述」。页面只会渲染汇总、把清理动作转回给数据的owner。

---

## 1. 真实占用盘点（本机实测，du -sk，2026-12-10）

本机有两个 DSH 数据主目录，Anbot 的产品数据在 `~/.ds-bot`（旧默认名，仍是活的，bot/ 于 12-10 03:55 有写入），她自己的 DSH Desktop 在 `~/.dsh`。两者加起来 76 GB 左右，其中 54 GB 是一次性迁移备份。

### 1.1 Anbot 数据主目录 ~/.ds-bot（合计 57.5 GB）

| 路径 | 实测体积 | 归属模块 | 可安全清理 | 清理会丢什么 |
| --- | --- | --- | --- | --- |
| `~/.ds-bot/archive/pre-anbot-*`（16 份） | **54.2 GB** | 迁移脚本（产品内无 owner） | 可以，但要人确认 | 迁移前的整份数据快照。**这是本机最大一块**，每份 2.6–5.6 GB，最新一份 12-03 |
| `~/.ds-bot/attachments/v1` | 2.13 GB | core（DSH 布局） | 需确认 | 较早消息里的图片/文件；文字还在，附件显示不出来 |
| `~/.ds-bot/profiles` | 792 MB | DSH profile（非 Anbot） | 否 | 各 DSH profile 的 node_modules 与构建产物 |
| `~/.ds-bot/sessions` | 160 MB（4 个项目目录） | core（DSH 布局） | 否 | 对话本身。删对话必须在那段对话里删 |
| `~/.ds-bot/skills` | 135 MB | skills 模块 | 否 | 装好的技能文件 |
| `~/.ds-bot/bot/usage.sqlite`(+wal/shm) | 42 MB | usage 模块 | 否 | 用量历史，清空会让用量页空白 |
| `~/.ds-bot/bot/chat-index.sqlite` | 16 MB | search 模块（chat-index.js） | 可建可删（会重建） | 搜索索引；丢了自己重建，不丢对话 |
| `~/.ds-bot/bot/ledger` / `library` / `project-records` | 5.1 / 2.5 / 0.9 MB | exchange / team / tasks | 否 | Bot 间往来记录、指令库、任务证据 |
| `~/.ds-bot/bot/logs` | 2.0 MB | core | 可以直接清 | 诊断日志 |
| `~/.ds-bot/storages` | 3.5 MB | 各模块键值 | 否 | 模块自己的小状态 |

### 1.2 她自己的 DSH 主目录 ~/.dsh（合计 18.8 GB，非 Anbot 产品数据）

| 路径 | 实测体积 | 说明 |
| --- | --- | --- |
| `archive/hermes` | 4.6 GB | 一次性归档 |
| `profiles/desktop` | 2.0 GB（node_modules 1.5 GB + out 441 MB） | DSH profile 构建产物 |
| `profiles/bili-fork` | 1.46 GB | 同上 |
| `backups/rc5-upgrade-*`、`backups/*.app` | 2.2 GB（两份各约 1 GB） | 升级前的应用副本 |
| `attachments/v1/objects` | 2.13 GB | 附件 |
| `sessions`（59 个项目目录） | 1.0 GB | 对话 |
| `backup/open-design` | 967 MB | 一次性备份 |
| `plugins-data/aurabot` | 961 MB | 插件数据 |
| `mcp-servers` | 821 MB | MCP 服务安装物 |
| `cache/host-packages`、`cache/attachments` | 469 + 200 MB | 可重建缓存 |
| `free-pool` / `dsh-runtimes` / `speech-to-text` / `ppt-studio` / `skills` | 540 / 347 / 234 / 148 / 117 MB | 各功能自带数据 |

### 1.3 仓库与工作树

| 路径 | 实测体积 | 说明 |
| --- | --- | --- |
| `Anbot/.worktrees`（19 份） | **25.2 GB** | 任务运行器创建的开发工作树，最大一份 4.05 GB，另有 3 份 3.38 GB、6 份 1.7 GB |
| `Anbot/.git` | 648 MB | 仓库自身 |
| `~/Library/Application Support/Anbot` | 0 | 桌面端未使用本机默认位置（`~/.anbot` 不存在） |

结论三条：
1. 本机最该清的其实是两处「一次性迁移备份」54.2 GB + 4.6 GB，和 25.2 GB 的并行开发工作树——这三块都不属于任何 Anbot 功能模块，页面里最多只能显示、不能替她删。
2. 产品自己真正拥有的、可安全清理的量很小：缓存 669 MB、附件 2.13 GB、日志 2 MB。
3. 对话（sessions）和用量历史不该由这个页面删，所以它们是「能看见、写明原因、不给按钮」。

---

## 2. provider 契约

核心只认这个描述，不认识任何具体路径。模块内部结构变了，只有它自己的 provider 要改。

    {
      id: 'usage:usage-db',        // 唯一，形如 module:name，module 由冒号前一段推导
      name: 'Usage history',       // 行标题（英文原文，页面用 t() 翻译）
      category: 'cache',           // conversations | cache | worktrees | files | artifacts | runtime
      what: '...',                 // 这一类是什么（必填）
      unit: 'file',                // items 计什么：conversation/backup/worktree/file/folder/plugin
      loss: '...',                 // 清理会丢什么（有 clean 时必填）
      noCleanBecause: '...',       // 不能清理时必填：为什么
      cleanNeedsConfirm: true,     // 默认 true；false 表示可再生、按键即清
      action: 'none' | 'manage' | 'reveal',  // 有 clean 时可不填
      revealPath: '/abs/path' | () => '/abs/path',  // action=reveal 时必填，可惰性求值
      measure: async () => ({ bytes, items?, detail? }),
      clean: async () => ({ bytes, message? }),     // 可选
      sweep: async () => ({ bytes, files? }),       // 可选，只有声明了才会被智能清理跑
    }

契约要点：
- **一个模块可以贡献多条**（实测：core 5 条，其中 cache 一类里 3 条；usage/tasks/plugins/files 各 1 条）。
- **可以不提供 clean**，但必须写 noCleanBecause，页面据此打印原因而不是留空。
- 注册即校验（checkProvider）：id 形状、分类合法、measure 必填、有 clean 必须有 loss、无 clean 必须有理由、reveal 必须有路径。写错在注册处就报，不到页面上才炸。
- measure 只回字节数、条目数、一句细节；不返回路径给客户端。

---

## 3. 模块边界与调用方向

    ┌─────────────────────────── 客户端（浏览器半） ───────────────────────────┐
    │ features/storage/client/storage-page.js                                  │
    │   · 只做两件事：渲染汇总、把点击转成 action                               │
    │   · 不碰文件系统，不认识任何路径                                          │
    └───────────────────────────────┬─────────────────────────────────────────┘
                                    │ POST api/bot/storage {action:'clean', id, confirm}
                                    ▼
    ┌────────────────────── 页面 host 半（features/storage/host） ─────────────┐
    │ storage-page.js：一条路由（GET=汇总 / POST=动作）                         │
    │   recount / clean / reveal / smart → 全部转交注册表                       │
    └───────────────────────────────┬─────────────────────────────────────────┘
                                    ▼
    ┌────────────────── 核心注册表（src/host/storage/，不认识任何模块） ───────┐
    │ registry.js ：register / measure（并行、单点隔离、30s 复用）/ clean / sweep │
    │ contract.js ：分类表 + 契约校验        measure.js ：走目录、量与删        │
    │ providers.js：core 自己的 5 条（sessions/attachments/cache/backups/logs） │
    │ index.js    ：install(rt) 建表 + 收下早到的 provider；登记入口             │
    └───────▲───────────────▲───────────────▲───────────────▲──────────────────┘
            │register       │               │               │
      usage:usage-db   tasks:task-records  plugins:plugin-data  files:worktrees
      （usage 模块）    （tasks 模块）      （插件运行时）        （files 模块）

规则：
- 方向只有两条：模块把自己的 provider 交给注册表；页面把动作交回注册表，注册表再交给对应 provider。核心从不主动去读别的模块的目录。
- 只有 core 的 5 条由核心自己描述，覆盖的是 DSH 数据主目录的公共布局（sessions/attachments/cache/backups）和 Bot home 里核心自己的 logs——这些不是任何模块的私有目录。
- 注册顺序无关：模块早于核心安装时，provider 先入 rt.pendingStorageProviders，核心安装时收下；由 test/storage-wiring.test.js 的「a provider registered before the core installs waits for it, then goes on the page」覆盖（去掉收下那行，该用例会失败，已实测）。

实测页面结构（真机，中文界面）：

    存储空间
      此设备
        Anbot 占用 96 KB
        管理这台电脑上的应用数据、对话记录和项目工作树。        计算于 07:46 [重新统计]
        [分类占用条：按大类分段的横条]
        对话记录 483 B    缓存与备份 96 KB ...
      存储详情
        对话记录  483 B
          每段对话的消息和事件日志。
          对话记录  483 B · 1 个对话
          你聊过的每一段对话，连同消息和事件日志。
          删对话要在那段对话里删，删之前可以先导出。这里不会替你删。
        缓存与备份  96 KB
          Anbot 可以重建或重新下载的数据，以及留着回滚的副本。
          用量历史  96 KB · 1 个文件
          用量页面背后的 token 和花费记录，每次计费的请求一行。
          这是你的用量历史，不是缓存：清空会让用量页面变成空白。这里不会替你删。
          [管理]
          智能清理（开关）  启动时自动清理过期数据。只会动各模块判定为可安全删除的部分。

每行的信息层次与验收标准一致：**这一行是什么 → 多少、几项 → 清理会丢什么（不能清理就写为什么）→ 右侧动作**。数字之外一定有文字。

---

## 4. 页面信息架构（对齐附件截图）

| 截图里的东西 | 本页实现 |
| --- | --- |
| 标题「存储空间」 | 同 |
| 「此设备」总占用 + 重新统计 + 计算时间 | 同：总占用、重新统计、计算于 HH:MM |
| 一条分类占用条 | 同：按 6 个大类分段，段色与每行圆点一致 |
| 「存储详情」分类卡片 | 同类目分组卡片，组头是圆点+类名+该类合计+一句说明 |
| 每项：大小、说明、动作（立即清理/管理/打开文件夹） | 同；需确认的走行内确认面板（写清丢什么 + 确定清理/取消） |
| 「智能清理」开关 | 同，位于缓存与备份组内；落盘 bot/storage.json |
| 嵌套子项（我的文件 → 任务产物 → 打开文件夹） | 用「模块贡献多条 → 同类目多行」表达，不再嵌套 |

与截图的差异（有意）：
- 截图里一个类目只有一行；本页一个类目可以有多行（一个模块贡献多条），因为真实数据就是这样切的。
- 每类多一句类的说明，而不是只给数字——负责人要求「看得懂、敢清」。
- 不用任何 MiniMax 品牌词；品牌位写作 Anbot。

---

## 5. 接入设置导航的接线点（本次已接，列出以便核对）

已改（均不在被占用文件清单内）：
- `ds-bot/index.js`：import storageCore / storagePage；MODULES 中 storageCore 紧跟 store，storagePage 紧跟 usage。
- `ds-bot/src/features/settings/client/settings.js`：import StoragePage；NAV_GROUPS 加一条（usage 之后）；PAGE_ICONS 加 storage: IconArchiveOutlineMedium；partPage 加 case 'storage'；新增 openStorageTarget（usage:/plugins: 前缀的行点「管理」跳对应设置页）。
- `ds-bot/src/features/settings/client/settings-palette.js`：SEARCH_ENTRIES 加 storage（中英关键词）。
- `ds-bot/src/client/i18n.js`：ZH 末尾追加约 60 条存储相关中文文案。
- `ds-bot/client.js`：由 node scripts/build-client.mjs 重新生成（本次包含）。

仍未接线（交给主对话，因对应文件被别的任务占用或没有 owner）：
1. **chat-index 索引（~16 MB）**：需要 search 模块在 `src/features/search/host/chat-index.js` 的 install() 里加两行：
   - 顶部：`import { registerStorageProvider } from '../../../host/storage/index.js'`
   - install 内：`registerStorageProvider(rt, chatIndexStorageProvider(rt))`，provider 写 `join(home,'chat-index.sqlite')`，category 'conversations'，clean 可重建（需确认）。
2. **一次性迁移备份（~54 GB）**：没有任何模块写这些目录，产品内没有 owner。建议由负责迁移/维护的模块出 provider（category 'cache'，clean 需确认，noCleanBecause 写清「迁移前的整份快照」）。
3. **仓库工作树（~25 GB）**：由任务运行器在 ds-bot 之外创建，不属于 Anbot 产品数据，本次不做 provider；页面不显示，避免让「清理」按钮指向并行任务的活。
4. 取值 hub：`src/features/memory/host/steward.js`、`src/features/checkpoints/host/parts.js` 与 storage 无关，未动。

---

## 6. 风险与不做的事

风险：
- **清理是不可逆的**。因此默认 cleanNeedsConfirm=true，只有声明为可再生的（cache、logs）才免确认；sessions 与用量历史一律不给按钮。
- **并发写**：清理时若另一个进程正在写同一目录（日志、缓存），文件可能残留或报 EBUSY。实现按「删得掉就删，删不掉留到下次」处理，不抛到页面。
- **量目录耗时**：本机量 `~/.dsh/sessions` 1 GB、`attachments` 2.13 GB 属秒级；所以注册表对结果做 30 秒复用，「重新统计」强制重走。真机实测一次全量统计在亚秒到 2 秒内。
- **单点失败**：任一 provider 抛错只把那一行标红并写原因，total 与其它行照常；页面不会整页挂掉。由 test/storage-registry.test.js 的「a provider that throws fails alone」与「a measurement that is not bytes is a failure of that provider only」两条覆盖。
- **智能清理的边界**：默认关闭；打开后每个进程启动 60 秒时跑一次 sweep，且**只有显式声明 sweep 的 provider 会被动**（当前只有诊断日志，且只删 7 天前的）。
- 与原截图的粘性表头：设置页的粘性标题会盖住滚动到视口顶部的第一个控件，属既有布局行为；真人手动滚动即可，未改全局样式。

不做：
- 不做「一键全清」；不提供任何删除对话/用量历史的入口。
- 不接管任务运行器的工作树（25 GB 那块）——它属于并行开发，误删等于杀别人的活。
- 不动 `src/client/features.js`、`src/host/feature-plugins.js`（插件开关登记处由另一条任务独占）、`parts.js`、`steward.js`、`chat-index.js`。
- 不做磁盘总量/剩余空间的展示（桌面端 app/src/place.mjs 已有 freeSpace 能力，属 Electron 侧；本页在 Web/DSH 里也要能跑，故只用各 provider 的实测和）。

---

## 7. 本次落地的文件

核心（`ds-bot/src/host/storage/`）：contract.js、measure.js、registry.js、providers.js、prefs.js、index.js
页面（`ds-bot/src/features/storage/`）：host.js（公开入口）、host/storage-page.js、client.js、client.storage-page.js、client/storage-page.js、client/storage-data.js、client/storage-css.js
各模块登记：features/usage/host/storage-provider.js、features/tasks/host/storage-provider.js、features/files/host/storage-provider.js、src/host/plugins/storage-provider.js（各自 install 里一行 registerStorageProvider）
单测：test/storage-registry.test.js（11 条）、test/storage-providers.test.js（6 条）、test/storage-wiring.test.js（6 条，含 pending 注册顺序一条）
接线：index.js、settings.js、settings-palette.js、i18n.js、client.js（生成物）
既有断言随本次新增模块更新：test/install.test.js（注册序列 +3 行）、test/settings-redesign.test.js（导航标签 + Storage）
