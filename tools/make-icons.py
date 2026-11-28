"""Draws the extension icons: a navy tile, two lines of text, one of them covered by an orange redaction bar. Run once; the PNGs are committed."""
from PIL import Image, ImageDraw
import os

NAVY, ORANGE, WHITE = (20, 33, 61), (252, 163, 17), (255, 255, 255)

def icon(size):
    s = size * 4  # draw large, then scale down for clean edges
    im = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.22), fill=NAVY)
    m = int(s * 0.2)
    h = int(s * 0.11)
    # first line: plain text
    y1 = int(s * 0.28)
    d.rounded_rectangle([m, y1, s - m, y1 + h], radius=h // 2, fill=WHITE)
    # second line: covered by the redaction bar
    y2 = int(s * 0.5)
    d.rounded_rectangle([m, y2, int(s * 0.62), y2 + h], radius=h // 2, fill=WHITE)
    d.rounded_rectangle([int(s * 0.3), y2 - int(h * 0.45), s - m, y2 + h + int(h * 0.45)], radius=int(h * 0.4), fill=ORANGE)
    # third line: shorter plain text
    y3 = int(s * 0.72)
    d.rounded_rectangle([m, y3, int(s * 0.55), y3 + h], radius=h // 2, fill=WHITE)
    return im.resize((size, size), Image.LANCZOS)

out = os.path.join(os.path.dirname(__file__), '..', 'src', 'extension', 'icons')
os.makedirs(out, exist_ok=True)
for n in (16, 32, 48, 128):
    icon(n).save(os.path.join(out, f'icon{n}.png'))
print('icons written')
