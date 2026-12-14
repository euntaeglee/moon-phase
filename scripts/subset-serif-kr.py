#!/usr/bin/env python3
"""
Noto Serif KR(가변, OFL) → 사전에 쓰인 한글만 남긴 woff2 서브셋 (wght 300–400).

사용:
  pip install fonttools brotli
  curl -L -o /tmp/NotoSerifKR.ttf \
    "https://raw.githubusercontent.com/google/fonts/main/ofl/notoserifkr/NotoSerifKR%5Bwght%5D.ttf"
  python3 scripts/subset-serif-kr.py /tmp/NotoSerifKR.ttf
  (= npm run fonts -- /tmp/NotoSerifKR.ttf)

src/i18n/ko.ts 와 src/content/**/ko/* 의 한글 + 기본 라틴·숫자·문장부호를 모은다.
한글 문자열을 추가했으면 다시 실행할 것.
"""
import pathlib
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "public/assets/fonts/noto-serif-kr-subset.woff2"


def collect_chars() -> set[str]:
    files = [ROOT / "src/i18n/ko.ts", *ROOT.glob("src/content/**/ko/*"), *ROOT.glob("src/content/**/ko.ts")]
    chars: set[str] = set()
    for f in files:
        if f.is_file():
            chars |= {c for c in f.read_text("utf-8") if "가" <= c <= "힣" or "ㄱ" <= c <= "ㆎ"}
    chars |= set(" 0123456789.,·:;!?%°'\"()[]-–—/~…")
    return chars


def main(src: str) -> None:
    chars = collect_chars()
    font = TTFont(src)
    opts = subset.Options()
    opts.flavor = "woff2"
    opts.layout_features = ["kern", "liga", "ccmp", "locl"]
    opts.name_IDs = ["*"]
    opts.notdef_outline = True
    sub = subset.Subsetter(opts)
    sub.populate(text="".join(sorted(chars)))
    sub.subset(font)
    font = instancer.instantiateVariableFont(font, {"wght": (300, 400)})
    OUT.parent.mkdir(parents=True, exist_ok=True)
    font.flavor = "woff2"
    font.save(OUT)
    print(f"{len(chars)} chars → {OUT.relative_to(ROOT)} ({OUT.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
