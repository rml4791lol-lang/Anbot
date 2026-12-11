# Anbot 视觉资产地图

本文记录 Anbot 当前视觉资产放在哪里、谁在用、还缺什么。仓库是资产的唯一来源；聊天目录里的设计稿只是工作副本，不作为发布依据。

## 资产分层

| 层 | 作用 | 当前位置 | 状态 |
|---|---|---|---|
| 品牌层 | 应用图标、托盘、启动页主视觉 | `app/assets/` | 已有；当前桌面应用使用 |
| 模型人格层 | 七个模型人格的静态主图与动态头像 | `ds-bot/assets/personas/` | 六个人格为 v8.4 动态帧包；DeepSeek 为主图 |
| 通用 Avatar 标记 | 用户可选的 15 个内置纸片标记 | `ds-bot/assets/marks/` | 已有；由 `dev/anbot-assets.mjs` 生成到客户端 |
| 共用 UI 状态层 | Bot 列表 hover / selected / disabled、状态徽章、聊天头部、Agent 面板、空态 / 错误态 | 未建 | 待设计 |
| 动效层 | Live Avatar 的 7 帧、专属动作、切换节奏 | `ds-bot/assets/personas/` | 六个人格已有；运行组件尚未接入 |
| 表情包层 | QQ / 微信式聊天表情、短句气泡、评审总览 | `ds-bot/assets/stickers/` | 7 包 / 53 张，300/240 PNG；客户端选择器尚未接入 |
| 营销层 | 社交封面、发布图、商店截图 | 未建 | 待设计 |
| 源文件与授权 | 可编辑源、构建记录、授权说明 | `ds-bot/assets/personas/*/build-report.json`、`manifest.json` | 部分；原始 Prompt / 源 PNG 尚未入库 |

## 模型人格

`ds-bot/assets/personas/manifest.json` 是唯一清单，包含 id、标签、状态、专属动作、运动参数和文件路径。

| id | 角色 | 动作 | 状态 |
|---|---|---|---|
| `deepseek` | 大肥鱼 | 静态主图 | master only |
| `gpt` | 白龙 | 展翼 | approved |
| `qwen` | 蓝扇 | 掩扇轻笑 | approved |
| `kimi` | 月牙 | 月牙眨眼 | approved |
| `claude` | 橙书 | 书中抬头 | approved |
| `gemini` | 紫猫 | 猫爪探路 | approved |
| `glm` | 黑猫 | 提裙礼 | approved |

### DeepSeek 大肥鱼版本集

`ds-bot/assets/personas/deepseek/versions/` 归档了定稿过程中产生的 11 个主图：透明全身源图、v1 蓝底图标、v2 白卡图标、无框特写、游戏图标、Hero 金框 1–3、候选 A/B/C。`versions.json` 记录尺寸、透明状态和 SHA-256，`versions-overview.png` 是总览。

运行时 master 仍是 `deepseek/master.png`，与 `noframe-closeup.png` 同一文件。带托盘 / 卡面的版本不能直接当透明贴纸；需要透明底时使用 `source-cutout.png`。这 11 个都是静态主图，不是 7 帧 live persona。

每个动态人格有 7 帧：`open / closed / p0 / p1 / p2 / p3 / sig`。帧高统一 360 px，宽度按动作保留，不做方形裁切。`faceTrack` 是 `open → p0 → p1 → p2 → p3 → sig → p3 → p2 → p1 → p0 → open`。

每个动态人格另有 `ui/`：`open` / `closed` 两帧在 20、22、24、28、32、36、40、48、60、64、88、160 px 的透明方形版本，按 UI 标准里的头像尺寸生成。`ds-bot/assets/personas/ui-sizes.png` 是这 144 个头像的尺寸总览。

## 表情包

`ds-bot/assets/stickers/` 当前有 7 包、53 张：

- `anbot`：11 张，使用 Anbot 的 11 个表情源帧。
- `gpt` / `qwen` / `kimi` / `claude` / `gemini` / `glm`：各 7 张，使用六个人格的七帧动作。

单张是 300×300 和 240×240 透明 PNG：角色在上方 250×205 安全区内，底部是带描边的中文对话气泡；每包有 `pack.json`、`sheet.png`，根目录有 `manifest.json`、`preview.png`、`chat-preview.png`。

```sh
python3 ds-bot/assets/stickers/build_stickers.py
node scripts/assets/validate-stickers.mjs
```

## 命名

