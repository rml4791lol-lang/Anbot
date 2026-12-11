# 共用组件与变量

新界面先找现成的再用；只用 [ui-standard](ui-standard.md) 的变量和共用组件；文案一个口吻。

- 先查本文件，再查 `ds-bot/src/client/`；没有再新增，新增的类名和组件补进本文件。
- 不新造颜色、字号、圆角、弹簧；值以 [ui-standard](ui-standard.md) 为准。
- 文案英文源、sentence case、按钮动词开头；8 种语言同步（ui-standard §11）。界面文字不写内部讨论、计划或过程词。

## 变量

### 颜色

主题的 8 个基础色：`bg`（主区背景）、`sidebar`（侧栏和设置导航）、`bubble`（Bot 气泡）、`card`（卡片、输入框、弹出卡）、`text`（正文）、`user` / `userText`（用户气泡和文字）、`accent`（强调色）；由 `themes.js` 的 `themeVars()` 推导。值见 ui-standard §2.1。

| 变量 | 用途 |
|---|---|
| `--bt-ink` | 正文、图标 |
| `--bt-ink-2` | 次要文字、说明、默认图标 |
| `--bt-ink-3` | 弱文字、占位、空状态 |
| `--bt-main` | 主区、菜单、对话框背景 |
| `--bt-sidebar` | 侧栏、设置导航、徽标描边 |
| `--bt-card` | 卡片、输入框 |
| `--bt-bubble` | Bot 气泡 |
| `--bt-line` | 卡片和输入框的 1px 边框、分隔线 |
| `--bt-line-2` | 浮起表面的 .5px 发丝边 |
| `--bt-hover` | 悬停底色、次按钮底色 |
| `--bt-active` | 选中、按下底色 |
| `--bt-accent` | 主按钮、开关、焦点环、未读点、「New」分隔线、新消息胶囊 |
| `--bt-accent-ink` | 强调色上的文字和图标 |
| `--bt-user` / `--bt-user-ink` | 用户气泡和它的文字 |
| `--bt-tag-bg` / `--bt-tag-ink` | 标签 |

状态色：`--bt-green`（成功、工作中）、`--bt-star`（主 Bot、等你回答、待审批）、`--bt-danger`（删除、错误、确认态）、`--bt-warn`（需要注意的警告）。状态徽标底色和侧栏底色混合约 80%（`color-mix`）。

字族：`--bt-font`（界面，跟随 `--dsw-font-family`）、`--bt-mono`（代码、密钥、路径）。对话正文跟随 `--dsh-content-font-size`。

### 字号

按 ui-standard §3.2：10/12 图表，11/16 注释和芯片，12/16 标签和说明，13/18 设置行和列表，14/22 输入框和主按钮，14/24 气泡，14/20 胶囊，15/20 小标题，17/24 详情面板 Bot 名，22/34 用量大数字。字重只用 400、500、600；分区标题 13/600。

### 间距与尺寸

间距以 4px 为基数，允许 2 和 6：2（同组按钮、列表行、菜单项）、4（图标和文字）、6（标签和字段、菜单内边距）、8（组内、图标和文字）、10/12（卡片和设置行）、16（对话框和面板）、20/24（分区之间）。

控件高度：20 开关、28 小按钮和图标按钮、32 紧凑输入和标签条项、36 标准按钮和输入框、40 顶部胶囊和大号主按钮、44 输入框卡片最小高和右侧面板标签条。可点击区域不小于 28×28。

布局：设置对话框 `min(1100px, 100vw - 48px)` × `min(780px, …)`，左侧导航 212px；右侧详情 320px，浏览器默认 520px（最小 360px）；左栏 264–420px，176px 以下吸附 88px 头像窄栏；桌面应用最小宽 508px；主 Bot 卡片 95px。头像尺寸 20/22/24/28/36/40/48/60/64（ui-standard §4.3–§4.4）。

