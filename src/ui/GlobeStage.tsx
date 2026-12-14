/**
 * GLOBE 단계 화면 — 3D 지구본(지연 로드) + 위치 고르기 + 범례.
 * WebGL이 없거나 씬이 실패하면 위치 고르기만 남는 폴백 (PLAN §6).
 */
import { Component, type ReactNode, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GlobeFlight } from '../scenes/Globe/GlobeScene'
import { useT } from '../i18n'
import { fmtInt } from '../i18n/format'
import { type Stage, fmtLatLon, placeDisplayName, useApp } from '../store/app'
import { angularDistance, getGlobeSky } from '../astro/globe'
import TimeScrubber from './TimeScrubber'
import LocationPicker, { choosePlace } from './LocationPicker'
import { InPanel, usePanelSlot } from './panelSlot'
import Legend from './Legend'
import { PLACES, type PlaceLabel } from '../data/places'
import { lowData } from '../data/net'

export const loadGlobeScene = () => import('../scenes/Globe/GlobeScene')
const GlobeScene = lazy(loadGlobeScene)

export function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch {
    return false
  }
}

class SceneBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

/** 지도 화면 코드·타일 미리 받기 (지구본에서 위치를 고르는 동안) */
export const loadMapStage = () => import('./MapStage')

/** 줌으로 들어갈 때 화면 중심이 핀에서 이만큼(°) 넘게 떨어져 있으면 중심을 새 위치로 */
/** 화면 중심이 선택한 위치에서 이보다 멀면 중심을 새 위치로 (확대한 바로 그 자리로 내려감) */
const DIVE_REPICK_DEG = 1
/** 지구본을 누른 자리가 도시에서 이만큼(°) 안이면 그 도시를 선택 */
const CITY_SNAP_DEG = 0.9

interface GlobeStageProps {
  active?: boolean
  /** 지도에서 돌아올 때마다 바뀜 → 표면에서 멀어지는 비행 */
  returnId?: number
  /** 어느 단계에서 돌아왔나 (달 걷기면 달에서 물러나는 비행) */
  returnFrom?: Stage
  onEnter: () => void
  onReady?: () => void
}

