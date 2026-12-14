/**
 * OpenFreeMap(OpenMapTiles 스키마) MVT 한 장 → 로컬 미터 좌표 지오메트리 (Web Worker에서 실행).
 * 메인 스레드는 결과 typed array로 BufferGeometry만 만든다 → 하강 연출 중 끊김 방지.
 *
 * 레이어:
 *   water(면) · green(공원·숲·풀밭, 면) · roads(도로·철도·수로를 폭 있는 띠로) · buildings(압출용 벽·지붕)
 * 좌표: [x(동), z(남)] m, 원점 = 지도를 연 위치. 건물 y는 0(바닥)/1(꼭대기) — 셰이더가 실제 높이와 솟아오름을 곱한다.
 */
import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile'
import earcut from 'earcut'
import Pbf from 'pbf'
import { DEFAULT_RENDER_HEIGHT, type Footprint, HeightGrid, estimateHeight, footprint } from './buildingHeight'
import { type Origin, type TileId, tileFracToLonLat, toLocal } from './tileMath'

/** high = z14 전부(건물 포함) · mid = z13 골목 빼고 · low = z12 큰길만 */
export type Detail = 'high' | 'mid' | 'low'

/** 지평선 이름표 후보 — 산 봉우리(해발 ele) · 이름난 명소 */
export interface TileLabel {
  x: number
  z: number
  name: string
  nameEn: string | null
  kind: 'peak' | 'landmark'
  /** 해발고도(m) — 봉우리만 (명소는 null → 지형에서) */
  ele: number | null
  rank: number
}

export interface TileMesh {
  key: string
  /** 지평선 이름표 후보 (봉우리·명소) */
  labels: TileLabel[]
  /** [x,z] 삼각형 */
  water: Float32Array
  green: Float32Array
  /** 녹지 정점별 종류: 0 풀·공원 · 1 숲 · 2 밭 · 3 습지 */
  greenKind: Float32Array
  roads: Float32Array
  /** 도로 정점별 [가로(−1~1), 길이 방향 거리(m)] — 차선·가장자리 선 */
  roadUV: Float32Array
  /** 도로 정점별 중요도 0(골목)~1(고속도로), 수로는 -1 */
  roadRank: Float32Array
  /** 건물 [x,y,z] 삼각형 (y: 0=바닥, 1=꼭대기) */
  bPos: Float32Array
  bNormal: Float32Array
  /** 정점별 [min 높이, 높이] (m) */
  bHeight: Float32Array
  /** 정점별 건물 중심 [x,z] (m) — 솟아오름 스태거·시야 비우기 */
  bCenter: Float32Array
  buildingCount: number
  /** 나무 [x, z, 크기, 시드] — 공원·숲 면에 흩뿌림 + 큰길 가로수 (상세 층만) */
  trees: Float32Array
}

type Pt = [number, number]

/** 도로 클래스 → [폭(m), 중요도] */
const ROAD: Record<string, [number, number]> = {
  motorway: [20, 1],
  trunk: [16, 0.9],
  primary: [13, 0.8],
  secondary: [10, 0.65],
  tertiary: [8, 0.5],
  minor: [6, 0.32],
  service: [3.5, 0.18],
  track: [2.5, 0.1],
  path: [1.6, 0.06],
  rail: [3, 0.4],
  transit: [3, 0.35],
}
const LOW_DETAIL_ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary'])
const MID_SKIP_ROADS = new Set(['service', 'track', 'path'])
const GREEN_KIND: Record<string, number> = { wood: 1, forest: 1, farmland: 2, wetland: 3 }
const GREEN_LANDCOVER = new Set(['wood', 'grass', 'farmland', 'wetland'])
const GREEN_LANDUSE = new Set(['cemetery', 'pitch', 'park', 'garden', 'playground'])
/** 나무를 심는 녹지 클래스 → m²당 그루 수 */
const TREE_DENSITY: Record<string, number> = { wood: 1 / 140, forest: 1 / 140, park: 1 / 260, garden: 1 / 220, cemetery: 1 / 500 }
/** 가로수 심는 도로 → 간격(m) */
const STREET_TREES: Record<string, number> = { primary: 9, secondary: 9, tertiary: 10, minor: 12 }
const TREE_CAP = 3500

