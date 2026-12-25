"""Generate every Fufu icon from the project owner's supplied mascot illustration.

Master artwork: public/branding/fufu-mascot.jpg (1080x1080, EXIF-free).
Outputs: web/PWA icons, embedded SVG favicon, Windows ICO and Android launcher mipmaps.
Requires Pillow. Run from any directory: python scripts/make_icons.py
"""
from pathlib import Path
from PIL import Image, ImageDraw
import base64
import io

ROOT = Path(__file__).resolve().parent.parent
MASTER = ROOT / "public" / "branding" / "fufu-mascot.jpg"
OUT = ROOT / "public" / "icons"
OUT.mkdir(parents=True, exist_ok=True)


def square_master():
    im = Image.open(MASTER).convert("RGB")
    w, h = im.size
    side = min(w, h)
    left, top = (w - side) // 2, (h - side) // 2
    return im.crop((left, top, left + side, top + side))


def rounded_icon(size, radius_ratio=0.225):
    """High-resolution supersampled portrait with transparent rounded corners."""
    scale = 4
    S = size * scale
    rgb = square_master().resize((S, S), Image.LANCZOS).convert("RGBA")
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * radius_ratio), fill=255)
    rgb.putalpha(mask)
    return rgb.resize((size, size), Image.LANCZOS)


def maskable_icon(size):
    """Opaque full-bleed icon; the launcher applies its own mask."""
    return square_master().resize((size, size), Image.LANCZOS).convert("RGBA")


def write_embedded_svg():
    # Keep the artwork inside the SVG so favicon requests cannot break relative paths.
    buf = io.BytesIO()
    square_master().resize((384, 384), Image.LANCZOS).save(buf, "JPEG", quality=90, optimize=True)
    data = base64.b64encode(buf.getvalue()).decode("ascii")
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">\n'
        '  <defs><clipPath id="fufuPortrait"><rect width="64" height="64" rx="15"/></clipPath></defs>\n'
        '  <image width="64" height="64" preserveAspectRatio="xMidYMid slice" clip-path="url(#fufuPortrait)" '
        f'href="data:image/jpeg;base64,{data}"/>\n'
        '</svg>\n'
    )
    (OUT / "icon.svg").write_text(svg, encoding="utf-8")


if __name__ == "__main__":
    if not MASTER.exists():
        raise SystemExit(f"missing mascot master: {MASTER}")
    rounded_icon(192).save(OUT / "icon-192.png")
    rounded_icon(512).save(OUT / "icon-512.png")
    maskable_icon(512).save(OUT / "icon-maskable-512.png")
    rounded_icon(180).save(OUT / "apple-touch-icon.png")
    rounded_icon(64).save(OUT / "favicon-64.png")
    write_embedded_svg()

    # Multi-resolution Windows app / installer / shortcut icon.
    ico = rounded_icon(256)
    ico_path = ROOT / "desktop" / "assets" / "fufu.ico"
    if ico_path.parent.exists():
        ico.save(ico_path, format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])

    # Native Android launcher mipmaps derived from the same master.
    res = ROOT / "android" / "app" / "src" / "main" / "res"
    if res.parent.exists():
        drawable = res / "drawable"
        drawable.mkdir(parents=True, exist_ok=True)
        rounded_icon(384).save(drawable / "fufu_logo.png")
        for density, size in (("mdpi", 48), ("hdpi", 72), ("xhdpi", 96), ("xxhdpi", 144), ("xxxhdpi", 192)):
            folder = res / f"mipmap-{density}"
            folder.mkdir(parents=True, exist_ok=True)
            rounded_icon(size, radius_ratio=0.21).save(folder / "ic_launcher.png")
            rounded_icon(size, radius_ratio=0.5).save(folder / "ic_launcher_round.png")
    print("icons written to", OUT)
    print("Windows ICO updated:", ico_path.exists())
    print("Android launcher icons generated:", res.parent.exists())
