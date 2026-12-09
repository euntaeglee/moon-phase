import * as A from 'astronomy-engine'
import { describe, expect, it } from 'vitest'
import {
  moonAxesEcef,
  angularDistance,
  getGlobeSky,
  latLonToThree,
  moonOrbitEcef,
  moonOrbitEqd,
  gastRad,
  solarElevationAt,
  threeToLatLon,
  EARTH_RADIUS_KM,
} from './globe'
import { getMoonState } from './moon'

describe('globe coordinates', () => {
  it('round-trips lat/lon through three.js coords', () => {
    for (const [lat, lon] of [[37.57, 126.98], [-33.87, 151.21], [51.5, -0.13], [0, 180], [89, 10]]) {
      const p = threeToLatLon(latLonToThree(lat, lon))
      expect(p.lat).toBeCloseTo(lat, 9)
      expect(((p.lon - lon + 540) % 360) - 180).toBeCloseTo(0, 9)
    }
  })
  it('puts north pole up and lon 0 facing +z', () => {
    expect(latLonToThree(90, 0)[1]).toBeCloseTo(1)
    expect(latLonToThree(0, 0)[2]).toBeCloseTo(1)
    expect(latLonToThree(0, 90)[0]).toBeCloseTo(1)
  })
})

describe('subsolar point', () => {
  it('sits on the Tropic of Capricorn at the December solstice', () => {
    const s = A.Seasons(2026)
    const sky = getGlobeSky(s.dec_solstice.date)
    expect(sky.subsolar.lat).toBeCloseTo(-23.44, 1)
  })
  it('is on the equator at the March equinox', () => {
    const sky = getGlobeSky(A.Seasons(2026).mar_equinox.date)
    expect(Math.abs(sky.subsolar.lat)).toBeLessThan(0.02)
  })
  it('is near Greenwich around 12:00 UTC (equation of time < 17 min → < 4.5°)', () => {
    const sky = getGlobeSky(new Date('2026-06-15T12:00:00Z'))
    expect(Math.abs(sky.subsolar.lon)).toBeLessThan(4.5)
  })
  it('agrees with the topocentric sun altitude in Seoul', () => {
    const d = new Date('2026-12-08T03:00:00Z')
    const seoul = { lat: 37.5665, lon: 126.978 }
    const alt = getMoonState(d, seoul).sunHorizon.altitude
    // 지심/측지 근사 + 굴절 차이 → 1° 이내
    expect(solarElevationAt(seoul, getGlobeSky(d).sun)).toBeCloseTo(alt, 0)
  })
})

describe('sublunar point', () => {
  it('matches the place where the moon is at the zenith', () => {
    const d = new Date('2026-12-24T15:00:00Z')
    const sky = getGlobeSky(d)
    const st = getMoonState(d, sky.sublunar)
    // 지심 vs 지면 시차 최대 ~1° → 고도 88° 이상
    expect(st.horizon.altitude).toBeGreaterThan(88)
  })
  it('reports a geocentric distance within the perigee–apogee range', () => {
    const km = getGlobeSky(new Date('2026-12-08T00:00:00Z')).moonDistanceKm
    expect(km).toBeGreaterThan(356_000)
    expect(km).toBeLessThan(407_000)
  })
})

describe('moon orbit ring', () => {
  it('EQD ring rotated by -GAST matches the ECEF ring', () => {
    const d = new Date('2026-12-08T07:00:00Z')
    const a = moonOrbitEcef(d, 24)
    const b = moonOrbitEqd(d, 24)
    const g = gastRad(d)
    for (let i = 0; i < a.length; i++) {
      const [x, y, z] = b[i]
      const e = [Math.cos(g) * x + Math.sin(g) * y, -Math.sin(g) * x + Math.cos(g) * y, z]
      expect(Math.hypot(e[0] - a[i][0], e[1] - a[i][1], e[2] - a[i][2])).toBeLessThan(1e-6)
    }
  })

  it('is ~60 earth radii and passes through the current moon', () => {
    const d = new Date('2026-12-08T07:00:00Z')
    const pts = moonOrbitEcef(d, 48)
    for (const p of pts) {
      const r = Math.hypot(...p)
      expect(r).toBeGreaterThan(55)
      expect(r).toBeLessThan(65)
    }
    const sky = getGlobeSky(d)
    const mid = pts[24]
    const r = Math.hypot(...mid)
    const dir = { lat: Math.asin(mid[2] / r) * 180 / Math.PI, lon: Math.atan2(mid[1], mid[0]) * 180 / Math.PI }
    expect(angularDistance(dir, sky.sublunar)).toBeLessThan(0.5)
    expect(r * EARTH_RADIUS_KM).toBeCloseTo(sky.moonDistanceKm, -2)
  })
})

describe('moon tidal locking', () => {
  it('keeps the near side (lon 0) facing Earth through an orbit', () => {
    for (let d = 0; d < 28; d += 3.5) {
      const date = new Date(Date.UTC(2026, 11, 1) + d * 86400e3)
      const { X } = moonAxesEcef(date)
      const m = getGlobeSky(date).moon
      const n = Math.hypot(...m)
      const toward = -(X[0] * m[0] + X[1] * m[1] + X[2] * m[2]) / n
      expect(toward).toBeGreaterThan(0.97) // 칭동 ±8° 이내
    }
  })
})
