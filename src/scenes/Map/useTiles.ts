/**
 * 원점 주변 타일을 불러 BufferGeometry로 만든다.
 *  - 상세(z14): 반경 NEAR_R — 건물·모든 도로·녹지
 *  - 중간(z13): 반경 MID_R — 골목 빼고 도로·녹지
 *  - 개략(z12): 반경 FAR_R — 물·주요 도로·녹지
 * 층 사이는 셰이더가 FEATHER 띠로 크로스페이드 (사각형 경계가 끊겨 보이지 않게)
 * 타일이 하나씩 도착할 때마다 그려진다. 실패한 타일은 건너뜀 → 바닥 격자가 보임.
 */
import { useEffect, useState } from 'react'
import * as THREE from 'three'
import type { TileLabel, TileMesh } from '../../data/tileBuild'
import { type Origin, type TileId, tileFracToLonLat, tilesAround, toLocal } from '../../data/tileMath'
import { holdTileOrigin, loadTile } from '../../data/tiles'

export const NEAR_Z = 14
export const MID_Z = 13
export const FAR_Z = 12
export const NEAR_R = 3400
export const MID_R = 8500
export const FAR_R = 18000
/** 층 경계 크로스페이드 폭(m) */
export const FEATHER = 700

export type Level = 'high' | 'mid' | 'low'
const LEVELS: [Level, number, number][] = [
  ['high', NEAR_Z, NEAR_R],
  ['mid', MID_Z, MID_R],
  ['low', FAR_Z, FAR_R],
]

export interface TileGeoms {
  key: string
  detail: Level
  water: THREE.BufferGeometry | null
  green: THREE.BufferGeometry | null
  roads: THREE.BufferGeometry | null
  buildings: THREE.BufferGeometry | null
  trees: THREE.InstancedBufferGeometry | null
  /** 지평선 이름표 후보 */
  labels: TileLabel[]
  /** 랜드마크 꼭대기 [x, 높이, z] · 다리 상판 조각 · 교각 (tileBuild.ts 참고) */
  beacons: Float32Array | null
  bridges: Float32Array | null
  piers: Float32Array | null
}

/**
 * 나무 한 그루 원형 (높이 약 9m): 줄기 + 가지 4 + 잎 카드 128장(잎 무늬는 셰이더가 그림).
 * 속성: aPart 0 줄기·가지 · 1 잎 / aLeaf = [u, v, 카드 난수, 수관 중심에서의 상대 거리]
 * 잎 카드는 수관 안 여러 덩어리(로브)에 흩뿌림 → 실루엣이 뭉게뭉게, 셰이더는 수관 중심 기준 구면 법선으로 부드럽게 음영.
 */
