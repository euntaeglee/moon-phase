import { describe, expect, it } from 'vitest'
import { parseUrlState } from './url'

describe('parseUrlState', () => {
  it('reads location, time and language', () => {
    expect(parseUrlState('?lat=-33.87&lon=151.21&name=Sydney&t=2026-12-24T12:00:00Z&lang=en')).toEqual({
      lat: -33.87,
      lon: 151.21,
      name: 'Sydney',
      t: Date.parse('2026-12-24T12:00:00Z'),
      lang: 'en',
    })
  })
  it('ignores invalid values', () => {
    expect(parseUrlState('?lat=200&lon=10&t=nope&lang=fr')).toEqual({})
  })
})

describe('buildShareUrl', () => {
  it('만든 링크를 다시 읽으면 같은 하늘', async () => {
    const { buildShareUrl } = await import('./url')
    const url = buildShareUrl('https://moon.example/app/?foo=1#x', { lat: 37.566535, lon: 126.977969, name: '서울 시청', t: Date.parse('2026-12-24T11:00:20Z'), lang: 'ko' })
    expect(url.startsWith('https://moon.example/app/?')).toBe(true)
    const s = parseUrlState(new URL(url).search)
    expect(s.lat).toBeCloseTo(37.5665, 4)
    expect(s.lon).toBeCloseTo(126.978, 4)
    expect(s.name).toBe('서울 시청')
    expect(s.t).toBe(Date.parse('2026-12-24T11:00:00Z'))
    expect(s.lang).toBe('ko')
  })
})