/** 좌표 기반 결정적 난수 (같은 타일이면 항상 같은 숲) */
export function rand2(x: number, z: number, k = 0): number {
  let h = Math.imul(Math.floor(x * 10) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(Math.floor(z * 10) + k * 7919, 0xc2b2ae35)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}

/** 삼각형 목록(tri: [x,z]×3 반복, start부터) 안에 면적 비례로 점을 흩뿌림 */
export function scatterTrees(tri: number[], start: number, density: number, out: number[], inside: (x: number, z: number) => boolean, cap = TREE_CAP): void {
  for (let i = start; i + 5 < tri.length && out.length / 4 < cap; i += 6) {
    const [ax, az, bx, bz, cx, cz] = tri.slice(i, i + 6)
    const area = Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2
    const want = area * density
    let n = Math.floor(want) + (rand2(ax, az, 1) < want % 1 ? 1 : 0)
    for (let k = 0; n > 0 && out.length / 4 < cap; k++, n--) {
      let u = rand2(ax + k, az, 2), v = rand2(bx, bz + k, 3)
      if (u + v > 1) { u = 1 - u; v = 1 - v }
      const x = ax + (bx - ax) * u + (cx - ax) * v
      const z = az + (bz - az) * u + (cz - az) * v
      if (inside(x, z)) out.push(x, z, 0.8 + 0.5 * rand2(x, z, 4), rand2(z, x, 5))
    }
  }
}

/** 도로 양옆 off(m)에 spacing 간격으로 가로수 */
export function streetTrees(line: Pt[], off: number, spacing: number, out: number[], inside: (x: number, z: number) => boolean, cap = TREE_CAP): void {
  let carry = spacing * 0.5
  for (let i = 0; i + 1 < line.length && out.length / 4 < cap; i++) {
    const [ax, az] = line[i]
    const [bx, bz] = line[i + 1]
    const len = Math.hypot(bx - ax, bz - az)
    if (len < 1e-6) continue
    const ux = (bx - ax) / len, uz = (bz - az) / len
    for (let d = carry; d < len; d += spacing) {
      for (const sgn of [1, -1]) {
        const x = ax + ux * d - uz * off * sgn
        const z = az + uz * d + ux * off * sgn
        if (inside(x, z) && rand2(x, z, 6) > 0.12) out.push(x, z, 0.62 + 0.25 * rand2(x, z, 7), rand2(z, x, 8))
      }
    }
    carry = (carry - len) % spacing
    if (carry < 0) carry += spacing
  }
}

/** 링의 부호 면적 (MVT 좌표, y 아래로) — 외곽 링이 양수 */
export function signedArea(ring: Pt[]): number {
  let s = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[j][0] - ring[i][0]) * (ring[i][1] + ring[j][1])
  return s / 2
}

/** MVT 링 목록 → 폴리곤(외곽 + 구멍들) — 와인딩으로 분류 */
export function classifyRings(rings: Pt[][]): Pt[][][] {
  const polys: Pt[][][] = []
  let cur: Pt[][] | null = null
  for (const r of rings) {
    const a = signedArea(r)
    if (a === 0) continue
    if (a > 0) {
      cur = [r]
      polys.push(cur)
    } else if (cur) cur.push(r)
  }
  return polys
}

