# 检查一个可点原型

一个可点原型在给负责人看之前、在提交之前，都要按这份文件检查。检查用独立脚本跑，不靠手工点几下，也不靠“看起来没问题”。

## 怎么跑

- 用一个独立的 Node 脚本，直接加载仓库里已经装好的 `playwright-core`：`ds-bot/package.json` 声明了它，装插件的依赖时一起装上（桌面应用的 `app/node_modules` 里也有一份）。无头启动 Chromium（第一次先按 `AGENTS.md` 跑 `npx playwright-core install --only-shell chromium`，或用系统 Chrome 的 `channel: 'chrome'`）。不要依赖编辑器或代理自带的浏览器工具：一次完整扫描的步骤多，工具调用会先超时。

  ```js
  // 这个文件存成 .mjs；顶层的 await 只在 ESM 里可用。
  import { createRequire } from 'node:module'

  const { chromium } = createRequire('<仓库>/ds-bot/package.json')('playwright-core')
  const browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'zh-CN' })
  ```

- 按地址打开每一页。原型把每一页放进地址（例如 `#page=...`、`#settings=...`），脚本遍历地址，不要靠点击走遍所有页面；点击只用于交互步骤。每一步记录 `pageerror` 和 console error，并按状态名存一张截图。
- 键盘也要走一遍：用 Tab 走每个控件，用 Enter / Space 打开，Escape 回到原处；确认折叠的分支是 `inert`，小目标的点击热区至少约 28px。
- 换语言或主题要新开浏览器上下文。只改 hash 的 `goto` 不会重新加载，页面还停在旧的语言和主题；英文、浅色都要各开一个 `newContext()`（`locale` 一起给）。
- 设置引导每个 profile 第一次打开才会走，会盖住概览、通用这些页面的截图。在上下文里先种上已看过的标记：

  ```js
  await context.addInitScript(() => localStorage.setItem('ds-bot:settings-tour-v1', '1'))
  ```

- 真实页面调用的 `actions.*` 要有替身。页面把 `actions.x === undefined` 当“这个窗口不支持”，所以缺一个不会报错，只会静静地不能点。用一个 Proxy 记录每个缺失的名字，每个只记一次，扫描结束时打印。
- 原型自己的文字表在插件之后注册，同名 key 会悄悄改写插件页面。用 Node 脚本同时读插件导出的 `DICTIONARY` 和原型的文字表，列出同名 key。
- 把全部截图拼成几张总览图，先让负责人一眼看到所有页面，再深入某一页。截图和总览图放在 `<原型目录>/画面/` 或 `<输出目录>`。
- 生成的原型不手改。改的是 `parts/`、`src/` 这些源文件，重新构建后再对比生成文件；在页面里直接改会被下一次构建覆盖。
- **用 esbuild 打包插件的素材模块时，具名导入可能丢。** 插件的 `marks/anbot-assets.js`、`marks/personas.js` 这类模块很大，让 esbuild 自己读会读不全：在 `onLoad` 里用 Node 读这两个文件，再按命名空间导入（`import * as`）。

## 页面才会暴露的坑

- **折叠线以下的内容截图看不到。** 展开一个分支或新增一行后，要滚动列表容器（不是整页），让新内容进入视野。有一次在列表底部展开，展开的内容落在可视区外，只有箭头动了，截图看起来却“通过”。
- **`figure` 自带浏览器默认的 `margin: 1em 40px`。** 不重置就会把缩放后的窗口挤偏 40px，在窄宽度下造成横向溢出。每个宽度都要检查 `overflowX`。
- **设计模式的元素拾取框不是页面画的。** 一些应用内浏览器有设计模式，带元素拾取器；打开时，光标所在的元素会出现白橙色圆角框。不要在页面 CSS 里追它，也不要为了去掉它而删 `role` 或 `tabindex`；请负责人把元素拾取器关掉（或退出设计模式）。负责人曾两次要求“去掉边框”。
- **设置引导会盖住页面。** 见上面的种子；不种的话，概览和通用的每张截图都是引导层。
- **缺动作替身不会报错。** 页面把缺失的动作当“不可用”，只会少一个按钮或点不动；用 Proxy 的缺失名单来判断。
- **文字表同名会串页。** 原型表后注册，同名 key 会改写插件自己的页面；必须脚本对比。
- **CSS `zoom` 和坐标不是一回事。** `html` 上有 `zoom` 时，`getBoundingClientRect()` 返回真实像素，而 fixed 偏移用的是缩放后的坐标；放菜单、浮层要除以 zoom。
- **每一步都要断言当前的主题和语言。** 不能只看“没有报错”。有一次主题开关写错了字段，27 步扫描全部通过，但每张浅色截图其实是深色。脚本要读 `document.documentElement.dataset.theme` 之类的真实状态。
- **窄宽度要单独跑。** 390px 的预览是缩略图，里面的 SVG 标签只有几个像素，不能拿它量产品尺寸；但横向溢出、换行和浮层位置要在窄宽度上看。

## 设计标准

`docs/design/ui-standard.md` 是准绳。通用的设计检查工具与标准冲突时以标准为准；标准明确允许的项（例如 11/16 的说明文字、只用于占位和空状态的 `--bt-ink-3`）不算缺陷。原型自己的装饰颜色也要从 `--bt-*` 取，不要引入 token 外的颜色。

## 什么叫“验证过”

- 只写实际跑过的步骤和结果。例如“38 步点击通过、无页面错误、38 张截图”，不要写成“原型没问题”或“界面完成”。
- 没跑的要单独列出来：哪些语言、哪些宽度、哪些交互、真实数据、真实应用。负责人问起时，这些就是没验证的部分。
- 原型通过不等于真实代码通过。真实页面至少在一个 bench 上按同样的步骤走一遍，再声称客户端功能可用；见 [`client-shell-traps.md`](client-shell-traps.md)。
