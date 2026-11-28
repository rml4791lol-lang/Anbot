#!/usr/bin/env python3
"""Build the Anbot chat sticker packs from approved persona frames.

Usage:
    python3 build_stickers.py
"""
import json
import os
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent
PERSONAS = ROOT.parent / "personas"
SIZE = 512
PAD = 16
PERSONA_FRAMES = ("open", "closed", "p0", "p1", "p2", "p3", "sig")
ANBOT_STATES = ("open", "half", "closed", "left", "right", "up", "smile", "wink", "mouth", "surprise", "pout")
ANBOT_LABELS = {
    "open": "平静",
    "half": "半笑",
    "closed": "闭眼",
    "left": "看左",
    "right": "看右",
    "up": "抬头",
    "smile": "笑",
    "wink": "眨眼",
    "mouth": "张嘴",
    "surprise": "惊讶",
    "pout": "嘟嘴",
}
PERSONA_LABELS = {
    "open": "平静",
    "closed": "眨眼",
    "p0": "准备",
    "p1": "起势",
    "p2": "动作",
    "p3": "收势",
    "sig": "专属动作",
}


def load_personas():
    with open(PERSONAS / "manifest.json", encoding="utf-8") as handle:
        manifest = json.load(handle)
    return {persona["id"]: persona for persona in manifest["personas"] if persona["kind"] == "live"}


def render(source, target):
    image = Image.open(source).convert("RGBA")
    box = image.getchannel("A").point(lambda value: 255 if value > 8 else 0).getbbox()
    if not box:
        raise ValueError(f"{source}: transparent frame")
    image = image.crop(box)
    scale = (SIZE - PAD * 2) / max(image.width, image.height)
    width = max(1, round(image.width * scale))
    height = max(1, round(image.height * scale))
    image = image.resize((width, height), Image.LANCZOS)
    canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    canvas.alpha_composite(image, ((SIZE - width) // 2, (SIZE - height) // 2))
    canvas.save(target, "PNG", optimize=True)
    return canvas


def build_pack(pack_id, label, kind, source_dir, states, labels, move=""):
    out_dir = ROOT / pack_id
    out_dir.mkdir(parents=True, exist_ok=True)
    stickers = []
    sheet_frames = []
    for state in states:
        source = source_dir / f"{state}.webp"
        if not source.is_file():
            raise FileNotFoundError(source)
        canvas = render(source, out_dir / f"{state}.png")
        sticker_label = labels[state]
        stickers.append({"id": state, "file": f"{state}.png", "label": sticker_label, "frame": state})
        sheet_frames.append(canvas.resize((256, 256), Image.LANCZOS))

    sheet = Image.new("RGBA", (256 * len(sheet_frames) + 8 * (len(sheet_frames) - 1), 256), (0, 0, 0, 0))
    x = 0
    for frame in sheet_frames:
        sheet.alpha_composite(frame, (x, 0))
        x += 264
    sheet.save(out_dir / "sheet.png", "PNG", optimize=True)

    pack = {
        "schemaVersion": 1,
        "id": pack_id,
        "label": label,
        "kind": kind,
        "version": "8.4",
        "size": SIZE,
        "count": len(stickers),
        "move": move,
        "stickers": stickers,
    }
    with open(out_dir / "pack.json", "w", encoding="utf-8") as handle:
        json.dump(pack, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    return pack


def main():
    personas = load_personas()
    packs = []
    anbot_dir = ROOT / "anbot" / "source"
    packs.append(build_pack("anbot", "Anbot", "mascot", anbot_dir, ANBOT_STATES, ANBOT_LABELS))
    for persona_id in ("gpt", "qwen", "kimi", "claude", "gemini", "glm"):
        persona = personas[persona_id]
        packs.append(build_pack(
            persona_id,
            persona["label"],
            "persona",
            PERSONAS / persona_id,
            PERSONA_FRAMES,
            PERSONA_LABELS,
            persona.get("move", {}).get("name", ""),
        ))
    with open(ROOT / "manifest.json", "w", encoding="utf-8") as handle:
        json.dump({
            "schemaVersion": 1,
            "name": "Anbot Chat Stickers",
            "version": "8.4",
            "license": "Apache-2.0",
            "count": sum(pack["count"] for pack in packs),
            "packs": packs,
        }, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    print(f"[ok] {len(packs)} packs, {sum(pack['count'] for pack in packs)} stickers")


if __name__ == "__main__":
    main()
