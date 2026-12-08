/**
 * UI ↔ 계산 코어 연결. 컴포넌트는 여기서 결과만 받는다.
 * - useClock: 실시간이면 1초마다 store.now 갱신
 * - useMoonNow: 매 틱 (가벼운 값)
 * - useAlmanacNow: 관측지 로컬 날짜·위치가 바뀔 때만 (무거운 값)
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { type Almanac, almanacKey, getAlmanac } from '../astro/almanac'
import { type MoonState, brightLimbAngle, getMoonState } from '../astro/moon'
import { useApp } from '../store/app'

export function useClock() {
  const tick = useApp((s) => s.tick)
  useEffect(() => {
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [tick])
}

/**
 * store.now를 최대 ms 간격으로만 내보낸다 — 타임 스크러버 재생(초당 60번 갱신) 중에도
 * 정보 패널의 무거운 계산(월식 탐색 등)이 프레임마다 돌지 않게.
 */
export function useThrottledNow(ms = 200): number {
  const now = useApp((s) => s.now)
  const [v, setV] = useState(now)
  const last = useRef(0)
  useEffect(() => {
    const wait = ms - (performance.now() - last.current)
    if (wait <= 0) {
      last.current = performance.now()
      setV(now)
      return
    }
    const id = window.setTimeout(() => {
      last.current = performance.now()
      setV(useApp.getState().now)
    }, wait)
    return () => window.clearTimeout(id)
  }, [now, ms])
  return v
}

export function useMoonNow(): MoonState & { limbAngle: number } {
  const now = useThrottledNow()
  const place = useApp((s) => s.place)
  return useMemo(() => {
    const s = getMoonState(new Date(now), place)
    return { ...s, limbAngle: brightLimbAngle(s.direction, s.sunDirection) }
  }, [now, place])
}

export function useAlmanacNow(): Almanac {
  const now = useThrottledNow(350)
  const place = useApp((s) => s.place)
  const key = almanacKey(new Date(now), place, place.tz)
  // 다음 월출/월몰·다가오는 위상은 '지금' 기준이라 분 단위로도 갱신
  const minute = Math.floor(now / 60000)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => getAlmanac(new Date(now), place, place.tz), [key, minute])
}
