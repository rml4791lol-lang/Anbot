---
name: anbot-assets
description: Produce or update Anbot visual assets from the approved persona cast, including seven-frame live sets, square UI avatars, chat sticker packs, manifests and review sheets.
---

## Read the repository first

Read the repository instructions and the asset map. The approved sources are:

- `ds-bot/assets/personas/manifest.json` for persona ids, moves, motion and file paths.
- `ds-bot/assets/personas/<id>/` for the seven-frame live set.
- `ds-bot/assets/personas/deepseek/versions/` for the archived FatFish masters.
- `ds-bot/assets/personas/<id>/ui/` for square UI avatars.
- `ds-bot/assets/stickers/` for chat sticker packs.
- `docs/anbot-assets.md` for the layer map and known gaps.

Do not redraw an approved persona, invent a new character or "improve" a face unless the user explicitly asks for a new visual direction. The six v8.4 personas are approved; DeepSeek has a master and an archived version set, but no live frames.

## Plan before writing

State the pack or persona ids, sticker count, output sizes, source frames and what will be checked. Keep multi-step work in a whole-list plan. Separate "make the asset" from "wire it into the running interface"; do not silently change `characters.js`, `PICKER_SHAPES` or `ANBOT_MARKS`.

## Produce

Seven-frame live set:

```sh
python3 ds-bot/assets/personas/pipeline/build_frames.py --frames /path/to/source --out ds-bot/assets/personas/<id> --id <id>
python3 ds-bot/assets/personas/pipeline/validate_frames.py ds-bot/assets/personas/<id>
```

The contract is `open`, `closed`, `p0`, `p1`, `p2`, `p3`, `sig`; height is 360 px. Never hand-edit the WebP output.

Square UI avatars:

```sh
python3 ds-bot/assets/personas/pipeline/build_ui_sizes.py --personas ds-bot/assets/personas
```

This writes `ui/open-<size>.webp` and `ui/closed-<size>.webp` at the sizes in `manifest.defaults.uiSizes`.

Sticker packs:

```sh
python3 ds-bot/assets/stickers/build_stickers.py
node scripts/assets/validate-stickers.mjs
```

Each sticker is a 300×300 and 240×240 transparent PNG with the character in the upper safe area and a short Chinese caption in a speech bubble. Keep `pack.json` and the root `manifest.json` in the same change as the frames.

## Check

Run:

```sh
node scripts/assets/validate-personas.mjs
node scripts/assets/validate-stickers.mjs
git diff --check
```

For changes under `ds-bot/src/`, also run the checks in the repository instructions.

## Report

State exact paths, pack counts, changed manifests and checks. If a source or runtime is missing, say so; do not substitute a different character or describe a preview that was not produced.
