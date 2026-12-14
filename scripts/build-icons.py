#!/usr/bin/env python3
"""
앱 아이콘·파비콘 생성 — 사이트의 실제 그래픽 재료로 그린다 (재현 가능).
  python3 -I scripts/build-icons.py [concept] [--sheet out.png]
concept: real (실사 초승달, 기본) | orbit (지구+궤도+달) | dots (점 구름 달)
입력: public/assets/moon/lroc-1k.webp (NASA LRO LROC), public/assets/globe/earth-day-2k.webp (NASA Blue Marble)
출력: public/icon-512.png, icon-192.png, apple-touch-icon.png(180), favicon.ico(16·32·48)
색은 src/styles/global.css 토큰과 같은 값.
"""
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
PUB = ROOT / 'public'
INK0 = np.array([4, 6, 11]) / 255
INK2 = np.array([19, 32, 58]) / 255
MOON = np.array([236, 232, 220]) / 255
HALO = np.array([244, 230, 184]) / 255
COOL = np.array([126, 160, 214]) / 255

S = 1024


def tex(path):
    return np.asarray(Image.open(path).convert('RGB')).astype(np.float32) / 255


def background(stars=True):
    y, x = np.mgrid[0:S, 0:S] / S
    d = np.sqrt((x - 0.5) ** 2 + (y - 0.4) ** 2)
    k = np.clip(d / 0.75, 0, 1)[..., None]
    img = INK2 * (1 - k) + INK0 * k
    # 아주 옅은 별
    rng = np.random.default_rng(7)
    for _ in range(70 if stars else 0):
        sx, sy = rng.integers(0, S, 2)
        b = rng.random() ** 3 * 0.55
        r = 1 + rng.random() * 1.6
        yy, xx = np.ogrid[-4:5, -4:5]
        g = np.exp(-(xx ** 2 + yy ** 2) / (r * r)) * b
        y0, x0 = max(sy - 4, 0), max(sx - 4, 0)
        y1, x1 = min(sy + 5, S), min(sx + 5, S)
        img[y0:y1, x0:x1] += g[(y0 - sy + 4):(y1 - sy + 4), (x0 - sx + 4):(x1 - sx + 4), None] * MOON
    return img


def sphere(img, cx, cy, R, texture, sun, albedo_tint, earthshine=0.0, lon0=0.0, kind='moon', dark_alpha=1.0):
    """정사영 구: 텍스처(등장방형) + Lommel–Seeliger(달)/램버트(지구) + 부드러운 실루엣."""
    y, x = np.mgrid[0:S, 0:S].astype(np.float32)
    nx = (x - cx) / R
    ny = -(y - cy) / R
    r2 = nx * nx + ny * ny
    inside = r2 < 1.0
    nz = np.sqrt(np.clip(1 - r2, 0, 1))
    lon = np.arctan2(nx, nz) + lon0
    lat = np.arcsin(np.clip(ny, -1, 1))
    th, tw, _ = texture.shape
    u = ((lon / (2 * np.pi) + 0.5) % 1.0) * (tw - 1)
    v = (0.5 - lat / np.pi) * (th - 1)
    alb = texture[v.astype(int).clip(0, th - 1), u.astype(int).clip(0, tw - 1)]
    sun = np.array(sun, dtype=np.float32)
    sun /= np.linalg.norm(sun)
    mu0 = nx * sun[0] + ny * sun[1] + nz * sun[2]
    mu = np.maximum(nz, 0.04)
    if kind == 'moon':
        alb = albedo_tint * np.power(alb * 1.25, 1.1)
        ls = np.where(mu0 > 0, 2 * mu0 / (mu0 + mu), 0)
        lit = np.clip(ls * 0.7 + np.maximum(mu0, 0) * 0.35, 0, 1.3)
        lit *= np.clip((mu0 + 0.03) / 0.09, 0, 1) ** 1.5
    else:
        lit = np.clip(np.maximum(mu0, 0) ** 0.8 * 1.35, 0, 1.3) * np.clip((mu0 + 0.08) / 0.2, 0, 1)
    col = alb * lit[..., None] * 1.05
    if kind == 'moon':
        # 노출을 올리고 필름처럼 부드럽게 눌러 밝은 호가 따뜻한 흰빛으로 빛나게
        col = 1 - np.exp(-col * 2.3)
    dark = 1 - np.clip((mu0 + 0.06) / 0.12, 0, 1)
    col += COOL * alb.mean(-1, keepdims=True) * earthshine * dark[..., None]
    if kind == 'earth':
        rim = (1 - mu) ** 3 * np.clip((mu0 + 0.3) / 0.6, 0, 1)
        col += COOL * rim[..., None] * 0.9
    # 안티에일리어스 가장자리 (1.5 px)
    edge = np.clip((1 - np.sqrt(r2)) * R / 1.5, 0, 1)
    # 어두운 면은 배경이 살짝 비치게 (검은 공처럼 무겁지 않게)
    lit_k = np.clip((mu0 + 0.08) / 0.16, 0, 1)
    a = (edge * inside * (dark_alpha + (1 - dark_alpha) * lit_k))[..., None]
    img[:] = img * (1 - a) + col * a


