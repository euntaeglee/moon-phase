/**
 * 단계: intro → globe → map → descent → ground(1인칭 하늘, 지도와 같은 3D 세계 · WebGL 없으면 2D 히어로)
 * 지구본·지도 캔버스는 한 번 띄우면 숨겨 두고 유지(렌더 정지) → 단계 사이를 크로스페이드.
 * 정보 패널은 모든 단계에서 오른쪽에 유지.
 */
import { type ComponentType, Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import type { Stage } from './store/app'
import { useT } from './i18n'
import { useApp } from './store/app'
import { lowData } from './data/net'
import { loadRemembered } from './store/remember'
import { parseUrlState } from './store/url'
import { useClock } from './ui/hooks'
import GlobeStage, { loadGlobeScene } from './ui/GlobeStage'
import InfoPanel from './ui/InfoPanel'
import Intro from './ui/Intro'
import Coach, { shouldCoach } from './ui/Coach'
import type { MapMode } from './scenes/Map/MapScene'
import { hasWebGL } from './ui/GlobeStage'
import { Hero, HorizonStrip, StageNav, TopBar } from './ui/Stage'
import './ui/ui.css'

const MapStage = lazy(() => import('./ui/MapStage'))
const loadScience = () => import('./ui/science/Science')
const MoonStage = lazy(() => import('./ui/MoonStage'))
/** 인트로가 지표면 씬 준비를 기다리는 한도 (첫 진입부터) — 넘으면 지구본으로 시작하고 준비는 숨긴 채 계속 */
const MAP_WARM_MAX_MS = 9000
/** 착지 후 눈높이 장면을 잠시 보여 준 뒤 하늘(ground)로 */
const LANDED_HOLD_MS = 150

/** 공유 URL에 위치가 있으면 인트로 뒤 바로 하늘(ground)로, 아니면 지구본으로 (기억한 위치는 지구본 핀) */
function useUrlState(): 'globe' | 'ground' {
  const [after] = useState<'globe' | 'ground'>(() => {
    const u = parseUrlState(window.location.search)
    const s = useApp.getState()
    const hasPlace = u.lat !== undefined && u.lon !== undefined
    // 공유 링크가 우선, 없으면 '기억하기'로 저장한 위치 (이 기기에만 있음)
    const saved = hasPlace ? null : loadRemembered()
    if (hasPlace) s.setPlace(u.lat!, u.lon!, u.name ?? null)
    else if (saved) s.setPlace(saved.lat, saved.lon, saved.name)
    if (u.t !== undefined) s.setFixedTime(u.t)
    if (u.lang) s.setLang(u.lang)
    // 첫 화면은 늘 지구본(기억한 위치는 핀으로만) — 공유 링크로 왔을 때만 바로 그 하늘로
    return hasPlace ? 'ground' : 'globe'
  })
  return after
}

function useDocumentLang() {
  const lang = useApp((s) => s.lang)
  const t = useT()
  useEffect(() => {
    document.documentElement.lang = lang
    document.title = t.meta.title
  }, [lang, t])
}

export default function App() {
  const after = useUrlState()
  useClock()
  useDocumentLang()
  const stage = useApp((s) => s.stage)
  const setStage = useApp((s) => s.setStage)
  const [globeReady, setGlobeReady] = useState(false)
  const [sceneLoaded, setSceneLoaded] = useState(false)

  // 인트로 동안 지구본 코드를 미리 받아 둔다 (실패해도 GlobeStage가 폴백)
  useEffect(() => {
    loadGlobeScene().then(
      () => setSceneLoaded(true),
      () => setSceneLoaded(true),
    )
  }, [])

  // '달의 과학': 인트로가 끝나고 한가할 때 미리 받아 일반 상태로 들고 있음.
  // (React.lazy의 재시도 렌더는 우선순위가 낮아, 지구본 자동 재생처럼 매 프레임 갱신이 있으면 계속 밀려 창이 안 뜸)
  const [Science, setScience] = useState<ComponentType | null>(null)
  const wantScience = useApp((s) => s.science !== null)
  useEffect(() => {
    // 인트로(로딩) 동안 미리 받아 둠 — 시작 뒤에 코드 파싱이 끼어 끊기지 않게
    if (Science) return
    let live = true
    const id = window.setTimeout(() => loadScience().then((m) => live && setScience(() => m.default), () => {}), wantScience ? 0 : 1200)
    return () => {
      live = false
      window.clearTimeout(id)
    }
  }, [Science, wantScience])

  const showGlobe = stage === 'globe' || (stage === 'intro' && after === 'globe' && sceneLoaded)
  // 한 번 띄운 지구본은 숨겨 두고 유지 (카메라 상태 보존, 3D 라벨 언마운트 오류 방지). 숨김 중엔 렌더 정지
  const [globeMounted, setGlobeMounted] = useState(false)
  if (showGlobe && !globeMounted) setGlobeMounted(true)
  // 지표면 씬(타일·점 구름·셰이더)을 인트로 동안 숨긴 채 준비 → 지구본이 시작된 뒤 무거운 작업이 끼어들지 않음
  const [webgl] = useState(hasWebGL)
  const [warmMap] = useState(() => webgl && after === 'globe' && !lowData())
  const mapWarm = useApp((s) => s.mapReadyAt !== null)
  const [mapGiveUp, setMapGiveUp] = useState(false)
  useEffect(() => {
    const id = window.setTimeout(() => setMapGiveUp(true), MAP_WARM_MAX_MS)
    return () => window.clearTimeout(id)
  }, [])
  const introReady = after === 'ground' ? sceneLoaded : globeReady && (!warmMap || mapWarm || mapGiveUp)
  // 인트로 아래 선 = 실제 준비 정도 (코드 → 지구본 → 지표면)
  const introProgress = introReady ? 1 : after === 'ground' ? 0.4 : !sceneLoaded ? 0.12 : !globeReady ? 0.4 : 0.75
  const finishIntro = useCallback(() => setStage(after), [setStage, after])
  const onGlobeReady = useCallback(() => setGlobeReady(true), [])

  // 단계 전환에 따라: 지도 진입 애니메이션 / 지구본 복귀 비행
  const [enterId, setEnterId] = useState(0)
  const [returnId, setReturnId] = useState(0)
  const [returnFrom, setReturnFrom] = useState<Stage>('map')
  const [prev, setPrev] = useState<Stage>(stage)
  if (prev !== stage) {
    setPrev(stage)
    if (stage === 'map' && prev !== 'descent') setEnterId((n) => n + 1)
    if (stage === 'globe' && prev !== 'intro') {
      setReturnFrom(prev)
      setReturnId((n) => n + 1)
    }
  }
  // 하늘(ground)도 지도와 같은 3D 세계에서 — WebGL이 없으면 2D 히어로로 폴백
  const mapActive = stage === 'map' || stage === 'descent' || (stage === 'ground' && webgl)
  const [mapMounted, setMapMounted] = useState(false)
  // 공유 URL로 바로 하늘에 오면 인트로 동안 지도·하늘 코드와 타일을 미리 받는다
  if ((mapActive || (stage === 'intro' && after === 'ground' && webgl)) && !mapMounted) setMapMounted(true)
  // 지구본 쪽 인트로: 지구본이 다 데워진 뒤(대역폭·GPU를 다투지 않게) 지표면 씬을 숨긴 채 띄움
  if (stage === 'intro' && warmMap && globeReady && !mapMounted) setMapMounted(true)
  // 지구본에 머무는 동안에도 잠시 뒤 지도·지표면 씬을 숨긴 채 띄워 타일·점 구름·셰이더를 미리 준비 → 내려갈 때 끊김 없음
  // (데이터 절약 모드면 미리 받지 않고, 내려가기를 누른 순간부터 준비)
  const wantGround = useApp((s) => s.dest === 'ground')
  useEffect(() => {
    if (mapMounted || !webgl || stage !== 'globe') return
    if (lowData() && !wantGround) return
    const id = window.setTimeout(() => setMapMounted(true), wantGround ? 0 : 1800)
    return () => window.clearTimeout(id)
  }, [mapMounted, webgl, stage, wantGround])
  const mapMode: MapMode = stage === 'map' ? 'map' : stage === 'descent' ? 'descent' : stage === 'ground' && webgl ? 'ground' : 'hidden'

  const landTimer = useRef(0)
  useEffect(() => () => window.clearTimeout(landTimer.current), [])
  const onLanded = useCallback(() => {
    window.clearTimeout(landTimer.current)
    landTimer.current = window.setTimeout(() => {
      if (useApp.getState().stage === 'descent') setStage('ground')
    }, LANDED_HOLD_MS)
  }, [setStage])
  const toMap = useCallback(() => setStage('map'), [setStage])
  const toGlobe = useCallback(() => setStage('globe'), [setStage])
  const toDescent = useCallback(() => setStage('descent'), [setStage])
  const scienceOpen = useApp((s) => s.science !== null)
  // 첫 방문 안내: 인트로가 끝나고 처음 자리 잡은 화면(지구본 또는 공유 링크의 지표면)에서 한 번
  const [coach, setCoach] = useState(shouldCoach)
  const endCoach = useCallback(() => setCoach(false), [])
  // 패널 맨 아래 '둘러보기 안내 다시 보기' · 데스크톱 '?' 키
  const coachId = useApp((s) => s.coachId)
  useEffect(() => {
    if (coachId) setCoach(true)
  }, [coachId])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '?' || e.metaKey || e.ctrlKey || e.altKey) return
      const el = e.target as HTMLElement | null
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return
      const st = useApp.getState()
      if (st.stage === 'globe' || st.stage === 'ground') st.replayCoach()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const dest = useApp((s) => s.dest)
  const showCoach = coach && !scienceOpen && !dest && (stage === 'globe' || stage === 'ground')
  const showGround = !showGlobe && !mapActive && stage !== 'intro' && stage !== 'lunar'

  return (
    <div className={`app app-${stage === 'intro' ? after : stage}`}>
      <TopBar />
      {globeMounted && <GlobeStage active={showGlobe} returnId={returnId} returnFrom={returnFrom} onEnter={toMap} onReady={onGlobeReady} />}
      {mapMounted && (
        <Suspense fallback={null}>
          <MapStage mode={mapMode} enterId={enterId} onDescend={toDescent} onExit={toGlobe} onUp={toMap} onLanded={onLanded} />
        </Suspense>
      )}
      {stage === 'lunar' && (
        <Suspense fallback={null}>
          <MoonStage />
        </Suspense>
      )}
      {showGround && (
        <>
          <Hero />
          <HorizonStrip />
        </>
      )}
      {/* 하단 독: 보는 자리 전환 (타임라인은 각 단계가 독 바로 위에 둠) */}
      {stage !== 'intro' && (
        <div className="dock">
          <StageNav />
        </div>
      )}
      <InfoPanel />
      {scienceOpen && Science && <Science />}
      {showCoach && <Coach onDone={endCoach} />}
      {stage === 'intro' && <Intro ready={introReady} progress={introProgress} onDone={finishIntro} />}
    </div>
  )
}
