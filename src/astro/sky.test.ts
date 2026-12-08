import * as A from 'astronomy-engine'
import { describe, expect, it } from 'vitest'
import { getMoonState, horizonToVec, observerOf } from './moon'
import { applyMat3, bodyLatLon, eqjToLocal, extinction, moonBodyToLocal, raDecToVec } from './sky'

const SEOUL = { lat: 37.5665, lon: 126.978 }
const SYDNEY = { lat: -33.8688, lon: 151.2093 }
const deg = (a: number[], b: number[]) => (Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180) / Math.PI

describe('eqjToLocal', () => {
  it('해의 J2000 방향을 돌리면 지평 좌표(굴절 제외)와 일치', () => {
    for (const iso of ['2026-12-08T03:00:00Z', '2026-06-21T22:00:00Z']) {
      const d = new Date(iso)
      for (const loc of [SEOUL, SYDNEY]) {
        const obs = observerOf(loc)
        const eqj = A.Equator(A.Body.Sun, d, obs, false, true)
        const v = applyMat3(eqjToLocal(d, loc), [eqj.vec.x / eqj.dist, eqj.vec.y / eqj.dist, eqj.vec.z / eqj.dist])
        const eqd = A.Equator(A.Body.Sun, d, obs, true, true)
        const h = A.Horizon(d, obs, eqd.ra, eqd.dec)
        expect(deg(v, horizonToVec({ azimuth: h.azimuth, altitude: h.altitude }))).toBeLessThan(0.05)
      }
    }
  })
  it('북극성 고도 ≈ 위도, 방위 ≈ 북', () => {
    const v = applyMat3(eqjToLocal(new Date('2026-12-08T12:00:00Z'), SEOUL), raDecToVec(37.95, 89.264))
    const alt = (Math.asin(v[1]) * 180) / Math.PI
    expect(Math.abs(alt - SEOUL.lat)).toBeLessThan(1)
    expect(v[2]).toBeLessThan(0) // 북 = -z
  })
  it('직교 행렬', () => {
    const m = eqjToLocal(new Date('2026-03-01T00:00:00Z'), SEOUL)
    const a = applyMat3(m, [1, 0, 0])
    const b = applyMat3(m, [0, 1, 0])
    expect(Math.hypot(...a)).toBeCloseTo(1, 9)
    expect(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]).toBeCloseTo(0, 9)
  })
})

describe('moonBodyToLocal', () => {
  it('관측자를 향한 면의 중심 = 칭동 (지심 값과 ±1.5° 안, 시차 때문)', () => {
    for (const iso of ['2026-12-24T11:00:00Z', '2027-01-10T15:00:00Z', '2027-02-02T05:00:00Z']) {
      const d = new Date(iso)
      for (const loc of [SEOUL, SYDNEY]) {
        const m = moonBodyToLocal(d, loc)
        const s = getMoonState(d, loc)
        const toObs = s.direction.map((x) => -x) as [number, number, number]
        const ll = bodyLatLon(m, toObs)
        expect(Math.abs(ll.lat - s.libration.lat)).toBeLessThan(1.5)
        expect(Math.abs(((ll.lon - s.libration.lon + 540) % 360) - 180)).toBeLessThan(1.5)
      }
    }
  })
  it('남반구에선 달의 북극이 아래쪽으로 기운다', () => {
    // 달이 떠 있는 시각: 북극 방향의 '위' 성분 부호가 남/북반구에서 반대
    const d = new Date('2026-12-24T11:00:00Z') // 서울 밤
    const up = (loc: typeof SEOUL, date: Date) => {
      const m = moonBodyToLocal(date, loc)
      const dir = getMoonState(date, loc).direction
      const pole = [m[2], m[5], m[8]]
      // 시선에 수직한 평면에서 천정 쪽 성분
      const k = pole[0] * dir[0] + pole[1] * dir[1] + pole[2] * dir[2]
      return pole[1] - dir[1] * k
    }
    expect(up(SEOUL, d)).toBeGreaterThan(0)
    expect(up(SYDNEY, new Date('2026-12-24T09:00:00Z'))).toBeLessThan(0)
  })
})

describe('extinction', () => {
  it('천정 0, 지평선 1, 단조 감소', () => {
    expect(extinction(90)).toBeLessThan(0.01)
    expect(extinction(0)).toBe(1)
    expect(extinction(5)).toBeGreaterThan(extinction(30))
  })
})

describe('달 앞면 방향 (남중 무렵 북반구)', () => {
  it('위난의 바다(동경 59°)는 하늘의 서쪽(오른쪽), 비의 바다(서경 16°·북위 33°)는 왼쪽 위', () => {
    const d = new Date('2026-12-23T15:03:00Z') // 서울 남중 12월 24일 00:03 KST
    const m = moonBodyToLocal(d, SEOUL)
    const dir = getMoonState(d, SEOUL).direction
    const sel = (lat: number, lon: number): [number, number, number] => {
      const a = (lat * Math.PI) / 180, b = (lon * Math.PI) / 180
      return [Math.cos(a) * Math.cos(b), Math.cos(a) * Math.sin(b), Math.sin(a)]
    }
    // 남쪽을 보고 있을 때 오른쪽 = 서(-x), 위 = +y 근사
    // 시선에 수직한 하늘 평면으로 투영
    const proj = (v: [number, number, number]) => {
      const k = v[0] * dir[0] + v[1] * dir[1] + v[2] * dir[2]
      return [v[0] - dir[0] * k, v[1] - dir[1] * k, v[2] - dir[2] * k]
    }
    const crisium = proj(applyMat3(m, sel(17, 59)))
    const imbrium = proj(applyMat3(m, sel(33, -16)))
    expect(dir[2]).toBeGreaterThan(0) // 달이 남쪽
    // 화면 위 = 천정을 하늘 평면에 투영, 오른쪽 = 시선 × 위
    const up = proj([0, 1, 0])
    const right = [dir[1] * up[2] - dir[2] * up[1], dir[2] * up[0] - dir[0] * up[2], dir[0] * up[1] - dir[1] * up[0]]
    const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    expect(dot(crisium, right)).toBeGreaterThan(0)
    expect(dot(imbrium, right)).toBeLessThan(0)
    expect(dot(imbrium, up)).toBeGreaterThan(dot(crisium, up))
  })
})