### 圆角

只用 4（标签、芯片）、6（菜单项、迷你按钮）、8（输入框、下拉框、分段项）、10（分段外框、侧栏行）、12（卡片、菜单、主 Bot 卡片、Toast、命令面板）、16（通用对话框）、18（气泡）、20（设置和记忆对话框）、22（输入框卡片）、999px（胶囊）、50%（头像、圆点）。真圆要显式 `corner-shape: round`（DSH 全局是 superellipse）。

### 阴影与层级

0 平面（无阴影 + 1px `--bt-line`）；1 浮起（顶部胶囊、输入框卡片）；2 弹出（菜单、下拉、弹出卡）；3 提示（Toast）；4 对话框（设置、记忆；遮罩 `rgba(0,0,0,.32)`）。z-index：0–8 页面局部、30 顶部胶囊通知、40 右侧面板、45 拖拽遮挡和侧栏弹出、60 菜单和设置对话框、61 记忆对话框、70 头像编辑器和命令面板、1000 Toast。

### 动效

只用 `motion.js` 的弹簧：`SPRING_SHAPE`（表面变形、对话框、开关）、`SPRING_TAP`（按压缩放、弹出层入场）、`SPRING_LIST`（列表重排）、`SPRING_STRETCH`（拉长展开）、`SPRING_POP`（小标记）、`SPRING_LEAD` / `SPRING_TRAIL`（滑块前后沿）、`SPRING_GLIDE`（侧栏行重排）、`QUICK_EDGES`（键盘和指针跟随）。颜色和透明度只用 `.12s ease`、`.16s` 退场、`.22s ease-out`。

共用原语：`useGlide`、`Segmented`、`useFlip`、`useMorph`、`useLinger`、`stepMenuFocus`。入退场：`bt-pop-drop` / `bt-pop-lift` → `bt-pop-out`；`bt-dialog-rise` → `bt-dialog-sink`。无限循环动画由 `motion-rest.js` 的 `installMotionRest` 统一暂停；JS 动画启动前检查 `reducedMotion()` / `reducedEffects()`。

## 组件

