/**
 * OpenFreeMap 벡터 타일 로더 (키 없음). 타일 URL은 TileJSON에서 받는다(버전 경로가 바뀜).
 * 해석은 워커 2개에서. 실패한 타일은 null → 씬은 그 자리를 바닥 격자로 둔다.
 */
import type { Detail, TileMesh } from './tileBuild'
import { type Origin, type TileId, tileKey } from './tileMath'

const TILEJSON = 'https://tiles.openfreemap.org/planet'

let template: Promise<string | null> | null = null
export function tileTemplate(): Promise<string | null> {
  template ??= fetch(TILEJSON)
    .then((r) => (r.ok ? r.json() : null))
    .then((j: { tiles?: string[] } | null) => j?.tiles?.[0] ?? null)
    .catch(() => null)
  return template
}

type Pending = { resolve: (m: TileMesh | null) => void }

class Pool {
  private workers: Worker[] = []
  private next = 0
  private seq = 0
  private pending = new Map<number, Pending>()

  constructor(n: number) {
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('./tileWorker.ts', import.meta.url), { type: 'module' })
      w.onmessage = (e: MessageEvent<{ id: number; mesh?: TileMesh; error?: string }>) => {
        const p = this.pending.get(e.data.id)
        this.pending.delete(e.data.id)
        p?.resolve(e.data.mesh ?? null)
      }
      this.workers.push(w)
    }
  }

  run(url: string, tile: TileId, origin: Origin, detail: Detail): Promise<TileMesh | null> {
    const id = ++this.seq
    return new Promise((resolve) => {
      this.pending.set(id, { resolve })
      this.workers[this.next++ % this.workers.length].postMessage({ id, url, tile, origin, detail })
    })
  }
}

let pool: Pool | null = null
const cache = new Map<string, Promise<TileMesh | null>>()

/** 같은 원점·타일·디테일이면 캐시 */
export async function loadTile(tile: TileId, origin: Origin, detail: Detail): Promise<TileMesh | null> {
  const key = `${tileKey(tile)}|${detail}|${origin.lat.toFixed(6)},${origin.lon.toFixed(6)}`
  let p = cache.get(key)
  if (!p) {
    p = (async () => {
      const t = await tileTemplate()
      if (!t || typeof Worker === 'undefined') return null
      pool ??= new Pool(Math.min(3, Math.max(1, (navigator.hardwareConcurrency ?? 4) - 1)))
      const url = t.replace('{z}', String(tile.z)).replace('{x}', String(tile.x)).replace('{y}', String(tile.y))
      return pool.run(url, tile, origin, detail)
    })()
    cache.set(key, p)
    // 원점이 바뀌면 이전 원점 캐시는 쓸모없음 → 너무 커지지 않게
    if (cache.size > 120) cache.delete(cache.keys().next().value!)
  }
  return p
}
