import { describe, expect, it } from 'vitest'
import {
  moonLookTarget,
  getDayEvents,
  brightLimbAngle,
  getMoonState,
  horizonToVec,
  phaseFromElongation,
  upcomingQuarters,
} from './moon'

const SEOUL = { lat: 37.5665, lon: 126.978 }

describe('phase classification', () => {
  it('maps elongation to phase keys', () => {
    expect(phaseFromElongation(2)).toBe('new')
    expect(phaseFromElongation(358)).toBe('new')
    expect(phaseFromElongation(45)).toBe('waxingCrescent')
    expect(phaseFromElongation(90)).toBe('firstQuarter')
    expect(phaseFromElongation(135)).toBe('waxingGibbous')
    expect(phaseFromElongation(180)).toBe('full')
    expect(phaseFromElongation(225)).toBe('waningGibbous')
    expect(phaseFromElongation(270)).toBe('lastQuarter')
    expect(phaseFromElongation(315)).toBe('waningCrescent')
  })
})

describe('horizonToVec', () => {
  it('north on horizon is -z, east is +x, zenith is +y', () => {
    const n = horizonToVec({ azimuth: 0, altitude: 0 })
    expect(n[2]).toBeCloseTo(-1)
    const e = horizonToVec({ azimuth: 90, altitude: 0 })
    expect(e[0]).toBeCloseTo(1)
    const z = horizonToVec({ azimuth: 123, altitude: 90 })
    expect(z[1]).toBeCloseTo(1)
  })
})

describe('moon state consistency', () => {
  it('full moon is ~100% lit and new moon ~0%', () => {
    const qs = upcomingQuarters(new Date('2026-12-08T00:00:00Z'), 8)
    for (const q of qs) {
      const s = getMoonState(q.date, SEOUL)
      if (q.phase === 'full') expect(s.illumination).toBeGreaterThan(0.98)
      if (q.phase === 'new') expect(s.illumination).toBeLessThan(0.02)
      if (q.phase === 'firstQuarter' || q.phase === 'lastQuarter')
        expect(Math.abs(s.illumination - 0.5)).toBeLessThan(0.05)
    }
  })

  it('distance and apparent size are in physical range', () => {
    // 고정 시각 (실행 시각에 따라 결과가 바뀌지 않게) — 삭 직전: 월령이 가장 큰 경우
    const s = getMoonState(new Date('2026-12-09T00:40:00Z'), SEOUL)
    expect(s.distanceKm).toBeGreaterThan(356000)
    expect(s.distanceKm).toBeLessThan(407000)
    expect(s.apparentDiameterDeg).toBeGreaterThan(0.48)
    expect(s.apparentDiameterDeg).toBeLessThan(0.57)
    expect(s.ageDays).toBeGreaterThanOrEqual(0)
    // 실제 삭망월은 29.27~29.83일로 변함
    expect(s.ageDays).toBeLessThan(29.9)
  })

  it('day events fall inside the requested day', () => {
    const dayStart = new Date('2026-12-07T15:00:00Z') // 2026-12-08 00:00 KST
    const ev = getDayEvents(dayStart, SEOUL)
    for (const d of Object.values(ev)) {
      if (!d) continue
      const dt = d.getTime() - dayStart.getTime()
      expect(dt).toBeGreaterThanOrEqual(0)
      expect(dt).toBeLessThan(86400e3)
    }
    expect(ev.sunrise).not.toBeNull()
    expect(ev.sunset).not.toBeNull()
  })
})

describe('brightLimbAngle', () => {
  it('evening waxing crescent in Seoul is lit toward lower-right (toward the set sun)', () => {
    // 2026-12-12 18:00 KST: 초승달, 해는 막 짐
    const s = getMoonState(new Date('2026-12-12T09:00:00Z'), SEOUL)
    expect(s.waxing).toBe(true)
    const a = brightLimbAngle(s.direction, s.sunDirection)
    expect(a).toBeGreaterThan(90)
    expect(a).toBeLessThan(180)
  })
  it('flips to the left in the southern hemisphere', () => {
    const SYD = { lat: -33.8688, lon: 151.2093 }
    const s = getMoonState(new Date('2026-12-12T08:30:00Z'), SYD)
    const a = brightLimbAngle(s.direction, s.sunDirection)
    expect(a).toBeGreaterThan(180)
  })
})

describe('moonLookTarget', () => {
  const seoul = { lat: 37.5665, lon: 126.978 }
  it('looks at the moon when it is up', () => {
    const d = new Date('2026-12-17T11:00:00Z') // 상현, 서울 20시 — 남서 하늘
    const t = moonLookTarget(d, seoul)
    const s = getMoonState(d, seoul)
    expect(t.below).toBe(false)
    expect(t.azimuth).toBeCloseTo(s.horizon.azimuth, 6)
  })
  it('looks at the moonrise azimuth on the horizon when the moon is down', () => {
    const d = new Date('2026-12-08T08:00:00Z') // 삭 직전, 서울 17시 — 달은 졌음
    const t = moonLookTarget(d, seoul)
    expect(t.below).toBe(true)
    expect(t.rise).not.toBeNull()
    // 겨울 그믐달은 남동쪽에서 뜬다
    expect(t.azimuth).toBeGreaterThan(100)
    expect(t.azimuth).toBeLessThan(140)
    expect(getMoonState(t.rise!, seoul).horizon.altitude).toBeCloseTo(0, 0)
  })
})


describe('dailyPhases / quartersBetween (타임 스크러버)', () => {
  it('30일 띠에 위상 4종이 모두, 날짜순으로', async () => {
    const { dailyPhases, quartersBetween } = await import('./moon')
    const start = new Date('2026-12-09T00:00:00Z')
    const end = new Date(start.getTime() + 30 * 86400e3)
    const q = quartersBetween(start, end)
    expect(new Set(q.map((x) => x.phase)).size).toBe(4)
    for (let i = 1; i < q.length; i++) expect(q[i].date.getTime()).toBeGreaterThan(q[i - 1].date.getTime())
    const full = q.find((x) => x.phase === 'full')!
    expect(full.date.toISOString().slice(0, 10)).toBe('2026-12-24')
    const d = dailyPhases(start, 31)
    expect(d).toHaveLength(31)
    const idx = Math.round((full.date.getTime() - start.getTime()) / 86400e3)
    expect(d[idx].illumination).toBeGreaterThan(0.97)
  })
})
