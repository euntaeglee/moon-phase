/**
 * 장소 검색 / 역지오코딩 — 키 없는 공개 서비스만 (CLAUDE.md).
 * - 검색: ① 내장 주요 도시 목록(네트워크 없이 즉시) ② Photon (komoot) ③ Photon이 실패·빈 결과면 Nominatim 검색
 * - 역지오코딩: Nominatim — 사용 정책상 초당 1회 이하 (직렬화 + 1.1s 간격)
 * 위치는 이 요청 외에는 어디에도 보내지 않는다. 실패하면 null/빈 배열 → UI는 좌표로 폴백.
 */
import type { Lang } from '../store/app'
import { PLACES } from './places'

export interface GeoResult {
  lat: number
  lon: number
  name: string
  /** 시·도·국가 등 보조 설명 */
  detail: string
}

const PHOTON = 'https://photon.komoot.io/api/'
const NOMINATIM = 'https://nominatim.openstreetmap.org/reverse'
const NOMINATIM_SEARCH = 'https://nominatim.openstreetmap.org/search'

const norm = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\s.,'-]/g, '')

/** 내장 주요 도시에서 찾기 (한/영 이름, 앞부분 일치 우선) */
export function localPlaces(q: string, lang: Lang): GeoResult[] {
  const n = norm(q)
  if (!n) return []
  const hits: { r: GeoResult; score: number }[] = []
  for (const p of PLACES) {
    if (p.kind !== 'city') continue
    const ko = norm(p.ko), en = norm(p.en)
    const score = ko.startsWith(n) || en.startsWith(n) ? 0 : ko.includes(n) || en.includes(n) ? 1 : -1
    if (score < 0) continue
    hits.push({ r: { lat: p.lat, lon: p.lon, name: lang === 'ko' ? p.ko : p.en, detail: lang === 'ko' ? p.en : p.ko }, score: score * 10 + p.tier })
  }
  return hits.sort((a, b) => a.score - b.score).slice(0, 4).map((h) => h.r)
}

interface NominatimHit {
  lat: string
  lon: string
  name?: string
  display_name?: string
}

export function nominatimToResult(h: NominatimHit): GeoResult | null {
  const lat = Number(h.lat), lon = Number(h.lon)
  const parts = (h.display_name ?? '').split(',').map((x) => x.trim()).filter(Boolean)
  const name = h.name || parts[0]
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const rest = parts.filter((x) => x !== name)
  return { lat, lon, name, detail: rest.slice(-3).join(', ') }
}

async function photonSearch(query: string, lang: Lang, signal?: AbortSignal): Promise<GeoResult[]> {
  // Photon은 ko 언어 코드를 지원하지 않음 → 기본(현지 이름)으로 받는다
  const url = `${PHOTON}?q=${encodeURIComponent(query)}&limit=6${lang === 'en' ? '&lang=en' : ''}`
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error(String(res.status))
  const json = (await res.json()) as { features?: PhotonFeature[] }
  return (json.features ?? []).map(photonToResult).filter((r): r is GeoResult => r !== null)
}

async function nominatimSearch(query: string, lang: Lang, signal?: AbortSignal): Promise<GeoResult[]> {
  const url = `${NOMINATIM_SEARCH}?format=jsonv2&limit=6&q=${encodeURIComponent(query)}&accept-language=${lang}`
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error(String(res.status))
  const json = (await res.json()) as NominatimHit[]
  return json.map(nominatimToResult).filter((r): r is GeoResult => r !== null)
}

/** 같은 곳(이름 같고 0.3° 안) 중복 제거 */
function merge(lists: GeoResult[][]): GeoResult[] {
  const out: GeoResult[] = []
  for (const list of lists)
    for (const r of list) {
      if (out.some((o) => norm(o.name) === norm(r.name) && Math.abs(o.lat - r.lat) < 0.3 && Math.abs(o.lon - r.lon) < 0.3)) continue
      if (out.some((o) => o.name === r.name && o.detail === r.detail)) continue
      out.push(r)
    }
  return out.slice(0, 7)
}

interface PhotonFeature {
  geometry: { coordinates: [number, number] }
  properties: { name?: string; city?: string; state?: string; country?: string; county?: string; type?: string }
}

export function photonToResult(f: PhotonFeature): GeoResult | null {
  const p = f.properties
  const [lon, lat] = f.geometry.coordinates
  const name = p.name ?? p.city ?? p.county ?? p.state
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const detail = [p.city !== name ? p.city : undefined, p.state !== name ? p.state : undefined, p.country]
    .filter(Boolean)
    .join(', ')
  return { lat, lon, name, detail }
}

export async function searchPlaces(q: string, lang: Lang, signal?: AbortSignal): Promise<GeoResult[]> {
  const query = q.trim()
  if (query.length < 2) return localPlaces(query, lang)
  const local = localPlaces(query, lang)
  let remote: GeoResult[] = []
  try {
    remote = await photonSearch(query, lang, signal)
  } catch {
    remote = []
  }
  // Photon이 막혔거나(장애·차단) 못 찾으면 Nominatim으로 한 번 더
  if (!remote.length && !signal?.aborted) {
    try {
      remote = await nominatimSearch(query, lang, signal)
    } catch {
      remote = []
    }
  }
  return merge([local, remote])
}

let chain: Promise<unknown> = Promise.resolve()
let last = 0

/** 좌표 → 짧은 지명 (도시/구 단위). 실패하면 null */
export function reverseGeocode(lat: number, lon: number, lang: Lang): Promise<string | null> {
  const run = async () => {
    const wait = Math.max(0, last + 1100 - Date.now())
    if (wait) await new Promise((r) => setTimeout(r, wait))
    last = Date.now()
    try {
      const url = `${NOMINATIM}?format=jsonv2&zoom=10&lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&accept-language=${lang}`
      const res = await fetch(url)
      if (!res.ok) return null
      const j = (await res.json()) as { name?: string; address?: Record<string, string> }
      const a = j.address ?? {}
      return j.name || a.city || a.town || a.village || a.county || a.state || a.country || null
    } catch {
      return null
    }
  }
  const p = chain.then(run, run)
  chain = p
  return p
}
