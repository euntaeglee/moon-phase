/**
 * 원점 주변 타일을 불러 BufferGeometry로 만든다.
 *  - 상세(z14): 반경 NEAR_R — 건물·모든 도로·녹지
 *  - 개략(z12): 반경 FAR_R — 물·주요 도로·녹지 (상세 영역 안쪽은 셰이더가 비움)
 * 타일이 하나씩 도착할 때마다 그려진다. 실패한 타일은 건너뜀 → 바닥 격자가 보임.
 */
import { useEffect, useState } from 'react'
import * as THREE from 'three'
import type { TileMesh } from '../../data/tileBuild'
import { type Origin, type TileId, tileFracToLonLat, tilesAround, toLocal } from '../../data/tileMath'
import { loadTile } from '../../data/tiles'

export const NEAR_Z = 14
export const FAR_Z = 12
export const NEAR_R = 2400
export const FAR_R = 16000

export interface TileGeoms {
  key: string
  detail: 'high' | 'low'
  water: THREE.BufferGeometry | null
  green: THREE.BufferGeometry | null
  roads: THREE.BufferGeometry | null
  buildings: THREE.BufferGeometry | null
}

const FLAT_BOUNDS = new THREE.Sphere(new THREE.Vector3(), 1e5)

function flat(arr: Float32Array, rank?: Float32Array): THREE.BufferGeometry | null {
  if (!arr.length) return null
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(arr, 2))
  g.setAttribute('aRank', new THREE.BufferAttribute(rank ?? new Float32Array(arr.length / 2), 1))
  // 2성분 position이라 three의 자동 경계 계산이 NaN → 직접 지정 (컬링은 끔, 정렬용으로만 쓰임)
  g.boundingSphere = FLAT_BOUNDS
  return g
}

function toGeoms(m: TileMesh, detail: 'high' | 'low'): TileGeoms {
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
    green: flat(m.green),
    roads: flat(m.roads, m.roadRank),
    buildings,
  }
}

/** 상세 타일들이 덮는 사각형 (로컬 m) — 개략 타일 마스크용 */
export function innerRect(origin: Origin): [number, number, number, number] {
  const tiles = tilesAround(origin, NEAR_Z, NEAR_R)
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity
  for (const t of tiles) {
    for (const [dx, dy] of [[0, 0], [1, 1]]) {
      const [lon, lat] = tileFracToLonLat(t.x + dx, t.y + dy, t.z)
      const [x, z] = toLocal(lon, lat, origin)
      minX = Math.min(minX, x); maxX = Math.max(maxX, x)
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z)
    }
  }
  // 상세 타일 집합은 원형이라 사각형 모서리엔 빈 곳이 있음 → 안쪽으로 조금 줄여 틈을 개략 타일로 메움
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
    const near: TileId[] = tilesAround(origin, NEAR_Z, NEAR_R)
    // 개략: 상세 영역과 겹치는 z12 타일도 포함 (가장자리 틈 메움)
    const far: TileId[] = tilesAround(origin, FAR_Z, FAR_R)
    setTotal(near.length + far.length)
    const made: TileGeoms[] = []
    const add = (g: TileGeoms) => {
      made.push(g)
      setTiles((t) => [...t, g])
    }
    const jobs: [TileId, 'high' | 'low'][] = [...near.map((t) => [t, 'high'] as [TileId, 'high']), ...far.map((t) => [t, 'low'] as [TileId, 'low'])]
    for (const [t, d] of jobs) {
      loadTile(t, origin, d).then((m) => {
        if (!live) return
        setLoaded((n) => n + 1)
        if (m) add(toGeoms(m, d))
      })
    }
    return () => {
      live = false
      for (const g of made) for (const k of ['water', 'green', 'roads', 'buildings'] as const) g[k]?.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin?.lat, origin?.lon])

  return { tiles, loaded, total }
}

/** 지구본에서 지도로 가기 전에 미리 받아 두기 (캐시만 채움) */
export function prefetchTiles(origin: Origin) {
  for (const t of tilesAround(origin, NEAR_Z, NEAR_R)) loadTile(t, origin, 'high')
  for (const t of tilesAround(origin, FAR_Z, FAR_R)) loadTile(t, origin, 'low')
}

