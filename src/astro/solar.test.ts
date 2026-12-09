import { describe, expect, it } from 'vitest'
import { PLANETS, getSolarState, orbitPath } from './solar'

const d = new Date('2026-12-09T00:00:00Z')
const len = (v: number[]) => Math.hypot(v[0], v[1], v[2])

describe('solar system', () => {
  it('puts planets at their real distances', () => {
    const s = getSolarState(d)
    const r = Object.fromEntries(s.planets.map((p) => [p.key, len(p.pos)]))
    expect(r.earth).toBeGreaterThan(0.98)
    expect(r.earth).toBeLessThan(1.02)
    expect(r.mercury).toBeGreaterThan(0.3)
    expect(r.mercury).toBeLessThan(0.47)
    expect(r.jupiter).toBeGreaterThan(4.9)
    expect(r.jupiter).toBeLessThan(5.5)
    expect(r.neptune).toBeGreaterThan(29)
    expect(r.neptune).toBeLessThan(30.5)
    // 달은 지구에서 약 0.0026 AU
    expect(len(s.moon)).toBeGreaterThan(0.0023)
    expect(len(s.moon)).toBeLessThan(0.0028)
  })

  it('planets lie near the ecliptic', () => {
    for (const p of getSolarState(d).planets) expect(Math.abs(p.pos[2]) / len(p.pos)).toBeLessThan(0.13)
  })

  it('Earth in December is opposite the Sun from Gemini side (ecliptic lon ~ 77°)', () => {
    const e = getSolarState(d).planets.find((p) => p.key === 'earth')!.pos
    const lon = ((Math.atan2(e[1], e[0]) * 180) / Math.PI + 360) % 360
    expect(lon).toBeGreaterThan(70)
    expect(lon).toBeLessThan(85)
  })

  it('orbit path closes after one period', () => {
    const mars = PLANETS.find((p) => p.key === 'mars')!
    const pts = orbitPath(mars, d, 60)
    const a = pts[0], b = pts[pts.length - 1]
    expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeLessThan(0.05)
  })
})
