import { describe, expect, it } from 'vitest'
import { REMEMBER_KEY, forgetRemembered, loadRemembered, saveRemembered } from './remember'

function mem() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m }
}

describe('remember', () => {
  it('round-trips with 4-decimal rounding', () => {
    const s = mem()
    saveRemembered({ lat: 37.566535, lon: 126.977969, name: '서울' }, s)
    expect(loadRemembered(s)).toEqual({ lat: 37.5665, lon: 126.978, name: '서울' })
    forgetRemembered(s)
    expect(loadRemembered(s)).toBeNull()
  })
  it('rejects garbage', () => {
    const s = mem()
    s.setItem(REMEMBER_KEY, '{"lat":200,"lon":0}')
    expect(loadRemembered(s)).toBeNull()
    s.setItem(REMEMBER_KEY, 'not json')
    expect(loadRemembered(s)).toBeNull()
    expect(loadRemembered(null)).toBeNull()
  })
})
