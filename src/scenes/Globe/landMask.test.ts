import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { labelTier, landFill, zoomSpeedAt } from './lod'

/** 빌드 스크립트가 쓰는 PNG(RGB 8bit, 필터 0)만 읽는 최소 디코더 */
function readMask() {
  const buf = readFileSync(new URL('../../../public/assets/globe/land-mask.png', import.meta.url))
  const W = buf.readUInt32BE(16)
  const H = buf.readUInt32BE(20)
  const idat: Buffer[] = []
  for (let o = 8; o < buf.length; ) {
    const len = buf.readUInt32BE(o)
    if (buf.toString('ascii', o + 4, o + 8) === 'IDAT') idat.push(buf.subarray(o + 8, o + 8 + len))
    o += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  const px = (lat: number, lon: number) => {
    const x = Math.floor((lon + 180) / 0.1)
    const y = Math.floor((90 - lat) / 0.1)
    const o = y * (1 + W * 3) + 1 + x * 3
    return { land: raw[o] > 127, inland: raw[o + 1] / 20 }
  }
  return { W, H, px }
}

describe('land mask asset', () => {
  const m = readMask()
  it('is 0.1° equirectangular', () => {
    expect([m.W, m.H]).toEqual([3600, 1800])
  })
  it('classifies land and sea', () => {
    expect(m.px(37.57, 126.98).land).toBe(true) // 서울
    expect(m.px(48.86, 2.35).land).toBe(true) // 파리
    expect(m.px(-33.87, 151.21).land).toBe(true) // 시드니(해안)
    expect(m.px(0, -150).land).toBe(false) // 태평양
    expect(m.px(30, -40).land).toBe(false) // 대서양
    expect(m.px(35.9, 128.2).land).toBe(true) // 한반도 내륙
    expect(m.px(37.5, 130.5).land).toBe(false) // 동해
  })
  it('handles antimeridian-crossing land (Chukotka)', () => {
    expect(m.px(66, 178).land).toBe(true)
    expect(m.px(66, -178).land).toBe(true)
  })
  it('stores distance to sea (deep inland vs coast)', () => {
    expect(m.px(45, 90).inland).toBeGreaterThan(9) // 중앙아시아 내륙 → 최대
    expect(m.px(35.17, 129.08).inland).toBeLessThan(2) // 부산 해안
  })
})

describe('globe LOD', () => {
  it('dots melt into a filled land surface toward the ground, monotonically', () => {
    expect(landFill(6.6)).toBe(0)
    expect(landFill(1.2)).toBe(1)
    let prev = 0
    for (let d = 6; d >= 1.1; d -= 0.05) {
      const v = landFill(d)
      expect(v).toBeGreaterThanOrEqual(prev)
      prev = v
    }
  })
  it('zoom slows near the surface', () => {
    expect(zoomSpeedAt(6.6)).toBeGreaterThan(zoomSpeedAt(1.3))
  })
  it('reveals more labels as you zoom', () => {
    expect(labelTier(6.6)).toBe(1)
    expect(labelTier(3.5)).toBe(2)
    expect(labelTier(1.6)).toBe(3)
  })
})
