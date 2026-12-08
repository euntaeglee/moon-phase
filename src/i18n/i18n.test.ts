import { describe, expect, it } from 'vitest'
import en from './en'
import ko from './ko'
import { fmtRelative, fmtTime } from './format'

/** 두 사전의 키 구조가 같은지 (값 타입까지) */
function shape(o: unknown): unknown {
  if (Array.isArray(o)) return `array(${o.length})`
  if (typeof o === 'function') return 'fn'
  if (o && typeof o === 'object') return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, shape(v)]))
  return typeof o
}

describe('i18n', () => {
  it('ko and en dictionaries have identical shape', () => {
    expect(shape(en)).toEqual(shape(ko))
  })
  it('formats time in the observer zone, not the browser zone', () => {
    const d = new Date('2026-12-08T12:43:00Z')
    expect(fmtTime(d, 'ko', 'Asia/Seoul')).toBe('21:43')
    expect(fmtTime(d, 'en', 'Atlantic/Reykjavik')).toBe('12:43')
  })
  it('relative time', () => {
    const now = new Date('2026-12-08T12:00:00Z')
    expect(fmtRelative(new Date('2026-12-08T14:10:00Z'), now, ko)).toBe('2시간 10분 후')
    expect(fmtRelative(new Date('2026-12-08T11:25:00Z'), now, en)).toBe('35m ago')
  })
})
