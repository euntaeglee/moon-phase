import { describe, expect, it } from 'vitest'
import { startOfNextZonedDay, startOfZonedDay, timezoneOf, tzOffsetMinutes, zonedParts } from './time'

describe('timezoneOf', () => {
  it('resolves IANA zones from coordinates', () => {
    expect(timezoneOf(37.5665, 126.978)).toBe('Asia/Seoul')
    expect(timezoneOf(-33.8688, 151.2093)).toBe('Australia/Sydney')
    expect(timezoneOf(64.1466, -21.9426)).toBe('Atlantic/Reykjavik')
    expect(timezoneOf(40.7128, -74.006)).toBe('America/New_York')
  })
  it('falls back to a valid zone in open ocean', () => {
    const tz = timezoneOf(-40, -140)
    expect(() => new Intl.DateTimeFormat('en', { timeZone: tz })).not.toThrow()
  })
})

describe('zoned day boundaries', () => {
  it('Seoul midnight', () => {
    const d = startOfZonedDay(new Date('2026-12-08T03:00:00Z'), 'Asia/Seoul')
    expect(d.toISOString()).toBe('2026-12-07T15:00:00.000Z')
  })
  it('Sydney in DST (AEDT +11)', () => {
    expect(tzOffsetMinutes(new Date('2026-12-08T00:00:00Z'), 'Australia/Sydney')).toBe(660)
    const d = startOfZonedDay(new Date('2026-12-08T03:00:00Z'), 'Australia/Sydney')
    expect(d.toISOString()).toBe('2026-12-07T13:00:00.000Z')
  })
  it('DST transition days are 23h / 25h long (New York)', () => {
    const tz = 'America/New_York'
    const spring = startOfZonedDay(new Date('2026-03-08T17:00:00Z'), tz)
    expect((startOfNextZonedDay(spring, tz).getTime() - spring.getTime()) / 3600e3).toBe(23)
    const fall = startOfZonedDay(new Date('2026-11-01T17:00:00Z'), tz)
    expect((startOfNextZonedDay(fall, tz).getTime() - fall.getTime()) / 3600e3).toBe(25)
  })
  it('zonedParts', () => {
    expect(zonedParts(new Date('2026-12-08T14:30:00Z'), 'Asia/Seoul')).toMatchObject({ day: 8, hour: 23, minute: 30 })
    expect(zonedParts(new Date('2026-12-08T15:00:00Z'), 'Asia/Seoul')).toMatchObject({ day: 9, hour: 0 })
  })
})