def glow(img, cx, cy, R, color, strength, falloff, bias=(0.0, 0.0)):
    """원반 바깥으로 부드럽게 퍼지는 빛 (가우시안 두 겹, 경계 띠 없음)."""
    y, x = np.mgrid[0:S, 0:S].astype(np.float32)
    d = np.sqrt((x - cx - bias[0] * R) ** 2 + (y - cy - bias[1] * R) ** 2) / R
    g = np.exp(-(d / (0.9 + 0.9 / falloff)) ** 2 * 1.6) * 0.65 + np.exp(-(d / 2.2) ** 2) * 0.35
    img += color * (g * strength)[..., None]


def sun_for(illum, tilt_deg):
    """조명률·명암선 기울기 → 해 방향 (오른쪽이 밝은 차는 달, 위가 +y)."""
    a = math.acos(1 - 2 * illum)  # 이각
    t = math.radians(tilt_deg)
    sx, sz = math.sin(a), -math.cos(a)
    return (sx * math.cos(t), sx * math.sin(t), sz)


def concept_real():
    img = background()
    moon = tex(PUB / 'assets/moon/lroc-1k.webp')
    cx = cy = S / 2
    R = S * 0.3
    # 초승달(조명률 ~24%) — 작게 줄여도 '달'로 읽히는 밝은 호 + 아주 옅은 지구조 원반
    sun = sun_for(0.24, 30)
    # 별은 달 원반 바깥에만 (달이 별을 가림)
    starless = background(stars=False)
    star_layer = img - starless
    img = starless + 0
    glow(img, cx, cy, R, HALO, 0.12, 2.6, bias=(0.5, -0.3))
    sphere(img, cx, cy, R, moon, sun, MOON * np.array([1.05, 1.0, 0.92]), earthshine=0.12, dark_alpha=0.42)
    y, x = np.mgrid[0:S, 0:S].astype(np.float32)
    outside = (np.sqrt((x - cx) ** 2 + (y - cy) ** 2) > R + 2)[..., None]
    img += np.clip(star_layer, 0, 1) * outside
    return img


def concept_orbit():
    img = background()
    earth = tex(PUB / 'assets/globe/earth-day-2k.webp')
    moon = tex(PUB / 'assets/moon/lroc-1k.webp')
    ex, ey, ER = S * 0.46, S * 0.47, S * 0.2
    sun = (0.75, 0.25, 0.6)
    # 궤도 점선 (기울어진 타원) — 달 뒤쪽 절반은 지구에 가려짐
    pil = Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8))
    dr = ImageDraw.Draw(pil, 'RGBA')
    a_, b_, rot = S * 0.42, S * 0.16, math.radians(-18)
    pts = []
    for i in range(90):
        t = i / 90 * 2 * math.pi
        x, y = a_ * math.cos(t), b_ * math.sin(t)
        pts.append((ex + x * math.cos(rot) - y * math.sin(rot), ey + x * math.sin(rot) + y * math.cos(rot), math.sin(t)))
    for x, y, s in pts:
        if s < 0:
            dr.ellipse([x - 4, y - 4, x + 4, y + 4], fill=(244, 230, 184, 120))
    img = np.asarray(pil).astype(np.float32) / 255
    glow(img, ex, ey, ER, COOL, 0.25, 4.0)
    sphere(img, ex, ey, ER, earth, sun, None, lon0=math.radians(127), kind='earth')
    pil = Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8))
    dr = ImageDraw.Draw(pil, 'RGBA')
    for x, y, s in pts:
        if s >= 0:
            dr.ellipse([x - 4.5, y - 4.5, x + 4.5, y + 4.5], fill=(244, 230, 184, 200))
    img = np.asarray(pil).astype(np.float32) / 255
    t = 0.3 * math.pi
    mx = ex + a_ * math.cos(t) * math.cos(rot) - b_ * math.sin(t) * math.sin(rot)
    my = ey + a_ * math.cos(t) * math.sin(rot) + b_ * math.sin(t) * math.cos(rot)
    MR = S * 0.085
    glow(img, mx, my, MR, HALO, 0.35, 3.0)
    sphere(img, mx, my, MR, moon, sun, MOON, earthshine=0.1)
    return img


