---
name: anbot-assets
description: Produce or update Anbot visual assets from the approved persona cast, including seven-frame live sets, square UI avatars, chat sticker packs, manifests and review sheets.
---

## Scope

Use this skill when the task changes Anbot's character art, avatar sizes, sticker packs or the asset manifest. Read the repository rules in `AGENTS.md` first, then inspect the actual files under `ds-bot/assets/personas/` and `ds-bot/assets/stickers/`.

The approved source of truth is:

- `ds-bot/assets/personas/manifest.json` for persona ids, moves, motion and file paths.
- `ds-bot/assets/personas/<id>/` for the seven-frame live set.
- `ds-bot/assets/personas/deepseek/versions/` for the archived FatFish masters.
- `ds-bot/assets/personas/<id>/ui/` for square UI avatars.
- `ds-bot/assets/stickers/` for chat sticker packs.
- `docs/anbot-assets.md` for the layer map and known gaps.

Do not invent a new character, redraw an approved face or "improve" a persona unless the user explicitly asks for a new visual direction. The six v8.4 personas are approved; DeepSeek has a master and an archived version set, but no live frames.

## Plan the batch

Before generating files, state:

- Pack or persona ids, sticker count, output sizes and whether existing art is reused.
- Source frames and their locations.
- What will be checked (dimensions, alpha, count, manifest consistency).
- What remains unverified because the source art or runtime do not exist.

Keep one task list for multi-step work. Separate "make the asset" from "wire it into the running interface"; do not silently change `characters.js`, the picker or the sidebar.

## Build frames

Input is one transparent PNG or WebP per state:

```sh
python3 ds-bot/assets/personas/pipeline/build_frames.py --frames /path/to/source --out ds-bot/assets/personas/<id> --id <id>
python3 ds-bot/assets/personas/pipeline/validate_frames.py ds-bot/assets/personas/<id>
```

The contract is `open`, `closed`, `p0`, `p1`, `p2`, `p3`, `sig`. Height is 360 px; width follows the alpha bounding box. The builder writes `face-sheet.png`, `sprites.json` and `build-report.json`. Never hand-edit the WebP frames.

## Build UI avatars

```sh
python3 ds-bot/assets/personas/pipeline/build_ui_sizes.py --personas ds-bot/assets/personas
```

This writes `ui/open-<size>.webp` and `ui/closed-<size>.webp` at the sizes in `manifest.defaults.uiSizes`. UI assets are square and transparent, with the source centered; do not crop a pose to a square without padding.

## Build stickers

```sh
python3 ds-bot/assets/stickers/build_stickers.py
node scripts/assets/validate-stickers.mjs
```

The sticker builder reads the approved persona frames and the Anbot expression sources, produces 300×300 and 240×240 transparent PNGs with a Chinese speech-bubble caption, and writes `pack.json`, `sheet.png`, the root `manifest.json`, `preview.png` and `chat-preview.png`. Do not flatten a sticker onto a background or crop props at the safe area.

## Check the repository

Always run:

```sh
node scripts/assets/validate-personas.mjs
node scripts/assets/validate-stickers.mjs
git diff --check
```

For changes under `ds-bot/src/` also run the commands in `AGENTS.md`; for asset-only changes, the validators and the asset workflow are the focused gate.

## Deliver

Report the exact paths, pack counts, changed manifests and commits. If an asset could not be produced, say which source or runtime is missing; do not substitute a different character or claim a rendered preview that was not produced.
