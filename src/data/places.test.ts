import { describe, expect, it } from 'vitest'
import { PLACES } from './places'

describe('globe place labels', () => {
  it('have valid coordinates and both names', () => {
    for (const p of PLACES) {
      expect(Math.abs(p.lat)).toBeLessThanOrEqual(90)
      expect(Math.abs(p.lon)).toBeLessThanOrEqual(180)
      expect(p.ko.length).toBeGreaterThan(0)
      expect(p.en.length).toBeGreaterThan(0)
    }
  })
  it('are ordered by tier (array order = priority)', () => {
    for (let i = 1; i < PLACES.length; i++) {
      const a = PLACES[i - 1], b = PLACES[i]
      if (a.kind === b.kind) expect(b.tier).toBeGreaterThanOrEqual(a.tier)
    }
  })
})
