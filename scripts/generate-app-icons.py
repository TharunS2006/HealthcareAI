#!/usr/bin/env python3
"""
Draw the web, Android and iOS app icons and the launch screens.

    python3 -m pip install pillow      # once
    python3 scripts/generate-app-icons.py

The shapes of the emblem are read from components/brand/Mark.tsx, so the site
and the icons always show the same picture, and every size the platforms ask for
is drawn afresh and sharp. An icon has no ring: the launcher cuts the shape, and
the field runs to its edges. It writes:

  Web      public/icon-192.png, icon-512.png (the browser tab and "install app")
  Android  mipmap-*/ic_launcher.png, ic_launcher_round.png (Android 7.x),
           mipmap-*/ic_launcher_foreground.png (adaptive icon, Android 8+),
           mipmap-*/ic_launcher_monochrome.png (themed icon, Android 13+),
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

# The colours of app/globals.css.
NAVY = (31, 58, 110)  # --c-bar
SAFFRON = (255, 153, 51)
GREEN = (19, 136, 8)  # --c-flag-green
WHITE = (255, 255, 255)

GRID = 96  # units across the ring
ROOF_WIDTH = 76.6  # units, eave to eave
MIDDLE = 43  # the height of the picture's centre: the ridge is at 8, the ground at 78

Points = list[tuple[float, float]]

SOURCE = (ROOT / 'components/brand/Mark.tsx').read_text(encoding='utf-8')


def path(name: str) -> list[Points]:
    """A path of Mark.tsx as lines of points, with curves cut into short steps."""
    found = re.search(rf"const {name} = '([^']+)'", SOURCE)
    if not found:
        raise SystemExit(f'components/brand/Mark.tsx has no {name}.')
    lines: list[Points] = []
    x = y = 0.0
    for command, numbers in re.findall(r'([A-Za-z])([^A-Za-z]*)', found.group(1)):
        values = [float(n) for n in re.findall(r'-?\d*\.?\d+', numbers)]
        if command == 'M':
            lines.append([])
        if command in 'ML':
            points = [(values[0], values[1])]
        elif command == 'H':
            points = [(values[0], y)]
        elif command == 'V':
            points = [(x, values[0])]
        elif command == 'C':
            (ax, ay), (bx, by), end = zip(values[0::2], values[1::2])
            points = []
            for step in range(1, 25):
                t = step / 24
                s = 1 - t
                points.append(tuple(s**3 * p + 3 * s * s * t * a + 3 * s * t * t * b + t**3 * e for p, a, b, e in ((x, ax, bx, end[0]), (y, ay, by, end[1]))))
        elif command == 'Z':
            points = [lines[-1][0]]
        else:
            raise SystemExit(f'{name} in Mark.tsx uses "{command}", which this script cannot draw.')
        lines[-1].extend(points)
        x, y = points[-1]
    return lines


def heads() -> list[tuple[float, ...]]:
    listed = re.search(r'const HEADS = \[(\[.+\])\];', SOURCE).group(1)
    return [tuple(float(n) for n in head.split(',')) for head in re.findall(r'\[([^\]]+)\]', listed)]


ROOF, EAVES, BODIES, LIMBS, FURROWS = (path(name) for name in ('ROOF', 'EAVES', 'BODIES', 'LIMBS', 'FURROWS'))
HEADS = heads()


class Sheet:
    """A canvas on the emblem's grid, drawn several times too large and shrunk at the end."""

    def __init__(self, size: int, unit: float, middle: float, ground=None):
        self.size = size
        self.scale = 8 if size <= 512 else 4
        self.big = size * self.scale
        self.unit = unit * self.scale
        self.middle = middle
        self.img = Image.new('RGBA', (self.big, self.big), (ground or NAVY) + (255 if ground else 0,))
        self.draw = ImageDraw.Draw(self.img)

    def at(self, x: float, y: float) -> tuple[float, float]:
        return self.big / 2 + (x - GRID / 2) * self.unit, self.big / 2 + (y - self.middle) * self.unit

    def dot(self, x: float, y: float, radius: float, colour) -> None:
        cx, cy = self.at(x, y)
        r = radius * self.unit
        self.draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=colour)

    def stroke(self, lines: list[Points], width: float, colour) -> None:
        """Lines with round ends and round corners."""
        for line in lines:
            self.draw.line([self.at(*p) for p in line], fill=colour, width=round(width * self.unit))
            for p in line:
                self.dot(*p, width / 2, colour)

    def scene(self, roof=SAFFRON) -> None:
        """The roof and the people under it."""
        self.stroke(ROOF, 3.8, roof)
        self.stroke(EAVES, 1.7, roof)
        self.stroke(LIMBS, 2.6, WHITE)
        for body in BODIES:
            self.draw.polygon([self.at(*p) for p in body], fill=WHITE)
        self.stroke(BODIES, 1, WHITE)
        for head in HEADS:
            self.dot(*head, WHITE)

    def field(self) -> None:
        """The ground they stand on, and the field from there to the edge of the canvas."""
        top, bottom = self.at(0, 75)[1], self.at(0, 77.8)[1]
        self.draw.rectangle([0, top, self.big, self.big], fill=GREEN)
        # In the ring the furrows end at its edge. Here they run on, off the canvas.
        self.stroke([[(x, y), (x + 9 * (a - x), y + 9 * (b - y))] for (x, y), (a, b) in FURROWS], 1.1, WHITE)
        self.draw.rectangle([0, top, self.big, bottom], fill=WHITE)

    def done(self) -> Image.Image:
        return self.img.resize((self.size, self.size), Image.LANCZOS)


