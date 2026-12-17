# /// script
# requires-python = "==3.14.*"
# dependencies = ["pillow==12.0.0"]
# ///

from pathlib import Path

from PIL import Image

public = Path(__file__).resolve().parents[1] / "public"
for name in ("kart", "pizzeria"):
    with Image.open(public / "demo" / f"{name}.webp") as image:
        for width in (800, 1280):
            resized = image.resize((width, round(image.height * width / image.width)), Image.Resampling.LANCZOS)
            resized.save(public / "demo" / f"{name}-{width}.webp", quality=85, method=6)

with Image.open(public / "flow.webp") as flow:
    flow.save(public / "flow.avif", quality=85, speed=4)
