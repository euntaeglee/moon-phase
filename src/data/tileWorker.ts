/// <reference lib="webworker" />
/**
 * 타일 워커 — fetch + MVT 해석 + 지오메트리 생성을 메인 스레드 밖에서.
 * 요청: { id, url, tile, origin, detail } → 응답: { id, mesh } | { id, error }
 */
import { buildTile, transferables } from './tileBuild'
import type { Detail } from './tileBuild'
import type { Origin, TileId } from './tileMath'

interface Req {
  id: number
  url: string
  tile: TileId
  origin: Origin
  detail: Detail
}

self.onmessage = async (e: MessageEvent<Req>) => {
  const { id, url, tile, origin, detail } = e.data
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const mesh = buildTile(await res.arrayBuffer(), tile, origin, detail)
    ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, mesh }, transferables(mesh))
  } catch (err) {
    ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, error: String(err) })
  }
}