/** 폴리곤(링 배열, 로컬 xz) → [x,z] 삼각형 목록에 추가 */
export function triangulate(poly: Pt[][], out: number[]): void {
  const flat: number[] = []
  const holes: number[] = []
  poly.forEach((ring, i) => {
    if (i > 0) holes.push(flat.length / 2)
    // 닫는 점 중복 제거
    const n = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.length - 1 : ring.length
    for (let k = 0; k < n; k++) flat.push(ring[k][0], ring[k][1])
  })
  const idx = earcut(flat, holes, 2)
  for (const i of idx) out.push(flat[i * 2], flat[i * 2 + 1])
}

/** 폴리라인 → 폭 w 띠(사각형 + 끝을 w/2 연장해 이음매 메움) */
export function stroke(line: Pt[], w: number, rank: number, out: number[], ranks: number[], uv?: number[]): void {
  const h = w / 2
  let along = 0
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, az] = line[i]
    const [bx, bz] = line[i + 1]
    const dx = bx - ax
    const dz = bz - az
    const len = Math.hypot(dx, dz)
    if (len < 1e-6) continue
    const ux = dx / len
    const uz = dz / len
    const px = -uz * h
    const pz = ux * h
    const sx = ax - ux * h * 0.5
    const sz = az - uz * h * 0.5
    const ex = bx + ux * h * 0.5
    const ez = bz + uz * h * 0.5
    out.push(sx + px, sz + pz, sx - px, sz - pz, ex + px, ez + pz, ex + px, ez + pz, sx - px, sz - pz, ex - px, ez - pz)
    for (let k = 0; k < 6; k++) ranks.push(rank)
    if (uv) {
      const a0 = along - h * 0.5
      const a1 = along + len + h * 0.5
      uv.push(1, a0, -1, a0, 1, a1, 1, a1, -1, a0, -1, a1)
    }
    along += len
  }
}

/** 건물 압출: 벽(외곽·구멍 모두) + 지붕 */
export function extrude(poly: Pt[][], minH: number, h: number, center: Pt, b: { pos: number[]; nrm: number[]; hgt: number[]; ctr: number[] }): void {
  const push = (x: number, y: number, z: number, nx: number, nz: number, ny = 0) => {
    b.pos.push(x, y, z)
    b.nrm.push(nx, ny, nz)
    b.hgt.push(minH, h)
    b.ctr.push(center[0], center[1])
  }
  for (const ring of poly) {
    for (let i = 0; i + 1 < ring.length; i++) {
      const [ax, az] = ring[i]
      const [bx, bz] = ring[i + 1]
      const dx = bx - ax
      const dz = bz - az
      const len = Math.hypot(dx, dz)
      if (len < 1e-6) continue
      // 바깥 법선: 링 방향과 무관하게 지붕 바깥쪽이 되도록 → 외곽(+) / 구멍(-) 와인딩을 로컬(z=남)으로 옮겨도 유지
      const nx = dz / len
      const nz = -dx / len
      push(ax, 0, az, nx, nz)
      push(bx, 0, bz, nx, nz)
      push(bx, 1, bz, nx, nz)
      push(ax, 0, az, nx, nz)
      push(bx, 1, bz, nx, nz)
      push(ax, 1, az, nx, nz)
    }
  }
  const roof: number[] = []
  triangulate(poly, roof)
  for (let i = 0; i < roof.length; i += 2) push(roof[i], 1, roof[i + 1], 0, 0, 1)
}

function featureRings(f: VectorTileFeature, tile: TileId, origin: Origin): Pt[][] {
  const ext = f.extent
  return f.loadGeometry().map((ring) =>
    ring.map((p) => {
      const [lon, lat] = tileFracToLonLat(tile.x + p.x / ext, tile.y + p.y / ext, tile.z)
      return toLocal(lon, lat, origin)
    }),
  )
}

