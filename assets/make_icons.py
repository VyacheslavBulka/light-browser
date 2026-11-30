"""Рисует логотип Light Browser во всех размерах из logo-source.png.

Нужен Pillow: `pip install pillow`
Запуск: python assets/make_icons.py

Источник: assets/logo-source.png (или PNG из Cursor assets).
Результат: light-browser.ico, logo.png, logo-512.png, assets/linux/*.png
"""

from __future__ import annotations

import struct
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent

SOURCE_CANDIDATES = [
    HERE / "logo-source.png",
    Path(r"C:\Users\MTX2024\.cursor\projects\d-Light-Browser\assets")
    / "_____________________________________-aa7b5c45-1b93-46e2-9f96-973c3e6a623e.png",
]


def load_source():
    from PIL import Image

    for path in SOURCE_CANDIDATES:
        if path.is_file():
            img = Image.open(path).convert("RGBA")
            # Квадратный холст с логотипом по центру.
            side = max(img.size)
            canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
            canvas.paste(img, ((side - img.width) // 2, (side - img.height) // 2), img)
            print(f"источник: {path}")
            return canvas
    raise SystemExit("не найден logo-source.png")


def resize(src, size: int):
    from PIL import Image

    return src.resize((size, size), Image.Resampling.LANCZOS)


def png_bytes(img) -> bytes:
    import io

    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def ico(images: list[tuple[int, bytes]]) -> bytes:
    head = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries, blobs = b"", b""
    for size, data in images:
        dim = 0 if size >= 256 else size
        entries += struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(data), offset)
        blobs += data
        offset += len(data)
    return head + entries + blobs


def main():
    src = load_source()
    cache: dict[int, bytes] = {}

    def get(size: int) -> bytes:
        if size not in cache:
            cache[size] = png_bytes(resize(src, size))
        return cache[size]

    ico_sizes = (16, 20, 24, 32, 40, 48, 64, 128, 256)
    (HERE / "light-browser.ico").write_bytes(ico([(s, get(s)) for s in ico_sizes]))

    linux = HERE / "linux"
    linux.mkdir(exist_ok=True)
    for size in (16, 24, 32, 48, 64, 128, 256, 512):
        (linux / f"light-browser-{size}.png").write_bytes(get(size))

    (HERE / "logo-512.png").write_bytes(get(512))
    # UI / about: компактный PNG для раздачи как logo.png
    (HERE / "logo.png").write_bytes(get(256))
    (HERE / "ui-logo.png").write_bytes(get(256))
    print("light-browser.ico, logo.png, logo-512.png и assets/linux/*.png готовы")


if __name__ == "__main__":
    main()