export const TREE_CROWN = new THREE.Vector3(0, 5.7, 0)
let treeBase: THREE.BufferGeometry | null = null
function getTreeBase(): THREE.BufferGeometry {
  if (treeBase) return treeBase
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  const pos: number[] = []
  const nrm: number[] = []
  const part: number[] = []
  const leaf: number[] = []
  const idx: number[] = []
  const v = new THREE.Vector3()
  // 줄기·가지: 원뿔대 (a → b, 반지름 ra → rb, 7각)
  const limb = (a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, seg = 6) => {
    const axis = b.clone().sub(a).normalize()
    const t1 = new THREE.Vector3(1, 0, 0).cross(axis)
    if (t1.lengthSq() < 1e-4) t1.set(0, 0, 1).cross(axis)
    t1.normalize()
    const t2 = axis.clone().cross(t1)
    const base = pos.length / 3
    for (let r = 0; r < 2; r++) {
      const c = r ? b : a
      const rad = r ? rb : ra
      for (let k = 0; k < seg; k++) {
        const ang = (k / seg) * Math.PI * 2
        const n = t1.clone().multiplyScalar(Math.cos(ang)).addScaledVector(t2, Math.sin(ang))
        v.copy(c).addScaledVector(n, rad)
        pos.push(v.x, v.y, v.z)
        nrm.push(n.x, n.y, n.z)
        part.push(0)
        leaf.push(0, r, 0, 0)
      }
    }
    for (let k = 0; k < seg; k++) {
      const k1 = (k + 1) % seg
      idx.push(base + k, base + k1, base + seg + k, base + k1, base + seg + k1, base + seg + k)
    }
  }
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
  limb(V(0, 0, 0), V(0.05, 3.4, -0.03), 0.24, 0.15, 7)
  limb(V(0.05, 3.4, -0.03), V(-0.1, 5.6, 0.08), 0.15, 0.07, 6)
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + 0.6
    const y0 = 2.9 + k * 0.45
    limb(V(0.03, y0, 0), V(Math.cos(a) * 1.7, y0 + 1.6, Math.sin(a) * 1.7), 0.09, 0.035, 5)
  }
  // 잎 덩어리(로브) 6개 — 위가 넓고 아래가 좁은 수관
  const lobes: [THREE.Vector3, number][] = []
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + rnd() * 0.8
    const r = k === 0 ? 0 : 1.2 + rnd() * 0.6
    lobes.push([V(Math.cos(a) * r, 5.2 + rnd() * 1.6 + (k === 0 ? 0.9 : 0), Math.sin(a) * r), 1.3 + rnd() * 0.5])
  }
  const CARDS = 128
  const SIZE = 1.55
  for (let c = 0; c < CARDS; c++) {
    const [lc, lr] = lobes[c % lobes.length]
    // 로브 안 임의 점 (껍질 쪽에 몰리게 → 바깥 실루엣이 잎으로 채워짐)
    const dir = V(rnd() * 2 - 1, (rnd() * 2 - 1) * 0.8, rnd() * 2 - 1).normalize()
    const center = lc.clone().addScaledVector(dir, lr * (0.45 + 0.55 * Math.sqrt(rnd())))
    // 카드 방향: 바깥을 대충 바라보되 흐트러지게
    const out = center.clone().sub(TREE_CROWN).normalize().add(V(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(1.4)).normalize()
    const t1 = V(0, 1, 0).cross(out)
    if (t1.lengthSq() < 1e-4) t1.set(1, 0, 0)
    t1.normalize().applyAxisAngle(out, rnd() * Math.PI)
    const t2 = out.clone().cross(t1).normalize()
    const sz = SIZE * (0.75 + 0.5 * rnd())
    const r = rnd()
    const rel = Math.min(1, center.distanceTo(TREE_CROWN) / 3.0)
    const base = pos.length / 3
    for (const [du, dv] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      v.copy(center).addScaledVector(t1, (du - 0.5) * sz).addScaledVector(t2, (dv - 0.5) * sz)
      pos.push(v.x, v.y, v.z)
      nrm.push(out.x, out.y, out.z)
      part.push(1)
      leaf.push(du, dv, r, rel)
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3))
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1))
  g.setAttribute('aLeaf', new THREE.Float32BufferAttribute(leaf, 4))
  g.setIndex(idx)
  treeBase = g
  return treeBase
}

function treeGeom(arr: Float32Array): THREE.InstancedBufferGeometry | null {
  if (!arr.length) return null
  const base = getTreeBase()
  const g = new THREE.InstancedBufferGeometry()
  for (const k of ['position', 'normal', 'aPart', 'aLeaf']) g.setAttribute(k, base.getAttribute(k))
  g.setIndex(base.getIndex())
  g.setAttribute('aTree', new THREE.InstancedBufferAttribute(arr, 4))
  g.instanceCount = arr.length / 4
  g.boundingSphere = FLAT_BOUNDS
  return g
}

const FLAT_BOUNDS = new THREE.Sphere(new THREE.Vector3(), 1e5)

function flat(arr: Float32Array, rank?: Float32Array, uv?: Float32Array): THREE.BufferGeometry | null {
  if (!arr.length) return null
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(arr, 2))
  g.setAttribute('aRank', new THREE.BufferAttribute(rank && rank.length ? rank : new Float32Array(arr.length / 2), 1))
  if (uv && uv.length) g.setAttribute('aUV', new THREE.BufferAttribute(uv, 2))
  // 2성분 position이라 three의 자동 경계 계산이 NaN → 직접 지정 (컬링은 끔, 정렬용으로만 쓰임)
  g.boundingSphere = FLAT_BOUNDS
  return g
}

