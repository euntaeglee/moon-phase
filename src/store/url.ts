/**
 * 공유 URL `?lat=..&lon=..&t=..&lang=..` 읽기 (PLAN §1 "이 하늘 공유").
 * URL 생성(buildShareUrl)은 사용자가 '공유'를 누를 때만 — 위치를 자동으로 주소창에 남기지 않는다.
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

/** 공유 링크 — 좌표는 소수 4자리(약 10m)로 줄이고, 시각은 ISO(UTC) */
export function buildShareUrl(base: string, s: { lat: number; lon: number; name?: string | null; t: number; lang: Lang }): string {
  const u = new URL(base)
  u.search = ''
  u.hash = ''
  u.searchParams.set('lat', s.lat.toFixed(4))
  u.searchParams.set('lon', s.lon.toFixed(4))
  if (s.name) u.searchParams.set('name', s.name.slice(0, 60))
  u.searchParams.set('t', new Date(Math.round(s.t / 60000) * 60000).toISOString().replace(':00.000Z', 'Z'))
  u.searchParams.set('lang', s.lang)
  return u.toString()
}
