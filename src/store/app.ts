/**
 * 전역 상태 — 위치·시간·언어·씬 단계·패널.
 * 위치는 메모리(추후 동의 시 localStorage)에만 둔다. 서버로 보내지 않는다.
 */
import { create } from 'zustand'
import { timezoneOf } from '../astro/time'
import { forgetRemembered, loadRemembered, saveRemembered } from './remember'

export type Lang = 'ko' | 'en'
export type Stage = 'intro' | 'globe' | 'map' | 'descent' | 'ground' | 'lunar'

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
  /** 열려 있는 '달의 과학' 챕터 키 (닫힘 = null) */
  science: string | null
  /** 사용자가 '이 기기에 위치 기억하기'를 켰는지 */
  remember: boolean
  /** 지구본에서 달로 날아가기 요청 (값이 바뀔 때마다 한 번) */
  moonTrip: number

  setPlace: (lat: number, lon: number, name?: string | null) => void
  /** 역지오코딩 결과 — 그 사이 위치가 바뀌었으면 무시 */
  setPlaceName: (lat: number, lon: number, name: string) => void
  setFixedTime: (t: number | null) => void
  tick: () => void
  setLang: (l: Lang) => void
  setStage: (s: Stage) => void
  /** 달 걷기로: 지구본이 떠 있으면 카메라가 달까지 날아간 뒤, 아니면 바로 */
  goMoon: () => void
  togglePanel: (open?: boolean) => void
  setScience: (key: string | null) => void
  setRemember: (on: boolean) => void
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
  stage: 'intro',
  panelOpen: typeof window === 'undefined' || window.innerWidth > 860,

  setPlace: (lat, lon, name = null) => set({ place: { lat, lon, name, tz: timezoneOf(lat, lon) } }),
  setPlaceName: (lat, lon, name) => {
    const p = get().place
    if (p.lat === lat && p.lon === lon) set({ place: { ...p, name } })
  },
  setFixedTime: (t) => set({ fixedTime: t, now: t ?? Date.now() }),
  tick: () => {
    if (get().fixedTime === null) set({ now: Date.now() })
  },
  setLang: (lang) => set({ lang }),
  setStage: (stage) => set({ stage }),
  moonTrip: 0,
  goMoon: () => (get().stage === 'globe' ? set({ moonTrip: get().moonTrip + 1 }) : set({ stage: 'lunar' })),
  togglePanel: (open) => set((s) => ({ panelOpen: open ?? !s.panelOpen })),
  science: null,
  setScience: (science) => set({ science }),
  remember: loadRemembered() !== null,
  setRemember: (remember) => {
    if (remember) saveRemembered(get().place)
    else forgetRemembered()
    set({ remember })
  },
}))

// 기억하기가 켜져 있으면 위치가 바뀔 때마다 이 기기에만 저장
useApp.subscribe((s, prev) => {
  if (s.remember && s.place !== prev.place) saveRemembered(s.place)
})

// 기억하기가 켜져 있으면 위치가 바뀔 때마다 이 기기에만 저장
useApp.subscribe((s, prev) => {
  if (s.remember && s.place !== prev.place) saveRemembered(s.place)
})

/** 표시 이름: 이름이 있으면 이름, 없으면 기본 위치(서울)일 때만 기본 이름, 그 외엔 null (UI가 '선택한 위치'로) */
export function placeDisplayName(p: Place, defaultName: string): string | null {
  if (p.name) return p.name
  if (p.lat === SEOUL.lat && p.lon === SEOUL.lon) return defaultName
  return null
}

export function fmtLatLon(lat: number, lon: number): string {
  return `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`
}
