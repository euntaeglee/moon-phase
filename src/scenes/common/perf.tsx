/**
 * 적응형 해상도 (PLAN §6) — 프레임이 떨어지면 DPR을 낮추고, 여유가 생기면 다시 올린다.
 * drei PerformanceMonitor 기반. 상한 = min(기기 DPR, 2), 하한 = 0.75.
 */
import { PerformanceMonitor } from '@react-three/drei'
import { useState } from 'react'

const MIN_DPR = 0.75
const STEP = 0.25

export function maxDpr() {
  return typeof window === 'undefined' ? 1 : Math.min(2, window.devicePixelRatio || 1)
}

/** enabled=false 동안은 측정하지 않음(로딩 중 프레임 저하로 해상도를 흔들지 않게) */
export function useAdaptiveDpr(enabled = true) {
  const [dpr, setDpr] = useState(maxDpr)
  const monitor = enabled && (
    <PerformanceMonitor
      bounds={(refresh) => (refresh > 90 ? [50, 80] : [42, 56])}
      flipflops={4}
      onDecline={() => setDpr((d) => Math.max(MIN_DPR, d - STEP))}
      onIncline={() => setDpr((d) => Math.min(maxDpr(), d + STEP))}
      onFallback={() => setDpr(1)}
    />
  )
  return [dpr, monitor] as const
}
