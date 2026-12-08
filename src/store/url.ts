/**
 * 공유 URL `?lat=..&lon=..&t=..&lang=..` 읽기 (PLAN §1 "이 하늘 공유").
 * 읽기만 한다 — URL 생성은 사용자가 공유를 누를 때만 (M5).
 */
import type { Lang } from './app'

export interface UrlState {
  lat?: number
  lon?: number
  name?: string
  t?: number
  lang?: Lang
}

export function parseUrlState(search: string): UrlState {
  const q = new URLSearchParams(search)
  const out: UrlState = {}
  const lat = Number(q.get('lat'))
  const lon = Number(q.get('lon'))
  if (q.has('lat') && q.has('lon') && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
    out.lat = lat
    out.lon = lon
    const name = q.get('name')
    if (name) out.name = name.slice(0, 60)
  }
  const t = q.get('t')
  if (t) {
    const ms = /^\d+$/.test(t) ? Number(t) : Date.parse(t)
    if (Number.isFinite(ms)) out.t = ms
  }
  const lang = q.get('lang')
  if (lang === 'ko' || lang === 'en') out.lang = lang
  return out
}
