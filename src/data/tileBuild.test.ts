import { describe, expect, it } from 'vitest'
import { classifyRings, extrude, signedArea, stroke, triangulate, scatterTrees, streetTrees } from './tileBuild'

type Pt = [number, number]
const square = (x: number, y: number, s: number): Pt[] => [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]
const reverse = (r: Pt[]) => [...r].reverse()

describe('tile geometry', () => {
  it('treats clockwise (y-down) rings as outer and the rest as holes', () => {
    const outer = square(0, 0, 10)
    const hole = reverse(square(3, 3, 2))
    expect(signedArea(outer)).toBeGreaterThan(0)
    const polys = classifyRings([outer, hole, square(20, 0, 5)])
    expect(polys).toHaveLength(2)
    expect(polys[0]).toHaveLength(2)
  })
  it('triangulates a square with a hole into the right area', () => {
    const out: number[] = []
    triangulate([square(0, 0, 10), reverse(square(3, 3, 2))], out)
    let area = 0
    for (let i = 0; i < out.length; i += 6) {
      const [ax, az, bx, bz, cx, cz] = out.slice(i, i + 6)
      area += Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2
    }
    expect(area).toBeCloseTo(96, 6)
  })
  it('strokes a line into a band of the given width', () => {
    const out: number[] = []
    const ranks: number[] = []
    stroke([[0, 0], [100, 0]], 10, 0.5, out, ranks)
    const zs = out.filter((_, i) => i % 2 === 1)
    expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(10)
    expect(ranks).toEqual([0.5, 0.5, 0.5, 0.5, 0.5, 0.5])
  })
  it('extrudes walls with outward normals and a roof', () => {
    const b = { pos: [] as number[], nrm: [] as number[], hgt: [] as number[], ctr: [] as number[] }
    extrude([square(0, 0, 10)], 0, 30, [5, 5], b)
    // 4 walls × 6 + roof 2 triangles × 3
    expect(b.pos.length / 3).toBe(30)
    // 첫 벽 (0,0)→(10,0) 은 z=0 쪽 = 북쪽 면 → 법선 -z
    expect(b.nrm.slice(0, 3)).toEqual([0, 0, -1])
    expect(b.hgt.slice(0, 2)).toEqual([0, 30])
    expect(b.ctr.slice(0, 2)).toEqual([5, 5])
  })
})

describe('나무 배치', () => {
  const all = () => true
  it('면적 × 밀도만큼, 삼각형 안에 심는다', () => {
    const out: number[] = []
    // 100×100 정사각형 = 삼각형 2개, 1/100 m² → 약 100그루
    scatterTrees([0, 0, 100, 0, 100, 100, 0, 0, 100, 100, 0, 100], 0, 1 / 100, out, all)
    expect(out.length / 4).toBeGreaterThan(90)
    expect(out.length / 4).toBeLessThan(110)
    for (let i = 0; i < out.length; i += 4) {
      expect(out[i]).toBeGreaterThanOrEqual(0)
      expect(out[i]).toBeLessThanOrEqual(100)
      expect(out[i + 1]).toBeGreaterThanOrEqual(0)
      expect(out[i + 1]).toBeLessThanOrEqual(100)
    }
  })
  it('같은 입력이면 같은 숲 (결정적)', () => {
    const a: number[] = [], b: number[] = []
    scatterTrees([0, 0, 50, 0, 0, 50], 0, 1 / 20, a, all)
    scatterTrees([0, 0, 50, 0, 0, 50], 0, 1 / 20, b, all)
    expect(a).toEqual(b)
  })
  it('가로수는 도로 양옆 간격마다, 경계 밖은 뺀다', () => {
    const out: number[] = []
    streetTrees([[0, 0], [100, 0]], 6, 10, out, all)
    const n = out.length / 4
    expect(n).toBeGreaterThan(14) // 10개 × 2줄, 약 12% 생략
    for (let i = 0; i < out.length; i += 4) expect(Math.abs(out[i + 1])).toBeCloseTo(6)
    const half: number[] = []
    streetTrees([[0, 0], [100, 0]], 6, 10, half, (_x, z) => z > 0)
    expect(half.length / 4).toBeLessThan(n)
  })
})
