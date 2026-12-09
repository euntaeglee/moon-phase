import { describe, expect, it } from 'vitest'
import { LUNAR_SITES, lunarSky, viewSun } from './onMoon'

const D = new Date(Date.UTC(2026, 11, 9, 12))
const site = (k: string) => LUNAR_SITES.find((s) => s.key === k)!

describe('lunar sky', () => {
  it('Earth hangs near the zenith at the centre of the near side', () => {
    expect(lunarSky(D, 0, 0).earthAlt).toBeGreaterThan(80)
  })
  it('Earth is never seen from the far side', () => {
    for (let d = 0; d < 30; d += 5) expect(lunarSky(new Date(D.getTime() + d * 864e5), 0, 180).earthAlt).toBeLessThan(-80)
  })
  it('Earth barely moves in the sky over a month (tidal locking, only libration)', () => {
    const a = site('apollo11')
    const alts = Array.from({ length: 10 }, (_, i) => lunarSky(new Date(D.getTime() + i * 3 * 864e5), a.lat, a.lon).earthAlt)
    expect(Math.max(...alts) - Math.min(...alts)).toBeLessThan(16)
    expect(alts[0]).toBeGreaterThan(50)
  })
  it('the Sun rises and sets once per synodic month', () => {
    const a = site('apollo11')
    let crossings = 0
    let prev = lunarSky(D, a.lat, a.lon).sunAlt
    for (let h = 6; h <= 29.5 * 24; h += 6) {
      const alt = lunarSky(new Date(D.getTime() + h * 3600e3), a.lat, a.lon).sunAlt
      if (Math.sign(alt) !== Math.sign(prev)) crossings++
      prev = alt
    }
    expect(crossings).toBe(2)
  })
  it('Earth looks full when the Moon is new (illumination is reversed)', () => {
    // 2026-12-09 는 그믐 무렵 → 달에서 본 지구는 거의 보름
    expect(lunarSky(D, 0, 0).earthIllum).toBeGreaterThan(0.85)
    expect(lunarSky(D, 0, 0).earthKm).toBeGreaterThan(356_000)
  })
  it('local axes are orthonormal', () => {
    const s = lunarSky(D, 30, -40)
    const m = s.eqj
    const r = (i: number) => [m[i * 3], m[i * 3 + 1], m[i * 3 + 2]]
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const d = r(i).reduce((acc, v, k) => acc + v * r(j)[k], 0)
      expect(d).toBeCloseTo(i === j ? 1 : 0, 6)
    }
  })
})

describe('viewSun', () => {
  it('keeps a high sun, lifts a low or set sun to the minimum altitude with the same azimuth', () => {
    const high: [number, number, number] = [0, Math.sin(0.6), Math.cos(0.6)]
    expect(viewSun(high)).toBe(high)
    const set: [number, number, number] = [Math.cos(-0.3) * 0.6, Math.sin(-0.3), Math.cos(-0.3) * 0.8]
    const v = viewSun(set, 18)
    expect(Math.asin(v[1]) * 180 / Math.PI).toBeCloseTo(18, 6)
    expect(Math.atan2(v[0], v[2])).toBeCloseTo(Math.atan2(0.6, 0.8), 6)
    expect(Math.hypot(...v)).toBeCloseTo(1, 6)
  })
})
