import { describe, expect, it } from 'vitest'
import { AZ_STEPS, decodeTerrarium, horizonProfile } from './terrain'

describe('terrarium', () => {
  it('RGB → 해발고도', () => {
    expect(decodeTerrarium(128, 0, 0)).toBe(0)
    expect(decodeTerrarium(128, 100, 128)).toBeCloseTo(100.5)
    expect(decodeTerrarium(127, 0, 0)).toBe(-256)
  })
})

describe('horizonProfile', () => {
  it('평지: 곡률 때문에 모든 방위에서 앙각이 0보다 약간 아래', () => {
    const p = horizonProfile(() => 0, 0, 0)!
    for (const l of p.layers) for (const a of l) expect(a).toBeLessThan(0)
  })
  it('북쪽 5km 거리의 500m 산 → 북쪽 2번째 층 앙각 ≈ atan(498/5000), 남쪽은 평평', () => {
    const hill = (x: number, z: number) => (Math.hypot(x, z + 5000) < 400 ? 500 : 0)
    const p = horizonProfile(hill, 0, 0)!
    const north = p.layers[1][0]
    expect((north * 180) / Math.PI).toBeGreaterThan(4.5)
    expect((north * 180) / Math.PI).toBeLessThan(6.5)
    expect(p.layers[1][AZ_STEPS / 2]).toBeLessThan(0)
    // 가까운 층(0~2.5km)엔 안 보임
    expect(p.layers[0][0]).toBeLessThan(0)
  })
  it('관측자 위치에 데이터가 없으면 null', () => {
    expect(horizonProfile(() => null, 0, 0)).toBeNull()
  })
  it('바다(음수)는 해수면으로', () => {
    const p = horizonProfile(() => -2000, 0, 0)!
    expect(p.ground).toBe(-2000)
    expect(p.layers[3][0]).toBeGreaterThan(-0.01)
  })
})
