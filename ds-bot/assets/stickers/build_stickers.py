#!/usr/bin/env python3
"""Build Anbot chat sticker packs (QQ / WeChat style).

Each sticker is a transparent 300x300 canvas with the approved character,
a speech-bubble caption and a thin accent outline. A 240x240 export is
generated from the same source.
"""
import json
import shutil
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent
PERSONAS = ROOT.parent / "personas"
CANVAS = 300
EXPORTS = (300, 240)
FONT_PATH = "/System/Library/Fonts/Hiragino Sans GB.ttc"
FONT_BOLD_INDEX = 1
CREAM = (255, 250, 240, 255)
INK = (30, 36, 45, 255)
SHADOW = (20, 26, 36, 55)
PACKS = {
    "anbot": {
        "label": "Anbot · 日常",
        "kind": "mascot",
        "accent": "#2E8C8A",
        "source": "anbot/source",
        "frames": [
            ("open", "在的"),
            ("half", "收到"),
            ("closed", "睡了"),
            ("left", "看这边"),
            ("right", "看那边"),
            ("up", "想想"),
            ("smile", "好耶"),
            ("wink", "懂的"),
            ("mouth", "啊？"),
            ("surprise", "真的假的"),
            ("pout", "不理你"),
        ],
    },
    "gpt": {
        "label": "GPT · 白龙",
        "kind": "persona",
        "accent": "#D9C6A3",
        "frames": [
            ("open", "在"),
            ("closed", "稍等"),
            ("p0", "准备"),
            ("p1", "起飞"),
            ("p2", "展翼"),
            ("p3", "收住"),
            ("sig", "交给我"),
        ],
    },
    "qwen": {
        "label": "Qwen · 蓝扇",
        "kind": "persona",
        "accent": "#7B8FE8",
        "frames": [
            ("open", "在的"),
            ("closed", "嗯哼"),
            ("p0", "开扇"),
            ("p1", "轻摇"),
            ("p2", "掩扇"),
            ("p3", "收扇"),
            ("sig", "笑一个"),
        ],
    },
    "kimi": {
        "label": "Kimi · 月牙",
        "kind": "persona",
        "accent": "#B6A4E8",
        "frames": [
            ("open", "在"),
            ("closed", "眯了"),
            ("p0", "看月"),
            ("p1", "月光"),
            ("p2", "眨眼"),
            ("p3", "收"),
            ("sig", "月亮下班"),
        ],
    },
    "claude": {
        "label": "Claude · 橙书",
        "kind": "persona",
        "accent": "#DE8452",
        "frames": [
            ("open", "在的"),
            ("closed", "稍等"),
            ("p0", "翻书"),
            ("p1", "找找"),
            ("p2", "抬头"),
            ("p3", "合上"),
            ("sig", "书里说"),
        ],
    },
    "gemini": {
        "label": "Gemini · 紫猫",
        "kind": "persona",
        "accent": "#C07CE8",
        "frames": [
            ("open", "在"),
            ("closed", "困了"),
            ("p0", "探路"),
            ("p1", "猫步"),
            ("p2", "扑"),
            ("p3", "收爪"),
            ("sig", "喵"),
        ],
    },
    "glm": {
        "label": "GLM · 黑猫",
        "kind": "persona",
        "accent": "#7FCCAE",
        "frames": [
            ("open", "在"),
            ("closed", "稍候"),
            ("p0", "提裙"),
            ("p1", "行礼"),
            ("p2", "转身"),
            ("p3", "落座"),
            ("sig", "贵安"),
        ],
    },
}


def hex_rgba(value):
    value = value.lstrip("#")
    return tuple(int(value[i:i + 2], 16) for i in (0, 2, 4)) + (255,)


def font(size):
    try:
        return ImageFont.truetype(FONT_PATH, size, index=FONT_BOLD_INDEX)
    except OSError:
        return ImageFont.truetype(FONT_PATH, size)


def caption_size(caption):
    if len(caption) <= 2:
        return 46
    if len(caption) == 3:
        return 42
    if len(caption) == 4:
        return 36
    return 30


