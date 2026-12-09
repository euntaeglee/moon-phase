/**
 * GLOBE 씬용 지심(地心) 계산 — 지구 고정 좌표(ECEF)에서 태양·달 방향과 직하점.
 *
 * 지구본은 회전시키지 않고 고정(경위도가 곧 메쉬 좌표)하고, 대신 태양·달 벡터를
 * 그리니치 항성시만큼 돌려 ECEF로 넣는다 → 낮/밤 경계와 달 위치가 실제와 일치.
 *
 * three.js 매핑 (globeToThree): ECEF (x→경도 0°, y→동경 90°, z→북극)
 *   three.x = ecef.y, three.y = ecef.z, three.z = ecef.x   (순환 치환 → 오른손 좌표 유지)
 *   즉 위(+y)가 북극, 카메라 기본 위치(+z)에서 경도 0° 자오선이 정면.
 */
import * as A from 'astronomy-engine'
import type { Vec3 } from './moon'
import { moonAxesEqj } from './sky'

export const EARTH_RADIUS_KM = 6371.0088

export interface GeoPoint {
  lat: number
  lon: number
}

const DEG = Math.PI / 180

/** 경위도 → ECEF 단위벡터 */
export function latLonToEcef(lat: number, lon: number): Vec3 {
  const la = lat * DEG
  const lo = lon * DEG
  return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)]
}

/** ECEF 벡터 → 경위도 (길이 무관) */
export function ecefToLatLon(v: Vec3): GeoPoint {
  const [x, y, z] = v
  return { lat: Math.atan2(z, Math.hypot(x, y)) / DEG, lon: Math.atan2(y, x) / DEG }
}

/** ECEF → three.js 지구본 좌표 (y=북극) */
export function globeToThree(v: Vec3): Vec3 {
  return [v[1], v[2], v[0]]
}

/** three.js 지구본 좌표 → ECEF */
export function threeToGlobe(v: Vec3): Vec3 {
  return [v[2], v[0], v[1]]
}

/** 경위도 → three.js 지구본 단위벡터 */
export function latLonToThree(lat: number, lon: number): Vec3 {
  return globeToThree(latLonToEcef(lat, lon))
}

/** three.js 지구본 위 점 → 경위도 */
export function threeToLatLon(v: Vec3): GeoPoint {
  return ecefToLatLon(threeToGlobe(v))
}

/** 겉보기 적도좌표(of-date) 벡터 → ECEF (그리니치 겉보기 항성시만큼 z축 회전) */
function eqdToEcef(v: A.Vector, time: A.AstroTime): Vec3 {
  const gast = A.SiderealTime(time) * 15 * DEG
  const c = Math.cos(gast)
  const s = Math.sin(gast)
  return [c * v.x + s * v.y, -s * v.x + c * v.y, v.z]
}

function geoEcef(body: A.Body, date: Date): { vec: Vec3; au: number } {
  const time = A.MakeTime(date)
  const eqj = A.GeoVector(body, time, true)
  const eqd = A.RotateVector(A.Rotation_EQJ_EQD(time), eqj)
  return { vec: eqdToEcef(eqd, time), au: Math.hypot(eqj.x, eqj.y, eqj.z) }
}

function unit(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2])
  return [v[0] / l, v[1] / l, v[2] / l]
}

export interface GlobeSky {
  /** 태양 방향 (ECEF 단위벡터) */
  sun: Vec3
  /** 달 방향 (ECEF 단위벡터) */
  moon: Vec3
  /** 달까지 지심거리 (km) */
  moonDistanceKm: number
  /** 태양 직하점 (그 순간 태양이 천정에 있는 곳) */
  subsolar: GeoPoint
  /** 달 직하점 */
  sublunar: GeoPoint
}

