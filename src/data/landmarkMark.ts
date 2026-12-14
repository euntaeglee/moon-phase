/**
 * 랜드마크 건물 고르기 — 지도 타일의 명소 점(남산서울타워·빅벤 등)이나 이름난 구조물 목록(landmarks.ts) 근처에서
 * 실측 높이가 있는 건물 조각 중 '탑 본체'만 골라 표시한다. 너무 높은 건물(200 m+)은 이름이 없어도 표시.
 *
 * 탑 본체 = 앵커 반경 안 실측 조각 중 가장 높은 것 대비 일정 비율 이상 (주변 낮은 부속 건물·의사당 본관은 빠짐).
 * 구조물(200 m+)은 다리·기단 조각까지 들어오게 비율을 낮춤 (에펠탑 다리 57 m / 330 m).
 * 오탐 막기: 가장 높은 조각이 탑처럼 가늘고(높이 ≥ 바닥 폭 × 3) 명소 점이 그 위(바닥 반지름 + 15 m 안)에 있어야 함
 *   → 큰 건물 안의 놀이 시설·호텔 옆 명소 같은 점은 앵커가 되지 않음.
 */
export interface LmItem {
  cx: number
  cz: number
  /** 꼭대기 높이(m) */
  h: number
  /** 높이가 실측(OSM 태그)인지 */
  known: boolean
  /** 바닥 면적(m²) */
  area: number
}

export interface LmAnchor {
  x: number
  z: number
}

export interface LmGroup {
  /** 앵커 번호 (높이만으로 고른 무리는 -1) */
  anchor: number
  /** 가장 높은 조각의 꼭대기(m)·중심 */
  top: number
  x: number
  z: number
}

export const LM_RADIUS = 70
export const LM_TALL = 200
const LM_MIN = 25
const LM_SLENDER = 3

export function markLandmarks(items: LmItem[], anchors: LmAnchor[]): { mark: Uint8Array; groups: LmGroup[] } {
  const mark = new Uint8Array(items.length)
  const groups: LmGroup[] = []
  anchors.forEach((a, ai) => {
    let max = 0
    let best = -1
    const near: number[] = []
    items.forEach((it, i) => {
      if (!it.known || Math.hypot(it.cx - a.x, it.cz - a.z) > LM_RADIUS) return
      near.push(i)
      if (it.h > max) (max = it.h), (best = i)
    })
    if (best < 0 || max < LM_MIN) return
    const top = items[best]
    const w = Math.sqrt(Math.max(top.area, 1))
    if (max < w * LM_SLENDER) return
    if (Math.hypot(top.cx - a.x, top.cz - a.z) > Math.max(25, Math.sqrt(top.area / Math.PI) + 15)) return
    const thr = Math.max(LM_MIN, max * (max >= LM_TALL ? 0.15 : 0.3))
    for (const i of near) if (items[i].h >= thr) mark[i] = 1
    // 같은 탑을 가리키는 앵커가 여럿이면(빅벤 · 빅 벤) 무리 하나로
    const dup = groups.find((g) => Math.hypot(g.x - items[best].cx, g.z - items[best].cz) < 1)
    if (dup) {
      if (dup.anchor < 0) dup.anchor = ai
      return
    }
    groups.push({ anchor: ai, top: max, x: items[best].cx, z: items[best].cz })
  })
  // 이름 없이도 아주 높은 건물 (서울 파크원·IFC 등)
  items.forEach((it, i) => {
    if (!it.known || it.h < LM_TALL || mark[i]) return
    mark[i] = 1
    const g = groups.find((g) => Math.hypot(g.x - it.cx, g.z - it.cz) < LM_RADIUS)
    if (!g) groups.push({ anchor: -1, top: it.h, x: it.cx, z: it.cz })
    else if (it.h > g.top) Object.assign(g, { top: it.h, x: it.cx, z: it.cz })
  })
  return { mark, groups }
}
