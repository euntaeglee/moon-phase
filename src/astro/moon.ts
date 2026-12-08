/**
 * 달·해 계산 코어 — astronomy-engine 래퍼.
 * 렌더링·UI는 이 모듈의 결과만 사용한다 (계산 로직을 컴포넌트에 흩뿌리지 않기).
 */
import * as A from 'astronomy-engine'

export const SYNODIC_MONTH = 29.530588853 // days

export interface Location {
  lat: number
  lon: number
  /** meters above sea level */
  height?: number
}

/** 지평 좌표: 방위각(북=0°, 동=90°), 고도(°) */
export interface HorizonPos {
  azimuth: number
  altitude: number
}

/** 로컬 ENU 단위벡터 (x=East, y=Up, z=-North → three.js 오른손 좌표, 카메라 기본 -Z가 북쪽) */
export type Vec3 = [number, number, number]

export type PhaseKey =
  | 'new'
  | 'waxingCrescent'
  | 'firstQuarter'
  | 'waxingGibbous'
  | 'full'
  | 'waningGibbous'
  | 'lastQuarter'
  | 'waningCrescent'

export interface MoonState {
  date: Date
  /** 태양-달 황경 차 0~360 (0 삭, 90 상현, 180 망, 270 하현) */
  elongation: number
  /** 조명 비율 0~1 */
  illumination: number
  /** 위상각(°) — 지구에서 본 태양-달-지구 각 */
  phaseAngle: number
  phase: PhaseKey
  waxing: boolean
  /** 월령(일) — 직전 삭 이후 경과 */
  ageDays: number
  horizon: HorizonPos
  /** 관측자 기준 달 방향 (ENU, three.js 좌표) */
  direction: Vec3
  /** 관측자 기준 해 방향 (ENU, three.js 좌표) — 달 셰이딩 광원 방향 계산용 */
  sunDirection: Vec3
  sunHorizon: HorizonPos
  /** 지구 중심-달 중심 거리 (km) */
  distanceKm: number
  /** 겉보기 지름 (°) */
  apparentDiameterDeg: number
  /** 칭동: 보이는 면의 위도/경도 치우침 (°) */
  libration: { lat: number; lon: number }
  magnitude: number
}

export interface DayEvents {
  moonrise: Date | null
  moonset: Date | null
  /** 남중(정중) */
  moonTransit: Date | null
  sunrise: Date | null
  sunset: Date | null
  civilDawn: Date | null
  civilDusk: Date | null
}

export interface QuarterEvent {
  phase: 'new' | 'firstQuarter' | 'full' | 'lastQuarter'
  date: Date
}

const QUARTER_KEYS = ['new', 'firstQuarter', 'full', 'lastQuarter'] as const

export function observerOf(loc: Location): A.Observer {
  return new A.Observer(loc.lat, loc.lon, loc.height ?? 0)
}

/** 방위/고도 → three.js 좌표계 단위벡터 (x=동, y=위, z=남; 즉 북쪽은 -z) */
export function horizonToVec(h: HorizonPos): Vec3 {
  const az = (h.azimuth * Math.PI) / 180
  const alt = (h.altitude * Math.PI) / 180
  const c = Math.cos(alt)
  return [Math.sin(az) * c, Math.sin(alt), -Math.cos(az) * c]
}

function bodyHorizon(body: A.Body, date: Date, obs: A.Observer, refraction = true): HorizonPos {
  const eq = A.Equator(body, date, obs, true, true)
  const hor = A.Horizon(date, obs, eq.ra, eq.dec, refraction ? 'normal' : undefined)
  return { azimuth: hor.azimuth, altitude: hor.altitude }
}

export function phaseFromElongation(elong: number): PhaseKey {
  // 주요 위상(삭·상현·망·하현)은 ±~1일(약 ±12°) 범위로 좁게, 나머지는 사이 구간
  const tol = 12
  const near = (target: number) => {
    const d = Math.abs(((elong - target + 540) % 360) - 180)
    return d <= tol
  }
  if (near(0)) return 'new'
  if (near(90)) return 'firstQuarter'
  if (near(180)) return 'full'
  if (near(270)) return 'lastQuarter'
  if (elong < 90) return 'waxingCrescent'
  if (elong < 180) return 'waxingGibbous'
  if (elong < 270) return 'waningGibbous'
  return 'waningCrescent'
}

