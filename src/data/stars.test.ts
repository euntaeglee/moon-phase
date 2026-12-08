import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { decodeStars, tempToRgb } from './stars'

const buf = readFileSync(new URL('../../public/assets/stars/bsc5.bin', import.meta.url))
const stars = decodeStars(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))

describe('BSC5 별 카탈로그', () => {
  it('6등급까지 수천 개, 밝은 순', () => {
    expect(stars.count).toBeGreaterThan(5000)
    for (let i = 1; i < stars.count; i++) expect(stars.mag[i]).toBeGreaterThanOrEqual(stars.mag[i - 1])
  })
  it('가장 밝은 별 = 시리우스 (RA 101.3°, Dec −16.7°, V −1.46)', () => {
    const [x, y, z] = stars.dir.slice(0, 3)
    expect((Math.asin(z) * 180) / Math.PI).toBeCloseTo(-16.7, 0)
    expect(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360).toBeCloseTo(101.3, 0)
    expect(stars.mag[0]).toBeCloseTo(-1.46, 1)
  })
  it('색온도: 뜨거우면 푸르고 차가우면 붉다', () => {
    const hot = tempToRgb(20000)
    const cool = tempToRgb(3500)
    expect(hot[2]).toBeGreaterThan(hot[0] - 0.1)
    expect(cool[0]).toBeGreaterThan(cool[2])
  })
})
