# Persona frame pipeline

This is the production path for the seven-frame `live` persona contract. It turns seven transparent source frames into the files that `ds-bot/assets/personas/<id>/` expects.

## Input

One transparent PNG or WebP per frame, in a source directory:

```
c-open.png
c-closed.png
c-p0.png
c-p1.png
c-p2.png
c-p3.png
c-sig.png
```

`<frame>.png` is also accepted. The source frames must share the same composition and scale; the pipeline preserves each frame's width but normalizes the height to 360 px.

## Build

```sh
python3 -m pip install -r requirements.txt
python3 build_frames.py --frames /path/to/source --out /path/to/personas/gpt --id gpt
```

Or build several personas from a manifest:

```sh
python3 build_frames.py --manifest manifest.example.json
```

The output goes directly into a persona directory:

| File | Meaning |
|---|---|
| `<frame>.webp` | Alpha-cropped, height-normalized WebP, quality 90 / method 6 |
| `face-sheet.png` | One-row contact sheet for review |
| `sprites.json` | Frame width, height and filename |
| `build-report.json` | Source bounding box, alpha coverage, byte count and SHA-1 |

There is intentionally no `character.js`: this repository consumes the frame set through `manifest.json`, not through a global browser variable.

## UI sizes

After the seven frames exist, generate the square avatars used by the interface:

```sh
python3 build_ui_sizes.py --personas ds-bot/assets/personas
```

This writes `ui/open-<size>.webp` and `ui/closed-<size>.webp` for sizes 20, 22, 24, 28, 32, 36, 40, 48, 60, 64, 88 and 160. The source keeps its natural width; the UI asset is centered on a transparent square so the layout never depends on a pose's width.

## Validate

```sh
python3 validate_frames.py /path/to/personas/gpt
node scripts/assets/validate-personas.mjs
```

The Python check is local and frame-focused. The Node check is the repository gate and also validates `manifest.json`, DeepSeek's master and derived sizes.

## Rules

- The seven names are fixed: `open`, `closed`, `p0`, `p1`, `p2`, `p3`, `sig`.
- Do not square-pad or crop to a shared width. The alpha bounding box and 360 px height are the only normalization.
- Keep the source frames; the build output is disposable.
- If a source frame has no alpha channel, stop and fix the source; this pipeline does not invent transparency.
- The original v8.4 prompts and source PNGs are not in this directory yet. Add them only after checking for personal data.
