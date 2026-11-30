# 生成局域网地址的二维码，方便 iPhone 相机直接扫码打开
# 用法: python tools/lan_qr.py "http://192.168.9.21:8765/" [输出路径]
import sys

import segno

url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765/"
out = sys.argv[2] if len(sys.argv) > 2 else "qr-lan.png"

qr = segno.make(url, error="m")
qr.save(out, scale=10, border=3, dark="#1c1c1e", light="#ffffff")
print(f"QR -> {out}")
print(f"URL -> {url}")
