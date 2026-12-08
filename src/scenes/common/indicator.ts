/**
 * 화면 밖 대상 표시 (PLAN §2.7) — 카메라 공간 방향을 받아 화면 안 마커 / 가장자리 화살표 위치를 정한다.
 * 화면 좌표는 px, 원점 = 왼쪽 위. 순수 함수 (테스트 가능).
 */
export interface Indicator {
  onScreen: boolean
  /** 마커(화면 안) 또는 화살표(가장자리) 위치 px */
  x: number
  y: number
  /** 화살표가 가리키는 방향 (rad, 화면 기준: 0 = 오른쪽, π/2 = 아래) */
  angle: number
}

export interface Inset {
  top: number
  right: number
  bottom: number
  left: number
}

/**
 * @param v 카메라 공간 방향 (x=오른쪽, y=위, z=뒤 — three 규약: 앞은 -z)
 * @param tanHalfV 세로 반시야각 tan, aspect = 가로/세로
 */
export function screenIndicator(v: [number, number, number], tanHalfV: number, aspect: number, w: number, h: number, inset: Inset): Indicator {
  const [x, y, z] = v
  const front = z < 0
  if (front) {
    const nx = x / (-z * tanHalfV * aspect)
    const ny = y / (-z * tanHalfV)
    const sx = ((nx + 1) / 2) * w
    const sy = ((1 - ny) / 2) * h
    if (sx >= inset.left && sx <= w - inset.right && sy >= inset.top && sy <= h - inset.bottom) {
      return { onScreen: true, x: sx, y: sy, angle: Math.atan2(-ny, nx) }
    }
  }
  // 화면 평면에서의 방향: 앞이면 투영 방향, 뒤면 (x, y) 방향. 정확히 뒤쪽이면 오른쪽으로
  let dx = x
  let dy = -y
  if (!front && Math.hypot(dx, dy) < 1e-6) dx = 1
  const cx = (inset.left + (w - inset.right)) / 2
  const cy = (inset.top + (h - inset.bottom)) / 2
  const hw = (w - inset.right - inset.left) / 2
  const hh = (h - inset.bottom - inset.top) / 2
  if (!front) {
    // 뒤쪽은 좌/우 가장자리 중 가까운 쪽에 붙인다 (위아래로 튀지 않게)
    const lim = (0.8 * hh) / hw
    dy = Math.max(-lim, Math.min(lim, dy / (Math.abs(x) + Math.abs(y) || 1)))
    dx = Math.sign(dx) || 1
  }
  const k = Math.min(dx !== 0 ? hw / Math.abs(dx) : Infinity, dy !== 0 ? hh / Math.abs(dy) : Infinity)
  return { onScreen: false, x: cx + dx * k, y: cy + dy * k, angle: Math.atan2(dy, dx) }
}
