import { describe, expect, it } from 'vitest'
import { photonToResult } from './geocode'

describe('photonToResult', () => {
  it('builds name + detail without repeating the name', () => {
    const r = photonToResult({
      geometry: { coordinates: [126.978, 37.5665] },
      properties: { name: 'Seoul', city: 'Seoul', state: 'Seoul', country: 'South Korea' },
    })
    expect(r).toEqual({ lat: 37.5665, lon: 126.978, name: 'Seoul', detail: 'South Korea' })
  })
  it('drops features without a usable name', () => {
    expect(photonToResult({ geometry: { coordinates: [0, 0] }, properties: {} })).toBeNull()
  })
})
