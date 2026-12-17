#!/usr/bin/env python3
"""UsahaKu brand icon source generator (Sprint 12, jalur A).

Draws a simple, small-size-readable mark: emerald rounded square with a
white storefront glyph (scalloped awning + arched door). Outputs 1024px
RGBA sources into src-tauri/icons/:
  icon-source-1024.png       main icon (rounded square, transparent corners)
  icon-adaptive-fg-1024.png  Android adaptive foreground (glyph in safe zone)
  icon-adaptive-bg-1024.png  Android adaptive background (full-bleed emerald)
Then run: npx tauri icon src-tauri/icons/icon-manifest.json
"""
from pathlib import Path
from PIL import Image, ImageDraw

S = 4  # supersample factor
N = 1024
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src-tauri" / "icons"
EMERALD_TOP = (16, 185, 129)     # #10b981
EMERALD_BOTTOM = (4, 120, 87)    # #047857
WHITE = (255, 255, 255, 255)


def gradient(size):
    col = Image.new("RGBA", (1, size))
    px = col.load()
    for y in range(size):
        t = y / max(size - 1, 1)
        px[0, y] = tuple(round(EMERALD_TOP[i] +
                               (EMERALD_BOTTOM[i] - EMERALD_TOP[i]) * t)
                         for i in range(3)) + (255,)
    return col.resize((size, size))


def glyph(size, scale=1.0):
    """White storefront glyph centered on transparent canvas of `size` px.
    Door is punched out (transparent) so any background shows through."""
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    cx = size / 2
    w = size * 0.56 * scale
    x0, x1 = cx - w / 2, cx + w / 2
    top = size * 0.50 - w * 0.46
    awning_h = w * 0.30
    body_top = top + awning_h
    bottom = top + w * 0.92
    # awning: trapezoid widening downward
    inset = w * 0.07
    d.polygon([(x0 + inset, top), (x1 - inset, top),
               (x1, body_top), (x0, body_top)], fill=WHITE)
    # scalloped awning edge
    scallops = 5
    sw = w / scallops
    for i in range(scallops):
        sx0 = x0 + i * sw
        d.ellipse([sx0, body_top - sw / 2, sx0 + sw, body_top + sw / 2], fill=WHITE)
    # body
    bx0, bx1 = x0 + w * 0.08, x1 - w * 0.08
    d.rounded_rectangle([bx0, body_top, bx1, bottom], radius=w * 0.04, fill=WHITE)
    # punch arched door
    door_w, door_h = w * 0.26, (bottom - body_top) * 0.68
    dx0, dx1 = cx - door_w / 2, cx + door_w / 2
    dy0 = bottom - door_h
    mask = Image.new("L", (size, size), 0)
    md = ImageDraw.Draw(mask)
    md.pieslice([dx0, dy0, dx1, dy0 + door_w], 180, 360, fill=255)
    md.rectangle([dx0, dy0 + door_w / 2, dx1, bottom + 2], fill=255)
    # awning stripes + gap under scallops so it reads as a shop, not a house
    for i in range(1, scallops):
        sx = x0 + i * sw
        md.polygon([(sx - w * 0.016, top), (sx + w * 0.016, top),
                    (sx + w * 0.030, body_top), (sx - w * 0.030, body_top)], fill=255)
    md.rectangle([bx0, body_top + sw * 0.30, bx1, body_top + sw * 0.30 + w * 0.035],
                 fill=255)
    alpha = layer.getchannel("A")
    alpha.paste(0, (0, 0), mask)
    layer.putalpha(alpha)
    return layer


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    big = N * S
    # main icon: gradient rounded square + glyph
    base = gradient(big)
    mask = Image.new("L", (big, big), 0)
    md = ImageDraw.Draw(mask)
    inset = 28 * S
    md.rounded_rectangle([inset, inset, big - inset, big - inset],
                         radius=220 * S, fill=255)
    icon = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    icon.paste(base, (0, 0), mask)
    icon.alpha_composite(glyph(big))
    icon.resize((N, N), Image.LANCZOS).save(OUT / "icon-source-1024.png")
    # adaptive background: full-bleed gradient
    gradient(big).resize((N, N), Image.LANCZOS).save(OUT / "icon-adaptive-bg-1024.png")
    # adaptive foreground: glyph inside ~66% safe zone
    glyph(big, scale=0.78).resize((N, N), Image.LANCZOS).save(
        OUT / "icon-adaptive-fg-1024.png")
    print("wrote icon-source-1024.png, icon-adaptive-bg-1024.png, "
          "icon-adaptive-fg-1024.png")


if __name__ == "__main__":
    main()
