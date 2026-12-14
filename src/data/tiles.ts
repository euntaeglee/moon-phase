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

interface Job {
  id: number
  url: string
  tile: TileId
  origin: Origin
  detail: Detail
  /** 원점 키 — 더 이상 원하지 않는 원점의 대기 작업은 보내지 않고 버림 */
  ok: string
  cacheKey: string
  resolve: (m: TileMesh | null) => void
}

/** 워커 하나에 동시에 맡기는 작업 수 (fetch는 겹치고 해석은 차례로) */
const PER_WORKER = 6
/** 대기열을 살려 두는 최근 원점 수 — 지구본에서 도시를 여러 번 바꿔 눌러도 마지막 몇 곳만 받음 */
const LIVE_ORIGINS = 2

const originKey = (o: Origin) => `${o.lat.toFixed(6)},${o.lon.toFixed(6)}`
/** 최근에 요청된 원점 (앞이 최신) */
const liveOrigins: string[] = []
function touchOrigin(k: string) {
  const i = liveOrigins.indexOf(k)
  if (i === 0) return
  if (i > 0) liveOrigins.splice(i, 1)
  liveOrigins.unshift(k)
  liveOrigins.length = Math.min(liveOrigins.length, LIVE_ORIGINS)
}
/** 지금 씬이 쓰고 있는 원점 (최근 목록에서 밀려나도 버리지 않음) */
const heldOrigins = new Map<string, number>()
export function holdTileOrigin(o: Origin): () => void {
  const k = originKey(o)
  heldOrigins.set(k, (heldOrigins.get(k) ?? 0) + 1)
  return () => {
    const n = (heldOrigins.get(k) ?? 1) - 1
    if (n > 0) heldOrigins.set(k, n)
    else heldOrigins.delete(k)
  }
}
const wanted = (k: string) => liveOrigins.includes(k) || heldOrigins.has(k)

class Pool {
  private workers: Worker[] = []
  private busy: number[] = []
  private seq = 0
  private queue: Job[] = []
  private running = new Map<number, { job: Job; w: number }>()

  constructor(n: number) {
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('./tileWorker.ts', import.meta.url), { type: 'module' })
      w.onmessage = (e: MessageEvent<{ id: number; mesh?: TileMesh; error?: string }>) => {
        const r = this.running.get(e.data.id)
        this.running.delete(e.data.id)
        if (r) {
          this.busy[r.w]--
          r.job.resolve(e.data.mesh ?? null)
        }
        this.pump()
      }
      this.workers.push(w)
      this.busy.push(0)
    }
  }

  run(url: string, tile: TileId, origin: Origin, detail: Detail, cacheKey: string): Promise<TileMesh | null> {
    return new Promise((resolve) => {
      this.queue.push({ id: ++this.seq, url, tile, origin, detail, ok: originKey(origin), cacheKey, resolve })
      this.pump()
    })
  }

  private pump() {
    while (this.queue.length) {
      // 가장 한가한 워커
      let w = 0
      for (let i = 1; i < this.busy.length; i++) if (this.busy[i] < this.busy[w]) w = i
      if (this.busy[w] >= PER_WORKER) return
      const job = this.queue.shift()!
      if (!wanted(job.ok)) {
        // 지나간 원점 — 받지 않음. 캐시에서도 빼서 다시 원하면 새로 받게
        cache.delete(job.cacheKey)
        job.resolve(null)
        continue
      }
      this.busy[w]++
      this.running.set(job.id, { job, w })
      this.workers[w].postMessage({ id: job.id, url: job.url, tile: job.tile, origin: job.origin, detail: job.detail })
    }
  }
}

/** 캐시 목표 크기 (원하는 원점의 타일은 넘어도 남김) */
const CACHE_SOFT_MAX = 120
let pool: Pool | null = null
const cache = new Map<string, Promise<TileMesh | null>>()

/** 같은 원점·타일·디테일이면 캐시 */
export async function loadTile(tile: TileId, origin: Origin, detail: Detail): Promise<TileMesh | null> {
  const ok = originKey(origin)
  touchOrigin(ok)
  const key = `${tileKey(tile)}|${detail}|${ok}`
  let p = cache.get(key)
  if (!p) {
    p = (async () => {
      const t = await tileTemplate()
      if (!t || typeof Worker === 'undefined') return null
      pool ??= new Pool(Math.min(3, Math.max(1, (navigator.hardwareConcurrency ?? 4) - 1)))
      const url = t.replace('{z}', String(tile.z)).replace('{x}', String(tile.x)).replace('{y}', String(tile.y))
      return pool.run(url, tile, origin, detail, key)
    })()
    cache.set(key, p)
    // 원점이 바뀌면 이전 원점 캐시는 쓸모없음 → 너무 커지지 않게. 지금 원하는 원점의 타일은 남김
    // (고위도는 한 원점에 타일이 수백 장 — 개수로만 자르면 받는 중인 타일을 지웠다가 다시 받음)
    if (cache.size > CACHE_SOFT_MAX) {
      for (const k of cache.keys()) {
        if (cache.size <= CACHE_SOFT_MAX) break
        if (!wanted(k.slice(k.lastIndexOf('|') + 1))) cache.delete(k)
      }
    }
  }
  return p
}
