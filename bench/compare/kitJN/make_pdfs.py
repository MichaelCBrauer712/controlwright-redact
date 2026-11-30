"""Builds the PDF handouts: a text PDF and an image only PDF (no text layer, like a scan).
Usage: python3 make_pdfs.py <text file> <out text pdf or -> <out scanned pdf or ->"""
import sys
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas
from PIL import Image, ImageDraw, ImageFont, ImageFilter

src, out_text, out_scan = sys.argv[1], sys.argv[2], sys.argv[3]
lines = open(src, encoding="utf8").read().split("\n")

def pages(lines, per):
    for i in range(0, len(lines), per):
        yield lines[i : i + per]

if out_text != "-":
    c = canvas.Canvas(out_text, pagesize=letter)
    for chunk in pages(lines, 52):
        c.setFont("Courier", 10)
        y = 740
        for ln in chunk:
            c.drawString(54, y, ln)
            y -= 13.5
        c.showPage()
    c.save()

if out_scan != "-":
    font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", 21)
    imgs = []
    for chunk in pages(lines, 44):
        img = Image.new("L", (1275, 1650), 255)
        d = ImageDraw.Draw(img)
        y = 110
        for ln in chunk:
            d.text((100, y), ln, font=font, fill=20)
            y += 32
        img = img.rotate(0.4, resample=Image.BICUBIC, fillcolor=255).filter(ImageFilter.GaussianBlur(0.6))
        imgs.append(img.convert("RGB"))
    imgs[0].save(out_scan, "PDF", resolution=150.0, save_all=True, append_images=imgs[1:])
