/**
 * 달 표면에서 본 하늘 — 셀레노그래픽 위경도의 한 지점에 서 있을 때의 해·지구 방향과 별 회전.
 * 로컬 좌표는 지구 쪽 씬과 같다: x = 동, y = 위, z = 남 (−z = 북), 1단위 = 1m.
 * 달 자세는 IAU 자전 모델(moonAxesEqj) → 칭동 때문에 지구도 하늘에서 조금씩 흔들린다.
 */
import * as A from 'astronomy-engine'
import type { Vec3 } from './moon'
import { type Mat3, moonAxesEqj } from './sky'

export const MOON_RADIUS_M = 1_737_400
const DEG = Math.PI / 180

export interface LunarSite {
  key: string
  /** 셀레노그래픽 위도·동경(°) */
  lat: number
  lon: number
}

/** 걸어 볼 곳 — 착륙지·대표 지형 */
export const LUNAR_SITES: LunarSite[] = [
  { key: 'apollo11', lat: 0.674, lon: 23.473 },
  { key: 'apollo15', lat: 26.132, lon: 3.634 },
  { key: 'apollo17', lat: 20.191, lon: 30.772 },
  { key: 'tycho', lat: -43.31, lon: -11.36 },
  { key: 'copernicus', lat: 9.62, lon: -20.08 },
  { key: 'shackleton', lat: -89.9, lon: 0 },
  { key: 'farside', lat: 0, lon: 180 },
]

export interface LunarSky {
  /** 해 방향 (로컬 단위벡터) */
  sun: Vec3
  /** 지구 방향 (로컬 단위벡터) */
  earth: Vec3
  sunAlt: number
  earthAlt: number
  earthAz: number
  /** 지구 중심까지 거리(km) */
  earthKm: number
  /** 지구 조명률 0~1 (달에서 본 '지구의 위상' — 달 위상의 거의 반대) */
  earthIllum: number
  /** J2000 적도(EQJ) → 로컬 회전 (별 필드용) */
  eqj: Mat3
  /** 지구 몸체(ECEF: x = 그리니치, z = 북극) → 로컬 회전 (지구 자전·대륙 위치) */
  earthBody: Mat3
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}

/** 현장 지평 기저(EQJ): 동·위·북 */
function siteBasis(date: Date, latDeg: number, lonDeg: number) {
  const { X, Y, P } = moonAxesEqj(date)
  const la = latDeg * DEG
  const lo = lonDeg * DEG
  const cl = Math.cos(la), sl = Math.sin(la), co = Math.cos(lo), so = Math.sin(lo)
  const lin = (a: number, b: number, c: number): Vec3 => [a * X[0] + b * Y[0] + c * P[0], a * X[1] + b * Y[1] + c * P[1], a * X[2] + b * Y[2] + c * P[2]]
  const up = lin(cl * co, cl * so, sl)
  const east = lin(-so, co, 0)
  const north = lin(-sl * co, -sl * so, cl)
  return { up, east, north }
}

export function lunarSky(date: Date, latDeg: number, lonDeg: number): LunarSky {
  const time = A.MakeTime(date)
  const { up, east, north } = siteBasis(date, latDeg, lonDeg)
  // EQJ 벡터 → 로컬 (x=동, y=위, z=남)
  const toLocal = (v: Vec3): Vec3 => [dot(v, east), dot(v, up), -dot(v, north)]
  const m = A.GeoVector(A.Body.Moon, time, true)
  const s = A.GeoVector(A.Body.Sun, time, true)
  const moonV: Vec3 = [m.x, m.y, m.z]
  const sunFromMoon: Vec3 = [s.x - m.x, s.y - m.y, s.z - m.z]
  const earthFromMoon: Vec3 = [-m.x, -m.y, -m.z]
  const sun = norm(toLocal(sunFromMoon))
  const earth = norm(toLocal(earthFromMoon))
  // 지구 조명률: 지구에서 본 해와 달 사이 각 → 달에서 본 지구의 위상각 = π − 이각
  const cosPhase = dot(norm([s.x, s.y, s.z]), norm(moonV)) // 지구 중심에서 해·달 사이
  const earthIllum = (1 + cosPhase) / 2
  const eqj: Mat3 = [east[0], east[1], east[2], up[0], up[1], up[2], -north[0], -north[1], -north[2]]
  // 지구 몸체 → EQJ: ECEF를 항성시만큼 돌려 EQD, 다시 EQD → EQJ
  const gast = A.SiderealTime(time) * 15 * DEG
  const rot = A.Rotation_EQD_EQJ(time)
  const ecefToEqj = (v: Vec3): Vec3 => {
    const c = Math.cos(gast), sn = Math.sin(gast)
    const eqd = new A.Vector(c * v[0] - sn * v[1], sn * v[0] + c * v[1], v[2], time)
    const r = A.RotateVector(rot, eqd)
    return [r.x, r.y, r.z]
  }
  const ex = toLocal(ecefToEqj([1, 0, 0]))
  const ey = toLocal(ecefToEqj([0, 1, 0]))
  const ez = toLocal(ecefToEqj([0, 0, 1]))
  const earthBody: Mat3 = [ex[0], ey[0], ez[0], ex[1], ey[1], ez[1], ex[2], ey[2], ez[2]]
  const altAz = (v: Vec3) => [Math.asin(Math.max(-1, Math.min(1, v[1]))) / DEG, ((Math.atan2(v[0], -v[2]) / DEG) + 360) % 360]
  const [sunAlt] = altAz(sun)
  const [earthAlt, earthAz] = altAz(earth)
  return { sun, earth, sunAlt, earthAlt, earthAz, earthKm: Math.hypot(m.x, m.y, m.z) * A.KM_PER_AU, earthIllum, eqj, earthBody }
}

/**
 * 보기용 해 방향 — 실제 해가 낮거나 지평선 아래여도 최소 고도(°)까지 띄운다 (방위는 실제 그대로).
 * 달 걷기 화면은 실시간이 밤이어도 지형이 보이게 이 방향으로 조명한다. 지구의 위상은 실제 해로 계산.
 */
export function viewSun(sun: Vec3, minAltDeg = 18): Vec3 {
  const alt = Math.asin(Math.max(-1, Math.min(1, sun[1])))
  const min = minAltDeg * DEG
  if (alt >= min) return sun
  const h = Math.hypot(sun[0], sun[2])
  // 해가 거의 천정/천저라 방위가 없으면 남쪽에서
  const ex = h > 1e-6 ? sun[0] / h : 0
  const ez = h > 1e-6 ? sun[2] / h : 1
  return [ex * Math.cos(min), Math.sin(min), ez * Math.cos(min)]
}
