#!/usr/bin/env python3
"""Build the Anbot v8.4 seven-frame persona set from transparent source frames.

Input is one transparent PNG or WebP per frame, named ``c-<frame>.png`` or
``<frame>.png``. The output is the contract consumed by the live avatar:
7 WebP frames, a contact sheet, sprites.json and build-report.json.

Usage:
    python3 build_frames.py --frames /path/to/source --out /path/to/persona --id gpt
    python3 build_frames.py --manifest manifest.json
"""
import argparse
import hashlib
import json
import os
import sys

from PIL import Image

STATES = ("open", "closed", "p0", "p1", "p2", "p3", "sig")


def crop_alpha(image):
    box = image.getchannel("A").point(lambda value: 255 if value > 8 else 0).getbbox()
    if not box:
        raise ValueError("frame is fully transparent")
    return image.crop(box), box


def build_one(frames_dir, out_dir, persona_id, height=360, quality=90, gap=8):
    os.makedirs(out_dir, exist_ok=True)
    sheet = []
    report = {"id": persona_id, "targetHeight": height, "frames": {}}

    for state in STATES:
        source = None
        for name in (f"c-{state}.png", f"{state}.png", f"c-{state}.webp", f"{state}.webp"):
            candidate = os.path.join(frames_dir, name)
            if os.path.exists(candidate):
                source = candidate
                break
        if not source:
            raise FileNotFoundError(f"missing frame {state}: expected c-{state}.png or {state}.png")

        image = Image.open(source).convert("RGBA")
        cut, box = crop_alpha(image)
        scale = height / cut.height
        size = (max(1, round(cut.width * scale)), height)
        sprite = cut.resize(size, Image.LANCZOS)

        target = os.path.join(out_dir, f"{state}.webp")
        sprite.save(target, "WEBP", quality=quality, method=6)
        alpha_histogram = sprite.getchannel("A").histogram()
        coverage = 1 - sum(alpha_histogram[:9]) / (size[0] * size[1])
        if coverage < 0.02:
            raise ValueError(f"{state}: alpha coverage {coverage:.3f} is below 0.02")
        report["frames"][state] = {
            "source": os.path.basename(source),
            "bbox": list(box),
            "w": size[0],
            "h": size[1],
            "coverage": round(coverage, 4),
            "bytes": os.path.getsize(target),
            "sha1": hashlib.sha1(open(target, "rb").read()).hexdigest()[:12],
        }
        sheet.append(sprite)

    total_width = sum(frame.width for frame in sheet) + gap * (len(sheet) - 1)
    strip = Image.new("RGBA", (total_width, height), (0, 0, 0, 0))
    x = 0
    for frame in sheet:
        strip.alpha_composite(frame, (x, 0))
        x += frame.width + gap
    strip.save(os.path.join(out_dir, "face-sheet.png"))

    sprites = {
        state: {"w": frame["w"], "h": frame["h"], "file": f"{state}.webp"}
        for state, frame in report["frames"].items()
    }
    with open(os.path.join(out_dir, "sprites.json"), "w", encoding="utf-8") as handle:
        json.dump(sprites, handle, ensure_ascii=False, indent=1)
    with open(os.path.join(out_dir, "build-report.json"), "w", encoding="utf-8") as handle:
        json.dump(report, handle, ensure_ascii=False, indent=1)
    print(f"[ok] {persona_id}: {len(STATES)} frames -> {out_dir}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", help="JSON file with a characters array")
    parser.add_argument("--frames", help="directory with c-<frame>.png files")
    parser.add_argument("--out", help="output persona directory")
    parser.add_argument("--id", default="persona", help="persona id for the build report")
    parser.add_argument("--height", type=int, default=360)
    parser.add_argument("--quality", type=int, default=90)
    parser.add_argument("--gap", type=int, default=8, help="gap between contact-sheet frames")
    args = parser.parse_args()

    if args.manifest:
        with open(args.manifest, encoding="utf-8") as handle:
            manifest = json.load(handle)
        height = manifest.get("height", args.height)
        quality = manifest.get("quality", args.quality)
        gap = manifest.get("gap", args.gap)
        for character in manifest["characters"]:
            build_one(character["frames"], character["out"], character["id"], height, quality, gap)
        return
    if args.frames and args.out:
        build_one(args.frames, args.out, args.id, args.height, args.quality, args.gap)
        return
    sys.exit("use --manifest or --frames/--out")


if __name__ == "__main__":
    main()
