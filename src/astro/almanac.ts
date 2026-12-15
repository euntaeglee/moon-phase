/**
 * 정보 패널용 '하루치' 계산 묶음.
 * getMoonState(초 단위로 변함)와 달리, 관측지 로컬 날짜·위치가 바뀔 때만 다시 계산하면 되는 값들.
 */
import { type DayEvents, type Location, type QuarterEvent, getDayEvents, getMoonState, nextRiseSet, transitAltitude, upcomingQuarters } from './moon'
import { type ApsisEvent, type FullMoonInfo, type LunarEclipseEvent, currentOrNextFullMoon, nextLunarEclipse, orbitContext } from './events'
import { type KoreanLunarDate, koreanLunarDate } from './lunar'
import { type ShowerOutlook, showerOutlook } from './meteors'
import { startOfNextZonedDay, startOfZonedDay, tzOffsetMinutes } from './time'

export type Interval = [Date, Date]

/** 시작 시점의 위/아래 상태와 그날의 상승·하강 순간으로 '위에 있는 구간'을 만든다 */
export function upIntervals(start: Date, end: Date, upAtStart: boolean, ups: (Date | null)[], downs: (Date | null)[]): Interval[] {
  const marks = [
    ...ups.filter((d): d is Date => !!d).map((d) => ({ t: d.getTime(), up: true })),
    ...downs.filter((d): d is Date => !!d).map((d) => ({ t: d.getTime(), up: false })),
  ].sort((a, b) => a.t - b.t)
  const out: Interval[] = []
  let from: number | null = upAtStart ? start.getTime() : null
  for (const m of marks) {
    if (m.up && from === null) from = m.t
    else if (!m.up && from !== null) {
      out.push([new Date(from), new Date(m.t)])
      from = null
    }
  }
  if (from !== null) out.push([new Date(from), end])
  return out
}

export interface Almanac {
  tz: string
  dayStart: Date
  dayEnd: Date
  events: DayEvents
  moonTransitAltitude: number | null
  /** 오늘 [dayStart, dayEnd) 중 달·해가 지평선 위에 있는 구간 / 해 고도 > -6°(시민박명 포함) 구간 — 24시간 타임라인용 */
  moonUp: Interval[]
  sunUp: Interval[]
  civilLight: Interval[]
  /** 고위도: 하루 종일 월출·월몰이 없을 때 — 'up'(지지 않음) / 'down'(뜨지 않음) */
  moonAllDay: 'up' | 'down' | null
  /** 오늘 월출/월몰이 없거나 이미 지났을 때 보여줄 다음 월출/월몰 */
  nextMoonrise: Date | null
  nextMoonset: Date | null
  quarters: QuarterEvent[]
  fullMoon: FullMoonInfo & { isCurrent: boolean }
  orbit: { perigee: ApsisEvent; apogee: ApsisEvent; next: ApsisEvent }
  eclipse: LunarEclipseEvent
  lunar: KoreanLunarDate | null
  /** 활동 중이거나 다음에 오는 유성우 */
  meteors: ShowerOutlook
}

/** 하루치 계산 키 — 이 값이 같으면 getAlmanac 결과를 재사용 */
export function almanacKey(date: Date, loc: Location, tz: string): string {
  return `${startOfZonedDay(date, tz).getTime()}|${loc.lat.toFixed(4)}|${loc.lon.toFixed(4)}|${tz}`
}

export function getAlmanac(date: Date, loc: Location, tz: string): Almanac {
  const dayStart = startOfZonedDay(date, tz)
  const dayEnd = startOfNextZonedDay(dayStart, tz)
  const events = getDayEvents(dayStart, loc, dayEnd)
  const s0 = getMoonState(dayStart, loc)
  return {
    tz,
    dayStart,
    dayEnd,
    events,
    moonTransitAltitude: events.moonTransit ? transitAltitude(events.moonTransit, loc) : null,
    moonUp: upIntervals(dayStart, dayEnd, s0.horizon.altitude > 0, [events.moonrise], [events.moonset]),
    sunUp: upIntervals(dayStart, dayEnd, s0.sunHorizon.altitude > 0, [events.sunrise], [events.sunset]),
    civilLight: upIntervals(dayStart, dayEnd, s0.sunHorizon.altitude > -6, [events.civilDawn], [events.civilDusk]),
    moonAllDay: events.moonrise || events.moonset ? null : s0.horizon.altitude > 0 ? 'up' : 'down',
    nextMoonrise: nextRiseSet(date, loc, +1),
    nextMoonset: nextRiseSet(date, loc, -1),
    quarters: upcomingQuarters(date, 4),
    fullMoon: currentOrNextFullMoon(date),
    orbit: orbitContext(date),
    eclipse: nextLunarEclipse(date, loc),
    lunar: koreanLunarDate(date, tz),
    meteors: showerOutlook(date, loc, tzOffsetMinutes(date, tz)),
  }
}
