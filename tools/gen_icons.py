# -*- coding: utf-8 -*-
"""生成 App 图标：蜂蜜金渐变 + 白色 ¥ 与账目线条"""
import math
from PIL import Image, ImageDraw, ImageFont, ImageFilter

SIZE = 1024
C1 = (255, 199, 74)    # 浅金
C2 = (249, 115, 22)    # 橙

def gradient(size):
    img = Image.new("RGB", (size, size))
    d = ImageDraw.Draw(img)
    for y in range(size):
        for_px = y / (size - 1)
        # 对角渐变：混合 y 与 x 的贡献
        for x in range(0, size, 1):
            t = (x / (size - 1) * 0.45 + for_px * 0.55)
            r = int(C1[0] + (C2[0] - C1[0]) * t)
            g = int(C1[1] + (C2[1] - C1[1]) * t)
            b = int(C1[2] + (C2[2] - C1[2]) * t)
            d.point((x, y), (r, g, b))
    return img

def rounded_mask(size, radius):
    m = Image.new("L", (size, size), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    return m

def make_icon(size, rounded=False):
    bg = gradient(size)
    img = bg.convert("RGBA")
    d = ImageDraw.Draw(img, "RGBA")

    # 右上角柔光圆
    glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([size * 0.55, -size * 0.18, size * 1.18, size * 0.45], fill=(255, 255, 255, 46))
    glow = glow.filter(ImageFilter.GaussianBlur(size * 0.02))
    img = Image.alpha_composite(img, glow)
    d = ImageDraw.Draw(img, "RGBA")

    # 白色圆底
    cx = cy = size / 2
    r = size * 0.285

    # 同心细环（预算靶心意象）
    ring = r * 1.30
    d.ellipse([cx - ring, cy - ring, cx + ring, cy + ring],
              outline=(255, 255, 255, 58), width=int(size * 0.014))
    ring2 = r * 1.52
    d.ellipse([cx - ring2, cy - ring2, cx + ring2, cy + ring2],
              outline=(255, 255, 255, 26), width=int(size * 0.008))
    # 阴影
    sh = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sh)
    sd.ellipse([cx - r, cy - r + size * 0.012, cx + r, cy + r + size * 0.012], fill=(180, 80, 10, 70))
    sh = sh.filter(ImageFilter.GaussianBlur(size * 0.018))
    img = Image.alpha_composite(img, sh)
    d = ImageDraw.Draw(img, "RGBA")

    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(255, 255, 255, 255))

    # ¥ 符号
    font_size = int(size * 0.36)
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/msyhbd.ttc", font_size)
    except Exception:
        font = ImageFont.truetype("C:/Windows/Fonts/arialbd.ttf", font_size)

    txt = "¥"
    bbox = d.textbbox((0, 0), txt, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    tx = cx - tw / 2 - bbox[0]
    ty = cy - th / 2 - bbox[1] - size * 0.008
    d.text((tx, ty), txt, font=font, fill=(249, 115, 22, 255))

    if rounded:
        mask = rounded_mask(size, int(size * 0.225))
        out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        out.paste(img, (0, 0), mask)
        img = out

    return img

# 主图标
icon512 = make_icon(512)
icon512.save("icons/icon-512.png", "PNG")
icon512.resize((192, 192), Image.LANCZOS).save("icons/icon-192.png", "PNG")
icon512.resize((180, 180), Image.LANCZOS).save("icons/apple-touch-icon.png", "PNG")
icon512.resize((32, 32), Image.LANCZOS).save("icons/favicon-32.png", "PNG")

# maskable：内容缩到安全区(80%)
big = make_icon(512)
maskable = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
inner = make_icon(410)
maskable.paste(inner, (51, 51))
# 用渐变铺底
maskable_bg = gradient(512).convert("RGBA")
maskable_bg.alpha_composite(inner, (51, 51))
maskable_bg.save("icons/icon-maskable-512.png", "PNG")

print("icons generated")
