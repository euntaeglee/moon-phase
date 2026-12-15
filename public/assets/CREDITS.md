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

- 지구본 육지: Natural Earth 50m land (public domain) — npm `world-atlas` (ISC)로 받아 `scripts/build-land-mask.mjs`로 0.1° 마스크 텍스처화 → `public/assets/globe/land-mask.png`
- 지구본 표면·구름·도시 불빛 (폴백): 지도를 못 불러오면 셰이더로 생성 (`src/shaders/globe.ts`) — 위 육지 마스크 + 실제 건조 지대 좌표 근사로 생물군계, 위도별 바람·구름대 모델로 흐르는 구름, 해안·온대에 몰린 절차적 도시 불빛(실제 인구 분포 아님)

## 지구본 실사 지도 (NASA, 퍼블릭 도메인)
원본 JPG는 저장소에 두지 않음. `scripts/build-earth-maps.py`로 webp 변환 (등장방형, 경도 −180°가 왼쪽).
| 파일 | 원본 | 변환 |
|---|---|---|
| `globe/earth-day-4k.webp`, `earth-day-2k.webp` | **Blue Marble Next Generation w/ Topography and Bathymetry — December 2004** (`world.topo.bathy.200412.3x5400x2700.jpg`). Reto Stöckli, NASA Earth Observatory — https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry | 4096×2048 / 2048×1024 webp |
| `globe/earth-night-4k.webp` | **Earth at Night (Black Marble) 2016 Color Maps**, 3 km (`BlackMarble_2016_3km.jpg`). NASA Earth Observatory, Suomi NPP VIIRS — https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/ | 4096×2048, 불빛 밝기만 흑백 추출(R − 0.55·B, 달빛 지형 바탕 제거). 색은 셰이더에서 토큰(`cityLight`·`halo`)으로 |
| `globe/earth-clouds-2k.webp` | **Blue Marble: Clouds** (`cloud_combined_2048.jpg`, Visible Earth 57747). NASA Goddard Space Flight Center — Reto Stöckli, Robert Simmon; MODIS Atmosphere Group | 2048×1024 흑백 webp. 셰이더에서 위도별 바람으로 흘림 |

Credit: NASA Earth Observatory / Visible Earth (Blue Marble NG, Black Marble 2016, Blue Marble Clouds).
- 우주 배경: 별은 아래 BSC5, 은하수·성운·유성은 셰이더로 생성(은하 좌표 J2000)
- 장소 검색: Photon (komoot) / 역지오코딩: Nominatim — 데이터 © OpenStreetMap contributors (ODbL). 화면에 출처 표기
- 지도 타일: OpenFreeMap (`tiles.openfreemap.org`, 키 없음) — OpenMapTiles 스키마, 데이터 © OpenStreetMap contributors (ODbL). 지도 화면에 출처 표기
- 별: Yale Bright Star Catalog 5th ed. (Hoffleit & Warren, 퍼블릭 도메인) — JSON 변환본 github.com/brettonw/YaleBrightStarCatalog (`bsc5-short.json`)을 `scripts/build-stars.mjs`로 6.2등급까지 바이너리화 → `public/assets/stars/bsc5.bin`
- 지형: AWS Terrain Tiles (Terrarium, `elevation-tiles-prod.s3.amazonaws.com`, 키 없음) — 원자료 SRTM·GMTED·ETOPO1 등 (NASA/USGS/NOAA, 퍼블릭 도메인). 하늘 화면에 출처 표기
- 달 표면: 외부 텍스처 없이 셰이더로 생성 (`src/shaders/ground.ts`) — 바다 위치는 IAU 셀레노그래픽 좌표 근사
- 지구본 지명 라벨: 프로젝트에서 직접 정리한 대양·국가·도시 이름과 대표 좌표 (`src/data/places.ts`)

## Favicon
- `public/favicon.svg`, `favicon.ico`, `apple-touch-icon.png` — 프로젝트 자체 제작(초승달 도형, 디자인 토큰 색). 외부 출처 없음.

## 공유 이미지·앱 아이콘
- `public/og.jpg` — 이 사이트 자체 렌더(서울, 2026-12-23 월출 직후) 캡처 + 타이틀. 지도 데이터 © OpenStreetMap contributors / OpenFreeMap, 지형 AWS Terrain Tiles
- `public/icon-192.png`, `icon-512.png` — `favicon.svg`(직접 제작)를 래스터화

## 달 표면 지도
- `public/assets/moon/lroc-4k.webp`, `lroc-1k.webp` — NASA's Scientific Visualization Studio, **CGI Moon Kit** (https://svs.gsfc.nasa.gov/4720), LRO LROC WAC 색 지도 `lroc_color_poles_4k.tif`. NASA 공개 자료(퍼블릭 도메인). webp로 변환·축소. Credit: NASA's Scientific Visualization Studio / LRO
- `public/assets/moon/slope-4.webp`, `ldem-4.i16.gz` — 같은 CGI Moon Kit의 LOLA 고도 `ldem_4_uint.tif` (4 px/°). `scripts/build-moon-dem.py`로 경사 지도(webp)와 고도(int16 m, gzip)로 변환. Credit: NASA SVS / LRO LOLA. 달 걷기 지형의 큰 기복에도 사용(그 위 크레이터·바위는 절차적 생성)
- 지도를 못 불러오면 셰이더의 절차적 표면(실제 바다 위치 근사)으로 폴백
- `public/assets/moon/hare.glb` — "Hare (animated)" by **bluekiwi.dog**, https://sketchfab.com/3d-models/hare-animated-948938cd237d49a9868662213fa05543 , licensed **CC BY 4.0** (http://creativecommons.org/licenses/by/4.0/). 변경: gltf-transform로 텍스처 512px webp·정점 양자화, 화면에서 털 색을 은빛 아이보리로 바꾸고 sheen 재질로 렌더 (달 걷기 모드의 달토끼).

## 앱 아이콘·파비콘
- `public/icon-512.png`, `icon-192.png`, `apple-touch-icon.png`, `favicon.ico`: `scripts/build-icons.py`가 위의 NASA LRO LROC 달 지도로 그린 초승달(지구조 포함). `favicon.svg`는 같은 그림의 단순화판(직접 작성)

## 유성우 달력
- 활동 기간·극대(태양 황경)·ZHR·복사점·속도·집단 지수: International Meteor Organization (IMO) Meteor Shower Calendar 공개값을 정리해 `src/astro/meteors.ts`에 숫자로 넣음 (파일 에셋 없음).
