/**
 * 재방문 시 마지막 위치 기억 (PLAN §9→M7) — 사용자가 켰을 때만, 이 기기 localStorage에만.
 * 외부로는 보내지 않는다. 끄면 즉시 지운다.
 */
export const REMEMBER_KEY = 'moon-phase:place'

export interface Remembered {
  lat: number
  lon: number
  name: string | null
}

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>

function store(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null // 사파리 프라이빗 등
  }
}

export function loadRemembered(s: Storage | null = store()): Remembered | null {
  try {
    const v = JSON.parse(s?.getItem(REMEMBER_KEY) ?? 'null')
    if (!v || !Number.isFinite(v.lat) || !Number.isFinite(v.lon) || Math.abs(v.lat) > 90 || Math.abs(v.lon) > 180) return null
    return { lat: v.lat, lon: v.lon, name: typeof v.name === 'string' ? v.name.slice(0, 120) : null }
  } catch {
    return null
  }
}

export function saveRemembered(p: Remembered, s: Storage | null = store()) {
  try {
    s?.setItem(REMEMBER_KEY, JSON.stringify({ lat: +p.lat.toFixed(4), lon: +p.lon.toFixed(4), name: p.name }))
  } catch {
    /* 저장 공간 없음 — 무시 */
  }
}

export function forgetRemembered(s: Storage | null = store()) {
  try {
    s?.removeItem(REMEMBER_KEY)
  } catch {
    /* 무시 */
  }
}
