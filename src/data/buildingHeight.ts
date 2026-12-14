/**
 * 높이 정보 없는 건물의 높이 추정.
 * OpenMapTiles는 높이·층수 태그가 없으면 render_height = 5 (m)로 채운다 — 한국 도심은 건물 약 83%(면적 56–66%)가 이 기본값이라
 * 도시가 1–2층처럼 납작해 보였음. 바닥 모양(면적·길쭉함)으로 유형을 짐작하고, 반경 안 '높이가 입력된 건물'들의 중앙값으로
 * 지역 특성을 반영한다. 건물마다 위치 해시로 ±12% 흔들어 같은 높이로 줄 서지 않게.
 */

/** OpenMapTiles가 높이 태그 없을 때 넣는 값 */
export const DEFAULT_RENDER_HEIGHT = 5

type Pt = [number, number]

export interface Footprint {
  /** 바닥 면적 (m²) */
  area: number
  /** 주축 방향 길이 (m) */
  length: number
  /** 부축 방향 폭 (m) */
  width: number
  cx: number
  cz: number
}

/** 바깥 고리(로컬 m 좌표)에서 면적·주축 길이·폭·중심 */
export function footprint(ring: Pt[]): Footprint {
  const n = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.length - 1 : ring.length
  let a = 0, cx = 0, cz = 0
  for (let i = 0; i < n; i++) {
    const [x0, z0] = ring[i]
    const [x1, z1] = ring[(i + 1) % n]
    a += x0 * z1 - x1 * z0
    cx += x0
    cz += z0
  }
  cx /= n
  cz /= n
  // 꼭짓점 공분산의 주축 → 그 축과 수직축으로 투영한 범위
  let sxx = 0, szz = 0, sxz = 0
  for (let i = 0; i < n; i++) {
    const dx = ring[i][0] - cx, dz = ring[i][1] - cz
    sxx += dx * dx
    szz += dz * dz
    sxz += dx * dz
  }
  const th = 0.5 * Math.atan2(2 * sxz, sxx - szz)
  const ux = Math.cos(th), uz = Math.sin(th)
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity
  for (let i = 0; i < n; i++) {
    const dx = ring[i][0] - cx, dz = ring[i][1] - cz
    const u = dx * ux + dz * uz, v = -dx * uz + dz * ux
    minU = Math.min(minU, u)
    maxU = Math.max(maxU, u)
    minV = Math.min(minV, v)
    maxV = Math.max(maxV, v)
  }
  const e1 = maxU - minU, e2 = maxV - minV
  return { area: Math.abs(a) / 2, length: Math.max(e1, e2), width: Math.min(e1, e2), cx, cz }
}

/** 면적(log10 m²) → 전형적인 높이 (m). 작은 집 → 빌라 → 중층 상가 → 큰 단일 건물(오피스) → 아주 넓으면 공장·몰처럼 낮게 */
const CURVE: [number, number][] = [
  [1.5, 3.5], // 30 m² 창고·매점
  [2.0, 7], // 100 m² 2층 주택
  [2.5, 12], // 300 m² 빌라·다세대 4층
  [2.9, 18], // 800 m² 중층 상가 6층
  [3.4, 30], // 2,500 m² 오피스 10층
  [3.9, 22], // 8,000 m² 넓은 저층부·몰
  [4.5, 14], // 30,000 m² 공장·창고·경기장
]

function curve(area: number): number {
  const l = Math.log10(Math.max(area, 1))
  if (l <= CURVE[0][0]) return CURVE[0][1]
  for (let i = 1; i < CURVE.length; i++) {
    const [l1, h1] = CURVE[i]
    if (l <= l1) {
      const [l0, h0] = CURVE[i - 1]
      return h0 + ((h1 - h0) * (l - l0)) / (l1 - l0)
    }
  }
  return CURVE[CURVE.length - 1][1]
}

/** 판상형 아파트·긴 오피스 동: 폭 9–22 m, 길이가 폭의 2.6배 이상, 40 m 이상 */
export function isSlab(f: Footprint): boolean {
  return f.width >= 9 && f.width <= 22 && f.length >= 40 && f.length / f.width >= 2.6 && f.area >= 400
}

/** 위치로 정해지는 0–1 (같은 건물은 늘 같은 값) */
function hash01(x: number, z: number): number {
  let h = Math.imul(Math.round(x * 2) | 0, 374761393) ^ Math.imul(Math.round(z * 2) | 0, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/**
 * 추정 높이 (m).
 * @param local 반경 안 높이가 입력된 건물들의 중앙값 (없으면 null)
 */
export function estimateHeight(f: Footprint, local: number | null): number {
  let h = curve(f.area)
  if (isSlab(f)) h = Math.max(h, 48) // 판상형은 대개 15–20층
  // 지역 보정: 작은 집은 덜, 큰 건물일수록 주변 실제 높이 쪽으로 (기하평균 비율)
  if (local !== null && local > 0) {
    const w = f.area < 120 ? 0.15 : f.area < 400 ? 0.3 : 0.45
    h = Math.exp((1 - w) * Math.log(h) + w * Math.log(local))
  }
  h *= 0.88 + 0.24 * hash01(f.cx, f.cz)
  return Math.min(120, Math.max(3, h))
}

/** 높이 입력된 건물 → 반경 안 중앙값을 빠르게 찾는 격자 */
export class HeightGrid {
  private cells = new Map<string, number[]>()
  constructor(private cell = 100) {}
  add(x: number, z: number, h: number): void {
    const k = `${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`
    const c = this.cells.get(k)
    if (c) c.push(h)
    else this.cells.set(k, [h])
  }
  /** 반경 r (m, 격자 단위로 근사) 안 중앙값 — 표본이 min개 미만이면 null */
  median(x: number, z: number, r = 300, min = 4): number | null {
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell)
    const n = Math.ceil(r / this.cell)
    const all: number[] = []
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
      const c = this.cells.get(`${cx + i},${cz + j}`)
      if (c) for (const v of c) all.push(v)
    }
    if (all.length < min) return null
    all.sort((a, b) => a - b)
    return all[all.length >> 1]
  }
}
