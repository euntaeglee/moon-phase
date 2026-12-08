import { describe, expect, it } from 'vitest'
import { fromLocal, lonLatToTileFrac, tileFracToLonLat, tileSizeMeters, tilesAround, toLocal } from './tileMath'

const SEOUL = { lat: 37.5665, lon: 126.978 }

describe('tile math', () => {
  it('finds the z14 tile containing Seoul City Hall', () => {
    const [x, y] = lonLatToTileFrac(SEOUL.lon, SEOUL.lat, 14)
    expect(Math.floor(x)).toBe(13970)
    expect(Math.floor(y)).toBe(6344)
  })
  it('round-trips tile fractions and lon/lat', () => {
    const [x, y] = lonLatToTileFrac(-0.1276, 51.5072, 12)
    const [lon, lat] = tileFracToLonLat(x, y, 12)
    expect(lon).toBeCloseTo(-0.1276, 9)
    expect(lat).toBeCloseTo(51.5072, 9)
  })
  it('maps local meters with x=east, z=south', () => {
    const [x, z] = toLocal(SEOUL.lon + 0.01, SEOUL.lat + 0.01, SEOUL)
    expect(x).toBeGreaterThan(870) // 0.01° 경도 ≈ 883m @37.6°
    expect(x).toBeLessThan(900)
    expect(z).toBeCloseTo(-1113, 0) // 북쪽 = -z
    const back = fromLocal(x, z, SEOUL)
    expect(back.lat).toBeCloseTo(SEOUL.lat + 0.01, 9)
    expect(back.lon).toBeCloseTo(SEOUL.lon + 0.01, 9)
  })
  it('lists tiles around a point, nearest first', () => {
    const size = tileSizeMeters(14, SEOUL.lat)
    expect(size).toBeGreaterThan(1900)
    expect(size).toBeLessThan(2000)
    const tiles = tilesAround(SEOUL, 14, 2500)
    expect(tiles[0]).toEqual({ z: 14, x: 13970, y: 6344 })
    expect(tiles.length).toBeGreaterThanOrEqual(9)
    expect(tiles.length).toBeLessThanOrEqual(16)
  })
})
