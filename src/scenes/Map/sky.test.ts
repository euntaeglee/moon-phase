import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { SIL_KEYS, SKY_KEYS } from '../../styles/tokens'
import { dayFactor, silColor, skyColors } from './sky'

const hex = (c: THREE.Color) => '#' + c.getHexString()

describe('sky palette', () => {
  it('uses the night key in deep night and the day key at noon', () => {
    expect(skyColors(-40).map(hex)).toEqual([...SKY_KEYS.night])
    expect(skyColors(45).map(hex)).toEqual([...SKY_KEYS.day])
  })
  it('passes through the civil twilight key with a warm horizon', () => {
    const [, horizon] = skyColors(-3)
    expect(hex(horizon)).toBe(SKY_KEYS.civil[1])
  })
  it('day factor is 0 at night, 1 in daylight', () => {
    expect(dayFactor(-20)).toBe(0)
    expect(dayFactor(20)).toBe(1)
  })
  it('silhouette near color follows the same altitude keys', () => {
    expect(hex(silColor(-40))).toBe(SIL_KEYS.night)
    expect(hex(silColor(30))).toBe(SIL_KEYS.day)
    expect(hex(silColor(-3))).toBe(SIL_KEYS.civil)
  })
})
