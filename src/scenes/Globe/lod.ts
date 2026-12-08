/**
 * 지구본 확대 단계 — 카메라 거리(지구 반지름=1) → 도트 단계·라벨 단계.
 * 도트 간격 = 0.8° / 2^level. 간격을 카메라 높이에 비례시켜 화면상 도트 간격이 거의 일정하게 유지된다.
 * 기본 거리(6.6)에선 0, 높이가 절반이 될 때마다 한 단계씩 … 지도 진입 직전(1.55)엔 최대(0.1°).
 */
export const MAX_DOT_LEVEL = 3

export function dotLevel(camDist: number): number {
  const h = Math.max(camDist - 1, 1e-3)
  return Math.min(MAX_DOT_LEVEL, Math.max(0, Math.log2(5 / h)))
}

/** 라벨 단계: 0 대양 · 1 큰 나라 · 2 나라·대도시 · 3 도시 — 이 단계 이하가 보임 */
export function labelTier(camDist: number): number {
  const h = camDist - 1
  if (h > 3.4) return 1
  if (h > 1.6) return 2
  return 3
}
