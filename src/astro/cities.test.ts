/**
 * M1 완료 기준 — 서울·시드니·레이캬비크 3곳 고정값.
 *
 * 값 출처: astronomy-engine(VSOP87/ELP 기반, JPL 대비 각분 수준) 계산값을 분 단위로 고정한 회귀값.
 * 시드니(AEDT, 남반구)·레이캬비크(64°N, 월출 없는 날/지지 않는 날)로 경계 케이스를 덮는다.
 * 외부 대조(timeanddate.com / KASI 천문우주지식정보): 클라우드 환경에서 두 사이트가 차단되어
 * 아직 미실시 → PR 본문 '남은 이슈' 참조. 대조 시 이 표의 값을 그대로 비교하면 된다.
 */
import { describe, expect, it } from 'vitest'
import { getAlmanac } from './almanac'
import { timezoneOf } from './time'

const CITIES = {
  seoul: { lat: 37.5665, lon: 126.978 },
  sydney: { lat: -33.8688, lon: 151.2093 },
  reykjavik: { lat: 64.1466, lon: -21.9426 },
}

type Row = {
  tz: string
  moonrise: string | null
  moonset: string | null
  transit: string
  sunrise: string
  sunset: string
  civilDawn: string
  civilDusk: string
  allDay?: 'up' | 'down'
}

// 로컬 시각 HH:MM (관측지 시간대)
const EXPECTED: Record<keyof typeof CITIES, Record<string, Row>> = {
  seoul: {
    '2026-12-08': { tz: 'Asia/Seoul', moonrise: '06:54', moonset: '16:15', transit: '11:36', sunrise: '07:34', sunset: '17:14', civilDawn: '07:05', civilDusk: '17:43' },
    '2026-12-24': { tz: 'Asia/Seoul', moonrise: '17:19', moonset: '07:58', transit: '00:04', sunrise: '07:44', sunset: '17:19', civilDawn: '07:15', civilDusk: '17:48' },
  },
  sydney: {
    '2026-12-08': { tz: 'Australia/Sydney', moonrise: '04:28', moonset: '19:29', transit: '11:56', sunrise: '05:37', sunset: '19:57', civilDawn: '05:08', civilDusk: '20:26' },
    '2026-12-24': { tz: 'Australia/Sydney', moonrise: '20:37', moonset: '05:12', transit: '00:22', sunrise: '05:42', sunset: '20:07', civilDawn: '05:13', civilDusk: '20:36' },
  },
  reykjavik: {
    // 삭 직전, 남중고도 -1° → 하루 종일 뜨지 않음
    '2026-12-08': { tz: 'Atlantic/Reykjavik', moonrise: null, moonset: null, transit: '12:53', sunrise: '11:03', sunset: '15:36', civilDawn: '09:48', civilDusk: '16:50', allDay: 'down' },
    // 동지 무렵 보름달(적위 +28°) → 하루 종일 지지 않음
    '2026-12-24': { tz: 'Atlantic/Reykjavik', moonrise: null, moonset: null, transit: '01:27', sunrise: '11:23', sunset: '15:31', civilDawn: '10:04', civilDusk: '16:51', allDay: 'up' },
  },
}

/** 로컬 HH:MM → 분, 반올림 비교 (±1분 허용) */
function minutesOf(d: Date | null, tz: string): number | null {
  if (!d) return null
  const s = d.toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  const [h, m, sec] = s.split(':').map(Number)
  return h * 60 + m + sec / 60
}
const hm = (s: string | null) => (s ? Number(s.slice(0, 2)) * 60 + Number(s.slice(3)) : null)

function expectClose(actual: Date | null, expected: string | null, tz: string) {
  const a = minutesOf(actual, tz)
  const e = hm(expected)
  if (e === null) return expect(a).toBeNull()
  expect(a).not.toBeNull()
  expect(Math.abs(a! - e)).toBeLessThanOrEqual(1)
}

describe.each(Object.entries(EXPECTED))('%s', (city, days) => {
  const loc = CITIES[city as keyof typeof CITIES]
  it.each(Object.entries(days))('%s', (ymd, row) => {
    const tz = timezoneOf(loc.lat, loc.lon)
    expect(tz).toBe(row.tz)
    // 관측지 로컬 정오를 '오늘'로
    const a = getAlmanac(new Date(`${ymd}T12:00:00${offsetOf(tz)}`), loc, tz)
    expectClose(a.events.moonrise, row.moonrise, tz)
    expectClose(a.events.moonset, row.moonset, tz)
    expectClose(a.events.moonTransit, row.transit, tz)
    expectClose(a.events.sunrise, row.sunrise, tz)
    expectClose(a.events.sunset, row.sunset, tz)
    expectClose(a.events.civilDawn, row.civilDawn, tz)
    expectClose(a.events.civilDusk, row.civilDusk, tz)
    expect(a.moonAllDay).toBe(row.allDay ?? null)
  })
})

function offsetOf(tz: string) {
  return { 'Asia/Seoul': '+09:00', 'Australia/Sydney': '+11:00', 'Atlantic/Reykjavik': 'Z' }[tz]
}

describe('공통 사건 (관측지 무관)', () => {
  const a = getAlmanac(new Date('2026-12-08T03:00:00Z'), CITIES.seoul, 'Asia/Seoul')

  it('다가오는 주요 위상 (USNO 공개 시각과 분 단위 일치)', () => {
    const iso = a.quarters.map((q) => [q.phase, q.date.toISOString().slice(0, 16)])
    expect(iso).toEqual([
      ['new', '2026-12-09T00:52'],
      ['firstQuarter', '2026-12-17T05:43'],
      ['full', '2026-12-24T01:28'],
      ['lastQuarter', '2026-12-30T19:00'],
    ])
  })

  it('12/24 보름달은 근지점 부근 → 슈퍼문 판정', () => {
    expect(a.fullMoon.isCurrent).toBe(false)
    expect(a.fullMoon.date.toISOString().slice(0, 16)).toBe('2026-12-24T01:28')
  })

  it('음력: 2026-12-08 = 병오년 10월 30일, 12-09 = 11월 1일(삭일)', () => {
    expect(a.lunar).toMatchObject({ year: 2026, month: 10, day: 30, isLeapMonth: false, secha: '병오' })
    const b = getAlmanac(new Date('2026-12-09T03:00:00Z'), CITIES.seoul, 'Asia/Seoul')
    expect(b.lunar).toMatchObject({ month: 11, day: 1 })
  })
})

describe('24시간 구간', () => {
  it('Seoul 12/24: 달은 자정~월몰, 월출~자정 두 구간', () => {
    const a = getAlmanac(new Date('2026-12-24T03:00:00Z'), CITIES.seoul, 'Asia/Seoul')
    expect(a.moonUp).toHaveLength(2)
    expect(a.moonUp[0][0].getTime()).toBe(a.dayStart.getTime())
    expect(a.moonUp[1][1].getTime()).toBe(a.dayEnd.getTime())
    expect(a.sunUp).toHaveLength(1)
  })
  it('Reykjavik 12/24: 달은 하루 종일 위', () => {
    const a = getAlmanac(new Date('2026-12-24T12:00:00Z'), CITIES.reykjavik, 'Atlantic/Reykjavik')
    expect(a.moonUp).toEqual([[a.dayStart, a.dayEnd]])
  })
})
