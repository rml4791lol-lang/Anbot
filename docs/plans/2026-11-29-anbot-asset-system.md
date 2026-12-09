# Anbot 视觉资产库（2026-11-29）

- 日期：2026-11-29
- 相关：资产体系、模型人格、GitHub 维护

## 为什么

Anbot 的形象资产此前散落在聊天项目的 `anbot-avatar-kit`、`anbot-whale-icon`、`anbot-identity` 和仓库的 `app/assets`、`ds-bot/assets/marks` 中。六角色 v8.4 虽然已经可用，但缺少仓库内的唯一清单、校验和接入说明；换机器、换人维护或做版本更新时，无法判断哪一份是当前版本。

这次把已经确认的资产收进主仓库，先解决“找得到、说得清、能校验”，不重画形象，也不改变当前运行时。

## 已定的行为

- `ds-bot/assets/personas/` 是模型人格资产的唯一来源。
- `manifest.json` 是唯一清单：人格 id、标签、状态、动作、运动参数、帧路径都在这里。
- 六个人格保持 v8.4 的 7 帧规格：`open / closed / p0 / p1 / p2 / p3 / sig`，帧高 360 px，宽度按动作保留。
- `deepseek` 目前是静态主图，不伪造动态帧；主图是 1024×1024 RGBA，另有 512/256/160/64/32 固定尺寸。
- `deepseek/versions/` 归档 11 个历史主图（透明源图、两种托盘图标、无框特写、游戏图标、Hero 1–3、候选 A/B/C），`versions.json` 记录尺寸和 SHA-256。
- 资产使用原目录结构，不把 7 帧塞进现有两帧的 `ANBOT_MARKS`；运行时接入另做组件。
- 资产校验不依赖第三方包：`node scripts/assets/validate-personas.mjs` 检查清单、帧尺寸、签名、`sprites.json` 和构建记录。
- 制作管线在 `ds-bot/assets/personas/pipeline/`：`build_frames.py` 从七张透明源帧生成标准帧包，`validate_frames.py` 做单包严格校验；构建不产出全局 `character.js`。
- `build_ui_sizes.py` 从 `open`/`closed` 生成 20–160 px 的透明方形 UI 头像，共 144 个文件；尺寸写进 `manifest.defaults.uiSizes`。
- 聊天表情包在 `ds-bot/assets/stickers/`：7 包、53 张 300×300 / 240×240 聊天表情 PNG，角色 + 中文短句气泡，包含 Anbot 11 个表情和六个人格各 7 个动作；每包有 `pack.json`、`sheet.png`，根目录有 `preview.png`、`chat-preview.png`。
- 资产制作规则沉淀在 `.agents/skills/anbot-assets/SKILL.md`，并作为产品 Skill 在 `ds-bot/src/features/skills/host/skills/anbot-assets/SKILL.md` 注册到 UI/product preset；覆盖七帧、UI 尺寸、表情包和校验命令。
- GitHub Actions 在资产或校验脚本变化时运行同一校验，并编译检查 Python 管线。
- 资产随仓库 Apache-2.0；模型名称仅用于人格标识，不代表厂商官方形象或背书。

## 不做什么

- 不重画六角色，不生成新的“更精细”版本；当前没有新的视觉批准。
- 不改 `characters.js`、`PICKER_SHAPES` 或 `ANBOT_MARKS`；这些属于运行接入，另开改动。
- 不做原生表情包选择器；当前只产出素材、清单和评审总览。
- 不建独立 `anbot-assets` 仓库；主仓库已经能承担维护和 CI。
- 不引入 Git LFS；当前 WebP 体量可以直接入库。
- 不做 UI 状态、营销图、品牌应用套件；这些先留在资产地图的缺口清单里。

## 已知限制

- 原始 Prompt 和源 PNG / PSD 尚未入库，只有派生 WebP 和 `build-report.json`。因此当前能校验产物，不能从零复现同一版原图。
- DeepSeek 还没有 7 帧动态集，运行时不能把它当第七个 live persona。
- 资产已经入库，但运行组件还没接入；用户在当前界面仍会看到旧的 `marks` 和 vector 角色。
- 表情包已生成，但聊天输入框、Bot 选择器和 IM 桥接还没有原生贴纸入口。
- 二进制资产会让仓库变大；单个 v8.4 帧包约 1 MB，暂可接受。

## 变更

- 2026-11-29：建立 `ds-bot/assets/personas/`、`manifest.json`、校验脚本、GitHub Actions 和资产地图；导入六角色 v8.4 与 DeepSeek 主图。
- 2026-11-29：加入七帧制作管线 `pipeline/build_frames.py`、`pipeline/validate_frames.py`、示例 manifest 与 CI 编译检查。
- 2026-11-29：加入 UI 头像生成器 `pipeline/build_ui_sizes.py`，为六个人格产出 144 个 20–160 px 方形头像。
- 2026-11-29：加入 7 包 / 53 张聊天表情包、表情包校验器，并把资产制作流程沉淀为 `.agents/skills/anbot-assets`。
