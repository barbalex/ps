"""The companion's icons, from the web application's rose.

    python3 scripts/icons.py

The window's icon and the tray's are the application's own
(public/icon_512.png of the repository), in the two sizes the companion
needs. The PNGs are committed — nothing has to run this to build — so that
where they come from is written down once.
"""

from pathlib import Path

from PIL import Image

here = Path(__file__).resolve().parent
source = here.parent.parent / "public" / "icon_512.png"
build = here.parent / "build"

build.mkdir(exist_ok=True)
with Image.open(source) as rose:
    rose.resize((256, 256), Image.LANCZOS).save(build / "icon.png")
    rose.resize((64, 64), Image.LANCZOS).save(build / "tray.png")
print(f"icon.png (256) and tray.png (64) in {build}, from {source}")
