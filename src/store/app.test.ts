import { beforeEach, describe, expect, it } from 'vitest'
import { SEOUL, detectLang, fmtLatLon, placeDisplayName, useApp } from './app'

describe('app store', () => {
  beforeEach(() => useApp.setState({ place: SEOUL, fixedTime: null }))

  it('derives the time zone when the place changes', () => {
    useApp.getState().setPlace(-33.8688, 151.2093, 'Sydney')
    expect(useApp.getState().place).toMatchObject({ name: 'Sydney', tz: 'Australia/Sydney' })
  })

  it('freezes time when fixed, ticks when live', () => {
    const t = Date.parse('2026-12-24T01:28:00Z')
    useApp.getState().setFixedTime(t)
    useApp.getState().tick()
    expect(useApp.getState().now).toBe(t)
    useApp.getState().setFixedTime(null)
    expect(Math.abs(useApp.getState().now - Date.now())).toBeLessThan(1000)
  })

  it('applies a reverse-geocoded name only if the place is unchanged', () => {
    const s = useApp.getState()
    s.setPlace(48.8566, 2.3522)
    s.setPlaceName(48.8566, 2.3522, 'Paris')
    expect(useApp.getState().place.name).toBe('Paris')
    s.setPlace(35.68, 139.76)
    s.setPlaceName(48.8566, 2.3522, 'Paris')
    expect(useApp.getState().place.name).toBeNull()
  })

  it('names the default place but not an unnamed pick', () => {
    expect(placeDisplayName(SEOUL, '서울')).toBe('서울')
    expect(placeDisplayName({ ...SEOUL, lat: 10 }, '서울')).toBeNull()
    expect(fmtLatLon(-33.87, 151.21)).toBe('33.87°S 151.21°E')
  })

  it('detects language', () => {
    expect(detectLang(['ko-KR', 'en'])).toBe('ko')
    expect(detectLang(['en-US'])).toBe('en')
    expect(detectLang(['fr-FR'])).toBe('ko')
  })
})
