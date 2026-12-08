# Assets & data credits

## Fonts (모두 SIL Open Font License 1.1)
| 폰트 | 용도 | 출처 | 비고 |
|---|---|---|---|
| Noto Serif KR | 한글 디스플레이 | Google Fonts (`google/fonts` ofl/notoserifkr) | `fonts/noto-serif-kr-subset.woff2` — `src/i18n/ko.ts`의 글자만 서브셋, wght 300–400 (`scripts/subset-serif-kr.py`) |
| Pretendard Variable | 본문/UI | npm `pretendard` (orioncactus) | 동적 서브셋, npm 번들 |
| Instrument Serif | 영문 디스플레이 | npm `@fontsource/instrument-serif` | latin |
| JetBrains Mono | 데이터·숫자 | npm `@fontsource/jetbrains-mono` | latin |

## 계산·데이터
- 천문 계산: astronomy-engine (MIT) — Don Cross
- 시간대: tz-lookup (CC0) — 위경도 → IANA 시간대, 오프라인
- 음력: kor-lunar (MIT) — 한국천문연구원(KASI) 공개 데이터 기반

## Favicon
- `public/favicon.svg`, `favicon.ico`, `apple-touch-icon.png` — 프로젝트 자체 제작(초승달 도형, 디자인 토큰 색). 외부 출처 없음.
