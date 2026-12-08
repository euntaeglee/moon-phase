/**
 * 한국어 사전 — 사전 구조의 기준(en.ts는 이 타입을 따른다).
 * 한글 디스플레이 폰트(Noto Serif KR)는 이 파일의 글자만 서브셋한다 → 문자열 추가 후 `npm run fonts`.
 */
const ko = {
  meta: {
    title: 'MOON — 지금 내 하늘의 달',
    tagline: '지금, 당신의 하늘에서',
    langName: '한국어',
  },
  phase: {
    new: '삭',
    waxingCrescent: '초승달',
    firstQuarter: '상현달',
    waxingGibbous: '차오르는 달',
    full: '보름달',
    waningGibbous: '기우는 달',
    lastQuarter: '하현달',
    waningCrescent: '그믐달',
  },
  /** 주요 위상 짧은 이름 (다음 위상 목록) */
  quarter: { new: '삭', firstQuarter: '상현', full: '망', lastQuarter: '하현' },
  compass: ['북', '북북동', '북동', '동북동', '동', '동남동', '남동', '남남동', '남', '남남서', '남서', '서남서', '서', '서북서', '북서', '북북서'],
  panel: {
    title: '오늘의 달',
    collapse: '패널 접기',
    expand: '패널 펼치기',
    now: '지금',
    today: '오늘',
    orbit: '궤도',
    calendar: '달력',
    sun: '해',
    eclipse: '다음 월식',

    illumination: '조명률',
    age: '월령',
    lunarDate: '음력',
    azimuth: '방위',
    altitude: '고도',
    belowHorizon: '지평선 아래',
    moonrise: '월출',
    transit: '남중',
    moonset: '월몰',
    nextRise: '다음 월출',
    nextSet: '다음 월몰',
    allDayUp: '오늘은 지지 않음',
    allDayDown: '오늘은 뜨지 않음',
    noEvent: '없음',
    distance: '거리',
    perigee: '근지점',
    apogee: '원지점',
    apparentSize: '겉보기 지름',
    libration: '칭동',
    librationLat: '위도',
    librationLon: '경도',
    nextPhases: '다음 위상',
    sunrise: '일출',
    sunset: '일몰',
    civilDawn: '시민박명 시작',
    civilDusk: '시민박명 끝',
    timeline: '24시간',
    moonUp: '달이 떠 있는 시간',
  },
  fullMoon: {
    supermoon: '슈퍼문',
    micromoon: '마이크로문',
    normal: '보통 크기',
    thisFull: '이번 보름',
    nextFull: '다음 보름',
  },
  eclipse: {
    penumbral: '반영월식',
    partial: '부분월식',
    total: '개기월식',
    visible_full: '전 과정 관측 가능',
    visible_partial: '일부 관측 가능',
    visible_none: '이 위치에선 보이지 않음',
    peak: '최대',
  },
  units: {
    days: '일',
    km: 'km',
  },
  time: {
    live: '실시간',
    in: (h: number, m: number) => (h > 0 ? `${h}시간 ${m}분 후` : `${m}분 후`),
    ago: (h: number, m: number) => (h > 0 ? `${h}시간 ${m}분 전` : `${m}분 전`),
    tomorrow: '내일',
  },
  lunar: (month: number, day: number, leap: boolean) => `${leap ? '윤' : ''}${month}월 ${day}일`,
  location: {
    default: '서울',
    note: '위치 선택은 다음 단계(M2)에서',
  },
  credits: '계산 astronomy-engine · 음력 한국천문연구원(KASI)',
}

export type Dict = typeof ko
export default ko
