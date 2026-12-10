#!/usr/bin/env python3
"""
지구본 실사 지도 → webp (public/assets/globe/).

입력 (NASA 원본 JPG, 저장소에 두지 않음):
  day   : Blue Marble NG 12월 w/ Topography & Bathymetry  world.topo.bathy.200412.3x5400x2700.jpg
  night : Black Marble 2016 Color 3km                      BlackMarble_2016_3km.jpg
  cloud : Blue Marble Clouds                               cloud_combined_2048.jpg

출력:
  earth-day-2k.webp / earth-day-4k.webp   — 낮 지도 (작은 것 먼저, 4K로 교체)
  earth-night-4k.webp                     — 도시 불빛 밝기만(흑백). 달빛 받은 지형의 푸른 바탕은 빼고 불빛만
  earth-clouds-2k.webp                    — 구름 불투명도(흑백)

사용: python3 -I scripts/build-earth-maps.py <day.jpg> <night.jpg> <cloud.jpg> [out_dir]
"""
import sys
from pathlib import Path

from PIL import Image, ImageChops

Image.MAX_IMAGE_PIXELS = None


def main() -> None:
    day, night, cloud = (Path(p) for p in sys.argv[1:4])
    out = Path(sys.argv[4] if len(sys.argv) > 4 else 'public/assets/globe')
    out.mkdir(parents=True, exist_ok=True)

    d = Image.open(day).convert('RGB')
    d.resize((4096, 2048), Image.LANCZOS).save(out / 'earth-day-4k.webp', quality=86, method=6)
    d.resize((2048, 1024), Image.LANCZOS).save(out / 'earth-day-2k.webp', quality=82, method=6)

    # 불빛 = R − 0.55·B — 달빛 받은 지형·눈(푸른 바탕, B > R)은 0 아래로, 노란·흰 불빛만 남음
    n = Image.open(night).convert('RGB').resize((4096, 2048), Image.LANCZOS)
    r, _, b = n.split()
    lights = ImageChops.subtract(r, b.point(lambda v: int(v * 0.55) + 6))
    lights = lights.point(lambda v: min(255, int(255 * min(1.0, v / 135) ** 0.8)))
    lights.save(out / 'earth-night-4k.webp', quality=80, method=6)

    c = Image.open(cloud).convert('L')
    c.save(out / 'earth-clouds-2k.webp', quality=84, method=6)

    for f in sorted(out.glob('earth-*.webp')):
        print(f'{f.name:24s} {f.stat().st_size / 1024:8.0f} KB')


if __name__ == '__main__':
    main()
