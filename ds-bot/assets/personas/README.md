# Anbot model personas

This directory is the source of truth for the seven model personas that Anbot can show in the interface. The six live personas are the approved v8.4 `Layered Papercraft Chibi` set; DeepSeek is the FatFish master asset that does not have a live frame set yet.

| Persona | Kind | Status | Folder |
|---|---|---|---|
| DeepSeek | static | master only | `deepseek/` |
| GPT | live | approved | `gpt/` |
| Qwen | live | approved | `qwen/` |
| Kimi | live | approved | `kimi/` |
| Claude | live | approved | `claude/` |
| Gemini | live | approved | `gemini/` |
| GLM | live | approved | `glm/` |

## Layout

```
personas/
  manifest.json          canonical ids, labels, motion, signature moves and file paths
  ui-sizes.png           UI size overview for review
  deepseek/
    master.png           1024×1024 RGBA master
    sizes/               512 / 256 / 160 / 64 / 32 WebP
  <persona>/
    open.webp            eyes open / resting
    closed.webp           blink frame
    p0.webp … p3.webp     four transition poses
    sig.webp              signature move
    face-sheet.png        one-row contact sheet for review
    sprites.json          frame dimensions, checked by the validator
    build-report.json     source crop, alpha coverage, bytes and SHA-1 from the build
    ui/                   square open/closed avatars at UI sizes 20–160 px
```

Every live frame is 360 px high. Width varies by pose; do not normalize it to a square. `manifest.json` is the only place that lists ids, labels, motion values and signature moves.

## Rules

- **Do not hand-edit frames.** The `.webp` files are build outputs. Rebuild them with the same crop, alpha threshold and WebP settings before replacing them; update `sprites.json` and `build-report.json` in the same change.
- **Keep the frame names.** A live set always has exactly `open`, `closed`, `p0`, `p1`, `p2`, `p3`, `sig`. Consumers rely on those names; the face track is `open → p0 → p1 → p2 → p3 → sig → p3 → p2 → p1 → p0 → open`.
- **One persona, one folder.** Use a lowercase, stable id. The id is the API key; the label can change, the id should not.
- **Original artwork only.** These are original Anbot drawings. Model names describe the intended persona; they are not vendor logos and do not imply endorsement.
- **Keep the master.** `deepseek/master.png` is the editable source for its fixed sizes. A future live DeepSeek set should add the seven frames rather than overwrite the master.
- **No prompts or source PNGs yet.** The v8.4 build report records source bounding boxes and hashes, but the original generation prompts and source PNGs are not in this directory. Add them under a `source/` folder only after checking that they contain no personal data.

## Add or update a persona

1. Put the seven frames, `face-sheet.png`, `sprites.json` and `build-report.json` in `personas/<id>/`.
2. Add the persona to `manifest.json` with `id`, `label`, `kind`, `status`, `accent`, `archetypeZh`, `move`, `motion`, `blend` and `frames`.
3. Run the validator from the repository root:

   ```sh
   node scripts/assets/validate-personas.mjs
   ```

4. Commit the frames and metadata together. CI runs the same validator when `ds-bot/assets/personas/**` or `scripts/assets/**` changes.

## Production

The frame builder and strict local checker live in [`pipeline/`](pipeline/README.md):

```sh
python3 -m pip install -r pipeline/requirements.txt
python3 pipeline/build_frames.py --frames /path/to/source --out gpt --id gpt
python3 pipeline/validate_frames.py gpt
```

The builder accepts `c-open.png` … `c-sig.png` (or the frame names without the `c-` prefix), crops the alpha bounding box, normalizes the height to 360 px, and writes the seven WebP frames, `face-sheet.png`, `sprites.json` and `build-report.json`. It deliberately does not write `character.js`.

Square UI avatars are generated separately from the same approved `open` and `closed` frames:

```sh
python3 pipeline/build_ui_sizes.py --personas ds-bot/assets/personas
```

That writes `ui/open-<size>.webp` and `ui/closed-<size>.webp` for sizes 20, 22, 24, 28, 32, 36, 40, 48, 60, 64, 88 and 160.

## Runtime status

The assets are in the repository now; the runtime still uses the existing `ds-bot/assets/marks` bitmap marks and the legacy vector characters. Wiring the live persona set into a new avatar component is a separate change, so this directory does not alter the current picker or `characters.js`.
