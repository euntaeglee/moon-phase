import { describe, expect, it } from 'vitest'
import { HeightGrid, estimateHeight, footprint, isSlab } from './buildingHeight'

type Pt = [number, number]
const rect = (x: number, z: number, w: number, d: number, rot = 0): Pt[] => {
  const c = Math.cos(rot), s = Math.sin(rot)
  const pts: Pt[] = [[0, 0], [w, 0], [w, d], [0, d], [0, 0]]
  return pts.map(([u, v]) => [x + u * c - v * s, z + u * s + v * c])
}

describe('building footprint', () => {
  it('measures area, length and width of a rotated rectangle', () => {
    const f = footprint(rect(100, 50, 80, 15, 0.6))
    expect(f.area).toBeCloseTo(1200, 3)
    expect(f.length).toBeCloseTo(80, 1)
    expect(f.width).toBeCloseTo(15, 1)
    expect(f.cx).toBeGreaterThan(100)
  })
  it('recognises a Korean slab apartment block but not a square office', () => {
    expect(isSlab(footprint(rect(0, 0, 80, 15)))).toBe(true)
    expect(isSlab(footprint(rect(0, 0, 40, 40)))).toBe(false)
    expect(isSlab(footprint(rect(0, 0, 25, 8)))).toBe(false)
  })
})

describe('height estimate', () => {
  const at = (w: number, d: number, local: number | null = null) => estimateHeight(footprint(rect(0, 0, w, d)), local)
  it('grows with footprint: shed < house < villa < mid-rise', () => {
    const shed = at(5, 5), house = at(10, 10), villa = at(15, 20), mid = at(28, 28)
    expect(shed).toBeLessThan(house)
    expect(house).toBeLessThan(villa)
    expect(villa).toBeLessThan(mid)
    expect(house).toBeGreaterThan(5) // 기본값 5 m보다 높게 (2층 주택)
  })
  it('gives slab apartments high-rise heights', () => {
    expect(at(80, 15)).toBeGreaterThan(40)
  })
  it('keeps huge footprints (factories, malls) low', () => {
    expect(at(200, 150)).toBeLessThan(25)
  })
  it('is pulled toward the local median of known heights', () => {
    const low = at(30, 30, 10), none = at(30, 30), high = at(30, 30, 60)
    expect(low).toBeLessThan(none)
    expect(high).toBeGreaterThan(none)
  })
  it('stays within 3–120 m and is deterministic', () => {
    for (const [w, d] of [[1, 1], [500, 400], [90, 12]]) {
      const h = at(w, d, 300)
      expect(h).toBeGreaterThanOrEqual(3)
      expect(h).toBeLessThanOrEqual(120)
      expect(at(w, d, 300)).toBe(h)
    }
  })
})

describe('height grid', () => {
  it('returns the median of known heights nearby, or null when too few', () => {
    const g = new HeightGrid()
    ;[10, 20, 30, 40, 50].forEach((h, i) => g.add(i * 20, 0, h))
    expect(g.median(40, 0)).toBe(30)
    expect(g.median(5000, 5000)).toBeNull()
  })
})
