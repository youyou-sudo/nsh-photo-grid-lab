#!/usr/bin/env python3
"""Draws the app icons: a 3x3 mosaic on the app's paper, one tile in the accent blue.

    python tools/make-icon.py

- icon.png         1024x1024, opaque: macOS .icns, Windows icon, Linux <id>.png
- icon-android.png 1024x1024, transparent foreground for Android's adaptive icon, the mosaic
                   kept inside the 66% safe zone so launcher masks never clip it
"""

from pathlib import Path

from PIL import Image, ImageDraw

SIZE = 1024
PAPER = "#f8f7f4"
TILES = [
    "#b8c3cf", "#cfc1b1", "#b9cbb8",
    "#cfc1b1", "#1677ff", "#b8c3cf",
    "#b9cbb8", "#b8c3cf", "#cfc1b1",
]
ROOT = Path(__file__).resolve().parent.parent


def mosaic(background: str | None, extent: float) -> Image.Image:
    """`extent` is the share of the canvas the mosaic spans; None background stays transparent."""
    image = Image.new("RGBA", (SIZE, SIZE), background or (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    span = SIZE * extent
    margin = (SIZE - span) / 2
    gap = span * 0.035
    side = (span - gap * 2) / 3

    for index, color in enumerate(TILES):
        row, column = divmod(index, 3)
        x = margin + column * (side + gap)
        y = margin + row * (side + gap)
        draw.rounded_rectangle([x, y, x + side, y + side], radius=side * 0.22, fill=color)
    return image


def main() -> None:
    full = mosaic(PAPER, 0.71)
    full.convert("RGB").save(ROOT / "icon.png", optimize=True)

    # Adaptive icons are masked to a circle of 66%: 0.60 leaves a little breathing room.
    adaptive = mosaic(None, 0.60)
    adaptive.save(ROOT / "icon-android.png", optimize=True)

    for name in ("icon.png", "icon-android.png"):
        path = ROOT / name
        print(f"wrote {path.name} ({path.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
