import { afterEach, describe, expect, it, vi } from 'vitest'
import { lowData } from './net'

describe('lowData', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('connection 정보가 없으면 false', () => {
    vi.stubGlobal('navigator', {})
    expect(lowData()).toBe(false)
  })
  it('데이터 절약 모드·느린 회선이면 true', () => {
    vi.stubGlobal('navigator', { connection: { saveData: true } })
    expect(lowData()).toBe(true)
    vi.stubGlobal('navigator', { connection: { effectiveType: '3g' } })
    expect(lowData()).toBe(true)
  })
  it('4g는 false', () => {
    vi.stubGlobal('navigator', { connection: { effectiveType: '4g', saveData: false } })
    expect(lowData()).toBe(false)
  })
})
