import { describe, expect, it } from 'vitest'
import { radialAlpha, radialTexture } from './radialTexture'

const STOPS = [[0, 1], [0.06, 0.55], [0.16, 0.18], [0.4, 0.04], [1, 0]] as const

describe('radialTexture', () => {
  it('stops 사이 선형 보간, 범위 밖은 끝값', () => {
    expect(radialAlpha(STOPS, 0)).toBe(1)
    expect(radialAlpha(STOPS, 0.7)).toBeCloseTo(0.02)
    expect(radialAlpha(STOPS, 1.5)).toBe(0)
  })
  it('알파가 낮은 바깥쪽도 RGB는 흰색 (색 점 없음)', () => {
    const d = radialTexture(STOPS, 64).image.data as Uint8Array
    for (let i = 0; i < d.length; i += 4) {
      expect(d[i]).toBe(255)
      expect(d[i + 1]).toBe(255)
      expect(d[i + 2]).toBe(255)
    }
  })
})
