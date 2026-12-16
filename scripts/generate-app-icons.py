#!/usr/bin/env python3
"""يولّد أيقونات Android وPWA من الصورة الرسمية دون تغيير التصميم أو الألوان.

المصدر: public/images/thimar-icon-source.png
- يزيل الخلفية البيضاء خارج المربع المستدير فقط (flood fill من الزوايا).
- لا يعيد رسم الشعار ولا يغيّر ألوانه.
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "public/images/thimar-icon-source.png"
ANDROID_RES = ROOT / "packaging/android/app/src/main/res"
PWA_ICONS = ROOT / "public/icons"
BACKGROUND = (11, 61, 46, 255)  # أخضر ثمار الداكن من الأيقونة الرسمية


def transparent_corners(image: Image.Image) -> Image.Image:
    """يجعل الأبيض المتصل بزوايا الصورة شفافًا فقط، ويحفظ أبيض صفحات المصحف."""
    rgba = image.convert("RGBA")
    width, height = rgba.size
    pixels = rgba.load()
    stack = [(0, 0), (width - 1, 0), (0, height - 1), (width - 1, height - 1)]
    seen = set()
    while stack:
        x, y = stack.pop()
        if (x, y) in seen or not (0 <= x < width and 0 <= y < height):
            continue
        seen.add((x, y))
        r, g, b, a = pixels[x, y]
        if a == 0 or (r >= 242 and g >= 242 and b >= 242):
            pixels[x, y] = (r, g, b, 0)
            stack.extend(((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)))
    return rgba


def resize(image: Image.Image, size: int) -> Image.Image:
    return image.resize((size, size), Image.Resampling.LANCZOS)


def opaque_on_background(image: Image.Image, size: int, scale: float = 1.0) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), BACKGROUND)
    inner = int(size * scale)
    art = resize(image, inner)
    offset = (size - inner) // 2
    canvas.alpha_composite(art, (offset, offset))
    return canvas


def main() -> None:
    source = transparent_corners(Image.open(SOURCE))

    # PWA: نفس المسارات المستخدمة في manifest.webmanifest وindex.html.
    PWA_ICONS.mkdir(parents=True, exist_ok=True)
    resize(source, 192).save(PWA_ICONS / "icon-192.png", optimize=True)
    resize(source, 512).save(PWA_ICONS / "icon-512.png", optimize=True)
    opaque_on_background(source, 512, 0.80).save(PWA_ICONS / "maskable-512.png", optimize=True)
    opaque_on_background(source, 180).save(PWA_ICONS / "apple-touch-icon.png", optimize=True)
    opaque_on_background(source, 512).save(PWA_ICONS / "play-store-512.png", optimize=True)

    # Android legacy launcher icons.
    legacy = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
    for density, size in legacy.items():
        folder = ANDROID_RES / f"mipmap-{density}"
        folder.mkdir(parents=True, exist_ok=True)
        resize(source, size).save(folder / "ic_launcher.png", optimize=True)

    # Adaptive icon: foreground 108dp per density, background لون ثمار الداكن.
    adaptive = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}
    for density, size in adaptive.items():
        folder = ANDROID_RES / f"mipmap-{density}"
        folder.mkdir(parents=True, exist_ok=True)
        resize(source, size).save(folder / "ic_launcher_foreground.png", optimize=True)

    adaptive_xml = ANDROID_RES / "mipmap-anydpi-v26/ic_launcher.xml"
    adaptive_xml.parent.mkdir(parents=True, exist_ok=True)
    adaptive_xml.write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
        '  <background android:drawable="@color/ic_launcher_background" />\n'
        '  <foreground android:drawable="@mipmap/ic_launcher_foreground" />\n'
        '</adaptive-icon>\n',
        encoding="utf-8",
    )

    colors = ANDROID_RES / "values/colors.xml"
    text = colors.read_text(encoding="utf-8")
    if "ic_launcher_background" not in text:
        text = text.replace(
            "</resources>",
            '  <color name="ic_launcher_background">#0B3D2E</color>\n</resources>',
        )
        colors.write_text(text, encoding="utf-8")

    print("Generated PWA icons and Android launcher/adaptive icons from the official source.")


if __name__ == "__main__":
    main()
