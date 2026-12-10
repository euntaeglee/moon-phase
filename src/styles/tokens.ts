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
  mare: '#8d8a84',
  earthshine: '#5f7896',
  skyNightHorizon: '#0d1526',
  grass: '#5d7a55',
  forest: '#3c5340',
  field: '#8a8760',
  asphalt: '#2b3039',
  paving: '#7f7c74',
  facadeConcrete: '#a6a49d',
  facadeSand: '#b8a68a',
  facadeBrick: '#8c6b5a',
  facadeGlass: '#6e879f',
  facadeWhite: '#d3d1ca',
  regolith: '#8e8a83',
  regolithDark: '#5c5954',
  earthOcean: '#1f4677',
  earthLand: '#7d7a58',
  earthCloud: '#f3f4f2',
  earthDeep: '#0b2347',
  earthShallow: '#1d6a8a',
  earthForest: '#2f4a2a',
  earthSteppe: '#6f7044',
  earthDesert: '#b99a6b',
  earthTundra: '#6b675b',
  earthIce: '#e9eef2',
  earthAtmo: '#6fa3e0',
  cityLight: '#ffc27a',
  sunDisc: '#fff7e6',
} as const

/** 하늘 그라데이션 키 (DESIGN §2) — 태양 고도별 [천정, 지평선]. global.css --sky-* 와 동일 */
export const SKY_KEYS = {
  day: ['#5d86b8', '#c9d7e4'],
  civil: ['#1e3256', '#e7a77b'],
  nautical: ['#0d1830', '#3a4a6b'],
  night: ['#04060b', '#0d1526'],
} as const

export type TokenName = keyof typeof TOKENS

/** 하늘 화면 '겹 실루엣'의 가장 가까운 겹 색 — 태양 고도별 (먼 겹은 지평선 하늘색으로 녹음). global.css --sil-* 와 동일 */
export const SIL_KEYS = {
  day: '#34495b',
  civil: '#2b2038',
  nautical: '#121428',
  night: '#05070e',
} as const
