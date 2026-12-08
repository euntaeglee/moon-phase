/**
 * 셰이더·WebGL용 디자인 토큰 — src/styles/global.css :root 와 같은 값 (둘 중 하나를 바꾸면 같이 바꿀 것).
 * CSS 변수를 쓸 수 없는 곳(three.js 머티리얼, GLSL 상수)에서만 사용.
 */
export const TOKENS = {
  ink0: '#04060b',
  ink1: '#0a1120',
  ink2: '#13203a',
  moon: '#ece8dc',
  halo: '#f4e6b8',
  dusk: '#e7a77b',
  cool: '#7fa6c9',
  skyNightHorizon: '#0d1526',
} as const

export type TokenName = keyof typeof TOKENS
