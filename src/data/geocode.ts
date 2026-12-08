/**
 * 장소 검색 / 역지오코딩 — 키 없는 공개 서비스만 (CLAUDE.md).
 * - 검색: Photon (komoot) — 입력할 때만, 디바운스
 * - 역지오코딩: Nominatim — 사용 정책상 초당 1회 이하 (직렬화 + 1.1s 간격)
 * 위치는 이 요청 외에는 어디에도 보내지 않는다. 실패하면 null/빈 배열 → UI는 좌표로 폴백.
 */
import type { Lang } from '../store/app'

export interface GeoResult {
  lat: number
  lon: number
  name: string
  /** 시·도·국가 등 보조 설명 */
  detail: string
}

const PHOTON = 'https://photon.komoot.io/api/'
const NOMINATIM = 'https://nominatim.openstreetmap.org/reverse'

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
  if (query.length < 2) return []
  // Photon은 ko 언어 코드를 지원하지 않음 → 기본(현지 이름)으로 받는다
  const url = `${PHOTON}?q=${encodeURIComponent(query)}&limit=6${lang === 'en' ? '&lang=en' : ''}`
  try {
    const res = await fetch(url, { signal })
    if (!res.ok) return []
    const json = (await res.json()) as { features?: PhotonFeature[] }
    const out: GeoResult[] = []
    const seen = new Set<string>()
    for (const f of json.features ?? []) {
      const r = photonToResult(f)
      if (!r) continue
      const key = `${r.name}|${r.detail}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(r)
    }
    return out
  } catch {
    return []
  }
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
