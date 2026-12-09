"""
NASA SVS CGI Moon Kit LOLA 고도(ldem_4_uint.tif, 4 px/°, 0.5 m 단위, 20000 = 0 m)에서
  - public/assets/moon/slope-4.webp : 동·북 경사(rg, 0.5 = 평지, 값 = 0.5 + 경사·K/2)
  - public/assets/moon/ldem-4.i16.gz : 고도(m) int16 little-endian 1440×720, gzip
를 만든다. 사용: python3 scripts/build-moon-dem.py path/to/ldem_4_uint.tif
"""
import gzip
import sys

import numpy as np
from PIL import Image

src = sys.argv[1]
h = (np.array(Image.open(src)).astype(np.float64) - 20000) / 2
H, W = h.shape
R = 1737400.0
lat = np.deg2rad(90 - (np.arange(H) + 0.5) * 180 / H)[:, None]
dy = R * np.pi / H
dx = R * np.cos(lat) * 2 * np.pi / W
sE = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * dx)
hn = np.vstack([h[:1], h, h[-1:]])
sN = (hn[:-2] - hn[2:]) / (2 * dy)
K = 1.3285  # src/scenes/Map/ground.tsx SLOPE_K 와 같아야 함
enc = lambda v: np.clip(np.round(127.5 + v * K * 127.5), 0, 255).astype(np.uint8)
img = np.dstack([enc(sE), enc(sN), np.full(h.shape, 128, np.uint8)])
Image.fromarray(img, 'RGB').save('public/assets/moon/slope-4.webp', lossless=False, quality=92, method=6)
open('public/assets/moon/ldem-4.i16.gz', 'wb').write(gzip.compress(np.round(h).astype('<i2').tobytes(), 9))
