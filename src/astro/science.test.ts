import { describe, expect, it } from 'vitest'
import { librationTrack, meanRiseDelay, moonEclipticLatitude, moonriseSeries, nextApsides, nextEclipses } from './science'

const D = new Date('2026-12-08T00:00:00Z')

describe('science', () => {
  it('칭동은 한 달 동안 경도 ±8°, 위도 ±7° 안에서 오간다', () => {
    const t = librationTrack(D, 30)
    const lon = t.map((x) => x.lon), lat = t.map((x) => x.lat)
    expect(Math.max(...lon)).toBeGreaterThan(4)
    expect(Math.min(...lon)).toBeLessThan(-4)
    for (const v of lon) expect(Math.abs(v)).toBeLessThan(8.5)
    for (const v of lat) expect(Math.abs(v)).toBeLessThan(7.5)
  })
  it('근지점·원지점이 번갈아, 거리 범위 맞음', () => {
    const a = nextApsides(D, 4)
    for (let i = 1; i < a.length; i++) expect(a[i].kind).not.toBe(a[i - 1].kind)
    for (const x of a) expect(x.distanceKm).toBeGreaterThan(355000), expect(x.distanceKm).toBeLessThan(407000)
  })
  it('식은 날짜순, 2027-02-06 금환일식 · 2027-02-20 반영월식 포함', () => {
    const e = nextEclipses(D, 3)
    for (let i = 1; i < e.length; i++) expect(e[i].date.getTime()).toBeGreaterThanOrEqual(e[i - 1].date.getTime())
    const s = e.find((x) => x.body === 'solar')!
    expect(s.date.toISOString().slice(0, 10)).toBe('2027-02-06')
    expect(s.kind).toBe('annular')
    const l = e.find((x) => x.body === 'lunar')!
    expect(l.date.toISOString().slice(0, 10)).toBe('2027-02-20')
  })
  it('달 황위는 ±5.3° 안', () => {
    for (let i = 0; i < 30; i++) expect(Math.abs(moonEclipticLatitude(new Date(D.getTime() + i * 86400e3)))).toBeLessThan(5.35)
  })
  it('월출은 하루 평균 30~70분 늦어진다 (서울)', () => {
    const s = moonriseSeries(D, 15, { lat: 37.5665, lon: 126.978 }, 'Asia/Seoul')
    expect(s).toHaveLength(15)
    const delay = meanRiseDelay(s)
    expect(delay).toBeGreaterThan(30)
    expect(delay).toBeLessThan(70)
  })
})
