import { describe, expect, it } from 'vitest'
import { SHOWERS, hourlyRate, limitingMag, meteorSky, nextPeak, showerOutlook, showerZhr, solarLongitude } from './meteors'

const SEOUL = { lat: 37.5665, lon: 126.978 }
const KST = 540
const S = (id: string) => SHOWERS.find((s) => s.id === id)!
const near = (d: Date, iso: string, hours: number) => expect(Math.abs(d.getTime() - Date.parse(iso))).toBeLessThan(hours * 3600e3)

describe('유성우 달력', () => {
  it('극대 날짜 (IMO 2026 달력과 ±12시간)', () => {
    near(nextPeak(S('GEM'), new Date('2026-12-01T00:00:00Z')), '2026-12-14T05:00:00Z', 12)
    near(nextPeak(S('PER'), new Date('2026-07-01T00:00:00Z')), '2026-08-12T20:00:00Z', 12)
    near(nextPeak(S('QUA'), new Date('2026-12-20T00:00:00Z')), '2027-01-04T03:00:00Z', 12)
  })
  it('ZHR: 극대에서 최대, 기간 밖은 0, 황경 0°를 넘는 기간도', () => {
    const g = S('GEM')
    expect(showerZhr(g, g.lPeak)).toBe(150)
    expect(showerZhr(g, g.lPeak + 1)).toBeLessThan(showerZhr(g, g.lPeak - 1)) // 극대 뒤가 더 빨리 줄어듦
    expect(showerZhr(g, 240)).toBe(0)
    const fake = { ...g, lStart: 350, lPeak: 2, lEnd: 10 }
    expect(showerZhr(fake, 355)).toBeGreaterThan(0)
    expect(showerZhr(fake, 20)).toBe(0)
  })
  it('태양 황경 — 춘분 무렵 0°', () => {
    expect(Math.abs(((solarLongitude(new Date('2026-03-20T14:46:00Z')) + 180) % 360) - 180)).toBeLessThan(0.05)
  })
})

describe('보이는 개수', () => {
  it('복사점이 지평선 아래면 0, 천정·어두운 하늘이면 ZHR', () => {
    expect(hourlyRate(100, -5, 6.5, 2.2)).toBe(0)
    expect(hourlyRate(100, 90, 6.5, 2.2)).toBeCloseTo(100)
    expect(hourlyRate(100, 90, 5.5, 2.2)).toBeCloseTo(100 / 2.2)
  })
  it('낮·보름달 밝은 하늘은 한계등급이 낮아짐', () => {
    expect(limitingMag(-30, 0)).toBe(6.5)
    expect(limitingMag(-30, 1)).toBeLessThan(5)
    expect(limitingMag(10, 0)).toBe(3)
  })
  it('쌍둥이자리 극대 밤 서울 새벽 2시: 복사점 높이 떠 있고 시간당 수십 개', () => {
    const sky = meteorSky(new Date('2026-12-13T17:00:00Z'), SEOUL)
    const gem = sky.showers.find((a) => a.shower.id === 'GEM')!
    expect(gem.radiantAlt).toBeGreaterThan(60)
    expect(gem.hr).toBeGreaterThan(40)
  })
})

describe('패널 전망', () => {
  it('12/15 서울: 쌍둥이자리 활동 중, 극대는 지난 12/14, 오늘 밤 최대는 자정 넘어', () => {
    const o = showerOutlook(new Date('2026-12-15T03:00:00Z'), SEOUL, KST)
    expect(o.active).toBe(true)
    expect(o.shower.id).toBe('GEM')
    near(o.peak, '2026-12-14T05:00:00Z', 12)
    expect(o.tonight!.maxHr).toBeGreaterThan(5)
  })
  it('활동하는 유성우가 없으면 다음 극대', () => {
    const o = showerOutlook(new Date('2026-03-01T00:00:00Z'), SEOUL, KST)
    expect(o.active).toBe(false)
    expect(o.shower.id).toBe('LYR')
    expect(o.tonight).toBeNull()
  })
})
