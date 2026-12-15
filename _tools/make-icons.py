#!/usr/bin/env python3
# The app icon of godot/icon.svg (hexagon, "D6") for the iOS app (1024 x 1024, opaque: the App Store refuses alpha)
# and the Windows installer (chaosd6.ico, 16-256 px). Needs Pillow.   python3 _tools/make-icons.py
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BG, FILL, EDGE, TEXT = (20, 16, 12), (32, 25, 19), (217, 119, 42), (241, 194, 125)

def icon(size, opaque):
    s = size / 128.0
    im = Image.new('RGBA', (size, size), BG + (255,) if opaque else (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    pts = [(64, 8), (112, 36), (112, 92), (64, 120), (16, 92), (16, 36)]
    d.polygon([(x * s, y * s) for x, y in pts], fill=FILL + (255,), outline=EDGE + (255,), width=max(1, round(6 * s)))
    font = None
    for f in ['/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf']:
        if os.path.exists(f): font = ImageFont.truetype(f, round(40 * s)); break
    font = font or ImageFont.load_default()
    d.text((64 * s, 66 * s), 'D6', fill=TEXT + (255,), font=font, anchor='mm')
    return im

ios = os.path.join(ROOT, 'ios/chaosD6/Assets.xcassets/AppIcon.appiconset/icon-1024.png')
os.makedirs(os.path.dirname(ios), exist_ok=True)
icon(1024, True).convert('RGB').save(ios)
ico = os.path.join(ROOT, '_tools/windows/chaosd6.ico')
os.makedirs(os.path.dirname(ico), exist_ok=True)
icon(256, False).save(ico, sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print('wrote', os.path.relpath(ios, ROOT), os.path.relpath(ico, ROOT))
