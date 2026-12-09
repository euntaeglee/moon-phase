import { describe, expect, it } from 'vitest'
import { kindOf, parseOpenMeteo, toWeather, weatherAt, weatherUrl } from './weather'

const T0 = Date.UTC(2026, 11, 23, 12) / 1000
const json = {
  hourly: {
    time: [T0, T0 + 3600, T0 + 7200],
    cloud_cover: [0, 100, null],
    cloud_cover_low: [0, 80, 10],
    precipitation: [0, 3, 0],
    snowfall: [0, 0, 0],
    weather_code: [0, 63, 2],
    visibility: [30000, 4000, 20000],
  },
}

describe('weather', () => {
  it('rounds location in the request', () => {
    const u = weatherUrl(37.56651, 126.97801)
    expect(u).toContain('latitude=37.57')
    expect(u).toContain('longitude=126.98')
    expect(u).toContain('timeformat=unixtime')
  })

  it('parses hourly rows and skips empty ones', () => {
    const h = parseOpenMeteo(json)
    expect(h).toHaveLength(2)
    expect(h[1]).toMatchObject({ t: (T0 + 3600) * 1000, cloud: 100, code: 63, precip: 3 })
    expect(parseOpenMeteo(null)).toEqual([])
    expect(parseOpenMeteo({})).toEqual([])
  })

  it('classifies WMO codes', () => {
    expect(kindOf(0, 0.1)).toBe('clear')
    expect(kindOf(2, 0.4)).toBe('partly')
    expect(kindOf(3, 0.95)).toBe('overcast')
    expect(kindOf(45, 0.5)).toBe('fog')
    expect(kindOf(53, 1)).toBe('drizzle')
    expect(kindOf(63, 1)).toBe('rain')
    expect(kindOf(73, 1)).toBe('snow')
    expect(kindOf(95, 1)).toBe('storm')
  })

  it('maps intensities', () => {
    const rain = toWeather({ t: 0, cloud: 100, low: 80, precip: 2, snow: 0, code: 63, vis: 4000 })
    expect(rain.rain).toBeCloseTo(0.5)
    expect(rain.snow).toBe(0)
    expect(rain.fog).toBeGreaterThan(0.3)
    const snow = toWeather({ t: 0, cloud: 90, low: 50, precip: 0.5, snow: 0.6, code: 73, vis: NaN })
    expect(snow.snow).toBeCloseTo(0.5)
    expect(snow.rain).toBe(0)
    const clear = toWeather({ t: 0, cloud: 0, low: 0, precip: 0, snow: 0, code: 0, vis: 50000 })
    expect(clear).toMatchObject({ kind: 'clear', cover: 0, rain: 0, snow: 0, fog: 0 })
  })

  it('interpolates between hours and stays null out of range', () => {
    const h = parseOpenMeteo(json)
    const mid = weatherAt(h, new Date((T0 + 1800) * 1000))!
    expect(mid.cover).toBeGreaterThan(0.3)
    expect(mid.cover).toBeLessThan(0.7)
    expect(weatherAt(h, new Date((T0 + 900) * 1000))!.kind).toBe('clear')
    expect(weatherAt(h, new Date((T0 + 3000) * 1000))!.kind).toBe('rain')
    expect(weatherAt(h, new Date((T0 - 3 * 3600) * 1000))).toBeNull()
    expect(weatherAt([], new Date())).toBeNull()
  })
})
