/**
 * 지평선 산 실루엣 (PLAN §2.6) — AWS Terrain Tiles(terrarium PNG, 키 없음)로
 * 360° 방위마다 레이를 쏴 거리대별 최대 앙각 프로파일을 만든다.
 *  - 근경(z12, ~6km)과 원경(z10, ~45km) 타일을 섞어 샘플
 *  - 지구 곡률 + 표준 대기 굴절(k=0.13) 보정
 * 실패하면 null → 평평한 지평선.
 */
import { type Origin, type TileId, fromLocal, lonLatToTileFrac, tileKey, tilesAround } from './tileMath'

export const TERRAIN_URL = (t: TileId) => `https://elevation-tiles-prod.s3.amazonaws.com/terrarium/${t.z}/${t.x}/${t.y}.png`

/** 거리대 경계(m) — 가까운 → 먼 순. 각 층 = 그 거리대 안의 최대 앙각 */
// 첫 겹은 600 m부터 — 지형 자료(SRTM 등)는 건물이 섞인 지표면 모델이라 가까운 건물이 '언덕'으로 잡혀 앞을 가림. 가까운 건물은 실제 3D로 그림
export const BANDS = [600, 2500, 8000, 20000, 45000] as const
export const AZ_STEPS = 720
const R_EFF = 6371000 / (1 - 0.13)

export function decodeTerrarium(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768
}

/** (x, z) 로컬 m → 해발고도(m), 데이터 없으면 null */
export type HeightSampler = (x: number, z: number) => number | null

export interface HorizonProfile {
  /** 층별(가까운→먼) 방위별 최대 앙각(rad). index i ↔ 방위 i·360/AZ_STEPS (북=0, 시계방향) */
  layers: Float32Array[]
  /** 관측자 지면 해발고도(m) */
  ground: number
}

/** 레이 마칭 — 거리 간격은 기하급수(먼 곳일수록 성기게) */
export function horizonProfile(sample: HeightSampler, eyeX: number, eyeZ: number, eyeH = 1.7, azSteps = AZ_STEPS): HorizonProfile | null {
  const g0 = sample(eyeX, eyeZ)
  if (g0 === null) return null
  const h0 = Math.max(g0, 0) + eyeH
  const nb = BANDS.length - 1
  const layers = Array.from({ length: nb }, () => new Float32Array(azSteps).fill(-0.1))
  for (let i = 0; i < azSteps; i++) {
    const a = (i / azSteps) * Math.PI * 2
    const dx = Math.sin(a)
    const dz = -Math.cos(a)
    let band = 0
    for (let d = BANDS[0]; d <= BANDS[nb]; d *= 1.018) {
      while (band < nb - 1 && d > BANDS[band + 1]) band++
      const h = sample(eyeX + dx * d, eyeZ + dz * d)
      if (h === null) continue
      const ang = Math.atan2(Math.max(h, 0) - h0 - (d * d) / (2 * R_EFF), d)
      if (ang > layers[band][i]) layers[band][i] = ang
    }
  }
  return { layers, ground: g0 }
}

/* ───────── 브라우저: 타일 받아 샘플러 만들기 ───────── */

interface HeightTile {
  id: TileId
  h: Float32Array
}

async function fetchHeights(t: TileId): Promise<HeightTile | null> {
  try {
    const res = await fetch(TERRAIN_URL(t))
    if (!res.ok) return null
    const bmp = await createImageBitmap(await res.blob())
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(256, 256) : Object.assign(document.createElement('canvas'), { width: 256, height: 256 })
    const ctx = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
    if (!ctx) return null
    ctx.drawImage(bmp, 0, 0)
    const px = ctx.getImageData(0, 0, 256, 256).data
    const h = new Float32Array(256 * 256)
    for (let i = 0; i < h.length; i++) h[i] = decodeTerrarium(px[i * 4], px[i * 4 + 1], px[i * 4 + 2])
    return { id: t, h }
  } catch {
    return null
  }
}

/** 받은 고도 타일 — 눈 위치가 조금 바뀔 때(하강 전 미리 계산 → 착지) 같은 타일을 다시 받아 디코드하지 않게 */
const heightCache = new Map<string, Promise<HeightTile | null>>()
const HEIGHT_CACHE_MAX = 64
function cachedHeights(t: TileId): Promise<HeightTile | null> {
  const key = tileKey(t)
  let p = heightCache.get(key)
  if (!p) {
    // 공유하는 요청이라 개별 abort 신호는 걸지 않음 (취소된 쪽은 결과만 버림)
    p = fetchHeights(t).then((h) => {
      if (!h) heightCache.delete(key)
      return h
    })
    heightCache.set(key, p)
    if (heightCache.size > HEIGHT_CACHE_MAX) heightCache.delete(heightCache.keys().next().value!)
  }
  return p
}

/** 여러 줌 레벨 타일로 샘플러 — 가까운 곳은 상세(z 높은) 타일을 먼저 */
export function makeSampler(origin: Origin, tiles: HeightTile[]): HeightSampler {
  const byZ = new Map<number, Map<string, Float32Array>>()
  for (const t of tiles) {
    if (!byZ.has(t.id.z)) byZ.set(t.id.z, new Map())
    byZ.get(t.id.z)!.set(tileKey(t.id), t.h)
  }
  const zs = [...byZ.keys()].sort((a, b) => b - a)
  return (x, z) => {
    const { lon, lat } = fromLocal(x, z, origin)
    for (const zoom of zs) {
      const [fx, fy] = lonLatToTileFrac(lon, lat, zoom)
      const tx = Math.floor(fx)
      const ty = Math.floor(fy)
      const h = byZ.get(zoom)!.get(`${zoom}/${tx}/${ty}`)
      if (!h) continue
      // 타일 안 쌍선형 (가장자리는 클램프)
      const px = Math.min(255, Math.max(0, (fx - tx) * 256 - 0.5))
      const py = Math.min(255, Math.max(0, (fy - ty) * 256 - 0.5))
      const x0 = Math.floor(px), y0 = Math.floor(py)
      const x1 = Math.min(255, x0 + 1), y1 = Math.min(255, y0 + 1)
      const u = px - x0, v = py - y0
      const a = h[y0 * 256 + x0] * (1 - u) + h[y0 * 256 + x1] * u
      const b = h[y1 * 256 + x0] * (1 - u) + h[y1 * 256 + x1] * u
      return a * (1 - v) + b * v
    }
    return null
  }
}

/** 눈 위치(로컬 m) 기준 지평선 프로파일 + 고도 샘플러(이름표 높이용). 네트워크 실패 시 null */
export async function loadTerrain(origin: Origin, eyeX: number, eyeZ: number, signal?: AbortSignal): Promise<{ profile: HorizonProfile; sample: HeightSampler } | null> {
  const eye = fromLocal(eyeX, eyeZ, origin)
  const ids = [...tilesAround(eye, 12, 6500), ...tilesAround(eye, 10, BANDS[BANDS.length - 1])]
  const tiles = (await Promise.all(ids.map((t) => cachedHeights(t)))).filter((t): t is HeightTile => t !== null)
  if (!tiles.length || signal?.aborted) return null
  const sample = makeSampler(origin, tiles)
  const profile = horizonProfile(sample, eyeX, eyeZ)
  return profile ? { profile, sample } : null
}

/** 눈 위치(로컬 m) 기준 지평선 프로파일. 네트워크 실패 시 null */
export async function loadHorizon(origin: Origin, eyeX: number, eyeZ: number, signal?: AbortSignal): Promise<HorizonProfile | null> {
  return (await loadTerrain(origin, eyeX, eyeZ, signal))?.profile ?? null
}
