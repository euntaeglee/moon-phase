/**
 * 달 표면 높이 — LOLA 고도(1/4° ≈ 7.6 km 격자, 큰 지형)에 절차적 크레이터·잔기복(수 km ~ 수십 cm)을 얹는다.
 * 같은 함수를 지오메트리와 걷기(발 높이) 둘 다 쓴다 → 발이 땅에 정확히 붙음.
 * 로컬 좌표: x = 동, z = 남 (m), 원점 = 착지 지점.
 */
import { MOON_RADIUS_M } from '../../astro/onMoon'

const W = 1440
const H = 720
const DEG = Math.PI / 180

export interface Ldem {
  data: Int16Array
}

let ldemP: Promise<Ldem | null> | null = null
/** 1440×720 int16 고도(m), gzip — 실패하면 null (절차적 지형만) */
export function loadLdem(): Promise<Ldem | null> {
  ldemP ??= (async () => {
    try {
      const r = await fetch(`${import.meta.env.BASE_URL}assets/moon/ldem-4.i16.gz`)
      if (!r.ok) return null
      let buf = new Uint8Array(await r.arrayBuffer())
      // 서버가 Content-Encoding으로 이미 풀어 줬으면 그대로
      if (buf[0] === 0x1f && buf[1] === 0x8b) {
        if (typeof DecompressionStream === 'undefined') return null
        const ds = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))
        buf = new Uint8Array(await new Response(ds).arrayBuffer())
      }
      if (buf.byteLength < W * H * 2) return null
      return { data: new Int16Array(buf.buffer, buf.byteOffset, W * H) }
    } catch {
      return null
    }
  })()
  return ldemP
}

/** 셀레노그래픽 위경도(°) → LOLA 고도(m), 쌍선형 */
export function ldemAt(d: Ldem, lat: number, lon: number): number {
  const x = (((lon + 180) % 360) + 360) % 360 * 4 - 0.5
  const y = Math.min(H - 1.001, Math.max(0, (90 - lat) * 4 - 0.5))
  const x0 = Math.floor(x), y0 = Math.floor(y)
  const fx = x - x0, fy = y - y0
  const px = (i: number) => ((i % W) + W) % W
  const g = (i: number, j: number) => d.data[j * W + px(i)]
  const a = g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx
  const b = g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx
  return a * (1 - fy) + b * fy
}

/* ── 절차적 지형 ── */
function hash2(x: number, y: number, k: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(k | 0, 0x9e3779b1)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export function vnoise(x: number, y: number, k: number): number {
  const xi = Math.floor(x), yi = Math.floor(y)
  const fx = x - xi, fy = y - yi
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy)
  const a = hash2(xi, yi, k), b = hash2(xi + 1, yi, k), c = hash2(xi, yi + 1, k), d = hash2(xi + 1, yi + 1, k)
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v
}

/** 단순 크레이터 단면: d = 중심거리/반지름. 깊이 ≈ 지름의 0.2, 테두리 융기 ≈ 0.04 지름, 바깥으로 분출물 경사 */
export function craterProfile(d: number, r: number): number {
  const depth = 0.38 * r
  const rim = 0.075 * r
  if (d < 1) {
    // 사발: 중심·테두리 모두 기울기 0 (매끈한 곡면 → 메시에서 톱니처럼 깨지지 않음), 안쪽은 살짝 평평한 바닥
    const k = 1 - d * d
    const floor = (1 - smoothstep(0, 0.4, d)) * 0.1 * depth
    return rim - (depth + rim) * k * k + floor
  }
  // 테두리 바깥: 둥근 둔덕이 가우스로 잦아듦 (분출물)
  const t = d - 1
  return rim * Math.exp(-t * t * 3.5)
}
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** 크레이터 층: [격자 크기(m), 있을 확률, 반지름 비율 최소~최대] */
const LAYERS: [number, number, number, number][] = [
  [900, 0.45, 0.12, 0.38],
  [260, 0.5, 0.12, 0.4],
  [80, 0.7, 0.1, 0.42],
  [24, 0.8, 0.1, 0.42],
  [7, 0.7, 0.12, 0.4],
  [2.2, 0.5, 0.12, 0.4],
]

/** 세부 높이(m) — 크레이터 + 잔기복. minCell 보다 작은 층은 생략 (먼 곳은 거친 층만) */
export function detailHeight(x: number, z: number, minCell = 0): number {
  let h = 0
  for (let li = 0; li < LAYERS.length; li++) {
    const [cell, p, rMin, rMax] = LAYERS[li]
    if (cell < minCell) break
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell)
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const gx = cx + i, gz = cz + j
        if (hash2(gx, gz, li * 7 + 1) > p) continue
        const r = cell * (rMin + (rMax - rMin) * hash2(gx, gz, li * 7 + 2) ** 2)
        const ox = (gx + 0.15 + 0.7 * hash2(gx, gz, li * 7 + 3)) * cell
        const oz = (gz + 0.15 + 0.7 * hash2(gx, gz, li * 7 + 4)) * cell
        const d = Math.hypot(x - ox, z - oz) / r
        if (d < 3.5) h += craterProfile(d, r) * (0.55 + 0.45 * hash2(gx, gz, li * 7 + 5))
      }
  }
  // 완만한 언덕 + 잔물결
  h += (vnoise(x / 700, z / 700, 91) - 0.5) * 34 + (vnoise(x / 140, z / 140, 92) - 0.5) * 6
  if (minCell < 3) h += (vnoise(x / 9, z / 9, 93) - 0.5) * 0.5
  return h
}

/**
 * 현장 기준 지형 함수. 큰 지형은 LOLA(있으면), 곡률(지평선이 2~3km로 가까움)은 높이에서 뺀다.
 */
export function makeTerrain(ldem: Ldem | null, lat: number, lon: number) {
  const base = ldem ? ldemAt(ldem, lat, lon) : 0
  const cosLat = Math.max(0.02, Math.cos(lat * DEG))
  const large = (x: number, z: number) => {
    if (!ldem) return 0
    const la = lat - z / MOON_RADIUS_M / DEG
    const lo = lon + x / (MOON_RADIUS_M * cosLat) / DEG
    return ldemAt(ldem, la, lo) - base
  }
  return {
    /** 표면 높이(m). cx,cz = 곡률 기준점(보통 눈 위치) */
    height(x: number, z: number, minCell = 0, cx = 0, cz = 0): number {
      const r2 = (x - cx) ** 2 + (z - cz) ** 2
      return large(x, z) + detailHeight(x, z, minCell) - r2 / (2 * MOON_RADIUS_M)
    },
  }
}
export type Terrain = ReturnType<typeof makeTerrain>
