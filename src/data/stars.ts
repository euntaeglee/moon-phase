/**
 * BSC5 별 카탈로그 (public/assets/stars/bsc5.bin, scripts/build-stars.mjs) 디코더.
 * 결과는 J2000 적도 단위벡터 — 하늘에 놓을 때는 astro/sky.ts eqjToLocal 행렬로 돌린다.
 */
import { raDecToVec } from '../astro/sky'

export interface StarField {
  count: number
  /** J2000 적도 단위벡터 xyz × count */
  dir: Float32Array
  /** 실시등급 V */
  mag: Float32Array
  /** 색온도 K (미상이면 0) */
  temp: Float32Array
}

export const STARS_URL = 'assets/stars/bsc5.bin'

export function decodeStars(buf: ArrayBuffer): StarField {
  const v = new DataView(buf)
  const count = Math.floor(buf.byteLength / 6)
  const dir = new Float32Array(count * 3)
  const mag = new Float32Array(count)
  const temp = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const o = i * 6
    const ra = (v.getUint16(o, true) / 65535) * 360
    const dec = (v.getInt16(o + 2, true) / 32767) * 90
    dir.set(raDecToVec(ra, dec), i * 3)
    mag[i] = v.getUint8(o + 4) / 25 - 2
    temp[i] = v.getUint8(o + 5) * 100
  }
  return { count, dir, mag, temp }
}

let pending: Promise<StarField | null> | null = null
/** 한 번만 받는다. 실패하면 null → 별 없이(또는 절차적 별로) 진행 */
export function loadStars(): Promise<StarField | null> {
  pending ??= fetch(STARS_URL)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
    .then(decodeStars)
    .catch(() => null)
  return pending
}

/** 색온도 → 선형 RGB 근사 (Tanner Helland 근사식, 0~1) — 별 색 표현용 물리 데이터 */
export function tempToRgb(k: number): [number, number, number] {
  const t = (k || 6500) / 100
  const c = (x: number) => Math.min(1, Math.max(0, x / 255))
  const r = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307
  return [c(r), c(g), c(b)]
}
