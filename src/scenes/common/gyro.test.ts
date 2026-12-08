import { describe, expect, it } from 'vitest'
import { orientationToYawPitch } from './gyro'

const deg = (r: number) => (r * 180) / Math.PI

describe('orientationToYawPitch', () => {
  it('upright phone, top to north → looking north at horizon', () => {
    const [y, p] = orientationToYawPitch(0, 90, 0)
    expect(deg(y)).toBeCloseTo(0, 5)
    expect(deg(p)).toBeCloseTo(0, 5)
  })
  it('alpha 90 (rotated counter-clockwise) → looking west', () => {
    const [y] = orientationToYawPitch(90, 90, 0)
    expect(deg(y)).toBeCloseTo(-90, 5)
  })
  it('tilted back 30° → pitch +30°', () => {
    const [, p] = orientationToYawPitch(0, 120, 0)
    expect(deg(p)).toBeCloseTo(30, 5)
  })
  it('flat on table, screen up → camera looks straight down', () => {
    const [, p] = orientationToYawPitch(0, 0, 0)
    expect(deg(p)).toBeCloseTo(-90, 5)
  })
})
