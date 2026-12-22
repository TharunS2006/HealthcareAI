#!/usr/bin/env python3
"""
Draw the Android and iOS app icons and launch screens.

    python3 -m pip install pillow      # once
    python3 scripts/generate-app-icons.py

The mark is the mesh cross of public/icon-512.png (white nodes and links on
NalamMesh green), drawn here from its geometry rather than scaled from that
file, so every size the two platforms ask for is sharp. It writes:

  Android  mipmap-*/ic_launcher.png, ic_launcher_round.png (Android 7.x),
           mipmap-*/ic_launcher_foreground.png (adaptive icon, Android 8+,
           also the themed monochrome layer on Android 13+),
           drawable*/splash.png (launch screen before Android 12)
  iOS      AppIcon-512@2x.png (1024 x 1024, opaque: the App Store refuses alpha),
           splash-2732x2732*.png (LaunchScreen.storyboard)

The adaptive icon background is the colour in
android/app/src/main/res/values/ic_launcher_background.xml.
"""

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / 'android/app/src/main/res'
IOS = ROOT / 'ios/App/App/Assets.xcassets'

GREEN = (6, 87, 68)  # the PWA icon's green, #065744
WHITE = (255, 255, 255)
SUPERSAMPLE = 4

# A plus sign on a 7 x 7 grid: the arms are the middle three rows and columns.
NODES = [(i, j) for i in range(7) for j in range(7) if 2 <= i <= 4 or 2 <= j <= 4]
CELLS = sorted({(i, j) for i in range(6) for j in range(6)
                if all(c in NODES for c in ((i, j), (i + 1, j), (i, j + 1), (i + 1, j + 1)))})


def mark(size: int, spacing: float, background=None) -> Image.Image:
    """The cross centred on a size x size canvas; spacing is the node pitch as a fraction of size."""
    big = size * SUPERSAMPLE
    img = Image.new('RGBA', (big, big), background + (255,) if background else (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    pitch = spacing * big
    radius = 0.165 * pitch
    width = max(1, round(0.06 * pitch))
    centre = big / 2

    def at(i, j):
        return centre + (i - 3) * pitch, centre + (j - 3) * pitch

    for i, j in CELLS:
        a, b, c, d = at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)
        for p, q in ((a, b), (c, d), (a, c), (b, d), (a, d), (b, c)):
            draw.line([p, q], fill=WHITE, width=width)
    for i, j in NODES:
        x, y = at(i, j)
        draw.ellipse([x - radius, y - radius, x + radius, y + radius], fill=WHITE)
    return img.resize((size, size), Image.LANCZOS)


def rounded(size: int, corner: float, inset: float) -> Image.Image:
    """A green rounded square (corner = 0.5 is a circle) with the mark inside."""
    big = size * SUPERSAMPLE
    plate = Image.new('RGBA', (big, big), (0, 0, 0, 0))
    pad = inset * big
    ImageDraw.Draw(plate).rounded_rectangle([pad, pad, big - pad, big - pad], radius=corner * (big - 2 * pad), fill=GREEN + (255,))
    plate = plate.resize((size, size), Image.LANCZOS)
    plate.alpha_composite(mark(size, 0.092 * (1 - 2 * inset)))
    return plate


def launch(width: int, height: int, share: float) -> Image.Image:
    """Green, with the mark spanning `share` of the shorter side."""
    side = min(width, height)
    img = Image.new('RGBA', (width, height), GREEN + (255,))
    m = mark(side, share / 6.3)
    img.alpha_composite(m, ((width - side) // 2, (height - side) // 2))
    return img.convert('RGB')


def save(img: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path)
    print(f'  {path.relative_to(ROOT)}  {img.size[0]}x{img.size[1]}')


def main() -> None:
    densities = {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}
    print('Android')
    for name, scale in densities.items():
        folder = RES / f'mipmap-{name}'
        save(rounded(round(48 * scale), corner=0.18, inset=1 / 24), folder / 'ic_launcher.png')
        save(rounded(round(48 * scale), corner=0.5, inset=1 / 24), folder / 'ic_launcher_round.png')
        # 108 dp canvas; the launcher may show only the central 66 dp circle, so
        # the cross (3.2 pitches to its furthest node) stays inside a 0.30 radius.
        save(mark(round(108 * scale), 0.085), folder / 'ic_launcher_foreground.png')
    for path in sorted(RES.glob('drawable*/splash.png')):
        with Image.open(path) as old:
            size = old.size
        save(launch(*size, share=0.32), path)

    print('iOS')
    save(mark(1024, 0.105, background=GREEN).convert('RGB'), IOS / 'AppIcon.appiconset/AppIcon-512@2x.png')
    for name in ('splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png'):
        save(launch(2732, 2732, share=0.16), IOS / 'Splash.imageset' / name)


if __name__ == '__main__':
    main()
