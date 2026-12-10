/**
 * 태양 고도 → 하늘 [천정, 지평선] 색 (DESIGN §2 키를 고도 구간 사이에서 보간).
 * 낮(>0°) · 시민박명(0~-6°) · 항해박명(-6~-12°) · 밤(<-12°)
 */
import * as THREE from 'three'
import { SIL_KEYS, SKY_KEYS } from '../../styles/tokens'

const K = Object.fromEntries(Object.entries(SKY_KEYS).map(([k, [a, b]]) => [k, [new THREE.Color(a), new THREE.Color(b)]])) as Record<
  keyof typeof SKY_KEYS,
  [THREE.Color, THREE.Color]
>

/** [고도, 키] — 키 사이를 선형 보간. 경계에서 튀지 않게 키를 구간 중앙에 둔다 */
const STOPS: [number, keyof typeof SKY_KEYS][] = [
  [-15, 'night'],
  [-9, 'nautical'],
  [-3, 'civil'],
  [6, 'day'],
]

export function skyColors(sunAltDeg: number, out: [THREE.Color, THREE.Color] = [new THREE.Color(), new THREE.Color()]) {
  if (sunAltDeg <= STOPS[0][0]) {
    out[0].copy(K[STOPS[0][1]][0])
    out[1].copy(K[STOPS[0][1]][1])
    return out
  }
  for (let i = 0; i + 1 < STOPS.length; i++) {
    const [a0, k0] = STOPS[i]
    const [a1, k1] = STOPS[i + 1]
    if (sunAltDeg <= a1) {
      const t = (sunAltDeg - a0) / (a1 - a0)
      out[0].copy(K[k0][0]).lerp(K[k1][0], t)
      out[1].copy(K[k0][1]).lerp(K[k1][1], t)
      return out
    }
  }
  const last = STOPS[STOPS.length - 1][1]
  out[0].copy(K[last][0])
  out[1].copy(K[last][1])
  return out
}

/** 0(밤)~1(낮) — 지면·건물 밝기 보정용 */
export function dayFactor(sunAltDeg: number): number {
  return THREE.MathUtils.smoothstep(sunAltDeg, -10, 4)
}

const SIL = Object.fromEntries(Object.entries(SIL_KEYS).map(([k, v]) => [k, new THREE.Color(v)])) as Record<keyof typeof SIL_KEYS, THREE.Color>

/** 태양 고도 → 겹 실루엣 가장 가까운 겹 색 (하늘 키와 같은 고도 구간으로 보간) */
export function silColor(sunAltDeg: number, out = new THREE.Color()): THREE.Color {
  if (sunAltDeg <= STOPS[0][0]) return out.copy(SIL[STOPS[0][1]])
  for (let i = 0; i + 1 < STOPS.length; i++) {
    const [a0, k0] = STOPS[i]
    const [a1, k1] = STOPS[i + 1]
    if (sunAltDeg <= a1) return out.copy(SIL[k0]).lerp(SIL[k1], (sunAltDeg - a0) / (a1 - a0))
  }
  return out.copy(SIL[STOPS[STOPS.length - 1][1]])
}
