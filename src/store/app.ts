/**
 * 전역 상태 — 위치·시간·언어·씬 단계·패널.
 * 위치는 메모리(추후 동의 시 localStorage)에만 둔다. 서버로 보내지 않는다.
 */
import { create } from 'zustand'
import { timezoneOf } from '../astro/time'
import { forgetRemembered, loadRemembered, saveRemembered } from './remember'

export type Lang = 'ko' | 'en'
export type Stage = 'intro' | 'globe' | 'map' | 'descent' | 'ground' | 'lunar'
/** 보는 자리 (상단 전환) — 지구본 · 지표면 · 달 */
export type Spot = 'globe' | 'ground' | 'moon'

/** 지금 단계가 어느 '보는 자리'에 속하나 */
export function spotOf(stage: Stage): Spot | null {
  if (stage === 'globe') return 'globe'
  if (stage === 'lunar') return 'moon'
  if (stage === 'map' || stage === 'descent' || stage === 'ground') return 'ground'
  return null
}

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
  /** 지구본 보는 시점 — sat: 내 위치 상공 정지위성(지구 고정) / space: 별에 고정된 우주(지구 자전, 달이 궤도선을 따라, 기본) */
  globeView: 'sat' | 'space'
  /** 첫 방문 안내(Coach) 다시 보기 요청 (값이 바뀔 때마다 한 번) */
  coachId: number
  replayCoach: () => void
  setGlobeView: (v: 'sat' | 'space') => void
  /** 지구본에서 달로 날아가기 요청 (값이 바뀔 때마다 한 번) */
  moonTrip: number
  /** 지구본에서 지표면으로 내려가기 요청 (값이 바뀔 때마다 한 번) */
  groundTrip: number
  /** '지금' 버튼 — 지구본이 선택한 위치의 처음 구도로 돌아옴 (값이 바뀔 때마다 한 번) */
  homeId: number
  goHome: () => void
  /** '지금으로' 되감기 요청 — 떠 있는 타임라인이 시간을 빠르게 감아 실시간으로 (값이 바뀔 때마다 한 번) */
  nowId: number
  rewindNow: () => void
  /** 지도·지표면 씬이 미리 다 준비된 위치 (지구본이 내려가기 전 기다림) */
  mapReadyAt: { lat: number; lon: number } | null
  setMapReady: (at: { lat: number; lon: number }) => void
  /** 여러 단계를 이어 날아가는 중의 목적지 (예: 지표면 → 상승 → 지구본 → 달). 도착하면 null */
  dest: Spot | null

  setPlace: (lat: number, lon: number, name?: string | null) => void
  /** 역지오코딩 결과 — 그 사이 위치가 바뀌었으면 무시 */
  setPlaceName: (lat: number, lon: number, name: string) => void
  setFixedTime: (t: number | null) => void
  tick: () => void
  setLang: (l: Lang) => void
  setStage: (s: Stage) => void
  /** 달 걷기로: 지구본이 떠 있으면 카메라가 달까지 날아간 뒤, 아니면 바로 */
  goMoon: () => void
  /** 보는 자리로 카메라가 날아감 — 사이 단계를 연출로 이어 감 */
  go: (to: Spot) => void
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
  groundTrip: 0,
  dest: null,
  homeId: 0,
  goHome: () => set({ homeId: get().homeId + 1 }),
  nowId: 0,
  rewindNow: () => {
    if (get().fixedTime !== null) set({ nowId: get().nowId + 1 })
  },
  mapReadyAt: null,
  setMapReady: (at) => set({ mapReadyAt: at }),
  goMoon: () => get().go('moon'),
  go: (to) => {
    const { stage, dest } = get()
    if (stage === 'intro' || dest) return
    const at = spotOf(stage)
    if (at === to && stage !== 'map') return
    set({ dest: to })
    // 지표면으로 갈 땐 늘 '지금' 하늘로 — 돌려 둔 시간은 출발하면서 감겨 돌아옴
    if (to === 'ground') get().rewindNow()
    // 안전장치: 연출이 어디서 끊겨도 버튼이 영영 잠기지 않게
    setTimeout(() => {
      if (get().dest === to) set({ dest: null })
    }, 16000)
    if (stage === 'globe') set(to === 'moon' ? { moonTrip: get().moonTrip + 1 } : { groundTrip: get().groundTrip + 1 })
    // 달 → 지구본(물러나는 비행) → 이어서 목적지로
    else if (stage === 'lunar') set({ stage: 'globe' })
    // 지표면 → 같은 길로 상승(하강 되감기) → 지도 → 축소해 지구본으로 → (달이면) 달로
    else if (stage === 'ground') set({ stage: 'descent' })
    // 지도 → 지표면이면 하강, 위로 가는 길은 지도 씬이 dest를 보고 축소
    else if (stage === 'map' && to === 'ground') set({ stage: 'descent' })
  },
  togglePanel: (open) => set((s) => ({ panelOpen: open ?? !s.panelOpen })),
  science: null,
  setScience: (science) => set({ science }),
  globeView: 'space',
  coachId: 0,
  replayCoach: () => set((s) => ({ coachId: s.coachId + 1, panelOpen: typeof window !== 'undefined' && window.innerWidth > 860 ? s.panelOpen : false })),
  setGlobeView: (globeView) => set({ globeView }),
  remember: loadRemembered() !== null,
  setRemember: (remember) => {
    if (remember) saveRemembered(get().place)
    else forgetRemembered()
    set({ remember })
  },
}))

// 목적지에 도착하면 여정 끝
useApp.subscribe((s, prev) => {
  if (!s.dest || s.stage === prev.stage) return
  if ((s.dest === 'ground' && s.stage === 'ground') || (s.dest === 'moon' && s.stage === 'lunar') || (s.dest === 'globe' && s.stage === 'globe')) useApp.setState({ dest: null })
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
