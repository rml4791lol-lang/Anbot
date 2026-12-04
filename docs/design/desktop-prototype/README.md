# 桌面端界面原型（2026-12-04）

Anbot 桌面端界面的可点原型，负责人 2026-12-04 看过并确认。双击 `desktop-prototype.html` 就能打开（一个文件，不需要服务器）。界面和背后的功能从这份原型往下做：设计在 [#87](https://github.com/rml4791lol-lang/Anbot/issues/87) 的设计说明里，分片在 [#99](https://github.com/rml4791lol-lang/Anbot/issues/99)。

## 真实代码，加演示数据

| 哪些是插件自己的前端代码 | 哪些是原型自己的页面 |
|---|---|
| 左栏（在它的基础上打了金字塔的补丁）、图鉴、设置的整个对话框、插件、自动化、手机端、Bot 的设置表单 | 和 Anbot 的对话、工作台、发布台、文件、知识库、网站、负责人页（星图）、专业 Bot 的卡片、建 Bot 的草案卡、账号菜单、你的页面 |

两边的区别只在数据：页面里看到的名字、路径、证据、任务都是演示数据，写在 `src/data.js` 和 `src/goals-demo.js` 里。

## 怎么看

打开 `desktop-prototype.html`。在地址后面加 `#` 和下面的一项，直接到那一页：

| 地址 | 页面 |
|---|---|
| 不加 | 和 Anbot 的对话；点「加一个 Bot」出建 Bot 的草案卡 |
| `#page=workbench` | 工作台 |
| `#page=module:desk`（再加 `&open=accounts` 或 `&open=data`） | 发布台：排期、账号、数据 |
| `#page=module:files`、`notes`、`sites` | 文件、知识库、网站 |
| `#page=module:video`、`board`、`circle`、`home` | 还没启用的模块页 |
| `#page=lead:bot-chef`、`bot-astro` | 负责人页：星图、步骤表、点一颗星的卡片 |
| `#page=bot:bot-painter`、`bot-steno` | 专业 Bot 的卡片：在做的、已归档的 |
| `#page=schedules`、`plugins`、`phone`、`dex`、`account` | 自动化、插件、手机端、图鉴、你的页面 |
| `#settings=overview`（或 `general`、`appearance`、`plugins`、`bot-models`、`bots`、`schedules`、`connectors`、`phone`、`about`、`usage`） | 设置的各页 |
| 任何地址后面再加 `&en` 或 `&light` | 英文、浅色 |

左下角的账号点开是账号菜单（界面语言、主题、模式、缩放都能真的切换）。设置第一次打开会走一遍引导，那是插件自己的行为。

每一页的截图在 `screenshots/` 里，三张总览分别是工作台与模块、人与图鉴、设置。

## 代码在哪

| 路径 | 是什么 |
|---|---|
| `build.mjs` | 把插件的客户端代码和原型自己的页面打成一个 HTML |
| `src/host.js` | 替身宿主：插件页面要读的数据源（照真实的形状，给演示数据）和它们调用的动作 |
| `src/data.js`、`src/goals-demo.js` | 演示数据 |
| `src/patches/sidebar.mjs` | 左栏：对插件自己的 `sidebar.js` 打的一串补丁，每一步都写明它锚在哪段原文上 |
| `src/patches/sheets.mjs`、`desk.mjs` | 插件自己的样式表；发布台怎么从它的原型搬进来 |
| `src/lead-view.js`、`bot-card.js`、`workbench.js`、`tools.js`、`propose.js`、`account-menu.js`、`pages.js` | 原型自己的页面 |
| `src/look.js`、`src/text*.js` | 界面的样子（主题、模式、缩放、语言）；原型加的界面文字（英文是源，中文在表里） |
| `parts/` | 页面的外壳 |
| `desk-parts/` | 发布台原型的四个文件，`build.mjs` 从这里读 |

## 重新构建

```sh
node build.mjs
```

要用插件检出里的 `esbuild` 和 `react`，所以先在那个检出里装好依赖。这份原型是从带着图鉴第一版（`dex-view.js`、`dex-model.js`、`dex-demo.js`、`marks/personas.js` 和左栏的「图鉴」一行）的插件代码打出来的；那一版还没进 `main`，在它进来之前，用 `ANBOT_PLUGIN=<那个检出>/ds-bot` 指过去。生成的中间文件在 `.build/` 里，不进仓库；`desktop-prototype.html` 是生成出来的，改了 `src/` 或 `parts/` 就重新构建，不手改它。
