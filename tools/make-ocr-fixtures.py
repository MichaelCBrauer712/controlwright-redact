"""Makes the small scanned documents the OCR tests use. Every name and number in them is invented.
Run from the repository root:  python3 tools/make-ocr-fixtures.py
Needs Pillow and reportlab. The outputs are committed, so the tests do not need either."""
import io, os, random, zlib
from PIL import Image, ImageDraw, ImageFont
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

OUT = os.path.join(os.path.dirname(__file__), "..", "tests", "fixtures", "ocr")
os.makedirs(OUT, exist_ok=True)
FONT = "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"
LINES = [
    "Account statement for Robert J. Hendricks",
    "SSN 412-67-9034   Account number: 9988-7766-12",
    "Call his CPA Tom Nguyen at 239-555-0148 about the IRA.",
    "Email carol@example.com. DOB 4/12/1955.",
    "Policy number: HO3-4481920-01. Total value $18,250.50",
]

def page(lines, w=1500, h=560, size=34, seed=1, noisy=True):
    img = Image.new("L", (w, h), 255)
    d = ImageDraw.Draw(img)
    font = ImageFont.truetype(FONT, size)
    y = 50
    for l in lines:
        d.text((70, y), l, font=font, fill=0)
        y += 90
    if noisy:
        random.seed(seed)
        px = img.load()
        for _ in range(4000):
            px[random.randrange(w), random.randrange(h)] = random.randrange(150, 255)
        img = img.rotate(0.5, fillcolor=255)
    return img

scan = page(LINES)
scan.save(os.path.join(OUT, "scan.png"), optimize=True)
scan.convert("RGB").save(os.path.join(OUT, "scan.jpg"), quality=75)

# Two page scan: a lossless gray picture, then a JPEG
jpg = io.BytesIO(); scan.convert("RGB").save(jpg, "JPEG", quality=75); jpg.seek(0)
c = canvas.Canvas(os.path.join(OUT, "scan.pdf"), pagesize=letter)
c.drawImage(os.path.join(OUT, "scan.png"), 20, 300, width=570, height=213)
c.showPage()
from reportlab.lib.utils import ImageReader
c.drawImage(ImageReader(jpg), 20, 300, width=570, height=213)
c.showPage(); c.save()

# One bit scan: Pillow writes mode "1" images as CCITT Group 4, the format fax style scanners use
bw = page(LINES, noisy=False).point(lambda v: 255 if v > 140 else 0).convert("1")
bw.save(os.path.join(OUT, "scan-1bit.pdf"), "PDF", resolution=200.0)

# A text page followed by a scanned page, to check that only the scan is read as a picture
c = canvas.Canvas(os.path.join(OUT, "mixed.pdf"), pagesize=letter)
c.drawString(72, 720, "Cover note: the signed statement follows. Typed text, so no scan is needed here.")
c.showPage()
c.drawImage(os.path.join(OUT, "scan.png"), 20, 300, width=570, height=213)
c.showPage(); c.save()

# A stencil mask scan, the way many office scanners store black and white pages: bit 0 paints
mask = page(LINES, noisy=False).point(lambda v: 255 if v > 140 else 0).convert("1")
w, h = mask.size
raw = mask.tobytes()  # 1 bit per pixel, rows padded to bytes, 0 is black
data = zlib.compress(raw)
objs = []
def add(b): objs.append(b); return len(objs)
add(b"<< /Type /Catalog /Pages 2 0 R >>")
add(b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>")
add(b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /XObject << /Im0 5 0 R >> >> >>")
content = b"q 570 0 0 213 20 300 cm /Im0 Do Q"
add(b"<< /Length %d >>\nstream\n" % len(content) + content + b"\nendstream")
add(b"<< /Type /XObject /Subtype /Image /Width %d /Height %d /ImageMask true /BitsPerComponent 1 /Filter /FlateDecode /Length %d >>\nstream\n" % (w, h, len(data)) + data + b"\nendstream")
pdf = b"%PDF-1.4\n"
offs = []
for i, o in enumerate(objs, 1):
    offs.append(len(pdf)); pdf += b"%d 0 obj\n" % i + o + b"\nendobj\n"
xref = len(pdf)
pdf += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offs)
pdf += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
open(os.path.join(OUT, "scan-mask.pdf"), "wb").write(pdf)

# A picture with no words in it
Image.new("L", (900, 400), 255).save(os.path.join(OUT, "blank.png"))
print("wrote", sorted(os.listdir(OUT)))
