# Landing live bot sprites

六个人格模型使用主仓库的七帧纸雕资产：

- 来源：`ds-bot/assets/personas/<id>/`
- 帧名：`open / closed / p0 / p1 / p2 / p3 / sig`
- 当前：`gpt / qwen / kimi / claude / gemini / glm`

`landing/live-bots.js` 负责把这些帧装进 `AnbotAvatar`，并为每个人格配置呼吸节奏、眨眼频率、专属动作关键帧。

15 个预设 Bot 没有独立七帧包，暂时复用：

- 列表：`landing/assets/anbot/<id>-160.webp`
- 舞台：`landing/assets/anbot/presets-512/<id>-512.webp`
- 闭眼：对应的 `-closed-160` / `-closed-512`

它们走同一套 live engine，支持待机呼吸、眨眼、状态反应和通用「点头示意」；后续补七帧包时，按模型人格的目录结构放进 `sprites/<id>/`，再把 `spritesFor()` 的预设分支切到七帧即可。