export function getGlobeSky(date: Date): GlobeSky {
  const sun = geoEcef(A.Body.Sun, date)
  const moon = geoEcef(A.Body.Moon, date)
  return {
    sun: unit(sun.vec),
    moon: unit(moon.vec),
    moonDistanceKm: moon.au * A.KM_PER_AU,
    subsolar: ecefToLatLon(sun.vec),
    sublunar: ecefToLatLon(moon.vec),
  }
}

/**
 * 지금 순간 기준으로 본 달 궤도 (ECEF, 지구 반지름 단위).
 * 날짜별 달의 관성(적도) 위치를 '현재' 항성시로 회전 → 지구 자전이 섞이지 않은 궤도 고리.
 */
export function moonOrbitEcef(date: Date, samples = 96): Vec3[] {
  const now = A.MakeTime(date)
  const pts: Vec3[] = []
  // 항성월 27.32일 한 바퀴
  for (let i = 0; i <= samples; i++) {
    const t = now.AddDays((i / samples) * 27.321661 - 13.66)
    const eqj = A.GeoVector(A.Body.Moon, t, true)
    const eqd = A.RotateVector(A.Rotation_EQJ_EQD(now), eqj)
    const v = eqdToEcef(eqd, now)
    const k = A.KM_PER_AU / EARTH_RADIUS_KM
    pts.push([v[0] * k, v[1] * k, v[2] * k])
  }
  return pts
}

/**
 * 달 궤도 고리 (EQD = 그 순간의 적도 좌표, 지구 반지름 단위) — 지구 자전과 무관해서 자주 다시 계산할 필요가 없다.
 * 화면에선 gastRad(지금)만큼 돌려 ECEF에 맞춘다 (시간 재생 중 매 프레임 부드럽게).
 */
export function moonOrbitEqd(date: Date, samples = 96, fromDays = -13.66): Vec3[] {
  const now = A.MakeTime(date)
  const rot = A.Rotation_EQJ_EQD(now)
  const k = A.KM_PER_AU / EARTH_RADIUS_KM
  const pts: Vec3[] = []
  for (let i = 0; i <= samples; i++) {
    const t = now.AddDays((i / samples) * 27.321661 + fromDays)
    const v = A.RotateVector(rot, A.GeoVector(A.Body.Moon, t, true))
    pts.push([v.x * k, v.y * k, v.z * k])
  }
  return pts
}

/** 그리니치 겉보기 항성시(rad) — EQD → ECEF는 북극축으로 −gast 회전 */
export function gastRad(date: Date): number {
  return A.SiderealTime(A.MakeTime(date)) * 15 * DEG
}

/** 점 p(ECEF 단위벡터)의 태양 고도(°) — 낮/밤 판정. 대기 굴절 무시 */
export function solarElevationAt(p: GeoPoint, sun: Vec3): number {
  const n = latLonToEcef(p.lat, p.lon)
  return Math.asin(Math.max(-1, Math.min(1, n[0] * sun[0] + n[1] * sun[1] + n[2] * sun[2]))) / DEG
}

/** 두 지점 사이 대원 각거리(°) */
export function angularDistance(a: GeoPoint, b: GeoPoint): number {
  const u = latLonToEcef(a.lat, a.lon)
  const v = latLonToEcef(b.lat, b.lon)
  return Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]))) / DEG
}

/**
 * 달 몸체 축(ECEF): X = 경도 0°(앞면 한가운데), Y = 동경 90°, P = 북극.
 * 동주기 자전 — X는 늘 지구 쪽을 향한다(칭동만큼 흔들림). 지구본 위 달을 돌려 앞면이 지구를 보게.
 */
export function moonAxesEcef(date: Date): { X: Vec3; Y: Vec3; P: Vec3 } {
  const time = A.MakeTime(date)
  const rot = A.Rotation_EQJ_EQD(time)
  const { X, Y, P } = moonAxesEqj(date)
  const f = (v: Vec3) => eqdToEcef(A.RotateVector(rot, new A.Vector(v[0], v[1], v[2], time)), time)
  return { X: f(X), Y: f(Y), P: f(P) }
}
