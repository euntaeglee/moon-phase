/**
 * 유성·유성우 — 주요 유성우 달력(IMO 기준값), 활동도(ZHR), 관측지에서 보이는 시간당 개수.
 *
 * - 활동 기간·극대는 태양 황경(λ☉)으로 적어서 해마다 그대로 쓴다.
 * - 활동도: ZHR(λ) = ZHRmax · 10^(−B·|λ−λmax|) (극대 앞뒤 B가 다름), 기간 밖은 0.
 * - 보이는 개수: HR = ZHR · sin(복사점 고도) · r^(lm − 6.5)  (r = 집단 지수, lm = 한계등급).
 * - 한계등급은 하늘 밝기(해 고도)와 달빛으로만 — 광공해는 모름 → 결과는 '맑고 어두운 곳' 기준.
 */
import * as A from 'astronomy-engine'
import { type Location, type Vec3, observerOf } from './moon'
import { applyMat3, eqjToLocal, raDecToVec } from './sky'

export type ShowerId = 'QUA' | 'LYR' | 'ETA' | 'SDA' | 'PER' | 'ORI' | 'LEO' | 'GEM' | 'URS'

export interface Shower {
  id: ShowerId
  /** 극대 무렵 복사점 (J2000, °) */
  ra: number
  dec: number
  /** 활동 시작·극대·끝 (태양 황경, °) */
  lStart: number
  lPeak: number
  lEnd: number
  zhr: number
  /** 극대 전·후 감쇠 (자릿수/°) */
  bRise: number
  bFall: number
  /** 집단 지수 — 클수록 어두운 유성 비율이 큼 */
  r: number
  /** 대기 진입 속도 (km/s) — 빠를수록 짧고 하얗게 */
  v: number
}

/** IMO Meteor Shower Calendar 기준 (활동 기간은 2026년 날짜를 태양 황경으로 환산) */
export const SHOWERS: readonly Shower[] = [
  { id: 'QUA', ra: 230, dec: 49, lStart: 276.2, lPeak: 283.15, lEnd: 291.5, zhr: 80, bRise: 1.8, bFall: 1.8, r: 2.1, v: 41 },
  { id: 'LYR', ra: 271, dec: 34, lStart: 24.1, lPeak: 32.32, lEnd: 39.7, zhr: 18, bRise: 0.22, bFall: 0.22, r: 2.1, v: 49 },
  { id: 'ETA', ra: 338, dec: -1, lStart: 29.0, lPeak: 45.5, lEnd: 66.7, zhr: 50, bRise: 0.08, bFall: 0.08, r: 2.4, v: 66 },
  { id: 'SDA', ra: 340, dec: -16, lStart: 109.7, lPeak: 127.0, lEnd: 149.9, zhr: 25, bRise: 0.09, bFall: 0.09, r: 3.2, v: 41 },
  { id: 'PER', ra: 48, dec: 58, lStart: 114.5, lPeak: 140.0, lEnd: 150.9, zhr: 100, bRise: 0.2, bFall: 0.4, r: 2.2, v: 59 },
  { id: 'ORI', ra: 95, dec: 16, lStart: 188.8, lPeak: 208.0, lEnd: 224.6, zhr: 20, bRise: 0.12, bFall: 0.12, r: 2.5, v: 66 },
  { id: 'LEO', ra: 152, dec: 22, lStart: 223.6, lPeak: 235.27, lEnd: 247.8, zhr: 15, bRise: 0.15, bFall: 0.15, r: 2.5, v: 70 },
  { id: 'GEM', ra: 112, dec: 33, lStart: 251.8, lPeak: 262.2, lEnd: 268.1, zhr: 150, bRise: 0.39, bFall: 0.81, r: 2.6, v: 35 },
  { id: 'URS', ra: 217, dec: 76, lStart: 265.0, lPeak: 270.7, lEnd: 274.2, zhr: 10, bRise: 0.6, bFall: 0.6, r: 3.0, v: 33 },
]

/** 산발 유성: 맑고 어두운 하늘(lm 6.5)에서 시간당 약 10개, 집단 지수 3 */
export const SPORADIC_HR = 10
const SPORADIC_R = 3.0
const SPORADIC_V = 30

