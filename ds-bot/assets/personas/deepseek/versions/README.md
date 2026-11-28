# DeepSeek 大肥鱼版本集

这里保留大肥鱼在定稿过程中产生的 11 个主图版本，作为设计参考和后续切图源，不替代运行时 `master.png`。

## 当前选择

- 运行时 master：`../master.png`（与 `noframe-closeup.png` 同一文件）
- 重新构图 / 做透明衍生：`source-cutout.png`
- 带托盘的桌面图标：`v1-blue-icon.png`、`v2-white-card.png`
- 游戏 / 商店风格：`game-icon.png`
- 近景品牌主视觉：`hero-1.png`、`hero-2.png`、`hero-3.png`
- 历史候选：`candidate-a.png`、`candidate-b.png`、`candidate-c.png`

## 版本清单

| id | 文件 | 说明 |
|---|---|---|
| source-cutout | `source-cutout.png` | 1536 透明全身源图 |
| v1-blue-icon | `v1-blue-icon.png` | v1 蓝底圆角图标 |
| v2-white-card | `v2-white-card.png` | v2 白卡图标，边缘半透明 |
| noframe-closeup | `noframe-closeup.png` | 当前 master，不透明暖底 |
| game-icon | `game-icon.png` | 金色圆角游戏图标，不透明 |
| hero-1 | `hero-1.png` | Hero 金框近景 1 |
| hero-2 | `hero-2.png` | Hero 金框近景 2 |
| hero-3 | `hero-3.png` | Hero 金框近景 3 |
| candidate-a | `candidate-a.png` | 候选 A · 蓝托盘肖像 |
| candidate-b | `candidate-b.png` | 候选 B · 白卡全身 |
| candidate-c | `candidate-c.png` | 候选 C · 蓝托盘脸 |

`versions.json` 记录尺寸、透明状态和 SHA-256；`versions-overview.png` 是总览。

## 边界

- 这些是静态主图，不是 7 帧 live persona。DeepSeek 目前仍是 `static` / `master-only`。
- `v1-blue-icon`、`v2-white-card`、`game-icon` 带托盘或卡面，不能直接当透明贴纸；需要透明底时用 `source-cutout.png`。
- 不重画、不生成新的“更精细”版本；这里是已产生的版本归档。