- 人格 id：小写、稳定、不要带版本号；`gpt` 不写成 `gpt-v8`。
- 帧：只使用上面的 7 个固定名字。
- 版本：写在 `manifest.json` 的 `version`，不写进目录名。
- 构建产物：`<persona>/<frame>.webp`、`face-sheet.png`、`sprites.json`、`build-report.json`。
- 应用图标：沿用 `app/assets` 现有的平台命名，不复制到人格目录。

## 还缺的资产

按优先级：

1. **P0：运行接入。** 动态人格还没有接到 `characters.js` / sidebar / Bot 列表；当前运行时仍使用 `ds-bot/assets/marks` 的 open/closed bitmap 和旧 vector 角色。接入需要一个独立的 Live Avatar 组件，不能把 7 帧硬塞进现有的两帧 `ANBOT_MARKS`。
2. **P0：DeepSeek 动态帧。** 目前只有 1024 主图和 512/256/160/64/32 固定尺寸。要作为第七个动态人格，需要补齐 7 帧。
3. **P1：共用 UI 状态。** Bot 列表的 hover / selected / disabled、状态徽章、聊天头部、Agent 面板、空态、错误态都还没有资产规范。
4. **P1：fallback。** 新 Bot、未知模型、加载失败时应落到 `anbot` 标记；目前只在现有 marks 里有 `anbot`，没有独立的 fallback 说明和测试。
5. **P1：源文件。** v8.4 只有派生 WebP 和构建记录；原始 Prompt、源 PNG / PSD 不在仓库。复现同一版之前需要补齐，否则只能改派生图。
6. **P1：表情包接入。** 7 包 53 张 PNG 已生成（300/240），但聊天输入框、Bot 选择器和 IM 桥接还没有原生表情包选择器；QQ / 微信自定义表情入口和平台限制未验证。
7. **P2：营销层。** 没有发布封面、商店截图、社交图；这些应在视觉方向稳定后再做，避免和产品内形象分叉。
8. **P2：品牌应用。** Dock、启动页、通知图标目前复用 `app/assets`；如果要做独立的品牌套件，应先定平台尺寸和深浅底规则。

## 更新流程

1. 在 `ds-bot/assets/personas/<id>/` 替换或新增帧，同时更新 `sprites.json` 和 `build-report.json`。
2. 更新 `manifest.json` 的版本、状态、动作或运动参数。
3. 用仓库内的制作管线重建，而不是手工改 WebP：

   ```sh
   python3 -m pip install -r ds-bot/assets/personas/pipeline/requirements.txt
   python3 ds-bot/assets/personas/pipeline/build_frames.py --frames /path/to/source --out ds-bot/assets/personas/<id> --id <id>
   python3 ds-bot/assets/personas/pipeline/build_ui_sizes.py --personas ds-bot/assets/personas
   python3 ds-bot/assets/personas/pipeline/validate_frames.py ds-bot/assets/personas/<id>
   ```

4. 运行仓库校验：

   ```sh
   node scripts/assets/validate-personas.mjs
   ```

5. 提交时把帧、清单、构建记录放在同一个 commit；CI 会重复校验。
6. 需要发布预览时，用 `face-sheet.png` 做审阅图，不从运行时截图反推资产。

## GitHub 维护

- 资产直接进主仓库，不再单独维护一个 `anbot-assets` 仓库。
- `.github/workflows/assets.yml` 在 `ds-bot/assets/personas/**`、`scripts/assets/**` 或工作流自身变化时运行校验。
- 二进制文件目前直接入库；单个人格帧包约 1 MB 以内，暂不引入 Git LFS。如果以后加入 PSD、视频或大尺寸源文件，再按文件类型引入 LFS，不要整体迁移现有 WebP。
- 资产是 Anbot 原创，随仓库 Apache-2.0；模型名称只用于人格标识，不代表厂商官方形象或背书。

## 相关文档

- [资产制作 Skill（仓库级）](../.agents/skills/anbot-assets/SKILL.md)
- [资产制作 Skill（产品级）](../ds-bot/src/features/skills/host/skills/anbot-assets/SKILL.md)
- [资产设计说明](plans/2026-11-29-anbot-asset-system.md)
- [模型人格清单与规则](../ds-bot/assets/personas/README.md)
- [表情包清单与规则](../ds-bot/assets/stickers/README.md)
- [DeepSeek 大肥鱼版本清单](../ds-bot/assets/personas/deepseek/versions/README.md)
- [UI 设计标准](design/ui-standard.md)
- [启动窗口：领航鲸](plans/2026-10-26-start-window.md)
