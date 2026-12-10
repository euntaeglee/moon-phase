/**
 * 멀리서도 보이는 이름난 높은 구조물 — 지평선 이름표용 (타일에는 가까운 명소만 있어서 직접 정리).
 * h = 땅에서 꼭대기까지 높이(m). 땅 해발고도는 지형 타일에서 구함. 지명은 데이터라 i18n 사전 밖(ko/en 둘 다).
 */
export interface Landmark {
  ko: string
  en: string
  lat: number
  lon: number
  h: number
}

export const LANDMARKS: Landmark[] = [
  { ko: '남산서울타워', en: 'N Seoul Tower', lat: 37.5512, lon: 126.9882, h: 236 },
  { ko: '롯데월드타워', en: 'Lotte World Tower', lat: 37.5126, lon: 127.1025, h: 555 },
  { ko: '63빌딩', en: '63 Building', lat: 37.5198, lon: 126.9403, h: 249 },
  { ko: '파크원', en: 'Parc.1', lat: 37.5257, lon: 126.9284, h: 333 },
  { ko: '엘시티', en: 'LCT The Sharp', lat: 35.1594, lon: 129.1689, h: 411 },
  { ko: '부산타워', en: 'Busan Tower', lat: 35.101, lon: 129.0324, h: 120 },
  { ko: '도쿄 스카이트리', en: 'Tokyo Skytree', lat: 35.7101, lon: 139.8107, h: 634 },
  { ko: '도쿄 타워', en: 'Tokyo Tower', lat: 35.6586, lon: 139.7454, h: 333 },
  { ko: '타이베이 101', en: 'Taipei 101', lat: 25.034, lon: 121.5645, h: 508 },
  { ko: '상하이 타워', en: 'Shanghai Tower', lat: 31.2335, lon: 121.5056, h: 632 },
  { ko: '동방명주', en: 'Oriental Pearl Tower', lat: 31.2397, lon: 121.4998, h: 468 },
  { ko: '페트로나스 타워', en: 'Petronas Towers', lat: 3.1579, lon: 101.7116, h: 452 },
  { ko: '부르즈 할리파', en: 'Burj Khalifa', lat: 25.1972, lon: 55.2744, h: 828 },
  { ko: '에펠탑', en: 'Eiffel Tower', lat: 48.8584, lon: 2.2945, h: 330 },
  { ko: '더 샤드', en: 'The Shard', lat: 51.5045, lon: -0.0865, h: 310 },
  { ko: '베를린 TV 타워', en: 'Berlin TV Tower', lat: 52.5208, lon: 13.4094, h: 368 },
  { ko: '엠파이어 스테이트 빌딩', en: 'Empire State Building', lat: 40.7484, lon: -73.9857, h: 443 },
  { ko: '원 월드 트레이드 센터', en: 'One World Trade Center', lat: 40.7127, lon: -74.0134, h: 541 },
  { ko: 'CN 타워', en: 'CN Tower', lat: 43.6426, lon: -79.3871, h: 553 },
  { ko: '스페이스 니들', en: 'Space Needle', lat: 47.6205, lon: -122.3493, h: 184 },
  { ko: '시드니 타워', en: 'Sydney Tower', lat: -33.8705, lon: 151.2089, h: 309 },
]
