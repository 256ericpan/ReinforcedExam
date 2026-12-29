#!/usr/bin/env python3
"""Generate compact 1-bpp Chinese bitmap fonts for ReinforcedExam 强化考试智能体 (reTerminal Sticky).

Source font: Noto Sans SC (SIL Open Font License 1.1).  See
main/ui/fonts/OFL.txt for the license shipped with the generated bitmaps.

Output format (little endian) consumed by main/ui/cjk_font.cpp:

    offset  size  field
    0       4     magic  b"SFN1"
    4       2     glyph box width  (px; also the em size)
    6       2     glyph box height (px; ascender through descender + guard row)
    8       4     glyph count
    12      4     codepoint table offset (count * uint32, ascending)
    16      4     advance table offset   (count * uint8, pixels)
    20      4     bitmap table offset    (count * ceil(w*h/8) bytes)
    24      ...   tables

Bitmaps are row-major, MSB first, bit set = ink.  The charset is printable
ASCII plus the full GB2312 character set (6763 hanzi + symbols) and a few
common UI symbols.  Characters are rendered at their natural baseline inside
a size x size box; advances come from the source font so Latin text is
proportional.

Usage:
    python tools/gen_cjk_font.py [--font C:\\Windows\\Fonts\\NotoSansSC-VF.ttf]
                                 [--out main/ui]
"""

from __future__ import annotations

import argparse
import struct
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from fontTools.ttLib import TTFont

SIZES = (
    # (pixel size, variable weight name, output file)
    (16, "Medium", "cjk16.bin"),
    (24, "Bold", "cjk24.bin"),
)

EXTRA_CHARS = (
    "✓✔√→←↑↓↔⇒⇐▶◀●○■□◆◇★☆…—–―‐‑‒−·×÷℃°±≠≈≤≥∞①②③④⑤⑥⑦⑧⑨⑩"
    "「」『』【】《》〈〉、。，；：？！（）〔〕～￥€£¥©®™‰′″℃℉№§¶"
    "⚠☐☑✗✘➜⟶‣▪▸•‧∙…·"
)

THRESHOLD = 128


def build_charset(cmap: dict[int, str]) -> list[int]:
    chars: set[str] = {chr(cp) for cp in range(0x20, 0x7F)}
    for high in range(0xA1, 0xF8):
        for low in range(0xA1, 0xFF):
            try:
                chars.add(bytes((high, low)).decode("gb2312"))
            except UnicodeDecodeError:
                continue
    chars.update(EXTRA_CHARS)
    codepoints = sorted(ord(ch) for ch in chars if ord(ch) in cmap)
    return [cp for cp in codepoints if cp != 0x0A and cp != 0x0D]


def render_glyph(font: ImageFont.FreeTypeFont, ch: str, width: int, height: int) -> bytes:
    # Height includes the font's descent (plus one guard row) so Latin letters
    # like g/y/p and underscore are not clipped at the baseline.
    image = Image.new("L", (width, height), 0)
    draw = ImageDraw.Draw(image)
    draw.text((0, 0), ch, font=font, fill=255)
    pixels = image.load()
    out = bytearray((width * height + 7) // 8)
    for y in range(height):
        for x in range(width):
            if pixels[x, y] >= THRESHOLD:
                bit = y * width + x
                out[bit >> 3] |= 1 << (7 - (bit & 7))
    return bytes(out)


def build_font(font_path: Path, size: int, weight: str, codepoints: list[int]) -> bytes:
    font = ImageFont.truetype(str(font_path), size)
    try:
        font.set_variation_by_name(weight)
    except Exception as exc:  # pragma: no cover - source font dependency
        raise SystemExit(f"cannot select weight {weight!r}: {exc}")
    ascent, descent = font.getmetrics()
    height = ascent + descent + 1

    advances = bytearray()
    bitmaps = bytearray()
    kept: list[int] = []
    glyph_bytes = (size * height + 7) // 8
    for cp in codepoints:
        ch = chr(cp)
        bmp = render_glyph(font, ch, size, height)
        advance = int(round(font.getlength(ch)))
        if advance <= 0:
            advance = max(1, size // 2 if cp < 0x2E80 else size)
        advance = min(advance, 255)
        # A glyph with no ink is valid only for whitespace; drop other empties
        # (normally they are unmapped glyphs already filtered out by cmap).
        if not any(bmp) and not ch.isspace():
            continue
        kept.append(cp)
        advances.append(advance)
        bitmaps.extend(bmp)

    count = len(kept)
    header = struct.pack("<4sHHIIII", b"SFN1", size, height, count,
                         24, 24 + 4 * count, 24 + 4 * count + count)
    body = b"".join(struct.pack("<I", cp) for cp in kept)
    body += bytes(advances) + bytes(bitmaps)
    assert len(bitmaps) == count * glyph_bytes
    print(f"  {size}px {weight}: {count} glyphs, box {size}x{height}, "
          f"{len(header) + len(body)} bytes")
    return header + body


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--font", default=r"C:\Windows\Fonts\NotoSansSC-VF.ttf")
    parser.add_argument("--out", default=str(Path(__file__).resolve().parents[1] / "main" / "ui"))
    args = parser.parse_args()

    font_path = Path(args.font)
    if not font_path.exists():
        raise SystemExit(f"source font not found: {font_path}")
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    tt = TTFont(str(font_path), lazy=True)
    cmap = tt.getBestCmap()
    codepoints = build_charset(cmap)
    print(f"charset: {len(codepoints)} codepoints from {font_path.name}")
    for size, weight, filename in SIZES:
        data = build_font(font_path, size, weight, codepoints)
        path = out_dir / filename
        path.write_bytes(data)
        print(f"  wrote {path} ({len(data)} bytes)")


if __name__ == "__main__":
    main()