function withBridge(g: THREE.BufferGeometry | null, flag?: Float32Array): THREE.BufferGeometry | null {
  if (g && flag && flag.length === g.attributes.position.count) g.setAttribute('aBridge', new THREE.BufferAttribute(flag, 1))
  return g
}

function toGeoms(m: TileMesh, detail: Level): TileGeoms {
  let buildings: THREE.BufferGeometry | null = null
  if (m.bPos.length) {
    buildings = new THREE.BufferGeometry()
    buildings.setAttribute('position', new THREE.BufferAttribute(m.bPos, 3))
    buildings.setAttribute('normal', new THREE.BufferAttribute(m.bNormal, 3))
    buildings.setAttribute('aHeight', new THREE.BufferAttribute(m.bHeight, 2))
    buildings.setAttribute('aCenter', new THREE.BufferAttribute(m.bCenter, 2))
    if (m.bMark?.length) buildings.setAttribute('aMark', new THREE.BufferAttribute(m.bMark, 1))
  }
  return {
    key: `${m.key}|${detail}`,
    detail,
    water: flat(m.water),
    green: flat(m.green, m.greenKind),
    roads: withBridge(flat(m.roads, m.roadRank, m.roadUV), m.roadBridge),
    buildings,
    trees: detail === 'high' && m.trees ? treeGeom(m.trees) : null,
    labels: m.labels ?? [],
    beacons: m.beacons?.length ? m.beacons : null,
    bridges: m.bridges?.length ? m.bridges : null,
    piers: m.piers?.length ? m.piers : null,
  }
}

/** 한 층의 타일들이 덮는 사각형 (로컬 m) — 크로스페이드 마스크용 */
export function levelRect(origin: Origin, level: Level): [number, number, number, number] {
  const [, z, r] = LEVELS.find((l) => l[0] === level)!
  const tiles = tilesAround(origin, z, r)
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity
  for (const t of tiles) {
    for (const [dx, dy] of [[0, 0], [1, 1]]) {
      const [lon, lat] = tileFracToLonLat(t.x + dx, t.y + dy, t.z)
      const [x, zz] = toLocal(lon, lat, origin)
      minX = Math.min(minX, x); maxX = Math.max(maxX, x)
      minZ = Math.min(minZ, zz); maxZ = Math.max(maxZ, zz)
    }
  }
  // 타일 집합은 원형이라 사각형 모서리엔 빈 곳이 있음 → 안쪽으로 줄여 틈을 아래 층이 메움
  const shrink = (maxX - minX) * 0.12
  return [minX + shrink, minZ + shrink, maxX - shrink, maxZ - shrink]
}

export function useTiles(origin: Origin | null): { tiles: TileGeoms[]; loaded: number; total: number } {
  const [tiles, setTiles] = useState<TileGeoms[]>([])
  const [loaded, setLoaded] = useState(0)
  const [total, setTotal] = useState(0)

  useEffect(() => {
    if (!origin) return
    let live = true
    const release = holdTileOrigin(origin)
    setTiles([])
    setLoaded(0)
    // 가까운 상세부터 (겹치는 아래 층 타일도 포함 — 크로스페이드 띠·모서리 틈)
    const jobs: [TileId, Level][] = LEVELS.flatMap(([lv, z, r]) => tilesAround(origin, z, r).map((t) => [t, lv] as [TileId, Level]))
    setTotal(jobs.length)
    const made: TileGeoms[] = []
    const add = (g: TileGeoms) => {
      made.push(g)
      setTiles((t) => [...t, g])
    }
    for (const [t, d] of jobs) {
      loadTile(t, origin, d).then((m) => {
        if (!live) return
        setLoaded((n) => n + 1)
        if (m) add(toGeoms(m, d))
      })
    }
    return () => {
      live = false
      release()
      for (const g of made) for (const k of ['water', 'green', 'roads', 'buildings', 'trees'] as const) g[k]?.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin?.lat, origin?.lon])

  return { tiles, loaded, total }
}

/** 지구본에서 지도로 가기 전에 미리 받아 두기 (캐시만 채움) */
export function prefetchTiles(origin: Origin) {
  for (const [lv, z, r] of LEVELS) for (const t of tilesAround(origin, z, r)) loadTile(t, origin, lv)
}

