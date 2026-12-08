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
