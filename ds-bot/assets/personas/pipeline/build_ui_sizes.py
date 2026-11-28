#!/usr/bin/env python3
"""Generate square UI avatars from the approved live persona frames.

The source frames keep their natural width. UI slots are square, so this script
fits each frame inside a transparent square canvas and centers it. It writes
``ui/open-<size>.webp`` and ``ui/closed-<size>.webp`` for every live persona.

Usage:
    python3 build_ui_sizes.py --personas ../../.. --sizes 20,22,24,28,32,36,40,48,60,64,88,160
"""
import argparse
import json
import os

from PIL import Image

LIVE = ("gpt", "qwen", "kimi", "claude", "gemini", "glm")
FRAMES = ("open", "closed")
DEFAULT_SIZES = (20, 22, 24, 28, 32, 36, 40, 48, 60, 64, 88, 160)


def square_avatar(source, size):
    image = Image.open(source).convert("RGBA")
    image = image.crop(image.getchannel("A").point(lambda value: 255 if value > 8 else 0).getbbox())
    scale = size / max(image.width, image.height)
    width = max(1, round(image.width * scale))
    height = max(1, round(image.height * scale))
    image = image.resize((width, height), Image.LANCZOS)
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    canvas.alpha_composite(image, ((size - width) // 2, (size - height) // 2))
    return canvas


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--personas", default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    parser.add_argument("--sizes", default=",".join(str(size) for size in DEFAULT_SIZES))
    parser.add_argument("--quality", type=int, default=90)
    args = parser.parse_args()
    sizes = [int(size) for size in args.sizes.split(",") if size.strip()]
    count = 0
    for persona in LIVE:
        directory = os.path.join(args.personas, persona)
        ui_dir = os.path.join(directory, "ui")
        os.makedirs(ui_dir, exist_ok=True)
        for frame in FRAMES:
            source = os.path.join(directory, f"{frame}.webp")
            if not os.path.isfile(source):
                raise FileNotFoundError(f"missing {source}")
            for size in sizes:
                target = os.path.join(ui_dir, f"{frame}-{size}.webp")
                square_avatar(source, size).save(target, "WEBP", quality=args.quality, method=6)
                count += 1
        print(f"[ok] {persona}: {len(FRAMES) * len(sizes)} UI avatars")
    print(f"[ok] {count} files total")
    manifest = os.path.join(args.personas, "manifest.json")
    if os.path.isfile(manifest):
        with open(manifest, encoding="utf-8") as handle:
            data = json.load(handle)
        data.setdefault("defaults", {})["uiSizes"] = sizes
        with open(manifest, "w", encoding="utf-8") as handle:
            json.dump(data, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
        print(f"[ok] updated {manifest} defaults.uiSizes")


if __name__ == "__main__":
    main()
