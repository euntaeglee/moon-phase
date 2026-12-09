/**
 * 하늘 좌표 변환 — 별(J2000 적도 좌표)과 달 자전 자세를 로컬 three.js 좌표(x=동, y=위, z=남)로.
 * 렌더러는 여기서 만든 3×3 행렬만 쓴다.
 */
import * as A from 'astronomy-engine'
import { type Location, type Vec3, observerOf } from './moon'

/** 행 우선(row-major) 3×3: local = M · v */
export type Mat3 = [number, number, number, number, number, number, number, number, number]

/** astronomy-engine HOR 벡터 (x=북, y=서, z=천정) → three (x=동, y=위, z=남) */
const horToLocal = (v: Vec3): Vec3 => [-v[1], v[2], -v[0]]

function rotate(r: A.RotationMatrix, v: Vec3): Vec3 {
  const m = r.rot
  return [m[0][0] * v[0] + m[1][0] * v[1] + m[2][0] * v[2], m[0][1] * v[0] + m[1][1] * v[1] + m[2][1] * v[2], m[0][2] * v[0] + m[1][2] * v[1] + m[2][2] * v[2]]
}

/** 열벡터 3개로 행 우선 행렬 */
const fromColumns = (a: Vec3, b: Vec3, c: Vec3): Mat3 => [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]]

export function applyMat3(m: Mat3, v: Vec3): Vec3 {
  return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]]
}

/** 적경(°)·적위(°) → J2000 적도 단위벡터 */
export function raDecToVec(raDeg: number, decDeg: number): Vec3 {
  const ra = (raDeg * Math.PI) / 180
  const dec = (decDeg * Math.PI) / 180
  return [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)]
}

/**
 * J2000 적도(EQJ) → 로컬 지평(three 좌표). 세차·장동·항성시 포함, 대기 굴절 제외.
 * 별 필드를 통째로 이 행렬로 돌리면 실제 하늘과 같은 자리에 놓인다.
 */
export function eqjToLocal(date: Date, loc: Location): Mat3 {
  const r = A.Rotation_EQJ_HOR(A.MakeTime(date), observerOf(loc))
  const c = (v: Vec3) => horToLocal(rotate(r, v))
  return fromColumns(c([1, 0, 0]), c([0, 1, 0]), c([0, 0, 1]))
}

/**
 * 달 몸체 좌표계(셀레노그래픽: x = 경도 0°·적도, y = 동경 90°, z = 북극) → 로컬 three 좌표.
 * IAU 자전 모델(극 방향 + 본초자오선 각 W) → 칭동과 자전축 기울기가 자동으로 반영된다.
 */
/** 달 몸체 축(셀레노그래픽 x=경도0°·적도, y=동경90°, z=북극)을 J2000 적도(EQJ) 벡터로 — IAU 자전 모델 */
export function moonAxesEqj(date: Date): { X: Vec3; Y: Vec3; P: Vec3 } {
  const time = A.MakeTime(date)
  const axis = A.RotationAxis(A.Body.Moon, time)
  const P: Vec3 = [axis.north.x, axis.north.y, axis.north.z]
  // 몸체 적도가 ICRF 적도와 만나는 승교점 = Z × P
  const nl = Math.hypot(P[0], P[1]) || 1
  const N: Vec3 = [-P[1] / nl, P[0] / nl, 0]
  const Q = cross(P, N)
  const w = (axis.spin * Math.PI) / 180
  const X: Vec3 = [N[0] * Math.cos(w) + Q[0] * Math.sin(w), N[1] * Math.cos(w) + Q[1] * Math.sin(w), N[2] * Math.cos(w) + Q[2] * Math.sin(w)]
  return { X, Y: cross(P, X), P }
}

/**
 * 달 몸체 좌표계(셀레노그래픽: x = 경도 0°·적도, y = 동경 90°, z = 북극) → 로컬 three 좌표.
 * IAU 자전 모델(극 방향 + 본초자오선 각 W) → 칭동과 자전축 기울기가 자동으로 반영된다.
 */
export function moonBodyToLocal(date: Date, loc: Location): Mat3 {
  const { X, Y, P } = moonAxesEqj(date)
  const toLocal = eqjToLocal(date, loc)
  return fromColumns(applyMat3(toLocal, X), applyMat3(toLocal, Y), applyMat3(toLocal, P))
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/** 로컬 방향 v를 달 몸체 좌표의 (위도, 경도)°로 — 관측자 쪽 방향을 넣으면 칭동(보이는 면의 중심) */
export function bodyLatLon(m: Mat3, v: Vec3): { lat: number; lon: number } {
  // 직교행렬의 역 = 전치
  const x = m[0] * v[0] + m[3] * v[1] + m[6] * v[2]
  const y = m[1] * v[0] + m[4] * v[1] + m[7] * v[2]
  const z = m[2] * v[0] + m[5] * v[1] + m[8] * v[2]
  const l = Math.hypot(x, y, z) || 1
  return { lat: (Math.asin(z / l) * 180) / Math.PI, lon: (Math.atan2(y, x) * 180) / Math.PI }
}

/** 지평 고도(°)에서 대기 소광 정도 0(없음)~1(완전) — 별을 지평선 근처에서 흐리게 */
export function extinction(altDeg: number): number {
  if (altDeg <= 0) return 1
  // 공기량 X ≈ 1/sin(h) (Young 근사 단순화), 맑은 밤 k ≈ 0.25 mag/airmass → 1등급 손실 이상이면 흐림
  const s = Math.sin(((altDeg + 244 / (165 + 47 * altDeg ** 1.1)) * Math.PI) / 180)
  const dm = 0.25 * (1 / s - 1)
  return Math.min(1, dm / 2.5)
}