| 组件 | 是什么 | 类名 / 组件 | 文件 |
|---|---|---|---|
| 主按钮 | 一屏一个主要动作；高 40，胶囊，强调色底 | `.bt-send` | `ds-bot/src/client/styles.js` |
| 次按钮 | 次要动作；高 36 或 28，`--bt-hover` 底 | `.bt-soft`、`.bt-soft-sm` | `styles.js` |
| 圆形按钮 | 图标动作；36×36 | `.bt-round` | `styles.js` |
| 图标按钮 | 行内小图标动作；28×28 | `.bt-icon-btn` | `styles.js` |
| 迷你按钮 | 菜单或行内的文字小动作；12px，圆角 6 | `.bt-mini` | `styles.js` |
| 分段控件 | 2–4 个互斥项，一个滑块跟选中项 | `Segmented`；`.bt-seg`、`.bt-thumb` | `motion.js`；`styles.js` |
| 开关 | 开/关；36×20，`role="switch"` 和 `aria-checked` | `.bt-switch`、`.bt-switch-knob` | `bot-settings.js` |
| 输入与选择 | 输入框、多行输入、下拉、色块 | `.bt-input`、`.bt-input-area`、`.bt-select`、`.bt-swatch` | `styles.js` |
| 卡片 | 一组内容的平面容器；设置卡片、概览块、网页卡片各有自己的类 | `.bt-set-card`、`.bt-ov-tile`、`.bt-bcard` | `styles.js`；`browser-pane.js` |
| 详情侧栏 | 右侧 320px 的详情面板，和浏览器面板共用右栏 | `.bt-panel`、`.bt-panel-view`、`.bt-drawer-*`；`DetailsDrawer` | `styles.js`；`details-drawer.js`；`right-panel.js` |
| 表格 | 没有共用的表格组件；负责人页的步骤表是原型自己的 `.bt-steps`，随 #95 进插件 | `.bt-steps` | 原型 `docs/design/desktop-prototype/src/lead-view.js`；#95 |
| 菜单 | 浮在触发点上的项列表；`Esc` 关闭，键盘走 `stepMenuFocus`，退场走 `useLinger` | `.bt-menu`、`.bt-menu-up`、`.bt-menu-label`、`.bt-menu-sep` | `styles.js`；`context-menu.js`；`motion.js` |
| 列表行 | 左栏和列表里的可点一行；窄栏用瓦片 | `.bt-row`、`.bt-row-body`、`.bt-row-name`、`.bt-row-preview`；`.bt-tile` | `styles.js`；`sidebar.js` |
| 标签 | 一行里的短标签；小号用芯片 | `.bt-tag`、`.bt-chip` | `styles.js` |
| 分区标题 | 一组内容上面的小标题 | `.bt-section-title`；设置页的 `h3` + `.bt-set-card` + `.bt-set-row`；左栏的 `.bt-sec-head` | `styles.js`；`settings.js`；`sidebar.js` |
| 左栏（列） | 固定左栏：顶栏、列表、底栏；可拖宽、吸附窄栏 | `.bt-leftcol`、`.bt-side`、`.bt-side-top`、`.bt-list`、`.bt-leftcol-foot`、`.bt-leftcol-grip` | `styles.js`；`sidebar.js` |
| 左栏的固定入口 | 原型硬编码四个固定入口（工作台、自动化、图鉴、插件，`docs/design/desktop-prototype/src/patches/sidebar.mjs`）；#94 把它们做成一张注册表：谁注册了主区页面谁出现 | `.bt-leftcol` 内的行 | #94；设计说明 §10.1、§11.2 |
| 顶部胶囊 | 会话头部的灵动岛；高 40，载当前会话、记忆更新、后台任务和待审批 | `.bt-pill`、`.bt-pill-name`、`.bt-pill-role` | `styles.js` |
| 长回复阅读胶囊 | 长回复的阅读入口；高 28 | `.bt-reading` | `styles.js` |
| 提示与空状态 | 行内错误、全局 Toast、空状态、说明文字 | `.bt-error`、`.bt-toast`、`.bt-empty`、`.bt-note` | `styles.js`；`feedback.js` |
| 头像与形象 | Bot 头像、群头像、形象、管理员星标、徽标 | `BotAvatar`、`RoomAvatar`、`BotMark`、`AdminStar`；`.bt-badge` | `mark.js`；`styles.js` |
| 图标 | 自绘描边图标；`viewBox="0 0 20 20"`，`stroke="currentColor"` | `icons.js` 的导出 | `icons.js` |
| 设置页结构 | 左侧导航 + 概览 + 分区卡片 + 设置行；行内放控件 | `SetSection`、`SetRow`、`Choice`；`.bt-set-card`、`.bt-set-row` | `settings.js`；`styles.js` |
| 浮层防线 | 捕获浮层异常并安全关闭，避免拖垮主聊天页 | `OverlayBoundary` | `overlay-boundary.js` |
| 对话框焦点 | 对话框打开时把焦点关在里面 | `trapDialogFocus` | `team-activity.js` |
| 动效原语 | 滑块、重排、变形、退场、菜单键盘 | `useGlide`、`useFlip`、`useMorph`、`useLinger`、`stepMenuFocus` | `motion.js` |
| 专业 Bot 的卡片 | 主区整页：页头、近况 / 设置页签、在做的事、证据、技能、它说的话、归档提示 | `.bt-bc-*`、`BotCard` | `ds-bot/src/features/ownership/client/bot-card.js` |

新页面不向左栏加入口：固定入口是一张表，只有注册了主区页面的项才出现（ADR-023）。模块只出现在工作台（设计说明 §11.2）。
