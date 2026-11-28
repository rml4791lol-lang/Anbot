# Anbot chat stickers

Seven packs, 53 stickers. The six model personas use the approved v8.4 action frames; the Anbot pack uses the 11 expression frames from the mascot set.

| Pack | Kind | Stickers | Files |
|---|---|---|---|
| Anbot | mascot | 11 | `anbot/*.png` |
| GPT | persona | 7 | `gpt/*.png` |
| Qwen | persona | 7 | `qwen/*.png` |
| Kimi | persona | 7 | `kimi/*.png` |
| Claude | persona | 7 | `claude/*.png` |
| Gemini | persona | 7 | `gemini/*.png` |
| GLM | persona | 7 | `glm/*.png` |

Each sticker is a 512×512 transparent PNG with the character fitted inside a 16 px safe area. The pack-level `pack.json` carries the order, labels and source frame; the root `manifest.json` carries all seven packs.

`overview.png` is the review sheet for all 53 stickers. Each pack also has a `sheet.png`.

## Build

```sh
python3 build_stickers.py
node scripts/assets/validate-stickers.mjs
```

The builder reads persona frames from `../personas/<id>/` and the Anbot expression sources from `anbot/source/`. It does not redraw the approved characters.

## Rules

- Keep 512×512 PNG and a transparent background. Do not flatten onto a colored tile.
- Keep the character inside the 16 px safe area; do not crop hair, wings, tails or props.
- Sticker ids stay stable (`open`, `closed`, `p0`…`p3`, `sig`; Anbot also has `half`, `left`, `right`, `up`, `smile`, `wink`, `mouth`, `surprise`, `pout`).
- Source frames are the approval surface. If a frame changes, rebuild the sticker and update `pack.json` in the same change.
- Original Anbot artwork, Apache-2.0. Model names identify the persona only; they are not vendor logos and do not imply endorsement.

## Status

The packs are repository assets. They are not yet wired into a chat client's native sticker/emoji picker; that is a separate runtime change.
