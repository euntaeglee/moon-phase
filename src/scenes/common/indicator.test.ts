import { describe, expect, it } from 'vitest'
import { screenIndicator } from './indicator'

const I = { top: 40, right: 40, bottom: 40, left: 40 }
const T = Math.tan((30 * Math.PI) / 180) // 세로 60°

describe('screenIndicator', () => {
  it('정면 = 화면 중앙 마커', () => {
    const r = screenIndicator([0, 0, -1], T, 16 / 9, 1600, 900, I)
    expect(r.onScreen).toBe(true)
    expect(r.x).toBeCloseTo(800)
    expect(r.y).toBeCloseTo(450)
  })
  it('오른쪽 90° = 오른쪽 가장자리 화살표, 오른쪽을 가리킴', () => {
    const r = screenIndicator([1, 0, 0], T, 16 / 9, 1600, 900, I)
    expect(r.onScreen).toBe(false)
    expect(r.x).toBeCloseTo(1560)
    expect(r.y).toBeCloseTo(450)
    expect(r.angle).toBeCloseTo(0)
  })
  it('위로 크게 벗어나면 위쪽 가장자리', () => {
    const r = screenIndicator([0, 0.9, -0.3], T, 16 / 9, 1600, 900, I)
    expect(r.onScreen).toBe(false)
    expect(r.y).toBeCloseTo(40)
    expect(r.angle).toBeCloseTo(-Math.PI / 2)
  })
  it('정확히 뒤 = 좌우 가장자리 중 하나 (위아래로 가지 않음)', () => {
    const r = screenIndicator([-0.1, 0.2, 1], T, 16 / 9, 1600, 900, I)
    expect(r.onScreen).toBe(false)
    expect(r.x).toBeCloseTo(40)
    expect(r.y).toBeGreaterThan(40)
    expect(r.y).toBeLessThan(860)
  })
  it('안전영역(inset) 밖이면 화면 안이어도 화살표', () => {
    const r = screenIndicator([0.8, 0, -1], T, 16 / 9, 1600, 900, { ...I, right: 300 })
    expect(r.onScreen).toBe(false)
    expect(r.x).toBeCloseTo(1300)
  })
})