def render(source, target, state, caption, accent):
    image = Image.open(source).convert("RGBA")
    box = image.getchannel("A").point(lambda alpha: 255 if alpha > 8 else 0).getbbox()
    if not box:
        raise ValueError(f"{source}: transparent frame")
    character = image.crop(box)
    scale = min(250 / character.width, 205 / character.height)
    character = character.resize((max(1, round(character.width * scale)), max(1, round(character.height * scale))), Image.LANCZOS)

    canvas = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    layer = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    x = (CANVAS - character.width) // 2
    y = 10 + (205 - character.height) // 2
    layer.alpha_composite(character, (x, y))

    shadow = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    shadow.paste(SHADOW, (0, 0, CANVAS, CANVAS), layer.getchannel("A"))
    shadow = shadow.filter(ImageFilter.GaussianBlur(7))
    canvas.alpha_composite(shadow, (0, 5))
    canvas.alpha_composite(layer)

    text_font = font(caption_size(caption))
    text_box = ImageDraw.Draw(canvas).textbbox((0, 0), caption, font=text_font)
    text_width = text_box[2] - text_box[0]
    bubble_w = min(278, max(118, text_width + 44))
    bubble_h = 54
    bubble_y = 232
    bubble_x = (CANVAS - bubble_w) // 2
    center_x = CANVAS // 2

    bubble = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    draw = ImageDraw.Draw(bubble)
    tail = [(center_x - 13, bubble_y + bubble_h - 2), (center_x + 13, bubble_y + bubble_h - 2), (center_x - 2, bubble_y + bubble_h + 10)]
    draw.polygon(tail, fill=CREAM, outline=accent, width=2)
    draw.rounded_rectangle((bubble_x, bubble_y, bubble_x + bubble_w, bubble_y + bubble_h), radius=18, fill=CREAM, outline=accent, width=2)
    draw.text((center_x, bubble_y + bubble_h // 2), caption, font=text_font, fill=INK, anchor="mm")

    bubble_shadow = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    bubble_shadow.paste((20, 26, 36, 35), (0, 0, CANVAS, CANVAS), bubble.getchannel("A"))
    bubble_shadow = bubble_shadow.filter(ImageFilter.GaussianBlur(5))
    canvas.alpha_composite(bubble_shadow, (0, 4))
    canvas.alpha_composite(bubble)

    for size in EXPORTS:
        out = canvas if size == CANVAS else canvas.resize((size, size), Image.LANCZOS)
        out.save(target / str(size) / f"{state}.png", "PNG", optimize=True)
    return canvas


def clean_pack(pack_dir):
    pack_dir.mkdir(parents=True, exist_ok=True)
    for pattern in ("*.png", "pack.json"):
        for path in pack_dir.glob(pattern):
            path.unlink()
    for size in EXPORTS:
        folder = pack_dir / str(size)
        if folder.exists():
            shutil.rmtree(folder)
        folder.mkdir()
    return pack_dir


def build_pack(pack_id, config):
    pack_dir = clean_pack(ROOT / pack_id)
    accent = hex_rgba(config["accent"])
    stickers = []
    sheet_frames = []
    for state, caption in config["frames"]:
        source = ROOT / config.get("source", f"../personas/{pack_id}") / f"{state}.webp"
        if not source.is_file():
            raise FileNotFoundError(source)
        rendered = render(source, pack_dir, state, caption, accent)
        stickers.append({
            "id": state,
            "caption": caption,
            "frame": state,
            "files": {str(size): f"{size}/{state}.png" for size in EXPORTS},
        })
        sheet_frames.append(rendered.resize((180, 180), Image.LANCZOS))

    sheet = Image.new("RGBA", (180 * len(sheet_frames) + 10 * (len(sheet_frames) - 1), 180), (0, 0, 0, 0))
    x = 0
    for frame in sheet_frames:
        sheet.alpha_composite(frame, (x, 0))
        x += 190
    sheet.save(pack_dir / "sheet.png", "PNG", optimize=True)

    pack = {
        "schemaVersion": 1,
        "id": pack_id,
        "label": config["label"],
        "kind": config["kind"],
        "format": "chat-sticker",
        "sizes": list(EXPORTS),
        "accent": config["accent"],
        "count": len(stickers),
        "stickers": stickers,
    }
    with open(pack_dir / "pack.json", "w", encoding="utf-8") as handle:
        json.dump(pack, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    return pack


def load_personas():
    with open(PERSONAS / "manifest.json", encoding="utf-8") as handle:
        manifest = json.load(handle)
    return {persona["id"]: persona for persona in manifest["personas"] if persona["kind"] == "live"}


def build_preview(packs):
    """Review sheet: one row per pack, every sticker at 180 px."""
    cell = 200
    left = 130
    top = 44
    W = left + cell * 11
    H = top + cell * len(packs) + 18
    image = Image.new("RGBA", (W, H), (247, 243, 236, 255))
    draw = ImageDraw.Draw(image)
    label_font = font(15)
    for row, pack in enumerate(packs):
        y = top + row * cell
        draw.text((14, y + 88), pack["label"], fill=(31, 30, 27, 255), font=label_font)
        draw.line((0, y + cell - 4, W, y + cell - 4), fill=(226, 220, 209, 255))
        for column, sticker in enumerate(pack["stickers"]):
            thumb = Image.open(ROOT / pack["id"] / sticker["files"]["240"]).convert("RGBA").resize((180, 180), Image.LANCZOS)
            image.alpha_composite(thumb, (left + column * cell + 10, y + 10))
    image.save(ROOT / "preview.png", "PNG", optimize=True)


def build_chat_preview(packs):
    """A WeChat-like thread using eight stickers from the set."""
    panel = Image.new("RGBA", (1120, 1780), (237, 237, 237, 255))
    draw = ImageDraw.Draw(panel)
    draw.rectangle((0, 0, 1120, 96), fill=(247, 247, 247, 255))
    draw.line((0, 96, 1120, 96), fill=(215, 215, 215, 255))
    draw.text((42, 32), "Anbot 表情包 · 聊天试用", font=font(22), fill=(30, 36, 45, 255))
    picks = [
        ("anbot", "open"), ("anbot", "smile"), ("gpt", "sig"), ("qwen", "sig"),
        ("kimi", "sig"), ("claude", "sig"), ("gemini", "sig"), ("glm", "sig"),
    ]
    by_id = {pack["id"]: pack for pack in packs}
    y = 128
    for index, (pack_id, state) in enumerate(picks):
        pack = by_id[pack_id]
        sticker = next(item for item in pack["stickers"] if item["id"] == state)
        thumb = Image.open(ROOT / pack_id / sticker["files"]["300"]).convert("RGBA").resize((176, 176), Image.LANCZOS)
        right = index % 3 == 2
        if right:
            x = 800
            draw.text((x + 6, y - 26), pack["label"], font=font(14), fill=(110, 110, 110, 255))
        else:
            x = 160
            draw.ellipse((50, y + 20, 124, y + 94), fill=hex_rgba(pack["accent"]))
            draw.text((70, y + 44), pack["label"].split(" ")[0][:1], font=font(22), fill=(255, 250, 240, 255))
            draw.text((x + 6, y - 26), pack["label"], font=font(14), fill=(110, 110, 110, 255))
        panel.alpha_composite(thumb, (x, y))
        y += 204
    panel.save(ROOT / "chat-preview.png", "PNG", optimize=True)

def main():
    old_overview = ROOT / "overview.png"
    if old_overview.exists():
        old_overview.unlink()
    personas = load_personas()
    packs = []
    for pack_id, config in PACKS.items():
        if pack_id != "anbot":
            persona = personas.get(pack_id)
            if persona is None:
                raise KeyError(f"missing persona {pack_id}")
            config["accent"] = persona.get("accent", config["accent"])
        packs.append(build_pack(pack_id, config))

    with open(ROOT / "manifest.json", "w", encoding="utf-8") as handle:
        json.dump({
            "schemaVersion": 1,
            "name": "Anbot chat stickers",
            "format": "chat-sticker",
            "sizes": list(EXPORTS),
            "license": "Apache-2.0",
            "count": sum(pack["count"] for pack in packs),
            "packs": packs,
        }, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    build_preview(packs)
    build_chat_preview(packs)
    print(f"[ok] {len(packs)} packs, {sum(pack['count'] for pack in packs)} stickers, {EXPORTS} px")


if __name__ == "__main__":
    main()
