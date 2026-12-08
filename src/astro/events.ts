/**
 * 궤도·이벤트 계산 — 근지점/원지점, 슈퍼문 판정, 다음 월식과 관측지 가시성, 방위 이름.
 */
import * as A from 'astronomy-engine'
import { type Location, observerOf } from './moon'

/* ───────── 근지점·원지점 ───────── */

export interface ApsisEvent {
  kind: 'perigee' | 'apogee'
  date: Date
  distanceKm: number
}

const toApsis = (a: A.Apsis): ApsisEvent => ({
  kind: a.kind === A.ApsisKind.Pericenter ? 'perigee' : 'apogee',
  date: a.time.date,
  distanceKm: a.dist_km,
})

/** date를 둘러싼 직전·직후 근지점과 원지점 (거리 게이지의 양 끝값) */
export function orbitContext(date: Date): { perigee: ApsisEvent; apogee: ApsisEvent; next: ApsisEvent } {
  // 근점월 27.55일 → 30일 전부터 훑으면 직전 두 apsis 이상을 반드시 지난다
  let a = A.SearchLunarApsis(new Date(date.getTime() - 30 * 86400e3))
  const seen: ApsisEvent[] = []
  while (a.time.date.getTime() <= date.getTime()) {
    seen.push(toApsis(a))
    a = A.NextLunarApsis(a)
  }
  const next = toApsis(a)
  const prev = seen[seen.length - 1]
  // 게이지는 '이번 반주기'의 양 끝: 직전 apsis + 직후 apsis
  const pair = [prev, next]
  return {
    perigee: pair.find((p) => p.kind === 'perigee')!,
    apogee: pair.find((p) => p.kind === 'apogee')!,
    next,
  }
}

/* ───────── 슈퍼문 ───────── */

/**
 * 슈퍼문: 망 순간의 지심 거리가 360,000 km 미만 (timeanddate.com 기준).
 * 마이크로문: 405,000 km 초과.
 */
export const SUPERMOON_KM = 360_000
export const MICROMOON_KM = 405_000

export type FullMoonSize = 'supermoon' | 'micromoon' | 'normal'

export function moonDistanceKm(date: Date): number {
  return A.Libration(date).dist_km
}

export function classifyFullMoon(fullMoon: Date): FullMoonSize {
  const d = moonDistanceKm(fullMoon)
  if (d < SUPERMOON_KM) return 'supermoon'
  if (d > MICROMOON_KM) return 'micromoon'
  return 'normal'
}

export interface FullMoonInfo {
  date: Date
  distanceKm: number
  size: FullMoonSize
}

/**
 * 패널에 보여줄 보름달: 직전 망이 1.5일 이내면 '지금 이 보름달', 아니면 다음 망.
 * → "이번 보름은 슈퍼문" / "다음 보름 12/24 · 슈퍼문"
 */
export function currentOrNextFullMoon(date: Date): FullMoonInfo & { isCurrent: boolean } {
  const prev = A.SearchMoonPhase(180, new Date(date.getTime() - 1.5 * 86400e3), 1.5)
  const isCurrent = !!prev && prev.date.getTime() <= date.getTime()
  const pick = isCurrent ? prev!.date : A.SearchMoonPhase(180, date, 40)!.date
  const distanceKm = moonDistanceKm(pick)
  return { date: pick, distanceKm, size: classifyFullMoon(pick), isCurrent }
}

/* ───────── 월식 ───────── */

export type EclipseKind = 'penumbral' | 'partial' | 'total'
/** full: 식 전 과정이 지평선 위 / partial: 일부만 / none: 전혀 안 보임 */
export type EclipseVisibility = 'full' | 'partial' | 'none'

export interface LunarEclipseEvent {
  kind: EclipseKind
  peak: Date
  /** 관측 의미가 있는 구간: 부분식이 있으면 부분식 시작~끝, 반영식이면 반영식 구간 */
  start: Date
  end: Date
  /** 개기식 구간 (개기월식일 때만) */
  totalStart: Date | null
  totalEnd: Date | null
  /** 최대식 때 관측지에서 달의 고도(°) */
  peakAltitude: number
  visibility: EclipseVisibility
}

/** 달 윗가장자리가 지평선 위인가 (반지름 0.26° + 굴절 포함) */
function moonUp(date: Date, obs: A.Observer): boolean {
  const eq = A.Equator(A.Body.Moon, date, obs, true, true)
  return A.Horizon(date, obs, eq.ra, eq.dec, 'normal').altitude > -0.26
}

export function eclipseVisibility(start: Date, end: Date, loc: Location): EclipseVisibility {
  const obs = observerOf(loc)
  const steps = Math.max(8, Math.ceil((end.getTime() - start.getTime()) / 300e3)) // 5분 간격
  let up = 0
  for (let i = 0; i <= steps; i++) {
    if (moonUp(new Date(start.getTime() + ((end.getTime() - start.getTime()) * i) / steps), obs)) up++
  }
  if (up === 0) return 'none'
  return up === steps + 1 ? 'full' : 'partial'
}

export function nextLunarEclipse(date: Date, loc: Location): LunarEclipseEvent {
  const e = A.SearchLunarEclipse(date)
  const peak = e.peak.date
  const min = (m: number) => m * 60e3
  const sd = e.sd_partial > 0 ? e.sd_partial : e.sd_penum
  const start = new Date(peak.getTime() - min(sd))
  const end = new Date(peak.getTime() + min(sd))
  const obs = observerOf(loc)
  const eq = A.Equator(A.Body.Moon, peak, obs, true, true)
  return {
    kind: e.kind as EclipseKind,
    peak,
    start,
    end,
    totalStart: e.sd_total > 0 ? new Date(peak.getTime() - min(e.sd_total)) : null,
    totalEnd: e.sd_total > 0 ? new Date(peak.getTime() + min(e.sd_total)) : null,
    peakAltitude: A.Horizon(peak, obs, eq.ra, eq.dec, 'normal').altitude,
    visibility: eclipseVisibility(start, end, loc),
  }
}

/* ───────── 방위 이름 ───────── */

/** 방위각 → 16방위 인덱스 (0=N, 1=NNE, … 15=NNW). 이름은 i18n 사전에서 */
export function compassIndex(azimuth: number): number {
  return Math.round((((azimuth % 360) + 360) % 360) / 22.5) % 16
}
