#!/usr/bin/env python3
"""
Draw the web, Android and iOS app icons and the launch screens.

    python3 -m pip install pillow      # once
    python3 scripts/generate-app-icons.py

The emblem is the letter न in white on NalamMesh navy. Its outline is read from
components/brand/Mark.tsx, so the site and the icons always show the same letter,
and every size the platforms ask for is drawn afresh and sharp. It writes:

  Web      public/icon-192.png, icon-512.png (the browser tab and "install app")
  Android  mipmap-*/ic_launcher.png, ic_launcher_round.png (Android 7.x),
           mipmap-*/ic_launcher_foreground.png (adaptive icon, Android 8+,
           also the themed monochrome layer on Android 13+),
           drawable*/splash.png (launch screen before Android 12)
  iOS      AppIcon-512@2x.png (1024 x 1024, opaque: the App Store refuses alpha),
           splash-2732x2732*.png (LaunchScreen.storyboard)

The adaptive icon background is the colour in
android/app/src/main/res/values/ic_launcher_background.xml.
"""

import re
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / 'android/app/src/main/res'
IOS = ROOT / 'ios/App/App/Assets.xcassets'

NAVY = (31, 58, 110)  # --c-brand in app/globals.css, #1F3A6E
WHITE = (255, 255, 255)
SUPERSAMPLE = 8

LETTER_WIDTH = 25  # of the 32 units of its grid


def strokes() -> list[list[tuple[float, float]]]:
    """The strokes that make the letter, each as the points of its edge, with
    curves cut into short straight steps. They overlap, and none has a hole."""
    source = (ROOT / 'components/brand/Mark.tsx').read_text(encoding='utf-8')
    path = re.search(r"const LETTER = '([^']+)'", source).group(1)
    shapes: list[list[tuple[float, float]]] = []
    x = y = 0.0
    for command, numbers in re.findall(r'([A-Za-z])([^A-Za-z]*)', path):
        values = [float(n) for n in re.findall(r'-?\d*\.?\d+', numbers)]
        if command == 'M':
            shapes.append([])
        if command == 'H':
            corners = [[(value, y)] for value in values]
        elif command == 'V':
            corners = [[(x, value)] for value in values]
        elif command in 'MLQC':
            size = {'M': 2, 'L': 2, 'Q': 4, 'C': 6}[command]
            corners = [list(zip(values[i:i + size:2], values[i + 1:i + size:2])) for i in range(0, len(values), size)]
        elif command == 'Z':
            corners = []
        else:
            raise SystemExit(f'The letter in Mark.tsx uses "{command}", which this script cannot draw.')
        for curve in corners:
            hull = [(x, y), *curve]
            steps = 1 if len(curve) == 1 else 24
            for step in range(1, steps + 1):
                at, reduced = step / steps, hull
                while len(reduced) > 1:
                    reduced = [((1 - at) * a + at * c, (1 - at) * b + at * d) for (a, b), (c, d) in zip(reduced, reduced[1:])]
                shapes[-1].append(reduced[0])
            x, y = curve[-1]
    return shapes


STROKES = strokes()


def stencil(size: int, width: float) -> Image.Image:
    """The letter as a mask. `width` is its share of the canvas."""
    supersample = SUPERSAMPLE if size <= 512 else 4 if size <= 1024 else 2
    big = size * supersample
    unit = width * big / LETTER_WIDTH

    def at(value: float) -> float:
        return big / 2 + (value - 16) * unit

    letter = Image.new('L', (big, big), 0)
    draw = ImageDraw.Draw(letter)
    for shape in STROKES:
        draw.polygon([(at(x), at(y)) for x, y in shape], fill=255)
    return letter.resize((size, size), Image.LANCZOS)


def mark(size: int, width: float) -> Image.Image:
    """The white letter alone, on a clear canvas."""
    img = Image.new('RGBA', (size, size), WHITE + (0,))
    img.putalpha(stencil(size, width))
    return img


def square(size: int, width: float) -> Image.Image:
    """The letter on a full navy square, for launchers that cut their own shape."""
    img = Image.new('RGB', (size, size), NAVY)
    img.paste(WHITE, mask=stencil(size, width))
    return img


def plate(size: int, corner: float, inset: float) -> Image.Image:
    """A navy rounded square (corner = 0.5 is a circle) with the letter inside."""
    big = size * SUPERSAMPLE
    img = Image.new('RGBA', (big, big), NAVY + (0,))
    pad = inset * big
    ImageDraw.Draw(img).rounded_rectangle([pad, pad, big - pad, big - pad], radius=corner * (big - 2 * pad), fill=NAVY + (255,))
    img = img.resize((size, size), Image.LANCZOS)
    img.alpha_composite(mark(size, 0.6 * (1 - 2 * inset)))
    return img


def launch(width: int, height: int, share: float) -> Image.Image:
    """Navy, with the letter spanning `share` of the shorter side."""
    side = min(width, height)
    img = Image.new('RGB', (width, height), NAVY)
    img.paste(WHITE, ((width - side) // 2, (height - side) // 2), stencil(side, share))
    return img


def save(img: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, optimize=True)
    print(f'  {path.relative_to(ROOT)}  {img.size[0]}x{img.size[1]}')


def main() -> None:
    print('Web')
    # One drawing serves as the plain icon and the maskable one: the letter stays
    # inside the central circle (80% across) that a mask always keeps.
    for size in (192, 512):
        save(square(size, 0.6), ROOT / f'public/icon-{size}.png')

    densities = {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}
    print('Android')
    for name, scale in densities.items():
        folder = RES / f'mipmap-{name}'
        save(plate(round(48 * scale), corner=0.18, inset=1 / 24), folder / 'ic_launcher.png')
        save(plate(round(48 * scale), corner=0.5, inset=1 / 24), folder / 'ic_launcher_round.png')
        # 108 dp canvas, of which a launcher shows the middle 72 and may cut to
        # a 66 dp circle: the letter is 42 dp across.
        save(mark(round(108 * scale), 42 / 108), folder / 'ic_launcher_foreground.png')
    for path in sorted(RES.glob('drawable*/splash.png')):
        with Image.open(path) as old:
            size = old.size
        save(launch(*size, share=0.26), path)

    print('iOS')
    save(square(1024, 0.6), IOS / 'AppIcon.appiconset/AppIcon-512@2x.png')
    for name in ('splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png'):
        save(launch(2732, 2732, share=0.13), IOS / 'Splash.imageset' / name)


if __name__ == '__main__':
    main()
