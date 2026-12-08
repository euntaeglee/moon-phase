/**
 * 웹메르카토르 타일 ↔ 경위도 ↔ 로컬 미터 (MAP/DESCENT/GROUND 씬, 1단위 = 1m).
 * 로컬 좌표: x = 동(m), z = 남(m)  (CLAUDE.md: x=동, y=위, -z=북)
 * 수 km 범위라 등장방형(관측지 위도의 cos) 근사로 충분 — 10km에서 오차 < 1m 수준.
 */
const R = 6378137 // WGS84 장반경 (웹메르카토르)
const DEG = Math.PI / 180

export interface TileId {
  z: number
  x: number
  y: number
}

export const tileKey = (t: TileId) => `${t.z}/${t.x}/${t.y}`

export function lonLatToTileFrac(lon: number, lat: number, z: number): [number, number] {
  const n = 2 ** z
  const x = ((lon + 180) / 360) * n
  const s = Math.sin(lat * DEG)
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n
  return [x, y]
}

/** 타일 좌표(분수 포함) → 경위도 */
export function tileFracToLonLat(x: number, y: number, z: number): [number, number] {
  const n = 2 ** z
  const lon = (x / n) * 360 - 180
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) / DEG
  return [lon, lat]
}

export interface Origin {
  lat: number
  lon: number
}

/** 경위도 → 로컬 [x(동), z(남)] 미터 */
export function toLocal(lon: number, lat: number, o: Origin): [number, number] {
  const k = R * Math.cos(o.lat * DEG)
  return [(lon - o.lon) * DEG * k, -(lat - o.lat) * DEG * R]
}

/** 로컬 [x, z] 미터 → 경위도 */
export function fromLocal(x: number, z: number, o: Origin): { lat: number; lon: number } {
  const k = R * Math.cos(o.lat * DEG)
  return { lon: o.lon + x / k / DEG, lat: o.lat - z / R / DEG }
}

/** 타일 한 변의 실제 길이(m, 그 위도에서) */
export function tileSizeMeters(z: number, lat: number): number {
  return ((2 * Math.PI * R) / 2 ** z) * Math.cos(lat * DEG)
}

/** 중심에서 반경 radiusM 안에 걸치는 z 레벨 타일들 (가까운 순) */
export function tilesAround(o: Origin, z: number, radiusM: number): TileId[] {
  const [cx, cy] = lonLatToTileFrac(o.lon, o.lat, z)
  const span = radiusM / tileSizeMeters(z, o.lat)
  const n = 2 ** z
  const out: (TileId & { d: number })[] = []
  for (let y = Math.floor(cy - span); y <= Math.floor(cy + span); y++) {
    if (y < 0 || y >= n) continue
    for (let x = Math.floor(cx - span); x <= Math.floor(cx + span); x++) {
      // 타일 사각형과 중심 사이 거리 (타일 단위)
      const dx = Math.max(x - cx, 0, cx - (x + 1))
      const dy = Math.max(y - cy, 0, cy - (y + 1))
      const d = Math.hypot(dx, dy)
      if (d > span) continue
      out.push({ z, x: ((x % n) + n) % n, y, d })
    }
  }
  return out.sort((a, b) => a.d - b.d).map(({ z, x, y }) => ({ z, x, y }))
}
