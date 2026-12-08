/**
 * 모바일 자이로 둘러보기 (PLAN §7 M7) — 휴대폰을 들어 하늘에 대면 그 방향이 보인다.
 * DeviceOrientation(W3C: 지구 좌표 x=동, y=북, z=위, R = Rz(α)·Rx(β)·Ry(γ)) → 후면 카메라(-z) 방향의 yaw/pitch.
 * iOS는 권한 요청 + webkitCompassHeading, 안드로이드는 deviceorientationabsolute.
 */
const D = Math.PI / 180

/** 기기 방향 → [yaw(북=0, 시계방향), pitch(위+)] 라디안 */
export function orientationToYawPitch(alpha: number, beta: number, gamma: number): [number, number] {
  const ca = Math.cos(alpha * D), sa = Math.sin(alpha * D)
  const cb = Math.cos(beta * D), sb = Math.sin(beta * D)
  const cg = Math.cos(gamma * D), sg = Math.sin(gamma * D)
  const e = -ca * sg - sa * sb * cg
  const n = -sa * sg + ca * sb * cg
  const u = -cb * cg
  return [Math.atan2(e, n), Math.asin(Math.max(-1, Math.min(1, u)))]
}

export interface Gyro {
  on: boolean
  /** 첫 값이 들어왔는지 */
  has: boolean
  yaw: number
  pitch: number
}

export const gyro: Gyro = { on: false, has: false, yaw: 0, pitch: 0 }
const subs = new Set<(on: boolean) => void>()
export function onGyro(cb: (on: boolean) => void) {
  subs.add(cb)
  return () => void subs.delete(cb)
}
const emit = () => subs.forEach((cb) => cb(gyro.on))

type OrientEvent = DeviceOrientationEvent & { webkitCompassHeading?: number }

function handle(e: OrientEvent) {
  if (e.beta == null || e.gamma == null) return
  // iOS: 나침반 방위로 알파를 절대값으로 바꿈. 안드로이드 absolute 이벤트는 그대로
  const alpha = e.webkitCompassHeading != null ? 360 - e.webkitCompassHeading : e.alpha
  if (alpha == null) return
  ;[gyro.yaw, gyro.pitch] = orientationToYawPitch(alpha, e.beta, e.gamma)
  gyro.has = true
}

let evName: 'deviceorientationabsolute' | 'deviceorientation' = 'deviceorientation'

export function gyroSupported() {
  return typeof window !== 'undefined' && 'DeviceOrientationEvent' in window && matchMedia('(pointer: coarse)').matches
}

/** 켜기 — iOS는 사용자 제스처 안에서 불러야 권한 창이 뜬다 */
export async function startGyro(): Promise<boolean> {
  const DOE = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<'granted' | 'denied'> }
  try {
    if (typeof DOE.requestPermission === 'function' && (await DOE.requestPermission()) !== 'granted') return false
  } catch {
    return false
  }
  evName = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation'
  window.addEventListener(evName, handle as EventListener)
  gyro.on = true
  gyro.has = false
  emit()
  return true
}

export function stopGyro() {
  if (!gyro.on) return
  window.removeEventListener(evName, handle as EventListener)
  gyro.on = false
  gyro.has = false
  emit()
}
