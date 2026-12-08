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

/**
 * 관측지 로컬 날짜 [dayStart, dayEnd) 안의 월출·월몰·남중·일출·일몰·시민박명.
 * dayStart/dayEnd는 time.ts의 startOfZonedDay / startOfNextZonedDay로 만든다 (DST로 23·25시간인 날 대응).
 */
export function getDayEvents(dayStart: Date, loc: Location, dayEnd?: Date): DayEvents {
  const obs = observerOf(loc)
  const t0 = A.MakeTime(dayStart)
  const end = (dayEnd ?? new Date(dayStart.getTime() + 86400e3)).getTime()
  const span = (end - dayStart.getTime()) / 86400e3
  const inDay = (t: A.AstroTime | null) => (t && t.date.getTime() < end ? t.date : null)

  const transit = A.SearchHourAngle(A.Body.Moon, obs, 0, t0)
  return {
    moonrise: inDay(A.SearchRiseSet(A.Body.Moon, obs, +1, t0, span)),
    moonset: inDay(A.SearchRiseSet(A.Body.Moon, obs, -1, t0, span)),
    moonTransit: inDay(transit.time),
    sunrise: inDay(A.SearchRiseSet(A.Body.Sun, obs, +1, t0, span)),
    sunset: inDay(A.SearchRiseSet(A.Body.Sun, obs, -1, t0, span)),
    civilDawn: inDay(A.SearchAltitude(A.Body.Sun, obs, +1, t0, span, -6)),
    civilDusk: inDay(A.SearchAltitude(A.Body.Sun, obs, -1, t0, span, -6)),
  }
}

/** 남중 시 달의 고도(°) — 정보 패널 보조값 */
export function transitAltitude(transit: Date, loc: Location): number {
  return bodyHorizon(A.Body.Moon, transit, observerOf(loc)).altitude
}

/** 다음 월출(또는 월몰)까지 — 달이 화면/지평선 아래일 때 안내용 */
export function nextRiseSet(date: Date, loc: Location, direction: 1 | -1): Date | null {
  const t = A.SearchRiseSet(A.Body.Moon, observerOf(loc), direction, A.MakeTime(date), 2)
  return t ? t.date : null
}

export interface LookTarget {
  /** 바라볼 방위/고도 (°) */
  azimuth: number
  altitude: number
  /** 달이 지금 지평선 아래인지 */
  below: boolean
  /** 지평선 아래면 다음 월출 시각 (48시간 안) */
  rise: Date | null
}

/** 지평선 아래일 때 시선 고도 — 월출 방위의 지평선이 화면 아래쪽 1/3쯤 오도록 */
export const BELOW_HORIZON_LOOK_ALT = 4

/**
 * 하강 연출(DESCENT)이 끝날 때 카메라가 바라볼 곳 (PLAN §2.5).
 * 달이 떠 있으면 달, 지평선 아래면 다음 월출 방위의 지평선.
 */
export function moonLookTarget(date: Date, loc: Location): LookTarget {
  const obs = observerOf(loc)
  const now = bodyHorizon(A.Body.Moon, date, obs)
  if (now.altitude > 0) return { azimuth: now.azimuth, altitude: now.altitude, below: false, rise: null }
  const rise = nextRiseSet(date, loc, 1)
  const az = rise ? bodyHorizon(A.Body.Moon, rise, obs).azimuth : now.azimuth
  return { azimuth: az, altitude: BELOW_HORIZON_LOOK_ALT, below: true, rise }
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


/**
 * 관측자가 달을 바라볼 때 밝은 가장자리가 향하는 방향 (°).
 * 0 = 위(천정 쪽), 90 = 오른쪽, 180 = 아래, 270 = 왼쪽 — 화면 기준 시계방향.
 * 해 방향을 달 방향에 수직인 하늘 평면으로 투영해 구한다 → 위상 아이콘 회전에 사용.
 * (북반구 초저녁 초승달은 ~오른쪽 아래, 남반구에선 왼쪽으로 뒤집힌다)
 */
export function brightLimbAngle(moonDir: Vec3, sunDir: Vec3): number {
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const sub = (a: Vec3, b: Vec3, k: number): Vec3 => [a[0] - b[0] * k, a[1] - b[1] * k, a[2] - b[2] * k]
  const norm = (a: Vec3): Vec3 => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1
    return [a[0] / l, a[1] / l, a[2] / l]
  }
  const f = norm(moonDir)
  // 화면 위 = 천정을 시선에 수직으로 투영 (달이 천정 근처면 북쪽을 위로)
  let up = sub([0, 1, 0], f, f[1])
  if (Math.hypot(up[0], up[1], up[2]) < 1e-6) up = sub([0, 0, -1], f, -f[2])
  up = norm(up)
  // 오른쪽 = f × up
  const right: Vec3 = [f[1] * up[2] - f[2] * up[1], f[2] * up[0] - f[0] * up[2], f[0] * up[1] - f[1] * up[0]]
  const s = sub(sunDir, f, dot(sunDir, f))
  const deg = (Math.atan2(dot(s, right), dot(s, up)) * 180) / Math.PI
  return (deg + 360) % 360
}

export interface DayPhase {
  date: Date
  illumination: number
  waxing: boolean
}

/** start부터 하루 간격 n개의 위상 (위치 무관, 타임 스크러버 썸네일 띠) */
export function dailyPhases(start: Date, n: number): DayPhase[] {
  const out: DayPhase[] = []
  for (let i = 0; i < n; i++) {
    const date = new Date(start.getTime() + i * 86400e3)
    const elong = A.MoonPhase(date)
    out.push({ date, illumination: A.Illumination(A.Body.Moon, date).phase_fraction, waxing: elong < 180 })
  }
  return out
}

/** [start, end] 안의 주요 위상(삭·상현·망·하현) */
export function quartersBetween(start: Date, end: Date): QuarterEvent[] {
  const out: QuarterEvent[] = []
  let mq = A.SearchMoonQuarter(start)
  while (mq.time.date.getTime() <= end.getTime()) {
    out.push({ phase: QUARTER_KEYS[mq.quarter], date: mq.time.date })
    mq = A.NextMoonQuarter(mq)
  }
  return out
}
