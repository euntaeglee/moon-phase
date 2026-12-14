/**
 * 지구본 라벨용 지명 — 대양·주요 도시 (나라 이름은 쓰지 않음 — 사용자 결정 2026-12-14). 장소 검색의 내장 목록으로도 씀. 이름은 지리 데이터(사전 문자열 아님), 좌표는 라벨을 놓기 좋은 내부 지점.
 * tier: 0 대양 · 1 세계 대도시(멀리서도) · 2 대도시 · 3 도시 — 확대할수록 높은 tier까지 보임 (lod.ts labelTier).
 * 배열 순서 = 우선순위 (겹치면 앞의 것을 남김).
 */
export type PlaceKind = 'ocean' | 'country' | 'city'

export interface PlaceLabel {
  ko: string
  en: string
  lat: number
  lon: number
  kind: PlaceKind
  tier: 0 | 1 | 2 | 3
}

const o = (ko: string, en: string, lat: number, lon: number): PlaceLabel => ({ ko, en, lat, lon, kind: 'ocean', tier: 0 })
const t = (tier: 1 | 2 | 3, ko: string, en: string, lat: number, lon: number): PlaceLabel => ({ ko, en, lat, lon, kind: 'city', tier })

export const PLACES: PlaceLabel[] = [
  o('태평양', 'Pacific Ocean', 20, -150),
  o('태평양', 'Pacific Ocean', -20, -125),
  o('대서양', 'Atlantic Ocean', 32, -42),
  o('대서양', 'Atlantic Ocean', -22, -18),
  o('인도양', 'Indian Ocean', -18, 78),
  o('북극해', 'Arctic Ocean', 82, 20),
  o('남극해', 'Southern Ocean', -60, 60),

  t(1, '서울', 'Seoul', 37.57, 126.98),
  t(1, '도쿄', 'Tokyo', 35.68, 139.69),
  t(1, '베이징', 'Beijing', 39.9, 116.41),
  t(1, '뉴욕', 'New York', 40.71, -74.01),
  t(1, '런던', 'London', 51.51, -0.13),
  t(1, '파리', 'Paris', 48.86, 2.35),
  t(1, '모스크바', 'Moscow', 55.76, 37.62),
  t(1, '카이로', 'Cairo', 30.04, 31.24),
  t(1, '뭄바이', 'Mumbai', 19.08, 72.88),
  t(1, '상파울루', 'São Paulo', -23.55, -46.63),
  t(1, '시드니', 'Sydney', -33.87, 151.21),
  t(1, '로스앤젤레스', 'Los Angeles', 34.05, -118.24),
  t(1, '멕시코시티', 'Mexico City', 19.43, -99.13),
  t(1, '싱가포르', 'Singapore', 1.35, 103.82),
  t(1, '상하이', 'Shanghai', 31.23, 121.47),
  t(1, '홍콩', 'Hong Kong', 22.32, 114.17),
  t(1, '두바이', 'Dubai', 25.2, 55.27),
  t(2, '부산', 'Busan', 35.18, 129.08),
  t(2, '방콕', 'Bangkok', 13.76, 100.5),
  t(2, '자카르타', 'Jakarta', -6.21, 106.85),
  t(2, '델리', 'Delhi', 28.61, 77.21),
  t(2, '이스탄불', 'Istanbul', 41.01, 28.98),
  t(2, '베를린', 'Berlin', 52.52, 13.4),
  t(2, '요하네스버그', 'Johannesburg', -26.2, 28.05),
  t(2, '토론토', 'Toronto', 43.65, -79.38),
  t(2, '샌프란시스코', 'San Francisco', 37.77, -122.42),
  t(2, '부에노스아이레스', 'Buenos Aires', -34.6, -58.38),
  t(3, '평양', 'Pyongyang', 39.04, 125.76),
  t(3, '오사카', 'Osaka', 34.69, 135.5),
  t(3, '삿포로', 'Sapporo', 43.06, 141.35),
  t(3, '타이베이', 'Taipei', 25.03, 121.57),
  t(3, '울란바토르', 'Ulaanbaatar', 47.89, 106.91),
  t(3, '블라디보스토크', 'Vladivostok', 43.12, 131.89),
  t(3, '마닐라', 'Manila', 14.6, 120.98),
  t(3, '하노이', 'Hanoi', 21.03, 105.85),
  t(3, '호찌민', 'Ho Chi Minh City', 10.82, 106.63),
  t(3, '쿠알라룸푸르', 'Kuala Lumpur', 3.14, 101.69),
  t(3, '콜카타', 'Kolkata', 22.57, 88.36),
  t(3, '다카', 'Dhaka', 23.81, 90.41),
  t(3, '카라치', 'Karachi', 24.86, 67.01),
  t(3, '테헤란', 'Tehran', 35.69, 51.39),
  t(3, '리야드', 'Riyadh', 24.71, 46.68),
  t(3, '노보시비르스크', 'Novosibirsk', 55.01, 82.93),
  t(3, '마드리드', 'Madrid', 40.42, -3.7),
  t(3, '로마', 'Rome', 41.9, 12.5),
  t(3, '스톡홀름', 'Stockholm', 59.33, 18.07),
  t(3, '레이캬비크', 'Reykjavík', 64.15, -21.94),
  t(3, '라고스', 'Lagos', 6.52, 3.38),
  t(3, '나이로비', 'Nairobi', -1.29, 36.82),
  t(3, '킨샤사', 'Kinshasa', -4.44, 15.27),
  t(3, '케이프타운', 'Cape Town', -33.92, 18.42),
  t(3, '밴쿠버', 'Vancouver', 49.28, -123.12),
  t(3, '시카고', 'Chicago', 41.88, -87.63),
  t(3, '호놀룰루', 'Honolulu', 21.31, -157.86),
  t(3, '앵커리지', 'Anchorage', 61.22, -149.9),
  t(3, '리우데자네이루', 'Rio de Janeiro', -22.91, -43.17),
  t(3, '리마', 'Lima', -12.05, -77.04),
  t(3, '보고타', 'Bogotá', 4.71, -74.07),
  t(3, '산티아고', 'Santiago', -33.45, -70.67),
  t(3, '멜버른', 'Melbourne', -37.81, 144.96),
  t(3, '퍼스', 'Perth', -31.95, 115.86),
  t(3, '오클랜드', 'Auckland', -36.85, 174.76),
  t(3, '인천', 'Incheon', 37.46, 126.71),
  t(3, '대구', 'Daegu', 35.87, 128.6),
  t(3, '대전', 'Daejeon', 36.35, 127.38),
  t(3, '광주', 'Gwangju', 35.16, 126.85),
  t(3, '제주', 'Jeju', 33.5, 126.53),
  t(3, '교토', 'Kyoto', 35.01, 135.77),
  t(3, '후쿠오카', 'Fukuoka', 33.59, 130.4),
  t(3, '워싱턴 D.C.', 'Washington, D.C.', 38.91, -77.04),
  t(3, '보스턴', 'Boston', 42.36, -71.06),
  t(3, '시애틀', 'Seattle', 47.61, -122.33),
  t(3, '암스테르담', 'Amsterdam', 52.37, 4.9),
  t(3, '바르셀로나', 'Barcelona', 41.39, 2.17),
  t(3, '빈', 'Vienna', 48.21, 16.37),
  t(3, '프라하', 'Prague', 50.08, 14.44),
  t(3, '아테네', 'Athens', 37.98, 23.73),

]
