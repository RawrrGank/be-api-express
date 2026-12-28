# python3 compose.py <cutDir> <outDir> [bgHex]
import os, sys
from PIL import Image, ImageFilter
cut, out = sys.argv[1], sys.argv[2]
bg = tuple(int((sys.argv[3] if len(sys.argv) > 3 else 'F4EFE6')[i:i+2], 16) for i in (0, 2, 4))
SIZE, PAD = 800, 0.12
os.makedirs(out, exist_ok=True)
for f in sorted(os.listdir(cut)):
    if not f.endswith('.png'): continue
    im = Image.open(os.path.join(cut, f)).convert('RGBA')
    a = im.split()[-1].point(lambda v: 255 if v > 20 else 0)
    box = a.getbbox()
    if not box: print('kosong', f); continue
    im = im.crop(box)
    inner = int(SIZE * (1 - 2 * PAD))
    s = min(inner / im.width, inner / im.height)
    im = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
    canvas = Image.new('RGBA', (SIZE, SIZE), bg + (255,))
    x = (SIZE - im.width) // 2
    y = (SIZE - im.height) // 2
    # bayangan lembut di bawah objek
    sh_a = im.split()[-1].point(lambda v: int(v * 0.28))
    shadow = Image.new('RGBA', im.size, (60, 45, 30, 0)); shadow.putalpha(sh_a)
    layer = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
    layer.paste(shadow, (x, y + int(SIZE * 0.018)), shadow)
    layer = layer.filter(ImageFilter.GaussianBlur(14))
    canvas = Image.alpha_composite(canvas, layer)
    canvas.alpha_composite(im, (x, y))
    canvas.convert('RGB').save(os.path.join(out, f.replace('.png', '.jpg')), 'JPEG', quality=85, optimize=True)
print('ok')
