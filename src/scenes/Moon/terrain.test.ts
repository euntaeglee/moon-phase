import { describe, expect, it } from 'vitest'
import { craterProfile, detailHeight, ldemAt, makeTerrain } from './terrain'

describe('lunar terrain', () => {
  it('crater profile: deep bowl, raised rim, fades outward', () => {
    const r = 100
    expect(craterProfile(0, r)).toBeLessThan(-0.25 * r)
    expect(craterProfile(1, r)).toBeGreaterThan(0.05 * r)
    expect(craterProfile(3, r)).toBeLessThan(craterProfile(1.2, r))
    // 테두리에서 안팎이 이어짐
    expect(Math.abs(craterProfile(0.999, r) - craterProfile(1.001, r))).toBeLessThan(0.5)
  })
  it('detail height is continuous and bounded', () => {
    let prev = detailHeight(0, 0)
    for (let x = 0.25; x < 200; x += 0.25) {
      const h = detailHeight(x, 37)
      expect(Math.abs(h - prev)).toBeLessThan(2.5)
      expect(Math.abs(h)).toBeLessThan(600)
      prev = h
    }
  })
  it('curvature drops the horizon (about 1.8 m at 2.5 km)', () => {
    const t = makeTerrain(null, 0, 0)
    const flat = detailHeight(2500, 0)
    expect(flat - t.height(2500, 0)).toBeCloseTo(1.8, 1)
  })
  it('ldem bilinear sampling wraps longitude', () => {
    const data = new Int16Array(1440 * 720)
    for (let j = 0; j < 720; j++) for (let i = 0; i < 1440; i++) data[j * 1440 + i] = i
    const d = { data }
    expect(ldemAt(d, 0, 0)).toBeCloseTo(719.5, 3)
    expect(ldemAt(d, 0, -179.99)).toBeCloseTo(1439 * 0.46, 1) // 경도 끝에서 1439↔0 사이 보간
  })
})