def square(size: int, width: float) -> Image.Image:
    """The picture on a full square, for launchers that cut their own shape.
    `width` is the roof's share of the square."""
    sheet = Sheet(size, width * size / ROOF_WIDTH, MIDDLE, ground=NAVY)
    sheet.field()
    sheet.scene()
    return sheet.done().convert('RGB')


def plate(size: int, corner: float, inset: float) -> Image.Image:
    """The square with rounded corners (corner = 0.5 is a circle) and a clear edge."""
    big = size * 8
    pad = inset * big
    shape = Image.new('L', (big, big), 0)
    ImageDraw.Draw(shape).rounded_rectangle([pad, pad, big - pad, big - pad], radius=corner * (big - 2 * pad), fill=255)
    img = square(size, 0.7 * (1 - 2 * inset)).convert('RGBA')
    img.putalpha(shape.resize((size, size), Image.LANCZOS))
    return img


def layer(size: int, width: float, *, plain: bool) -> Image.Image:
    """The picture on a clear canvas: a layer of Android's adaptive icon. `plain`
    is the one that Android tints, white and without the field."""
    sheet = Sheet(size, width * size / ROOF_WIDTH, MIDDLE)
    if plain:
        sheet.stroke([[(22, 76.4), (74, 76.4)]], 2.8, WHITE)
        sheet.scene(roof=WHITE)
    else:
        sheet.field()
        sheet.scene()
    return sheet.done()


def seal(size: int) -> Image.Image:
    """The emblem in its ring on navy, as the lock screen shows it."""
    sheet = Sheet(size, size / GRID, GRID / 2, ground=NAVY)
    sheet.draw.pieslice([*sheet.at(5.2, 5.2), *sheet.at(90.8, 90.8)], 40.2, 139.8, fill=GREEN)
    sheet.draw.rectangle([*sheet.at(5.2, 40), *sheet.at(90.8, 75.6)], fill=NAVY)
    sheet.draw.line([sheet.at(14.6, 76.4), sheet.at(81.4, 76.4)], fill=WHITE, width=round(2.8 * sheet.unit))
    sheet.stroke(FURROWS, 1.1, WHITE)
    sheet.scene()
    sheet.draw.ellipse([*sheet.at(0.2, 0.2), *sheet.at(95.8, 95.8)], outline=WHITE, width=round(2 * sheet.unit))
    return sheet.done().convert('RGB')


def launch(width: int, height: int, share: float) -> Image.Image:
    """Navy, with the emblem across `share` of the shorter side."""
    img = Image.new('RGB', (width, height), NAVY)
    size = round(min(width, height) * share)
    img.paste(seal(size), ((width - size) // 2, (height - size) // 2))
    return img


def save(img: Image.Image, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    img.save(target, optimize=True)
    print(f'  {target.relative_to(ROOT)}  {img.size[0]}x{img.size[1]}')


def main() -> None:
    print('Web')
    # One drawing serves as the plain icon and the maskable one: the people and
    # the roof stay inside the central circle (80% across) that a mask always keeps.
    for size in (192, 512):
        save(square(size, 0.68), ROOT / f'public/icon-{size}.png')

    densities = {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}
    print('Android')
    for name, scale in densities.items():
        folder = RES / f'mipmap-{name}'
        save(plate(round(48 * scale), corner=0.18, inset=1 / 24), folder / 'ic_launcher.png')
        save(plate(round(48 * scale), corner=0.5, inset=1 / 24), folder / 'ic_launcher_round.png')
        # 108 dp canvas, of which a launcher shows the middle 72 and may cut to
        # a 66 dp circle: the roof is 52 dp across.
        save(layer(round(108 * scale), 52 / 108, plain=False), folder / 'ic_launcher_foreground.png')
        save(layer(round(108 * scale), 48 / 108, plain=True), folder / 'ic_launcher_monochrome.png')
    for splash in sorted(RES.glob('drawable*/splash.png')):
        with Image.open(splash) as old:
            size = old.size
        save(launch(*size, share=0.4), splash)

    print('iOS')
    save(square(1024, 0.7), IOS / 'AppIcon.appiconset/AppIcon-512@2x.png')
    for name in ('splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png'):
        save(launch(2732, 2732, share=0.18), IOS / 'Splash.imageset' / name)


if __name__ == '__main__':
    main()
