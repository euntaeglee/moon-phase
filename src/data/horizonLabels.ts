/**
 * 지평선 이름표 — 지금 선 자리에서 실제로 보이는 산 봉우리·이름난 높은 건물만 골라 방위·앙각을 매긴다.
 * 보임 판정: 꼭대기 앙각(지구 곡률·굴절 반영)이 그보다 가까운 능선(지평선 프로파일)보다 높아야 함.
 * 서로 겹치지 않게 방위 간격을 두고, 명소 > 높이 솟은 봉우리 순으로 고른다.
 */
import { AZ_STEPS, BANDS, type HorizonProfile } from './terrain'

const R_EFF = 6371000 / (1 - 0.13)

export interface HorizonCand {
  x: number
  z: number
  name: string
  nameEn: string | null
  kind: 'peak' | 'landmark'
  /** 꼭대기 해발고도(m) */
  top: number
  rank: number
}

export interface HorizonLabel {
  key: string
  name: string
  nameEn: string | null
  kind: 'peak' | 'landmark'
  /** 방위(°, 북=0 시계방향) */
  az: number
  /** 꼭대기 앙각(rad) */
  alt: number
  dist: number
  top: number
}

/** 꼭대기 앙각(rad) — 눈 해발 eyeH, 거리 d, 곡률 하강 d²/2R */
export function topAngle(top: number, eyeH: number, d: number): number {
  return Math.atan2(top - eyeH - (d * d) / (2 * R_EFF), d)
}

/** 방위 az(°)·거리 d 앞쪽을 가리는 능선 앙각 — 거리 d보다 가까운 층들의 최대값 */
export function ridgeAngle(profile: HorizonProfile | null, az: number, d: number): number {
  if (!profile) return -Infinity
  const i = Math.round((((az % 360) + 360) % 360) / (360 / AZ_STEPS)) % AZ_STEPS
  let m = -Infinity
  profile.layers.forEach((layer, k) => {
    // 층 k = BANDS[k]~BANDS[k+1]. 층 전체가 대상보다 앞에 있을 때만 (대상 자신의 산자락이 자기를 가리지 않게)
    if (BANDS[k + 1] <= d * 0.95) m = Math.max(m, layer[i])
  })
  return m
}

export function pickHorizonLabels(
  cands: HorizonCand[],
  eye: { x: number; z: number; h: number },
  profile: HorizonProfile | null,
  opt: { max?: number; minSepDeg?: number; minDist?: number; maxDist?: number } = {},
): HorizonLabel[] {
  const { max = 10, minSepDeg = 6, minDist = 400, maxDist = 60000 } = opt
  const seen = new Set<string>()
  const vis: (HorizonLabel & { score: number })[] = []
  for (const c of cands) {
    const dx = c.x - eye.x
    const dz = c.z - eye.z
    const d = Math.hypot(dx, dz)
    if (d < minDist || d > maxDist) continue
    const key = `${c.name}|${Math.round(c.x / 300)}|${Math.round(c.z / 300)}`
    if (seen.has(key)) continue
    seen.add(key)
    const az = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360
    const alt = topAngle(c.top, eye.h, d)
    // 0.6° 여유 (지형 타일 해상도·봉우리 좌표 오차)
    if (alt < ridgeAngle(profile, az, d) - 0.01) continue
    if (alt < -0.01) continue
    const score = (c.kind === 'landmark' ? 2 : 0) + alt * 40 - c.rank * 0.05
    vis.push({ key, name: c.name, nameEn: c.nameEn, kind: c.kind, az, alt, dist: d, top: c.top, score })
  }
  vis.sort((a, b) => b.score - a.score)
  const out: HorizonLabel[] = []
  for (const v of vis) {
    if (out.length >= max) break
    if (out.some((o) => Math.abs(((v.az - o.az + 540) % 360) - 180) < minSepDeg)) continue
    const { score: _s, ...l } = v
    void _s
    out.push(l)
  }
  return out
}
