/**
 * 다리 — 지도 타일의 '다리' 도로(brunnel=bridge)를 물·길 위로 띄운 상판 + 교각으로.
 * 구조 종류(아치·사장교)는 데이터에 없어서 공통 모양: 양 끝은 둑 높이에서 오르고, 가운데는 일정 높이.
 * 타일 경계에서 잘린 끝(open)은 다리가 이어지는 것이므로 오르막 없이 최고 높이 → 옆 타일 조각과 이어짐.
 */
type Pt = [number, number]

export interface BridgeOut {
  /** 상판 조각 [ax, ay, az, bx, by, bz, 반폭] */
  seg: number[]
  /** 교각 [x, z, 상판 높이, 반폭, 진행 방향 ux, uz] */
  piers: number[]
}

/** 다리 길이·잘림 → 상판 높이(m) — 강을 건너는 긴 다리는 높게, 고가·육교는 낮게 */
export function deckHeight(len: number, open: boolean): number {
  return open || len >= 220 ? 13 : len >= 60 ? 8 : 5.5
}

const ease = (t: number) => (t >= 1 ? 1 : t <= 0 ? 0.12 : 0.12 + 0.88 * t * t * (3 - 2 * t))

export function bridgeDeck(line: Pt[], open: [boolean, boolean], halfW: number, out: BridgeOut, inside: (x: number, z: number) => boolean): void {
  const cum = [0]
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]))
  const L = cum[cum.length - 1]
  if (L < 12) return
  const long = open[0] || open[1] || L >= 220
  const H = deckHeight(L, open[0] || open[1])
  const ramp = Math.min(L * 0.35, long ? 60 : 35)
  const hAt = (s: number) => H * (open[0] ? 1 : ease(s / ramp)) * (open[1] ? 1 : ease((L - s) / ramp))
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, az] = line[i]
    const [bx, bz] = line[i + 1]
    const len = cum[i + 1] - cum[i]
    if (len < 1e-6) continue
    const n = Math.max(1, Math.ceil(len / 8))
    for (let k = 0; k < n; k++) {
      const t0 = k / n, t1 = (k + 1) / n
      const x0 = ax + (bx - ax) * t0, z0 = az + (bz - az) * t0
      const x1 = ax + (bx - ax) * t1, z1 = az + (bz - az) * t1
      if (!inside((x0 + x1) / 2, (z0 + z1) / 2)) continue
      out.seg.push(x0, hAt(cum[i] + len * t0), z0, x1, hAt(cum[i] + len * t1), z1, halfW)
    }
  }
  // 교각: 일정 간격, 상판이 충분히 높은 곳만
  const step = long ? 55 : 28
  for (let s = step / 2; s < L; s += step) {
    const h = hAt(s)
    if (h < 4) continue
    let i = 0
    while (i + 2 < cum.length && cum[i + 1] < s) i++
    const len = cum[i + 1] - cum[i]
    if (len < 1e-6) continue
    const t = (s - cum[i]) / len
    const x = line[i][0] + (line[i + 1][0] - line[i][0]) * t
    const z = line[i][1] + (line[i + 1][1] - line[i][1]) * t
    if (inside(x, z)) out.piers.push(x, z, h, halfW, (line[i + 1][0] - line[i][0]) / len, (line[i + 1][1] - line[i][1]) / len)
  }
}
