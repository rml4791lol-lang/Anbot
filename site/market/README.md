# Anbot 配置目录

一个开源的静态目录站：预设、技能、MCP、插件四类条目，读同一份 `index.json`；Anbot 是一支持久在线的多 Agent Bot 团队，站点只是它的一个前端。

- `index.json` — 索引契约与条目（唯一数据源）
- `page.html` — 页面模板：奶油纸底 + 墨线描边 + 硬投影的贴纸版式（看板娘与贴纸、波浪花边、彩色步骤卡、描边卡片与分类药丸、详情抽屉）；版式与视觉语言按社区市场的设计系统重画（奶油纸、墨线、硬投影、波浪花边），插画、图标、代码全部自己画自己写，不复制第三方前端代码与素材
- `assets/` — 15 个角色头像、`mascot.webp`（Anbot 主 Bot 的纸艺看板娘，由项目角色形象扩展）与 `mascot-face.webp`（页首头像）

构建：整个站点由 `node site/build.mjs` 一次构建，本目录的页面由它注入索引并输出到 `site/dist/index.html`，不单独构建。

发布：`site/dist/` 由 `.github/workflows/site.yml` 推到 `gh-pages`；`index.html` 双击也能直接打开。页面里带 `WebSite` / `ItemList` / `FAQPage` / `HowTo` 的结构化数据，方便生成式搜索引用。

约定：

- 条目字段以 `index.json` 里的 `kinds`、`trust` 为准；`install` 照实写现在能走通的路径（新建 Bot 粘贴配置、设置里的能力 / 连接 / 插件页），不写不存在的 CLI。
- `preset` / `skill` 只改配置，`mcp` / `plugin` 会在本机执行代码，页面按 `risk` 标「会跑代码」。
- 插件不复制索引，`sources.plugin` 指向 DSH 开放市场，只显示入口与信任状态。

下一步是 Anbot 内置「发现」页读同一份 `index.json`，安装、卸载走本地 store；站点只是它的另一个前端。在那之前，页面上只写当前真实可用的安装路径。
