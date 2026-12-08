/**
 * 육지 도트 로더 — public/assets/globe/land-dots.bin (scripts/build-land-dots.mjs 로 생성)
 * 실패하면 null → 지구본은 바다·격자만으로 그려진다 (레이어 독립 폴백).
 */
import { latLonToThree } from '../../astro/globe'

export interface LandDots {
  positions: Float32Array
  inland: Float32Array
  count: number
}

const R = 1.0015 // 바다 구 바로 위

let cache: Promise<LandDots | null> | null = null

export function parseLandDots(buf: ArrayBuffer): LandDots {
  const dv = new DataView(buf)
  const count = dv.getUint32(0, true)
  const positions = new Float32Array(count * 3)
  const inland = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const lat = dv.getInt16(4 + i * 2, true) / 100
    const lon = dv.getInt16(4 + count * 2 + i * 2, true) / 100
    const [x, y, z] = latLonToThree(lat, lon)
    positions[i * 3] = x * R
    positions[i * 3 + 1] = y * R
    positions[i * 3 + 2] = z * R
    inland[i] = dv.getUint8(4 + count * 4 + i)
  }
  return { positions, inland, count }
}

export function loadLandDots(): Promise<LandDots | null> {
  cache ??= fetch(`${import.meta.env.BASE_URL}assets/globe/land-dots.bin`)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
    .then(parseLandDots)
    .catch(() => null)
  return cache
}
