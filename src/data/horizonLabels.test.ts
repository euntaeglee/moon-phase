import { describe, expect, it } from 'vitest'
import { pickHorizonLabels, ridgeAngle, topAngle } from './horizonLabels'
import { AZ_STEPS, BANDS, type HorizonProfile } from './terrain'

const flat = (ang = 0): HorizonProfile => ({ layers: Array.from({ length: BANDS.length - 1 }, () => new Float32Array(AZ_STEPS).fill(ang)), ground: 30 })
const eye = { x: 0, z: 0, h: 31.7 }

describe('horizon labels', () => {
  it('top angle includes earth curvature (far low things sink)', () => {
    expect(topAngle(800, 0, 10000)).toBeGreaterThan(0.07)
    expect(topAngle(100, 0, 60000)).toBeLessThan(0)
  })
  it('azimuth: north = 0 (−z), east = 90 (+x)', () => {
    const l = pickHorizonLabels(
      [
        { x: 0, z: -5000, name: 'N', nameEn: null, kind: 'peak', top: 500, rank: 1 },
        { x: 5000, z: 0, name: 'E', nameEn: null, kind: 'peak', top: 500, rank: 1 },
      ],
      eye,
      flat(),
    )
    expect(l.find((x) => x.name === 'N')!.az).toBeCloseTo(0, 5)
    expect(l.find((x) => x.name === 'E')!.az).toBeCloseTo(90, 5)
  })
  it('hides a peak behind a higher nearer ridge', () => {
    const p = flat()
    // 북쪽 0.15~2.5 km 층에 앙각 10° 능선
    p.layers[0][0] = (10 * Math.PI) / 180
    const l = pickHorizonLabels([{ x: 0, z: -8000, name: 'hidden', nameEn: null, kind: 'peak', top: 300, rank: 1 }], eye, p)
    expect(l).toHaveLength(0)
    expect(ridgeAngle(p, 0, 8000)).toBeCloseTo((10 * Math.PI) / 180, 5)
  })
  it('keeps labels apart and prefers landmarks', () => {
    const l = pickHorizonLabels(
      [
        { x: 100, z: -5000, name: 'peak', nameEn: null, kind: 'peak', top: 600, rank: 1 },
        { x: 0, z: -5000, name: 'tower', nameEn: null, kind: 'landmark', top: 480, rank: 1 },
      ],
      eye,
      flat(),
    )
    expect(l.map((x) => x.name)).toEqual(['tower'])
  })
})