export default function GlobeStage({ active = true, returnId = 0, returnFrom, onEnter, onReady }: GlobeStageProps) {
  const t = useT()
  const lang = useApp((s) => s.lang)
  const place = useApp((s) => s.place)
  const globeView = useApp((s) => s.globeView)
  const setGlobeView = useApp((s) => s.setGlobeView)
  // 숨겨 둔 동안(지표면·달에서 시간을 돌릴 때)엔 10분 단위로만 — 보이지 않는 지구본을 매 프레임 다시 그리지 않게
  const now = useApp((s) => (active ? s.now : Math.floor(s.now / 600_000) * 600_000))
  const [webgl] = useState(hasWebGL)
  const reducedMotion = useMemo(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false, [])
  const minute = Math.floor(now / 60000)
  const moonKm = useMemo(() => getGlobeSky(new Date(minute * 60000)).moonDistanceKm, [minute])

  const pinRef = useRef<HTMLDivElement>(null)
  const moonRef = useRef<HTMLDivElement>(null)
  const labels = useMemo(() => ({ pin: pinRef, moon: moonRef }), [])
  const placeEls = useRef<(HTMLElement | null)[]>([])
  const places = useMemo(() => ({ els: placeEls, key: lang }), [lang])
  const [flight, setFlight] = useState<GlobeFlight | null>(null)
  const [diving, setDiving] = useState(false)
  // 조작 안내는 처음 한 번만 — 지구본을 만지면 사라짐
  const [touched, setTouched] = useState(false)
  const slot = usePanelSlot()
  const flightId = useRef(0)

  useEffect(() => {
    if (!returnId) return
    setDiving(false)
    // 달 걷기에서 돌아오면 달 앞에서 물러나며 지구로
    // 여정 중이면(이어서 다른 곳으로) 물러나는 비행을 짧게
    const dest = useApp.getState().dest
    const id = ++flightId.current
    // 여정 중이면 중간에 멈추지 않게 바로 다음 목적지로 이어 날아감
    if (dest === 'moon' && returnFrom !== 'lunar' && webgl) {
      setDiving(true)
      setFlight({ kind: 'moon', id, fromSurface: true })
    } else if (dest === 'ground' && returnFrom === 'lunar' && webgl) {
      setDiving(true)
      setFlight({ kind: 'moonOut', id, toPin: true })
    } else setFlight({ kind: returnFrom === 'lunar' ? 'moonOut' : 'out', id, fast: dest !== null })
  }, [returnId]) // eslint-disable-line react-hooks/exhaustive-deps

  // 달로 날아가기 (달을 누르거나 상단 '달') — 끝나면 달 걷기
  const toMoon = useCallback(() => {
    if (!webgl) return useApp.getState().setStage('lunar')
    setDiving(true)
    setFlight({ kind: 'moon', id: ++flightId.current })
  }, [webgl])
  const homeId = useApp((s) => s.homeId)
  const moonTrip = useApp((s) => s.moonTrip)
  useEffect(() => {
    if (moonTrip && active) toMoon()
  }, [moonTrip]) // eslint-disable-line react-hooks/exhaustive-deps

  // 위치가 정해지면 지도 타일을 미리 받아 둔다 (잠깐 머문 위치만)
  useEffect(() => {
    if (!webgl || !active || lowData()) return
    const id = window.setTimeout(() => {
      loadMapStage().then((m) => m.prefetchMap({ lat: place.lat, lon: place.lon }), () => {})
    }, 700)
    return () => window.clearTimeout(id)
  }, [webgl, active, place.lat, place.lon])

  const enter = useCallback(() => {
    // 내려가는 하늘은 늘 '지금' — 돌려 둔 시간은 출발하며 감겨 돌아옴
    useApp.getState().rewindNow()
    // 지도 단계는 보여 주지 않음 (사용자 결정 2026-12-14) — 내려가는 길은 늘 지표면까지 이어지는 여정
    if (!useApp.getState().dest) {
      useApp.setState({ dest: 'ground' })
      window.setTimeout(() => useApp.getState().dest === 'ground' && useApp.setState({ dest: null }), 16000)
    }
    if (!webgl) return onEnter()
    setDiving(true)
    setFlight({ kind: 'in', id: ++flightId.current })
  }, [webgl, onEnter])
  // 지표면으로 (상단 전환) — 핀으로 날아 내려감
  const groundTrip = useApp((s) => s.groundTrip)
  // 지표면 씬이 아직 준비 중이면 바로 다이브하지 않고, 지구본이 내 자리 쪽으로 천천히 돌아가며 준비를 기다림 (최대 5 s)
  useEffect(() => {
    if (!groundTrip || !active) return
    const isReady = () => {
      const r = useApp.getState().mapReadyAt
      const p = useApp.getState().place
      return !!r && angularDistance(r, p) < 0.04
    }
    if (isReady() || !webgl) return enter()
    useApp.getState().goHome()
    const t0 = performance.now()
    let id = 0
    const check = () => {
      if (isReady() || performance.now() - t0 > 5000) enter()
      else id = window.setTimeout(check, 120)
    }
    id = window.setTimeout(check, 400)
    return () => window.clearTimeout(id)
  }, [groundTrip]) // eslint-disable-line react-hooks/exhaustive-deps
  const onFlightDone = useCallback(
    (kind: GlobeFlight['kind']) => {
      const st = useApp.getState()
      if (kind === 'moon') return st.setStage('lunar')
      if (kind === 'in') return onEnter()
      // 물러나는 비행이 끝났는데 여정이 남았으면 이어서
      if (st.dest === 'moon') toMoon()
      else if (st.dest === 'ground') enter()
    },
    [onEnter, toMoon, enter],
  )

  // 표면 가까이: '계속 스크롤하면 내려가요' 안내 + 진행 막대 (매 프레임 → DOM 직접)
  const nearRef = useRef<HTMLDivElement>(null)
  const onNear = useCallback((near: boolean, push: number) => {
    const el = nearRef.current
    if (!el) return
    el.classList.toggle('is-on', near)
    el.style.setProperty('--push', push.toFixed(3))
  }, [])

  const onDive = useCallback(
    (lat: number, lon: number) => {
      const p = useApp.getState().place
      if (angularDistance({ lat, lon }, p) > DIVE_REPICK_DEG) choosePlace(lat, lon)
      enter()
    },
    [enter],
  )

  // 도시 이름(또는 도시 점 바로 옆)을 누르면 그 도시로 — 누른 자리의 좌표가 아니라 도시 자체를 선택
  const pickCity = useCallback((p: PlaceLabel) => choosePlace(p.lat, p.lon, useApp.getState().lang === 'ko' ? p.ko : p.en), [])
  const pickAt = useCallback(
    (lat: number, lon: number) => {
      let best: PlaceLabel | null = null
      let bestD = CITY_SNAP_DEG
      for (const p of PLACES) {
        if (p.kind !== 'city') continue
        const d = angularDistance({ lat, lon }, p)
        if (d < bestD) {
          bestD = d
          best = p
        }
      }
      if (best) pickCity(best)
      else choosePlace(lat, lon)
    },
    [pickCity],
  )

  const label = placeDisplayName(place, t.location.default) ?? fmtLatLon(place.lat, place.lon)
  const fallback = (
    <div className="globe-fallback" ref={() => onReady?.()}>
      <p>{t.globe.fallback}</p>
    </div>
  )

  return (
    <section
      onPointerDown={() => setTouched(true)}
      onWheel={() => setTouched(true)}
      className={`globe-stage${diving ? ' globe-stage-diving' : ''}`} aria-label={t.stages.globe} data-active={active} aria-hidden={!active}>
      {webgl ? (
        <SceneBoundary fallback={fallback}>
          <Suspense fallback={null}>
            <GlobeScene
              homeId={homeId}
              time={now}
              place={place}
              labels={labels}
              onPick={pickAt}
              onReady={onReady}
              reducedMotion={reducedMotion}
              active={active}
              flight={flight}
              onFlightDone={onFlightDone}
              onMoon={toMoon}
              onDive={onDive}
              onNear={onNear}
              places={places}
              space={globeView === 'space'}
            />
          </Suspense>
        </SceneBoundary>
      ) : (
        fallback
      )}

      {webgl && (
        <div className="globe-labels" aria-hidden>
          {PLACES.map((p, i) => (
            <div
              key={i}
              ref={(el) => void (placeEls.current[i] = el)}
              className={`globe-place globe-place-${p.kind} globe-place-t${p.tier}`}
              style={{ opacity: 0 }}
              onClick={p.kind === 'city' ? () => pickCity(p) : undefined}
            >
              <span>{lang === 'ko' ? p.ko : p.en}</span>
            </div>
          ))}
          <div ref={pinRef} className="globe-label globe-label-pin" style={{ opacity: 0 }}>
            <span>{label}</span>
          </div>
          <div ref={moonRef} className="globe-label globe-label-moon" style={{ opacity: 0 }}>
            <span>{t.globe.moonLabel(fmtInt(moonKm, lang))}</span>
          </div>
        </div>
      )}

      {webgl && (
        <p className={`globe-hint${touched ? ' is-done' : ''}`}>
          <span>{t.globe.hint}</span>
          <span className="dim-text">{t.globe.controls}</span>
        </p>
      )}


      {(!slot || (active && !diving)) && (
        <InPanel slot={slot}>
          <LocationPicker onEnter={enter} compact={!!slot} />
        </InPanel>
      )}
      {/* 지구본에서도 시간 이동 — 낮밤 경계·달 직하점이 함께 움직임 */}
      {active && <TimeScrubber className="scrub-globe" autoplay globe />}

      {webgl && (
        <div className="seg globe-view" role="group" aria-label={t.globe.view}>
          <button aria-pressed={globeView === 'sat'} title={t.globe.viewSatHint} onClick={() => setGlobeView('sat')}>
            {t.globe.viewSat}
          </button>
          <button aria-pressed={globeView === 'space'} title={t.globe.viewSpaceHint} onClick={() => setGlobeView('space')}>
            {t.globe.viewSpace}
          </button>
        </div>
      )}

      <Legend className="globe-legend">
        <li><i className="lg-pin" />{t.globe.legendPin}</li>
        <li><i className="lg-sublunar" />{t.globe.legendSublunar}</li>
        <li><i className="lg-subsolar" />{t.globe.legendSubsolar}</li>
        <li><i className="lg-orbit" />{t.globe.legendOrbit}</li>
      </Legend>
    </section>
  )
}
