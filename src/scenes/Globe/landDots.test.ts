import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { threeToLatLon } from '../../astro/globe'
import { parseLandDots } from './landDots'

const buf = readFileSync(new URL('../../../public/assets/globe/land-dots.bin', import.meta.url))
const dots = parseLandDots(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))

function nearestDot(lat: number, lon: number): number {
  let best = Infinity
  for (let i = 0; i < dots.count; i++) {
    const p = threeToLatLon([dots.positions[i * 3], dots.positions[i * 3 + 1], dots.positions[i * 3 + 2]])
    const d = Math.hypot(p.lat - lat, (p.lon - lon) * Math.cos((lat * Math.PI) / 180))
    if (d < best) best = d
  }
  return best
}

describe('land dots asset', () => {
  it('has a plausible number of dots (~29% land at 0.8° spacing)', () => {
    expect(dots.count).toBeGreaterThan(15000)
    expect(dots.count).toBeLessThan(25000)
  })
  it('has land on continents and none in open ocean', () => {
    expect(nearestDot(37.57, 126.98)).toBeLessThan(1) // 서울
    expect(nearestDot(-25, 134)).toBeLessThan(1) // 호주 내륙
    expect(nearestDot(0, -140)).toBeGreaterThan(3) // 태평양 한가운데
    expect(nearestDot(71.2, -150)).toBeGreaterThan(0.8) // 보퍼트해 (날짜변경선 링 오류 회귀 방지)
  })
})
