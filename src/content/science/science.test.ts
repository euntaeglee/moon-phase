import { describe, expect, it } from 'vitest'
import { en } from './en'
import { ko } from './ko'

function shape(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(shape)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)]))
  return typeof v
}

describe('science content', () => {
  it('ko/en 모양이 같다 (문단 수까지)', () => {
    expect(shape(en)).toEqual(shape(ko))
  })
  it('10개 챕터', () => {
    expect(Object.keys(ko.chapters)).toHaveLength(10)
  })
})
