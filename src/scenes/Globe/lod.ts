/**
 * 지구본 확대 표현 — 도트 격자(0.8°)는 그대로 두고, 표면에 가까워질수록 도트가 녹아
 * 부드러운 육지 면 + 해안선으로 바뀐다 (격자 밀도가 바뀌며 깜빡이던 방식 대체).
 * 카메라 거리(지구 반지름 = 1) → 0(도트) … 1(육지 면)
 */
export function landFill(camDist: number): number {
  const h = camDist - 1
  const t = Math.min(1, Math.max(0, (2.2 - h) / (2.2 - 0.35)))
  return t * t * (3 - 2 * t)
}

/** 확대할수록 줌 속도를 늦춰 표면 앞에서 부드럽게 멈추게 (OrbitControls zoomSpeed) */
export function zoomSpeedAt(camDist: number): number {
  const h = camDist - 1
  return Math.min(0.7, Math.max(0.4, 0.4 + h * 0.06))
}

/** 라벨 단계: 0 대양 · 1 큰 나라 · 2 나라·대도시 · 3 도시 — 이 단계 이하가 보임 */
export function labelTier(camDist: number): number {
  const h = camDist - 1
  if (h > 3.4) return 1
  if (h > 1.6) return 2
  return 3
}
