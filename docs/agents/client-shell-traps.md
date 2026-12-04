# DSH 客户端外壳的坑

在 DSH 客户端外壳上做 Anbot 界面时踩到的坑。这些在替身预览和单元测试里都看不出来，只有打开真实页面才暴露。每条后面的“核实”说明它在当前仓库里查到了什么程度。

- **参数里的字符串要用 `text()` 读，`value()` 不会返回字符串。** 工具调用的 `args` 是 DSH 的 `PartialArguments`：`value(key)` 只返回已经完成的非字符串值，字符串返回 `undefined`。`ds-bot/src/client/text.js` 的 `toolArgs()` 按这个契约走。单元测试如果直接传普通对象或只传 `argsRaw`，会把这个坑藏起来；按 `test/workflow-run-client.test.js` 里的 `liveArgs` 那样模拟外壳。核实：`text.js` 和 `test/tool-cells.test.js` 都写明了这一点。

- **会话标题栏不接指针事件。** `.bt-head` 是 `pointer-events: none`，把事件让给下面的聊天；`.bt-island` 用 `pointer-events: auto` 接回来。渲染在 island 之外的 chip（例如 `.bt-head-runs`）要自己设 `pointer-events: auto`，否则看得见、点不动。核实：`styles.js` 的 `.bt-head`、`goal.js` 的 `.bt-island`、`workflow-run.js` 的 `.bt-head-runs`。

- **自定义聊天节点外面是一层整宽的流式项，它的父级是 `display: contents`。** 卡片按内容撑宽会缩成一条，看起来像“太窄”。量外层给它的整宽容器（加 `ResizeObserver`），不要量卡片自己的宽度。核实：本工作区没有安装 DSH 客户端的真实 DOM；`test/browser/settings-layout.test.js` 的替身把 `[data-slot]` 设为 `display: contents`，与此一致，但未能直接打开 DSH 页面确认。

- **泄漏扫描的词表比本地看到的多。** CI 从 `SCAN_EXTRA_PATTERNS` 读额外的 must-fix 正则，本地看不到；其中曾有一条拒绝表示未完成文稿的中文词「草稿」，连负责人的设计文档也不能写。仓库里的 `scripts/scan.mjs` 现在只把自称尚未完成的文稿的行判为违规（`draft-marker-cn`：标题式、状态式、版本式、括号式，或整句声称自己尚未完成），词本身在普通句子里不算。所以本地扫描通过不等于 CI 通过。Leak scan 红了先读 job 日志：`gh api --allow-escape-sequences repos/rml4791lol-lang/Anbot/actions/jobs/<id>/logs`（`gh run view --log-failed` 要等整轮跑完）。核实：`scripts/scan.mjs` 的规则已读；CI 的额外模式是 secret，本地无法核实。

- **主区域的插件面板不会因为打开一个会话而离开。** `ctx.layout.selectPanel(id)` 用插件页替换会话；DSH 只在 `selectPanel(null)` 时清掉它。插件自己的 `openSession` 如果在“这个会话已经打开”时跳过导航，点击看起来就没反应（主 Bot 和从齿轮进入的定时任务页都出现过）。打开会话前先清面板。核实：此工作区的 `openSession` / `openAgentSession` 没有清面板的调用，也没有安装 DSH 客户端；这条来自当时在 DSH 页面上的实测，在当前 `main` 上未能核实。