export function moonAgeDays(date: Date): number {
  let t = A.SearchMoonPhase(0, A.MakeTime(new Date(date.getTime() - 30 * 86400e3)), 31)
  if (!t) return (A.MoonPhase(date) / 360) * SYNODIC_MONTH
  // 30일 전부터 찾으면 직전 삭보다 하나 앞을 잡을 수 있음 → 보정
  const next = A.SearchMoonPhase(0, t.AddDays(1), 31)
  if (next && next.date.getTime() <= date.getTime()) t = next
  return (date.getTime() - t.date.getTime()) / 86400e3
}

export function getMoonState(date: Date, loc: Location): MoonState {
  const obs = observerOf(loc)
  const elongation = A.MoonPhase(date)
  const illum = A.Illumination(A.Body.Moon, date)
  const lib = A.Libration(date)
  const horizon = bodyHorizon(A.Body.Moon, date, obs)
  const sunHorizon = bodyHorizon(A.Body.Sun, date, obs)

  return {
    date,
    elongation,
    illumination: illum.phase_fraction,
    phaseAngle: illum.phase_angle,
    phase: phaseFromElongation(elongation),
    waxing: elongation < 180,
    ageDays: moonAgeDays(date),
    horizon,
    direction: horizonToVec(horizon),
    sunDirection: horizonToVec(sunHorizon),
    sunHorizon,
    distanceKm: lib.dist_km,
    apparentDiameterDeg: lib.diam_deg,
    libration: { lat: lib.elat, lon: lib.elon },
    magnitude: illum.mag,
  }
}

/** 해당 로컬 날짜(관측지 시간대 기준 00:00~24:00)의 월출·월몰·남중·일출·일몰 */
export function getDayEvents(dayStart: Date, loc: Location): DayEvents {
  const obs = observerOf(loc)
  const t0 = A.MakeTime(dayStart)
  const inDay = (t: A.AstroTime | null) =>
    t && t.date.getTime() - dayStart.getTime() < 86400e3 ? t.date : null

  const transit = A.SearchHourAngle(A.Body.Moon, obs, 0, t0)
  return {
    moonrise: inDay(A.SearchRiseSet(A.Body.Moon, obs, +1, t0, 1)),
    moonset: inDay(A.SearchRiseSet(A.Body.Moon, obs, -1, t0, 1)),
    moonTransit: inDay(transit.time),
    sunrise: inDay(A.SearchRiseSet(A.Body.Sun, obs, +1, t0, 1)),
    sunset: inDay(A.SearchRiseSet(A.Body.Sun, obs, -1, t0, 1)),
    civilDawn: inDay(A.SearchAltitude(A.Body.Sun, obs, +1, t0, 1, -6)),
    civilDusk: inDay(A.SearchAltitude(A.Body.Sun, obs, -1, t0, 1, -6)),
  }
}

/** 다음 월출(또는 월몰)까지 — 달이 화면/지평선 아래일 때 안내용 */
export function nextRiseSet(date: Date, loc: Location, direction: 1 | -1): Date | null {
  const t = A.SearchRiseSet(A.Body.Moon, observerOf(loc), direction, A.MakeTime(date), 2)
  return t ? t.date : null
}

/** date 이후 다가오는 주요 위상 n개 */
export function upcomingQuarters(date: Date, count = 4): QuarterEvent[] {
  const out: QuarterEvent[] = []
  let mq = A.SearchMoonQuarter(date)
  for (let i = 0; i < count; i++) {
    out.push({ phase: QUARTER_KEYS[mq.quarter], date: mq.time.date })
    mq = A.NextMoonQuarter(mq)
  }
  return out
}

export interface EclipseInfo {
  kind: 'penumbral' | 'partial' | 'total'
  peak: Date
}

export function nextLunarEclipse(date: Date): EclipseInfo {
  const e = A.SearchLunarEclipse(date)
  return { kind: e.kind as EclipseInfo['kind'], peak: e.peak.date }
}
