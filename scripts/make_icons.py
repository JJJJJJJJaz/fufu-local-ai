"""Generate the PWA / desktop icons for 芙芙 (uses Pillow, already available in the workspace runtime)."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
import math

OUT = Path(__file__).resolve().parent.parent / "public" / "icons"
OUT.mkdir(parents=True, exist_ok=True)


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def make_icon(size, maskable=False, rounded=True):
    scale = 4
    S = size * scale
    # Furina-inspired hydro palette: lake cyan to royal blue.
    top, bottom = (69, 190, 242), (25, 86, 184)
    bg = Image.new("RGBA", (S, S))
    px = bg.load()
    for y in range(S):
        for x in range(0, S, 1):
            t = (x / S * 0.42 + y / S * 0.58)
            px[x, y] = (*lerp(top, bottom, t), 255)
    # soft hydro glow behind the pearl orb
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    inset = 0 if maskable else int(S * 0.015)
    radius = int(S * 0.23) if not maskable else int(S * 0.22)
    gd.ellipse([inset, inset, S - inset, S - inset], fill=(255, 170, 105, 255))
    bg = Image.alpha_composite(bg, glow.filter(ImageFilter.GaussianBlur(0))) if False else bg
    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)

    def P(x, y):
        # artwork is authored on a 64 grid
        return (x / 64 * S, y / 64 * S)

    # subtle pearl orbital ring
    cx, cy = P(39, 22)
    ring_r = S * 0.245
    d.ellipse([cx - ring_r, cy - ring_r, cx + ring_r, cy + ring_r], outline=(227, 247, 255, 76), width=max(1, int(S * 0.006)))
    # pearl moon / water-light orb
    sun = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sun)
    r = S * 0.172
    sd.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(229, 248, 255, 255))
    layer = Image.alpha_composite(layer, sun)
    d = ImageDraw.Draw(layer)
    # back ridge deep royal blue for depth
    d.polygon([P(7, 51), P(25, 25), P(36, 41), P(43, 32), P(57, 51)], fill=(16, 42, 92, 255))
    # highlight facet
    d.polygon([P(7, 51), P(25, 25), P(31, 34), P(22, 39), P(18, 51)], fill=(43, 132, 205, 255))
    # front ridge midnight navy
    d.polygon([P(7, 51), P(22, 42), P(31, 46), P(40, 39), P(57, 51)], fill=(11, 30, 67, 255))
    img = Image.alpha_composite(bg, layer).convert("RGBA")
    if rounded and not maskable:
        mask = Image.new("L", (S, S), 0)
        md = ImageDraw.Draw(mask)
        md.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.225), fill=255)
        img.putalpha(mask)
    return img.resize((size, size), Image.LANCZOS)


if __name__ == "__main__":
    make_icon(192).save(OUT / "icon-192.png")
    make_icon(512).save(OUT / "icon-512.png")
    make_icon(512, maskable=True).save(OUT / "icon-maskable-512.png")
    make_icon(180).save(OUT / "apple-touch-icon.png")
    make_icon(64).save(OUT / "favicon-64.png")
    print("icons written to", OUT)
