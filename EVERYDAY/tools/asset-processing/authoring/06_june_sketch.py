# One-time authoring: June's graphite sketch of the creek-path end of Juniper Way (Ep10 puzzle).
# Derived from the street reference art; the figure is deliberately faceless and generic.
import pathlib, numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
ROOT = pathlib.Path(__file__).resolve().parents[3]
src = Image.open(ROOT/'assets-src/reference/loc_street_day.webp').convert('L')
crop = src.crop((820, 300, 1600, 740)).resize((900, 508), Image.LANCZOS)
a = np.asarray(crop).astype(np.float32)
# pencil look: dodge blend of inverted blur, plus edge emphasis and paper grain
inv = 255 - a
blur = np.asarray(Image.fromarray(inv.astype(np.uint8)).filter(ImageFilter.GaussianBlur(9))).astype(np.float32)
dodge = np.clip(a * 255 / np.maximum(255 - blur, 1), 0, 255)
edges = np.asarray(crop.filter(ImageFilter.FIND_EDGES)).astype(np.float32)
pencil = np.clip(dodge - edges * 1.4, 0, 255)
pencil = 255 - (255 - pencil) * 0.85
rng = np.random.default_rng(3)
grain = rng.normal(0, 5, pencil.shape)
paper = np.clip(pencil * 0.93 + 14 + grain, 0, 255)
# night: darken with crosshatch over the sky and street
yy, xx = np.mgrid[0:paper.shape[0], 0:paper.shape[1]]
hatch = ((xx + yy) % 7 < 1).astype(np.float32) * 38 + ((xx - yy) % 9 < 1).astype(np.float32) * 22
# night: graphite wash everywhere except the pool of light under the streetlamp
lampx, lampy = 690, 150
dist = np.sqrt((xx - lampx) ** 2 + ((yy - lampy) * 0.8) ** 2)
glow = np.clip(1 - dist / 330, 0, 1) ** 1.5
wash = 0.42 + 0.58 * glow
paper = paper * wash + 18
paper = np.clip(paper - hatch * (1 - glow) * 1.3, 0, 255)
img = Image.fromarray(paper.astype(np.uint8)).convert('RGB')
tint = Image.new('RGB', img.size, (236, 226, 208))
img = Image.blend(Image.composite(img, tint, Image.new('L', img.size, 255)), tint, 0.12)
d = ImageDraw.Draw(img)
# the figure: pale, faceless, hair tied back, bag held away from the body, walking right
fx, fy = 560, 300
fig = Image.new('L', img.size, 0); fd = ImageDraw.Draw(fig)
fd.ellipse([fx-7, fy-46, fx+7, fy-31], fill=255)            # head
fd.ellipse([fx-12, fy-49, fx-4, fy-41], fill=255)           # tied-back hair
fd.polygon([(fx-8, fy-30), (fx+8, fy-30), (fx+9, fy+4), (fx-9, fy+4)], fill=255)   # torso (loose top)
fd.polygon([(fx-10, fy+4), (fx-2, fy+4), (fx-6, fy+34), (fx-12, fy+34)], fill=255)   # leg
fd.polygon([(fx+1, fy+4), (fx+11, fy+4), (fx+15, fy+33), (fx+8, fy+34)], fill=255)   # leg (striding)
fd.line([(fx+9, fy-26), (fx+20, fy-6)], fill=255, width=4)                          # arm out
fd.rectangle([fx+17, fy-6, fx+26, fy+7], fill=200)                                  # bag (translucent)
fig = fig.filter(ImageFilter.GaussianBlur(0.8))
pale = Image.new('RGB', img.size, (246, 242, 232))
img = Image.composite(pale, img, fig)
d = ImageDraw.Draw(img)
d.line([(fx-12, fy-49), (fx-7, fy-31), (fx-11, fy+4), (fx-12, fy+34)], fill=(70, 66, 60), width=1)
d.line([(fx+7, fy-40), (fx+12, fy+4), (fx+15, fy+33)], fill=(70, 66, 60), width=1)
# motion ticks toward the houses
for k in range(3):
    d.line([(fx-30-k*7, fy-12+k*7), (fx-20-k*7, fy-12+k*7)], fill=(232, 226, 214), width=1)
# corner annotation in June's hand
try:
    font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Oblique.ttf', 21)
except OSError:
    font = ImageFont.load_default()
d.text((706, 466), '17/9 - 11:55pm', fill=(236, 228, 214), font=font)
d.text((22, 470), 'creek path end, from my window', fill=(226, 218, 204), font=font)
out = ROOT/'assets-src/objects/sketch_june.webp'
img.save(out, quality=92)
print('wrote', out, img.size)
