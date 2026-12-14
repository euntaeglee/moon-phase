import { describe, expect, it } from 'vitest'
import { localPlaces, nominatimToResult, photonToResult } from './geocode'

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

describe('localPlaces (내장 주요 도시)', () => {
  it('finds Seoul by Korean or English name, prefix first', () => {
    expect(localPlaces('서울', 'ko')[0]).toMatchObject({ name: '서울', detail: 'Seoul' })
    expect(localPlaces('seoul', 'en')[0]).toMatchObject({ name: 'Seoul' })
    expect(localPlaces('new y', 'ko')[0]).toMatchObject({ name: '뉴욕' })
    expect(localPlaces('홍콩', 'ko')[0]).toMatchObject({ name: '홍콩' })
  })
  it('matches while a Hangul syllable is still being typed', () => {
    expect(localPlaces('서우', 'ko')[0]?.name).toBe('서울')
  })
  it('returns nothing for unknown text', () => {
    expect(localPlaces('zzqx', 'ko')).toEqual([])
  })
})

describe('nominatimToResult', () => {
  it('uses name and the tail of display_name', () => {
    expect(nominatimToResult({ lat: '37.5', lon: '127', name: '서울특별시', display_name: '서울특별시, 대한민국' })).toEqual({ lat: 37.5, lon: 127, name: '서울특별시', detail: '대한민국' })
  })
})
