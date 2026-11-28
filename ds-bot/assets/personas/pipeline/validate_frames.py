#!/usr/bin/env python3
"""Strictly validate one Anbot v8.4 seven-frame persona directory.

Usage:
    python3 validate_frames.py /path/to/persona
"""
import argparse
import json
import os
import sys

from PIL import Image

STATES = ("open", "closed", "p0", "p1", "p2", "p3", "sig")


def check(directory):
    errors = []
    warnings = []
    for name in ("sprites.json", "face-sheet.png", "build-report.json"):
        if not os.path.isfile(os.path.join(directory, name)):
            errors.append(f"missing {name}")
    sprites_path = os.path.join(directory, "sprites.json")
    if not os.path.isfile(sprites_path):
        return errors, warnings
    with open(sprites_path, encoding="utf-8") as handle:
        sprites = json.load(handle)
    expected = set(STATES)
    actual = set(sprites)
    if actual != expected:
        missing = sorted(expected - actual)
        extra = sorted(actual - expected)
        if missing:
            errors.append("missing states: " + ", ".join(missing))
        if extra:
            errors.append("unexpected states: " + ", ".join(extra))

    for state in STATES:
        meta = sprites.get(state)
        if not meta:
            continue
        file = os.path.join(directory, meta.get("file", f"{state}.webp"))
        if not os.path.isfile(file):
            errors.append(f"{state}: file does not exist")
            continue
        image = Image.open(file).convert("RGBA")
        if image.height != 360:
            errors.append(f"{state}: height {image.height} != 360")
        if meta.get("w") != image.width or meta.get("h") != image.height:
            errors.append(f"{state}: metadata size does not match the file")
        histogram = image.getchannel("A").histogram()
        coverage = 1 - sum(histogram[:9]) / (image.width * image.height)
        if coverage < 0.02:
            errors.append(f"{state}: alpha coverage {coverage:.3f} < 0.02")
        if image.getchannel("A").point(lambda value: 255 if value > 8 else 0).getbbox() is None:
            errors.append(f"{state}: frame is empty")

    report_path = os.path.join(directory, "build-report.json")
    if os.path.isfile(report_path):
        with open(report_path, encoding="utf-8") as handle:
            report = json.load(handle)
        if set(report.get("frames", {})) != expected:
            errors.append("build-report.json does not list all seven frames")
        for state in STATES:
            entry = report.get("frames", {}).get(state, {})
            if entry.get("h") != 360:
                errors.append(f"{state}: build-report height is not 360")
            if not entry.get("sha1"):
                errors.append(f"{state}: build-report has no sha1")
    return errors, warnings


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", nargs="?", default=".")
    args = parser.parse_args()
    errors, warnings = check(args.directory)
    print(f"[{'FAIL' if errors else 'OK'}] {os.path.basename(os.path.abspath(args.directory))}: {len(STATES)} frames")
    for error in errors:
        print("  x", error)
    for warning in warnings:
        print("  !", warning)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