/** a − b 를 −180~180°로 */
export const lonDiff = (a: number, b: number) => ((((a - b) % 360) + 540) % 360) - 180

/** 지심 겉보기 태양 황경 (°) */
export function solarLongitude(date: Date): number {
  return A.SunPosition(date).elon
}

/** 태양 황경 λ에서의 ZHR (활동 기간 밖이면 0) */
export function showerZhr(s: Shower, lambda: number): number {
  const fromStart = lonDiff(lambda, s.lStart)
  const toEnd = lonDiff(s.lEnd, lambda)
  // 기간이 황경 0°를 넘을 수도 있으니 차이로 판정 (어느 유성우도 기간이 180°를 넘지 않음)
  if (fromStart < 0 || toEnd < 0) return 0
  const d = lonDiff(lambda, s.lPeak)
  return s.zhr * Math.pow(10, -(d < 0 ? s.bRise : s.bFall) * Math.abs(d))
}

const smooth = (x: number, a: number, b: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** 달빛 세기 0~1 (지구 위 하늘 렌더와 같은 식): √조명률 · 지평선 위 정도 */
export function moonLight(illumination: number, moonAltDeg: number): number {
  return Math.sqrt(Math.max(0, illumination)) * smooth(moonAltDeg, -1, 4)
}

/** 맨눈 한계등급 — 어두운 하늘 6.5, 박명·달빛으로 낮아짐. 해가 −6°보다 높으면 유성은 안 보는 것으로(1 이하) */
export function limitingMag(sunAltDeg: number, light: number): number {
  const day = smooth(sunAltDeg, -18, -6)
  return Math.max(1, 6.5 - 3.5 * day - 1.6 * light)
}

/** 보이는 시간당 개수 */
export function hourlyRate(zhr: number, radiantAltDeg: number, lm: number, r: number): number {
  if (zhr <= 0 || radiantAltDeg <= 0 || lm <= 1) return 0
  return zhr * Math.sin((radiantAltDeg * Math.PI) / 180) * Math.pow(r, lm - 6.5)
}

export function sporadicRate(lm: number): number {
  return lm <= 1 ? 0 : SPORADIC_HR * Math.pow(SPORADIC_R, lm - 6.5)
}

interface SkyLight {
  sunAlt: number
  light: number
  lm: number
}

function skyLight(date: Date, obs: A.Observer): SkyLight {
  const alt = (b: A.Body) => {
    const eq = A.Equator(b, date, obs, true, true)
    return A.Horizon(date, obs, eq.ra, eq.dec).altitude
  }
  const sunAlt = alt(A.Body.Sun)
  const light = moonLight(A.Illumination(A.Body.Moon, date).phase_fraction, alt(A.Body.Moon))
  return { sunAlt, light, lm: limitingMag(sunAlt, light) }
}

export interface ActiveShower {
  shower: Shower
  zhr: number
  /** 복사점 방향 (로컬: x=동, y=위, z=남) */
  radiant: Vec3
  radiantAlt: number
  /** 보이는 시간당 개수 */
  hr: number
}

export interface MeteorSky {
  lm: number
  sporadicHr: number
  sporadicV: number
  showers: ActiveShower[]
}

/** 지금 이 자리 하늘의 유성 — 렌더러용 (활동 중인 유성우마다 복사점·시간당 개수) */
export function meteorSky(date: Date, loc: Location, lmOverride?: number): MeteorSky {
  const lm = lmOverride ?? skyLight(date, observerOf(loc)).lm
  const lambda = solarLongitude(date)
  const active = SHOWERS.map((s) => ({ s, zhr: showerZhr(s, lambda) })).filter((a) => a.zhr > 0.5)
  const m = active.length ? eqjToLocal(date, loc) : null
  const showers = active.map(({ s, zhr }) => {
    const radiant = applyMat3(m!, raDecToVec(s.ra, s.dec))
    const radiantAlt = (Math.asin(Math.max(-1, Math.min(1, radiant[1]))) * 180) / Math.PI
    return { shower: s, zhr, radiant, radiantAlt, hr: hourlyRate(zhr, radiantAlt, lm, s.r) }
  })
  return { lm, sporadicHr: sporadicRate(lm), sporadicV: SPORADIC_V, showers }
}

/** date 이후(포함) 처음 오는 극대 순간 */
export function nextPeak(s: Shower, date: Date): Date {
  // SearchSunLongitude는 탐색 범위가 길면 가까운 해를 건너뛸 수 있어, 대략 날짜 ±5일 안에서만 찾는다
  const ahead = (((s.lPeak - solarLongitude(date)) % 360) + 360) % 360
  const from = new Date(date.getTime() + Math.max(0, ahead / 0.9856 - 5) * 86400e3)
  const t = A.SearchSunLongitude(s.lPeak, from, 12)
  return t ? t.date : new Date(date.getTime() + (ahead / 0.9856) * 86400e3)
}

export type MoonInterference = 'low' | 'mid' | 'high'

export interface ShowerOutlook {
  shower: Shower
  /** 이번(활동 중이면 이번 기간의) 극대 */
  peak: Date
  active: boolean
  /** 활동 중일 때 '오늘 밤'(관측지 정오~다음 정오) 중 가장 많이 보이는 때 */
  tonight: { maxHr: number; at: Date; moon: MoonInterference } | null
}

const NIGHT_STEP_MIN = 20

/** 관측지 정오 기준 '오늘 밤' 시작 — 정오 전이면 전날 정오 */
function nightStart(date: Date, tzOffsetMin: number): Date {
  const local = date.getTime() + tzOffsetMin * 60e3
  const noon = Math.floor((local - 12 * 3600e3) / 86400e3) * 86400e3 + 12 * 3600e3
  return new Date(noon - tzOffsetMin * 60e3)
}

/**
 * 정보 패널용 — 활동 중인 유성우(여럿이면 오늘 밤 가장 많이 보이는 것), 없으면 다음 극대가 가장 가까운 것.
 * tzOffsetMin: 관측지 UTC 오프셋(분)
 */
export function showerOutlook(date: Date, loc: Location, tzOffsetMin: number): ShowerOutlook {
  const lambda = solarLongitude(date)
  const active = SHOWERS.filter((s) => showerZhr(s, lambda) > 0.5)
  if (active.length) {
    const obs = observerOf(loc)
    const start = nightStart(date, tzOffsetMin)
    const best = new Map<ShowerId, { hr: number; at: Date; light: number }>()
    for (let k = 0; k * NIGHT_STEP_MIN < 24 * 60; k++) {
      const t = new Date(start.getTime() + k * NIGHT_STEP_MIN * 60e3)
      const sl = skyLight(t, obs)
      if (sl.sunAlt > -6) continue
      const m = eqjToLocal(t, loc)
      const lam = solarLongitude(t)
      for (const s of active) {
        const y = applyMat3(m, raDecToVec(s.ra, s.dec))[1]
        const hr = hourlyRate(showerZhr(s, lam), (Math.asin(Math.max(-1, Math.min(1, y))) * 180) / Math.PI, sl.lm, s.r)
        const b = best.get(s.id)
        if (!b || hr > b.hr) best.set(s.id, { hr, at: t, light: sl.light })
      }
    }
    let pick = active[0]
    for (const s of active) if ((best.get(s.id)?.hr ?? 0) > (best.get(pick.id)?.hr ?? 0)) pick = s
    const b = best.get(pick.id)
    // 이번 기간의 극대: 극대가 지났으면 지난 극대, 아니면 다가올 극대
    const d = lonDiff(lambda, pick.lPeak)
    const peak = d > 0 ? nextPeak(pick, new Date(date.getTime() - (d / 0.9856 + 3) * 86400e3)) : nextPeak(pick, date)
    return {
      shower: pick,
      peak,
      active: true,
      tonight: b ? { maxHr: b.hr, at: b.at, moon: b.light < 0.25 ? 'low' : b.light < 0.6 ? 'mid' : 'high' } : null,
    }
  }
  let pick = SHOWERS[0]
  let at = nextPeak(pick, date)
  for (const s of SHOWERS.slice(1)) {
    const p = nextPeak(s, date)
    if (p < at) {
      pick = s
      at = p
    }
  }
  return { shower: pick, peak: at, active: false, tonight: null }
}
