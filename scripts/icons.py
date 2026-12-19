# Regenerates every app icon (Android launcher/adaptive/round, splash, web/PWA) from
# assets/icon-square.png (the full logo) and assets/icon-symbol.png (the white document, transparent).
# Run: python3 scripts/icons.py   (needs Pillow + numpy)
import sys, os, io, base64
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
res = os.path.join(R, 'android/app/src/main/res')
sq = Image.open(os.path.join(R, 'assets/icon-square.png')).convert('RGB'); doc = Image.open(os.path.join(R, 'assets/icon-symbol.png')).convert('RGBA')
S = sq.size[0]
# background: bilinear gradient from the icon's own corner colours
TL, TR, BL, BR = [np.array(c, np.float32) for c in [(62, 96, 232), (90, 137, 255), (51, 81, 215), (73, 109, 247)]]
def grad(n):
    t = np.linspace(0, 1, n, dtype=np.float32)
    u = t[None, :, None]; v = t[:, None, None]
    g = (1 - u) * (1 - v) * TL + u * (1 - v) * TR + (1 - u) * v * BL + u * v * BR
    return Image.fromarray(np.clip(g, 0, 255).astype(np.uint8), 'RGB')
def art(n, scale=1.0):
    """full-bleed n×n: gradient + the document, document as big as in the original × scale"""
    img = grad(n).convert('RGBA')
    k = n / S * scale; d = doc.resize((round(doc.size[0] * k), round(doc.size[1] * k)), Image.LANCZOS)
    img.alpha_composite(d, ((n - d.size[0]) // 2, (n - d.size[1]) // 2))
    return img
def rounded(img, radius_frac):
    n = img.size[0]; big = n * 4
    m = Image.new('L', (big, big), 0); ImageDraw.Draw(m).rounded_rectangle([0, 0, big - 1, big - 1], radius=int(big * radius_frac), fill=255)
    out = img.copy(); out.putalpha(m.resize((n, n), Image.LANCZOS)); return out
def circle(img):
    n = img.size[0]; big = n * 4
    m = Image.new('L', (big, big), 0); ImageDraw.Draw(m).ellipse([0, 0, big - 1, big - 1], fill=255)
    out = img.copy(); out.putalpha(m.resize((n, n), Image.LANCZOS)); return out
dens = {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}
for d, k in dens.items():
    L, F = round(48 * k), round(108 * k)
    hi = art(L * 4)
    rounded(hi, 0.22).resize((L, L), Image.LANCZOS).save(f'{res}/mipmap-{d}/ic_launcher.png')
    circle(art(L * 4, 0.92)).resize((L, L), Image.LANCZOS).save(f'{res}/mipmap-{d}/ic_launcher_round.png')
    # adaptive: background layer = gradient, foreground = document inside the 66dp safe zone
    grad(F).save(f'{res}/mipmap-{d}/ic_launcher_background.png')
    fg = Image.new('RGBA', (F, F), (0, 0, 0, 0)); kk = (F * 72 / 108) / S          # same size as in the 72dp visible part
    dd = doc.resize((round(doc.size[0] * kk), round(doc.size[1] * kk)), Image.LANCZOS)
    fg.alpha_composite(dd, ((F - dd.size[0]) // 2, (F - dd.size[1]) // 2)); fg.save(f'{res}/mipmap-{d}/ic_launcher_foreground.png')
# splash screens (Android < 12): blue with the icon in the middle
for f in sorted(os.listdir(res)):
    p = os.path.join(res, f, 'splash.png')
    if not f.startswith('drawable') or not os.path.exists(p): continue
    w, h = Image.open(p).size; s = Image.new('RGB', (w, h), (74, 111, 240))
    n = int(min(w, h) * 0.34); ic = rounded(art(n * 2), 0.22).resize((n, n), Image.LANCZOS)
    sh = Image.new('RGBA', (w, h), (0, 0, 0, 0)); sh.alpha_composite(Image.new('RGBA', (n, n), (0, 0, 40, 90)), ((w - n) // 2, (h - n) // 2 + n // 30))
    s = s.convert('RGBA'); s.alpha_composite(sh.filter(ImageFilter.GaussianBlur(n / 18))); s.alpha_composite(ic, ((w - n) // 2, (h - n) // 2)); s.convert('RGB').save(p)
# web / PWA
A = os.path.join(R, 'assets')
r512 = rounded(art(1024), 0.22).resize((512, 512), Image.LANCZOS); r512.save(f'{A}/icon-512.png')
r512.resize((192, 192), Image.LANCZOS).save(f'{A}/icon-192.png')
r512.resize((96, 96), Image.LANCZOS).save(f'{A}/icon-96.png')
art(1024, 0.82).resize((512, 512), Image.LANCZOS).convert('RGB').save(f'{A}/icon-maskable-512.png')
buf = io.BytesIO(); r512.resize((256, 256), Image.LANCZOS).save(buf, 'PNG')
open(f'{A}/icon.svg', 'w').write(f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 256 256"><image width="256" height="256" href="data:image/png;base64,{base64.b64encode(buf.getvalue()).decode()}"/></svg>\n')
print('done')
