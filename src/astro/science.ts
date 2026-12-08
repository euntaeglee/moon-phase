/**
 * '달의 과학' 다이어그램용 계산 (PLAN §4) — 모든 수치는 astronomy-engine에서.
 */
import * as A from 'astronomy-engine'
import { type Location, getDayEvents } from './moon'
import { startOfNextZonedDay, startOfZonedDay } from './time'

export const SIDEREAL_MONTH = 27.321661 // days
export const ORBIT_INCLINATION = 5.145 // deg (백도와 황도)

/** 칭동 궤적: start부터 step일 간격 n개 (보이는 면 중심의 위도·경도 치우침, °) */
export function librationTrack(start: Date, days = 30, step = 0.5): { date: Date; lat: number; lon: number }[] {
  const out = []
  for (let d = 0; d <= days; d += step) {
    const date = new Date(start.getTime() + d * 86400e3)
    const l = A.Libration(date)
    out.push({ date, lat: l.elat, lon: l.elon })
  }
  return out
}

/** 다음 근지점·원지점 n개 */
export function nextApsides(date: Date, n = 4): { kind: 'perigee' | 'apogee'; date: Date; distanceKm: number }[] {
  const out = []
  let a = A.SearchLunarApsis(date)
  for (let i = 0; i < n; i++) {
    out.push({ kind: a.kind === A.ApsisKind.Pericenter ? ('perigee' as const) : ('apogee' as const), date: a.time.date, distanceKm: a.dist_km })
    a = A.NextLunarApsis(a)
  }
  return out
}

export type EclipseType = 'penumbral' | 'partial' | 'total' | 'annular' | 'hybrid'

export interface EclipseItem {
  body: 'lunar' | 'solar'
  kind: EclipseType
  date: Date
}

const kindOf = (k: A.EclipseKind): EclipseType => k.toLowerCase() as EclipseType

/** 다음 월식·일식(전 지구) n개씩 합쳐 날짜순 */
export function nextEclipses(date: Date, n = 3): EclipseItem[] {
  const out: EclipseItem[] = []
  let l = A.SearchLunarEclipse(date)
  for (let i = 0; i < n; i++) {
    out.push({ body: 'lunar', kind: kindOf(l.kind), date: l.peak.date })
    l = A.NextLunarEclipse(l.peak)
  }
  let s = A.SearchGlobalSolarEclipse(date)
  for (let i = 0; i < n; i++) {
    out.push({ body: 'solar', kind: kindOf(s.kind), date: s.peak.date })
    s = A.NextGlobalSolarEclipse(s.peak)
  }
  return out.sort((a, b) => a.date.getTime() - b.date.getTime())
}

/** 달의 황위(°) — 백도 경사 때문에 ±5.1° 안에서 오르내림. 0 근처(교점)에서 삭·망이면 식 */
export function moonEclipticLatitude(date: Date): number {
  return A.EclipticGeoMoon(A.MakeTime(date)).lat
}

/** 관측지 로컬 날짜로 n일 동안의 월출 시각 (그날 월출이 없으면 null) — '매일 약 50분 늦게' */
export function moonriseSeries(from: Date, n: number, loc: Location, tz: string): { day: Date; rise: Date | null }[] {
  const out = []
  let day = startOfZonedDay(from, tz)
  for (let i = 0; i < n; i++) {
    const next = startOfNextZonedDay(day, tz)
    out.push({ day, rise: getDayEvents(day, loc, next).moonrise })
    day = next
  }
  return out
}

/** 이웃한 월출 사이 평균 지연(분) */
export function meanRiseDelay(series: { rise: Date | null }[]): number {
  const r = series.map((s) => s.rise).filter((d): d is Date => d !== null)
  if (r.length < 2) return NaN
  const total = (r[r.length - 1].getTime() - r[0].getTime()) / 60000
  const days = (r[r.length - 1].getTime() - r[0].getTime()) / 86400e3
  // 매일 1440분 + 지연
  return (total - Math.round(days) * 1440) / Math.round(days)
}
