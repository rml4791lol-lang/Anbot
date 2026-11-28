# Anbot chat stickers

Seven packs, 53 stickers, made for QQ / WeChat-style chat use: character, expression and a short Chinese caption in a speech bubble. Each sticker is a transparent PNG at 300×300 and 240×240.

| Pack | Kind | Stickers | Captions |
|---|---|---|---|
| Anbot · 日常 | mascot | 11 | 在的 / 收到 / 睡了 / 看这边 / 看那边 / 想想 / 好耶 / 懂的 / 啊？ / 真的假的 / 不理你 |
| GPT · 白龙 | persona | 7 | 在 / 稍等 / 准备 / 起飞 / 展翼 / 收住 / 交给我 |
| Qwen · 蓝扇 | persona | 7 | 在的 / 嗯哼 / 开扇 / 轻摇 / 掩扇 / 收扇 / 笑一个 |
| Kimi · 月牙 | persona | 7 | 在 / 眯了 / 看月 / 月光 / 眨眼 / 收 / 月亮下班 |
| Claude · 橙书 | persona | 7 | 在的 / 稍等 / 翻书 / 找找 / 抬头 / 合上 / 书里说 |
| Gemini · 紫猫 | persona | 7 | 在 / 困了 / 探路 / 猫步 / 扑 / 收爪 / 喵 |
| GLM · 黑猫 | persona | 7 | 在 / 稍候 / 提裙 / 行礼 / 转身 / 落座 / 贵安 |

`preview.png` is the whole set; `chat-preview.png` shows the stickers in a chat thread. Each pack also has a `sheet.png`.

## Build

```sh
python3 build_stickers.py
node scripts/assets/validate-stickers.mjs
```

The builder reads approved persona frames from `../personas/<id>/` and Anbot expression sources from `anbot/source/`. It does not redraw the characters.

## Rules

- Output is 300×300 and 240×240 transparent PNG. Do not flatten onto a colored square.
- The caption belongs to the sticker; it is part of the file, not a filename. Keep captions 1–8 Chinese characters and unique inside a pack.
- The character stays inside the 250×205 safe area; the speech bubble occupies the bottom band.
- Sticker ids stay stable (`open`, `closed`, `p0`…`p3`, `sig`; Anbot also has `half`, `left`, `right`, `up`, `smile`, `wink`, `mouth`, `surprise`, `pout`).
- Changing a frame or caption means rebuilding both sizes and updating `pack.json` in the same change.
- Original Anbot artwork, Apache-2.0. Model names identify the persona only; they are not vendor logos and do not imply endorsement.

## Status

The PNG packages are ready for custom sticker import; client-specific entry points and limits were not verified. They are not yet bundled into an in-app sticker picker.
