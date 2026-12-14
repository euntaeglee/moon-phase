import { describe, expect, it } from 'vitest'
import { type BridgeOut, bridgeDeck, deckHeight } from './bridge'

const all = () => true
const segs = (o: BridgeOut) => Array.from({ length: o.seg.length / 7 }, (_, i) => o.seg.slice(i * 7, i * 7 + 7))

describe('bridgeDeck', () => {
  it('긴 다리: 양 끝은 낮고 가운데는 13 m, 교각은 높은 구간에만', () => {
    const o: BridgeOut = { seg: [], piers: [] }
    bridgeDeck([[0, 0], [600, 0]], [false, false], 10, o, all)
    const s = segs(o)
    expect(s[0][1]).toBeLessThan(3)
    expect(s[s.length - 1][4]).toBeLessThan(3)
    expect(Math.max(...s.map((q) => q[1]))).toBeCloseTo(13)
    expect(s.every((q) => q[6] === 10)).toBe(true)
    expect(o.piers.length / 6).toBeGreaterThan(8)
    for (let i = 0; i < o.piers.length; i += 6) expect(o.piers[i + 2]).toBeGreaterThanOrEqual(4)
  })
  it('타일 경계에서 잘린 끝은 오르막 없이 최고 높이 (옆 타일과 이어짐)', () => {
    const o: BridgeOut = { seg: [], piers: [] }
    bridgeDeck([[0, 0], [80, 0]], [true, false], 6, o, all)
    const s = segs(o)
    expect(s[0][1]).toBeCloseTo(deckHeight(80, true))
    expect(s[s.length - 1][4]).toBeLessThan(3)
  })
  it('짧은 육교는 낮게, 너무 짧으면 생략', () => {
    expect(deckHeight(40, false)).toBeLessThan(deckHeight(100, false))
    const o: BridgeOut = { seg: [], piers: [] }
    bridgeDeck([[0, 0], [8, 0]], [false, false], 4, o, all)
    expect(o.seg).toHaveLength(0)
  })
  it('타일 밖 조각은 넣지 않음', () => {
    const o: BridgeOut = { seg: [], piers: [] }
    bridgeDeck([[0, 0], [400, 0]], [false, false], 8, o, (x) => x < 200)
    expect(segs(o).every((q) => (q[0] + q[3]) / 2 < 200)).toBe(true)
  })
})