/** MVT 원본 와인딩(타일 y↓)으로 분류한 뒤 로컬 좌표로 변환 */
function featurePolys(f: VectorTileFeature, tile: TileId, origin: Origin): Pt[][][] {
  const raw = f.loadGeometry().map((ring) => ring.map((p) => [p.x, p.y] as Pt))
  const local = featureRings(f, tile, origin)
  const polys: Pt[][][] = []
  let cur: Pt[][] | null = null
  raw.forEach((r, i) => {
    const a = signedArea(r)
    if (a === 0) return
    if (a > 0) {
      cur = [local[i]]
      polys.push(cur)
    } else if (cur) cur.push(local[i])
  })
  return polys
}

export function buildTile(buf: ArrayBuffer, tile: TileId, origin: Origin, detail: Detail): TileMesh {
  const vt = new VectorTile(new Pbf(new Uint8Array(buf)))
  const water: number[] = []
  const green: number[] = []
  const greenKind: number[] = []
  const roads: number[] = []
  const ranks: number[] = []
  const roadUV: number[] = []
  const b = { pos: [] as number[], nrm: [] as number[], hgt: [] as number[], ctr: [] as number[] }
  let buildingCount = 0
  const trees: number[] = []
  // 타일 경계(버퍼 제외) 안의 나무만 — 이웃 타일과 겹쳐 두 번 심지 않게
  const [l0, t0] = tileFracToLonLat(tile.x, tile.y, tile.z)
  const [l1, t1] = tileFracToLonLat(tile.x + 1, tile.y + 1, tile.z)
  const [bx0, bz0] = toLocal(l0, t0, origin)
  const [bx1, bz1] = toLocal(l1, t1, origin)
  const inTile = (x: number, z: number) => x >= Math.min(bx0, bx1) && x < Math.max(bx0, bx1) && z >= Math.min(bz0, bz1) && z < Math.max(bz0, bz1)

  const each = (name: string, fn: (f: VectorTileFeature) => void) => {
    const layer = vt.layers[name]
    if (!layer) return
    for (let i = 0; i < layer.length; i++) fn(layer.feature(i))
  }

  each('water', (f) => {
    if (f.type !== 3 || f.properties.brunnel === 'tunnel') return
    for (const p of featurePolys(f, tile, origin)) triangulate(p, water)
  })

  const addGreen = (f: VectorTileFeature) => {
    if (f.type !== 3) return
    const kind = GREEN_KIND[String(f.properties.class)] ?? 0
    const n0 = green.length
    for (const p of featurePolys(f, tile, origin)) triangulate(p, green)
    for (let i = n0; i < green.length; i += 2) greenKind.push(kind)
    const dens = TREE_DENSITY[String(f.properties.class)]
    if (detail === 'high' && dens) scatterTrees(green, n0, dens, trees, inTile)
  }
  each('park', addGreen)
  each('landcover', (f) => GREEN_LANDCOVER.has(String(f.properties.class)) && addGreen(f))
  if (detail !== 'low') each('landuse', (f) => GREEN_LANDUSE.has(String(f.properties.class)) && addGreen(f))

  each('waterway', (f) => {
    if (f.type !== 2 || f.properties.brunnel === 'tunnel') return
    const w = f.properties.class === 'river' ? 14 : 4
    for (const line of featureRings(f, tile, origin)) stroke(line, w, -1, roads, ranks, roadUV)
  })

  each('transportation', (f) => {
    if (f.type !== 2) return
    const cls = String(f.properties.class)
    const spec = ROAD[cls]
    if (!spec) return
    if (detail === 'low' && !LOW_DETAIL_ROADS.has(cls)) return
    if (detail === 'mid' && MID_SKIP_ROADS.has(cls)) return
    if (f.properties.brunnel === 'tunnel') return
    const [w, rank] = spec
    const sp = STREET_TREES[cls]
    for (const line of featureRings(f, tile, origin)) {
      stroke(line, w, rank, roads, ranks, roadUV)
      if (detail === 'high' && sp && f.properties.brunnel !== 'bridge') streetTrees(line, w / 2 + 1.6, sp, trees, inTile)
    }
  })

  // 지평선 이름표: 봉우리(이름·해발 있는 것) · 상세 타일의 이름난 명소(타워 등)
  const labels: TileLabel[] = []
  const pointOf = (f: VectorTileFeature): [number, number] | null => {
    const g = featureRings(f, tile, origin)[0]
    return g && g[0] ? [g[0][0], g[0][1]] : null
  }
  each('mountain_peak', (f) => {
    const p = f.properties
    if (p.class !== 'peak' && p.class !== 'volcano') return
    const name = String(p['name:ko'] ?? p.name ?? '')
    const ele = Number(p.ele)
    if (!name || !Number.isFinite(ele)) return
    const pt = pointOf(f)
    if (pt && inTile(pt[0], pt[1])) labels.push({ x: pt[0], z: pt[1], name, nameEn: p['name:en'] ? String(p['name:en']) : null, kind: 'peak', ele, rank: Number(p.rank ?? 9) })
  })
  if (detail === 'high')
    each('poi', (f) => {
      const p = f.properties
      if (p.class !== 'attraction' || p.subclass !== 'attraction' || Number(p.rank ?? 99) > 8) return
      const name = String(p['name:ko'] ?? p.name ?? '')
      if (!/타워|tower|Tower|빌딩|전망|궁|성곽|탑/.test(name + ' ' + String(p['name:en'] ?? ''))) return
      const pt = pointOf(f)
      if (pt && inTile(pt[0], pt[1])) labels.push({ x: pt[0], z: pt[1], name, nameEn: p['name:en'] ? String(p['name:en']) : null, kind: 'landmark', ele: null, rank: Number(p.rank ?? 9) })
    })

  if (detail === 'high') {
    // 1차: 모으기 + 높이가 입력된 건물(기본값 5 m가 아닌 통건물)로 지역 높이 격자
    const items: { p: Pt[][]; h: number; minH: number; fp: Footprint; known: boolean }[] = []
    const grid = new HeightGrid()
    each('building', (f) => {
      if (f.type !== 3 || f.properties.hide_3d) return
      const rh = Number(f.properties.render_height ?? DEFAULT_RENDER_HEIGHT)
      const minH = Math.max(0, Number(f.properties.render_min_height ?? 0))
      const known = rh !== DEFAULT_RENDER_HEIGHT || minH > 0
      for (const p of featurePolys(f, tile, origin)) {
        const fp = footprint(p[0])
        items.push({ p, h: Math.max(3, rh), minH, fp, known })
        if (known && minH === 0 && rh >= 3) grid.add(fp.cx, fp.cz, rh)
      }
    })
    // 2차: 높이 없는 건물은 바닥 모양 + 주변 실제 높이로 추정 (buildingHeight.ts)
    for (const it of items) {
      const h = it.known ? it.h : estimateHeight(it.fp, grid.median(it.fp.cx, it.fp.cz))
      extrude(it.p, it.minH, h, [it.fp.cx, it.fp.cz], b)
      buildingCount++
    }
  }

  return {
    key: `${tile.z}/${tile.x}/${tile.y}`,
    labels,
    water: new Float32Array(water),
    green: new Float32Array(green),
    greenKind: new Float32Array(greenKind),
    roads: new Float32Array(roads),
    roadUV: new Float32Array(roadUV),
    roadRank: new Float32Array(ranks),
    bPos: new Float32Array(b.pos),
    bNormal: new Float32Array(b.nrm),
    bHeight: new Float32Array(b.hgt),
    bCenter: new Float32Array(b.ctr),
    buildingCount,
    trees: new Float32Array(trees),
  }
}

export function transferables(m: TileMesh): ArrayBuffer[] {
  return [m.water, m.green, m.greenKind, m.roads, m.roadUV, m.roadRank, m.bPos, m.bNormal, m.bHeight, m.bCenter, m.trees].map((a) => a.buffer as ArrayBuffer)
}
