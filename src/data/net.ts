/**
 * 데이터 절약 모드·느린 회선 감지 — 이때는 사용자가 고르기 전의 미리 받기(지표면 타일·지형)를 건너뛴다.
 * (Network Information API, 지원 안 하는 브라우저는 false)
 */
interface NetInfo {
  saveData?: boolean
  effectiveType?: string
}

export function lowData(): boolean {
  const c = (typeof navigator !== 'undefined' ? (navigator as Navigator & { connection?: NetInfo }).connection : undefined) ?? null
  if (!c) return false
  return c.saveData === true || c.effectiveType === 'slow-2g' || c.effectiveType === '2g' || c.effectiveType === '3g'
}
