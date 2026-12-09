/**
 * 태양계 (지구본에서 멀리 줌아웃했을 때) — 행성의 실제 위치·궤도.
 * 좌표: 일심 황도(J2000 황도면), AU. x = 춘분점, z = 황도 북극.
 */
import * as A from 'astronomy-engine'
import type { Vec3 } from './moon'

export type PlanetKey = 'mercury' | 'venus' | 'earth' | 'mars' | 'jupiter' | 'saturn' | 'uranus' | 'neptune'

export interface PlanetInfo {
  key: PlanetKey
  body: A.Body
  /** 공전 주기(일) */
  period: number
  /** 실제 반지름(km) */
  radiusKm: number
}

export const PLANETS: PlanetInfo[] = [
  { key: 'mercury', body: A.Body.Mercury, period: 87.969, radiusKm: 2440 },
  { key: 'venus', body: A.Body.Venus, period: 224.701, radiusKm: 6052 },
  { key: 'earth', body: A.Body.Earth, period: 365.256, radiusKm: 6371 },
  { key: 'mars', body: A.Body.Mars, period: 686.98, radiusKm: 3390 },
  { key: 'jupiter', body: A.Body.Jupiter, period: 4332.59, radiusKm: 69911 },
  { key: 'saturn', body: A.Body.Saturn, period: 10759.22, radiusKm: 58232 },
  { key: 'uranus', body: A.Body.Uranus, period: 30688.5, radiusKm: 25362 },
  { key: 'neptune', body: A.Body.Neptune, period: 60182, radiusKm: 24622 },
]

let eqjToEcl: A.RotationMatrix | null = null
function toEcliptic(v: A.Vector): Vec3 {
  eqjToEcl ??= A.Rotation_EQJ_ECL()
  const r = A.RotateVector(eqjToEcl, v)
  return [r.x, r.y, r.z]
}

/** 행성의 일심 황도 위치(AU) */
export function planetPosition(body: A.Body, date: Date | A.AstroTime): Vec3 {
  const t = date instanceof Date ? A.MakeTime(date) : date
  return toEcliptic(A.HelioVector(body, t))
}

/** 지구에서 본 달 위치(AU, 황도) */
export function moonFromEarth(date: Date): Vec3 {
  return toEcliptic(A.GeoMoon(A.MakeTime(date)))
}

export interface SolarState {
  date: Date
  planets: { key: PlanetKey; pos: Vec3 }[]
  moon: Vec3
}

export function getSolarState(date: Date): SolarState {
  const t = A.MakeTime(date)
  return {
    date,
    planets: PLANETS.map((p) => ({ key: p.key, pos: planetPosition(p.body, t) })),
    moon: moonFromEarth(date),
  }
}

/**
 * 궤도 한 바퀴 (지금 위치에서 시작해 공전 주기 동안 샘플). 바깥 행성도 실제 섭동 궤도 그대로.
 * 무거우니 날짜가 크게 바뀔 때만 다시 계산할 것.
 */
export function orbitPath(info: PlanetInfo, date: Date, samples = 180): Vec3[] {
  const t0 = A.MakeTime(date)
  const pts: Vec3[] = []
  for (let i = 0; i <= samples; i++) pts.push(planetPosition(info.body, t0.AddDays((i / samples) * info.period)))
  return pts
}

/** 일심 황도(AU) → three (x = 황도 x, y = 황도 북, z = −황도 y) */
export function eclToThree(v: Vec3, s = 1): Vec3 {
  return [v[0] * s, v[2] * s, -v[1] * s]
}

/** 지구 고정(ECEF) 방향 → 황도 방향 — 지구본 카메라 방향을 태양계 시점으로 이어 받을 때 */
export function ecefToEcliptic(v: Vec3, date: Date): Vec3 {
  const t = A.MakeTime(date)
  const g = A.SiderealTime(t) * 15 * (Math.PI / 180)
  const c = Math.cos(g), s = Math.sin(g)
  const eqd = new A.Vector(c * v[0] - s * v[1], s * v[0] + c * v[1], v[2], t)
  return toEcliptic(A.RotateVector(A.Rotation_EQD_EQJ(t), eqd))
}

/** 달 궤도 한 바퀴 (지구 중심, AU, 황도) */
export function moonOrbitPath(date: Date, samples = 120): Vec3[] {
  const t0 = A.MakeTime(date)
  const pts: Vec3[] = []
  for (let i = 0; i <= samples; i++) pts.push(toEcliptic(A.GeoMoon(t0.AddDays((i / samples) * 27.321661))))
  return pts
}

/** 토성 자전축(고리 법선) — IAU 극 방향, 황도 */
export function saturnPole(date: Date): Vec3 {
  const a = A.RotationAxis(A.Body.Saturn, A.MakeTime(date))
  return toEcliptic(new A.Vector(a.north.x, a.north.y, a.north.z, A.MakeTime(date)))
}

export const SUN_RADIUS_AU = 696000 / A.KM_PER_AU
export const KM_PER_AU = A.KM_PER_AU
