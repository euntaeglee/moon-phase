import { describe, expect, it } from 'vitest'
import {
  SUPERMOON_KM,
  classifyFullMoon,
  compassIndex,
  currentOrNextFullMoon,
  eclipseVisibility,
  moonDistanceKm,
  nextLunarEclipse,
  orbitContext,
} from './events'
import { koreanLunarDate } from './lunar'

const SEOUL = { lat: 37.5665, lon: 126.978 }
const NEW_YORK = { lat: 40.7128, lon: -74.006 }

describe('lunar eclipses (NASA 월식 카탈로그 최대식 시각과 ±3분)', () => {
  const near = (d: Date, iso: string) => expect(Math.abs(d.getTime() - Date.parse(iso))).toBeLessThan(3 * 60e3)

  it('2025-09-07 개기월식 — 아시아에서 전 과정 관측, 미 동부는 안 보임', () => {
    const e = nextLunarEclipse(new Date('2025-09-01T00:00:00Z'), SEOUL)
    expect(e.kind).toBe('total')
    near(e.peak, '2025-09-07T18:11:00Z')
    expect(e.totalStart).not.toBeNull()
    expect(e.visibility).toBe('full')
    expect(nextLunarEclipse(new Date('2025-09-01T00:00:00Z'), NEW_YORK).visibility).toBe('none')
  })

  it('2026-03-03 개기월식 — 서울 월출 무렵(일부 관측)', () => {
    const e = nextLunarEclipse(new Date('2026-01-01T00:00:00Z'), SEOUL)
    expect(e.kind).toBe('total')
    near(e.peak, '2026-03-03T11:33:00Z')
    expect(e.visibility).not.toBe('none')
  })

  it('2026-08-28 부분월식', () => {
    const e = nextLunarEclipse(new Date('2026-04-01T00:00:00Z'), SEOUL)
    expect(e.kind).toBe('partial')
    near(e.peak, '2026-08-28T04:13:00Z')
  })

  it('visibility is none when the window is entirely below horizon', () => {
    // 뉴욕 현지 12:30~15:50 EDT — 달은 지평선 아래
    const v = eclipseVisibility(new Date('2025-09-07T16:30:00Z'), new Date('2025-09-07T19:50:00Z'), NEW_YORK)
    expect(v).toBe('none')
  })
})

describe('supermoon', () => {
  it('2026-12-24 보름달은 슈퍼문, 2026-06-29 보름달은 아님', () => {
    const d = new Date('2026-12-24T01:28:45Z')
    expect(moonDistanceKm(d)).toBeLessThan(SUPERMOON_KM)
    expect(classifyFullMoon(d)).toBe('supermoon')
    const fm = currentOrNextFullMoon(new Date('2026-12-20T00:00:00Z'))
    expect(fm.size).toBe('supermoon')
    expect(fm.isCurrent).toBe(false)
  })

  it('보름 직후 1.5일 이내면 지금 이 보름달을 가리킨다', () => {
    const fm = currentOrNextFullMoon(new Date('2026-12-25T00:00:00Z'))
    expect(fm.isCurrent).toBe(true)
    expect(fm.date.toISOString().slice(0, 10)).toBe('2026-12-24')
  })
})

describe('orbit context', () => {
  it('brackets the date with a perigee and an apogee', () => {
    const date = new Date('2026-12-08T00:00:00Z')
    const o = orbitContext(date)
    expect(o.perigee.kind).toBe('perigee')
    expect(o.apogee.kind).toBe('apogee')
    expect(o.perigee.distanceKm).toBeLessThan(370000)
    expect(o.apogee.distanceKm).toBeGreaterThan(400000)
    expect(o.next.date.getTime()).toBeGreaterThan(date.getTime())
    const lo = Math.min(o.perigee.date.getTime(), o.apogee.date.getTime())
    const hi = Math.max(o.perigee.date.getTime(), o.apogee.date.getTime())
    expect(lo).toBeLessThanOrEqual(date.getTime())
    expect(hi).toBeGreaterThan(date.getTime())
  })
})

describe('compass', () => {
  it('16-point index', () => {
    expect(compassIndex(0)).toBe(0)
    expect(compassIndex(359)).toBe(0)
    expect(compassIndex(90)).toBe(4)
    expect(compassIndex(218)).toBe(10) // SW
    expect(compassIndex(-45)).toBe(14) // NW
  })
})

describe('Korean lunar date (KASI)', () => {
  it('설날·추석 2026', () => {
    expect(koreanLunarDate(new Date('2026-02-17T03:00:00Z'), 'Asia/Seoul')).toMatchObject({ month: 1, day: 1 })
    expect(koreanLunarDate(new Date('2026-09-25T03:00:00Z'), 'Asia/Seoul')).toMatchObject({ month: 8, day: 15 })
  })
  it('uses the observer local date, not UTC', () => {
    // 2026-12-08 23:30 KST = 14:30 UTC — 서울은 12/8(음 10/30)
    const d = new Date('2026-12-08T14:30:00Z')
    expect(koreanLunarDate(d, 'Asia/Seoul')?.day).toBe(30)
    // 같은 순간 시드니는 12/9 01:30 → 음 11/1
    expect(koreanLunarDate(d, 'Australia/Sydney')).toMatchObject({ month: 11, day: 1 })
  })
  it('returns null outside the supported range', () => {
    expect(koreanLunarDate(new Date('2060-01-01T00:00:00Z'), 'Asia/Seoul')).toBeNull()
  })
})
