/**
 * 전역 상태 — 위치·시간·언어·씬 단계·패널.
 * 위치는 메모리(추후 동의 시 localStorage)에만 둔다. 서버로 보내지 않는다.
 */
import { create } from 'zustand'
import { timezoneOf } from '../astro/time'

export type Lang = 'ko' | 'en'
export type Stage = 'intro' | 'globe' | 'map' | 'descent' | 'ground'

export interface Place {
  lat: number
  lon: number
  /** 표시 이름 — null이면 i18n 기본값/좌표 표시 */
  name: string | null
  /** IANA 시간대 (위경도에서 자동) */
  tz: string
}

export interface AppState {
  place: Place
  /** 실시간이면 null, 타임 스크러버로 고정한 시각이면 epoch ms */
  fixedTime: number | null
  /** 화면에 쓰는 현재 시각(1초 틱) */
  now: number
  lang: Lang
  stage: Stage
  panelOpen: boolean

  setPlace: (lat: number, lon: number, name?: string | null) => void
  setFixedTime: (t: number | null) => void
  tick: () => void
  setLang: (l: Lang) => void
  setStage: (s: Stage) => void
  togglePanel: (open?: boolean) => void
}

export const SEOUL: Place = { lat: 37.5665, lon: 126.978, name: null, tz: 'Asia/Seoul' }

export function detectLang(languages: readonly string[] = typeof navigator !== 'undefined' ? navigator.languages : []): Lang {
  for (const l of languages) {
    if (l.toLowerCase().startsWith('ko')) return 'ko'
    if (l.toLowerCase().startsWith('en')) return 'en'
  }
  return 'ko'
}

export const useApp = create<AppState>((set, get) => ({
  place: SEOUL,
  fixedTime: null,
  now: Date.now(),
  lang: detectLang(),
  stage: 'ground',
  panelOpen: typeof window === 'undefined' || window.innerWidth > 860,

  setPlace: (lat, lon, name = null) => set({ place: { lat, lon, name, tz: timezoneOf(lat, lon) } }),
  setFixedTime: (t) => set({ fixedTime: t, now: t ?? Date.now() }),
  tick: () => {
    if (get().fixedTime === null) set({ now: Date.now() })
  },
  setLang: (lang) => set({ lang }),
  setStage: (stage) => set({ stage }),
  togglePanel: (open) => set((s) => ({ panelOpen: open ?? !s.panelOpen })),
}))