def concept_dots():
    img = background()
    cx = cy = S / 2
    R = S * 0.31
    sun = np.array(sun_for(0.3, 28))
    rng = np.random.default_rng(3)
    layer = np.zeros((S, S, 3), np.float32)
    n = 5200
    pts = rng.random((n, 2)) * 2 - 1
    pts = pts[(pts ** 2).sum(1) < 1]
    for px, py in pts:
        nz = math.sqrt(max(0, 1 - px * px - py * py))
        mu0 = px * sun[0] + py * sun[1] + nz * sun[2]
        b = max(0.0, min(1.0, (mu0 + 0.03) / 0.25)) ** 0.8
        b = 0.06 + 0.94 * b
        x, y = cx + px * R, cy - py * R
        r = 2.0 + 3.2 * b * rng.random()
        x0, y0 = int(x - 8), int(y - 8)
        yy, xx = np.mgrid[y0:y0 + 17, x0:x0 + 17]
        g = np.exp(-((xx - x) ** 2 + (yy - y) ** 2) / (r * r)) * b
        c = HALO if rng.random() < 0.25 else MOON
        layer[y0:y0 + 17, x0:x0 + 17] += g[..., None] * c
    glow(img, cx, cy, R, HALO, 0.16, 3.2, bias=(0.25, -0.15))
    img += np.clip(layer, 0, 1.4)
    return img


CONCEPTS = {'real': concept_real, 'orbit': concept_orbit, 'dots': concept_dots}


def to_pil(img):
    return Image.fromarray((np.clip(img, 0, 1) ** (1 / 1.0) * 255).astype(np.uint8))


def main():
    args = sys.argv[1:]
    if '--sheet' in args:
        out = args[args.index('--sheet') + 1]
        tiles = []
        for name, fn in CONCEPTS.items():
            big = to_pil(fn())
            row = Image.new('RGB', (512 + 180 + 64 + 32 + 16 + 60, 512), (12, 14, 20))
            x = 0
            for s in (512, 180, 64, 32, 16):
                row.paste(big.resize((s, s), Image.LANCZOS), (x, (512 - s) // 2))
                x += s + 12
            tiles.append(row)
        sheet = Image.new('RGB', (tiles[0].width, 512 * 3 + 24), (12, 14, 20))
        for i, t in enumerate(tiles):
            sheet.paste(t, (0, i * 524))
        sheet.save(out)
        return
    name = args[0] if args else 'real'
    big = to_pil(CONCEPTS[name]())
    big.resize((512, 512), Image.LANCZOS).save(PUB / 'icon-512.png', optimize=True)
    big.resize((192, 192), Image.LANCZOS).save(PUB / 'icon-192.png', optimize=True)
    big.resize((180, 180), Image.LANCZOS).save(PUB / 'apple-touch-icon.png', optimize=True)
    # 작은 파비콘은 살짝 선명하게 (축소로 뭉개지는 것 보정)
    ico = big.resize((256, 256), Image.LANCZOS).filter(ImageFilter.UnsharpMask(radius=2, percent=60))
    ico.save(PUB / 'favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)])
    print('wrote icons:', name)


if __name__ == '__main__':
    main()
