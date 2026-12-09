"""Draws the Mosaic icon: four tiles of different sizes on a dark rounded square, in the app's own colors.

Writes assets/icon.svg (for the README), assets/icon.png (512 px) and assets/icon.ico (16 to 256 px).
Run from the project folder:  python scripts/make-icon.py   (needs Pillow)
"""
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / 'assets'
BG_TOP, BG_BOTTOM, BORDER = (0x1F, 0x23, 0x2D), (0x11, 0x13, 0x18), (0x2A, 0x2E, 0x39)
# Same colors as the UI: accent blue, "ok" green, "loading" amber, plus a violet.
TILES = [
    ('#5b8cff', (0, 0, 2, 2)),  # big, top left
    ('#3ccf7a', (2, 0, 3, 2)),  # tall, right
    ('#e8b84a', (0, 2, 2, 3)),  # wide, bottom
    ('#b18cff', (2, 2, 3, 3)),  # small, bottom right
]


def geometry(size, small):
    """Tile rectangles in pixels. Small icons get a bigger grid and gaps so the tiles stay apart."""
    inset = 0 if small else size * 0.04
    pad = size * (0.16 if small else 0.18)
    gap = size * (0.085 if small else 0.04)
    cell = (size - 2 * pad - 2 * gap) / 3
    edge = lambda i: pad + i * (cell + gap)
    rects = []
    for color, (x0, y0, x1, y1) in TILES:
        rects.append((color, (edge(x0), edge(y0), edge(x1) - gap, edge(y1) - gap)))
    return inset, rects, size * (0.035 if small else 0.055), size * (0.18 if small else 0.215)


def draw(size):
    small = size <= 32
    scale = 8 if size < 256 else 2  # supersample, then shrink for smooth edges
    big = size * scale
    inset, rects, tile_radius, bg_radius = geometry(big, small)

    gradient = Image.new('RGB', (1, big))
    for y in range(big):
        t = y / (big - 1)
        gradient.putpixel((0, y), tuple(round(a + (b - a) * t) for a, b in zip(BG_TOP, BG_BOTTOM)))
    gradient = gradient.resize((big, big))

    mask = Image.new('L', (big, big), 0)
    ImageDraw.Draw(mask).rounded_rectangle((inset, inset, big - inset - 1, big - inset - 1), bg_radius, fill=255)
    img = Image.new('RGBA', (big, big), (0, 0, 0, 0))
    img.paste(gradient, (0, 0), mask)

    d = ImageDraw.Draw(img)
    if not small:
        d.rounded_rectangle((inset, inset, big - inset - 1, big - inset - 1), bg_radius, outline=BORDER, width=max(1, big // 256))
    for color, rect in rects:
        d.rounded_rectangle(rect, tile_radius, fill=color)
    return img.resize((size, size), Image.LANCZOS)


def svg(size=1024):
    inset, rects, tile_radius, bg_radius = geometry(size, False)
    r = lambda v: f'{v:.1f}'.rstrip('0').rstrip('.')
    tiles = '\n'.join(
        f'  <rect x="{r(x0)}" y="{r(y0)}" width="{r(x1 - x0)}" height="{r(y1 - y0)}" rx="{r(tile_radius)}" fill="{c}"/>'
        for c, (x0, y0, x1, y1) in rects
    )
    hexc = lambda rgb: '#%02x%02x%02x' % rgb
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" width="{size}" height="{size}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="{hexc(BG_TOP)}"/>
      <stop offset="1" stop-color="{hexc(BG_BOTTOM)}"/>
    </linearGradient>
  </defs>
  <rect x="{r(inset)}" y="{r(inset)}" width="{r(size - 2 * inset)}" height="{r(size - 2 * inset)}" rx="{r(bg_radius)}" fill="url(#bg)" stroke="{hexc(BORDER)}" stroke-width="4"/>
{tiles}
</svg>
'''


def main():
    OUT.mkdir(exist_ok=True)
    (OUT / 'icon.svg').write_text(svg(), encoding='utf8')
    draw(512).save(OUT / 'icon.png')
    sizes = [256, 128, 64, 48, 32, 24, 16]
    images = [draw(s) for s in sizes]
    images[0].save(OUT / 'icon.ico', sizes=[(s, s) for s in sizes], append_images=images[1:])
    print('wrote', ', '.join(str(OUT / n) for n in ('icon.svg', 'icon.png', 'icon.ico')))


if __name__ == '__main__':
    main()
