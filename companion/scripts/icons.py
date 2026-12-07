"""The companion's icons, from the web application's rose.

    python3 scripts/icons.py

All are the application's own (public/icon_1024.png of the repository), in
the sizes the companion needs:

- build/icon.png — the window's, at 1024, the largest the application has.
  An installer makes every size from it: the macOS icon and the Windows one
  (build/electron-builder.yml).
- build/icons/<size>.png — the sizes a Linux desktop asks its icon theme for.
  An installer puts each where the desktop looks (hicolor).
- build/tray.png — the tray's, 64.

The PNGs are committed — nothing has to run this to build — so that where
they come from is written down once.
"""

from pathlib import Path

from PIL import Image

here = Path(__file__).resolve().parent
source = here.parent.parent / "public" / "icon_1024.png"
build = here.parent / "build"
icons = build / "icons"

# what the hicolor theme lists, down to a menu's small icon
SIZES = (16, 24, 32, 48, 64, 128, 256, 512)

build.mkdir(exist_ok=True)
icons.mkdir(exist_ok=True)
with Image.open(source) as rose:
    rose.resize((1024, 1024), Image.LANCZOS).save(build / "icon.png")
    for size in SIZES:
        rose.resize((size, size), Image.LANCZOS).save(icons / f"{size}.png")
    rose.resize((64, 64), Image.LANCZOS).save(build / "tray.png")
print(
    f"icon.png (1024), tray.png (64) and icons/{SIZES[0]}…{SIZES[-1]}.png "
    f"in {build}, from {source}"
)
