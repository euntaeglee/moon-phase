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
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { TileMesh } from '../../data/tileBuild'
import { type Origin, type TileId, tileFracToLonLat, tilesAround, toLocal } from '../../data/tileMath'
import { loadTile } from '../../data/tiles'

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
}

/** 나무 한 그루 원형 (높이 약 9m): 줄기 + 울퉁불퉁한 수관. aPart 0 줄기 · 1 수관 */
let treeBase: THREE.BufferGeometry | null = null
function getTreeBase(): THREE.BufferGeometry {
  if (treeBase) return treeBase
  const trunk = new THREE.CylinderGeometry(0.14, 0.22, 3.2, 5, 1, true).translate(0, 1.6, 0)
  let crown: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, 2)
  crown.deleteAttribute('uv')
  crown.deleteAttribute('normal')
  crown = mergeVertices(crown)
  const p = crown.getAttribute('position') as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
    // 몇 개의 큰 덩어리 + 잔물결 → 둥근 공이 아니라 잎 뭉치 실루엣
    const bump = 1 + 0.16 * Math.sin(x * 3.1 + y * 1.7) * Math.cos(z * 2.9 - y * 2.3) + 0.07 * Math.sin(x * 7.3 + z * 6.1 + y * 5.7)
    p.setXYZ(i, x * 2.7 * bump, y * 2.9 * bump * (y < 0 ? 0.7 : 1) + 5.6, z * 2.7 * bump)
  }
  crown.computeVertexNormals()
  trunk.deleteAttribute('uv')
  const tag = (g: THREE.BufferGeometry, v: number) => g.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count).fill(v), 1))
  tag(trunk, 0)
  tag(crown, 1)
  treeBase = mergeGeometries([trunk.toNonIndexed(), crown.toNonIndexed()])!
  return treeBase
}

function treeGeom(arr: Float32Array): THREE.InstancedBufferGeometry | null {
  if (!arr.length) return null
  const base = getTreeBase()
  const g = new THREE.InstancedBufferGeometry()
  for (const k of ['position', 'normal', 'aPart']) g.setAttribute(k, base.getAttribute(k))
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

function toGeoms(m: TileMesh, detail: Level): TileGeoms {
  let buildings: THREE.BufferGeometry | null = null
  if (m.bPos.length) {
    buildings = new THREE.BufferGeometry()
    buildings.setAttribute('position', new THREE.BufferAttribute(m.bPos, 3))
    buildings.setAttribute('normal', new THREE.BufferAttribute(m.bNormal, 3))
    buildings.setAttribute('aHeight', new THREE.BufferAttribute(m.bHeight, 2))
    buildings.setAttribute('aCenter', new THREE.BufferAttribute(m.bCenter, 2))
  }
  return {
    key: `${m.key}|${detail}`,
    detail,
    water: flat(m.water),
    green: flat(m.green, m.greenKind),
    roads: flat(m.roads, m.roadRank, m.roadUV),
    buildings,
    trees: detail === 'high' && m.trees ? treeGeom(m.trees) : null,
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

