/**
 * 관측지 시간대 — 위경도 → IANA 시간대, 그리고 그 시간대 기준 날짜 경계.
 * 모든 "오늘"(월출·월몰·음력 날짜)은 브라우저가 아니라 관측지 시간대 기준이다.
 */
import tzlookup from 'tz-lookup'

export interface ZonedParts {
  year: number
  month: number // 1-12
  day: number
  hour: number
  minute: number
  second: number
}

/** 위경도의 IANA 시간대. 바다 한가운데 등 실패하면 경도 기반 Etc/GMT±N 폴백 */
export function timezoneOf(lat: number, lon: number): string {
  try {
    return tzlookup(lat, lon)
  } catch {
    const off = Math.round(lon / 15)
    if (off === 0) return 'UTC'
    // Etc/GMT 부호는 반대 (Etc/GMT-9 = UTC+9)
    return `Etc/GMT${off > 0 ? '-' : '+'}${Math.abs(off)}`
  }
}

const dtfCache = new Map<string, Intl.DateTimeFormat>()
function partsFormatter(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
    dtfCache.set(tz, f)
  }
  return f
}

export function zonedParts(date: Date, tz: string): ZonedParts {
  const p: Record<string, number> = {}
  for (const { type, value } of partsFormatter(tz).formatToParts(date)) {
    if (type !== 'literal') p[type] = Number(value)
  }
  return { year: p.year, month: p.month, day: p.day, hour: p.hour % 24, minute: p.minute, second: p.second }
}

/** tz의 UTC 오프셋(분). 예: Asia/Seoul → +540 */
export function tzOffsetMinutes(date: Date, tz: string): number {
  const p = zonedParts(date, tz)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000)
}

/** tz의 벽시계 시각(Y-M-D h:m) → 실제 순간. DST 경계는 두 번 보정으로 수렴 */
export function zonedTimeToDate(y: number, m: number, d: number, h: number, min: number, tz: string): Date {
  const wall = Date.UTC(y, m - 1, d, h, min)
  let t = wall - tzOffsetMinutes(new Date(wall), tz) * 60000
  t = wall - tzOffsetMinutes(new Date(t), tz) * 60000
  return new Date(t)
}

/** date가 속한 관측지 로컬 날짜의 00:00 */
export function startOfZonedDay(date: Date, tz: string): Date {
  const p = zonedParts(date, tz)
  return zonedTimeToDate(p.year, p.month, p.day, 0, 0, tz)
}

/** 다음 로컬 날짜의 00:00 (DST로 23/25시간인 날도 정확) */
export function startOfNextZonedDay(dayStart: Date, tz: string): Date {
  const p = zonedParts(new Date(dayStart.getTime() + 36 * 3600e3), tz)
  return zonedTimeToDate(p.year, p.month, p.day, 0, 0, tz)
}

/** 두 순간이 tz 기준 같은 날인지 */
export function sameZonedDay(a: Date, b: Date, tz: string): boolean {
  const x = zonedParts(a, tz)
  const y = zonedParts(b, tz)
  return x.year === y.year && x.month === y.month && x.day === y.day
}
