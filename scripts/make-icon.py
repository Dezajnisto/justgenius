"""Сборка иконок приложения и сайта из build/icon-source.png (сгенерированный исходник).

Делает прозрачные скруглённые углы (в исходнике они залиты чёрным), режет размеры
для окна/установщика (.ico) и сохраняет favicon-набор для витрины.
Запуск: python scripts/make-icon.py
"""
from PIL import Image, ImageDraw

SRC = "build/icon-source.png"
BUILD = "build"
SITE_ICONS = "../justgenius.ru/public_html/www/static/justgenius"

im = Image.open(SRC).convert("RGBA")
w, h = im.size
side = min(w, h)
im = im.crop(((w - side) // 2, (h - side) // 2, (w + side) // 2, (h + side) // 2))

# Маска: скруглённый квадрат ~22.5% радиуса, с запасом по краям (4%), чтобы
# срезать чёрные углы исходника.
def rounded_mask(size, radius_ratio=0.225, inset_ratio=0.0):
    ss = 4
    S = size * ss
    m = Image.new("L", (S, S), 0)
    d = ImageDraw.Draw(m)
    pad = int(S * inset_ratio)
    d.rounded_rectangle((pad, pad, S - pad, S - pad), radius=int(S * radius_ratio), fill=255)
    return m.resize((size, size), Image.LANCZOS)

def make(size, crop_inset=0.035):
    # обрезаем чёрную рамку-углы, затем применяем скруглённую маску
    c = int(side * crop_inset)
    sq = im.crop((c, c, side - c, side - c)).resize((size, size), Image.LANCZOS)
    sq.putalpha(rounded_mask(size))
    return sq

def save_png(size, path, crop_inset=0.035):
    make(size, crop_inset).save(path, "PNG", optimize=True)

save_png(1024, f"{BUILD}/icon-1024.png")
save_png(512, f"{BUILD}/icon.png")
for s in (16, 24, 32, 48, 64, 128, 256, 512):
    save_png(s, f"{BUILD}/icons/{s}x{s}.png")

# .ico для Windows (16..256)
base = make(256)
base.save(f"{BUILD}/icon.ico", format="ICO",
          sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])

# favicon-набор витрины (если папка существует)
import os
if os.path.isdir(SITE_ICONS):
    save_png(32, f"{SITE_ICONS}/favicon-32.png")
    save_png(180, f"{SITE_ICONS}/apple-touch-icon.png", crop_inset=0.035)
    save_png(192, f"{SITE_ICONS}/icon-192.png")
    make(256).save(f"{SITE_ICONS}/favicon.ico", format="ICO",
                   sizes=[(16, 16), (32, 32), (48, 48)])
    save_png(1200, f"{SITE_ICONS}/og-icon.png")
print("OK: icon.png, icon.ico, icons/*, favicon-набор")
