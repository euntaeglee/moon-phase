/**
 * GLOBE 단계 화면 — 3D 지구본(지연 로드) + 위치 고르기 + 범례.
 * WebGL이 없거나 씬이 실패하면 위치 고르기만 남는 폴백 (PLAN §6).
 */
import { Component, type ReactNode, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GlobeFlight } from '../scenes/Globe/GlobeScene'
import { useT } from '../i18n'
import { fmtInt } from '../i18n/format'
import { type Stage, fmtLatLon, placeDisplayName, useApp } from '../store/app'
import type { Vec3 } from '../astro/moon'
import { PLANETS, ecefToEcliptic } from '../astro/solar'
import type { SolarFocus } from '../scenes/Solar/SolarScene'
import { angularDistance, getGlobeSky } from '../astro/globe'
import TimeScrubber from './TimeScrubber'
import LocationPicker, { choosePlace } from './LocationPicker'
import { InPanel, usePanelSlot } from './panelSlot'
import Legend from './Legend'
import { PLACES } from '../data/places'

export const loadGlobeScene = () => import('../scenes/Globe/GlobeScene')
const GlobeScene = lazy(loadGlobeScene)
const SolarScene = lazy(() => import('../scenes/Solar/SolarScene'))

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
  const now = useApp((s) => s.now)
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
  const slot = usePanelSlot()
  const flightId = useRef(0)
  const touch = useMemo(() => window.matchMedia?.('(pointer: coarse)').matches ?? false, [])

  useEffect(() => {
    if (!returnId) return
    setDiving(false)
    // 달 걷기에서 돌아오면 달 앞에서 물러나며 지구로
    setFlight({ kind: returnFrom === 'lunar' ? 'moonOut' : 'out', id: ++flightId.current })
  }, [returnId]) // eslint-disable-line react-hooks/exhaustive-deps

  // 달로 날아가기 (달을 누르거나 상단 '달') — 끝나면 달 걷기
  const toMoon = useCallback(() => {
    if (!webgl) return useApp.getState().setStage('lunar')
    setDiving(true)
    setFlight({ kind: 'moon', id: ++flightId.current })
  }, [webgl])
  const moonTrip = useApp((s) => s.moonTrip)
  useEffect(() => {
    if (moonTrip && active) toMoon()
  }, [moonTrip]) // eslint-disable-line react-hooks/exhaustive-deps
  const onFlightDone = useCallback((kind: GlobeFlight['kind']) => (kind === 'moon' ? useApp.getState().setStage('lunar') : onEnter()), [onEnter])

  // 위치가 정해지면 지도 타일을 미리 받아 둔다 (잠깐 머문 위치만)
  useEffect(() => {
    if (!webgl || !active) return
    const id = window.setTimeout(() => {
      loadMapStage().then((m) => m.prefetchMap({ lat: place.lat, lon: place.lon }), () => {})
    }, 700)
    return () => window.clearTimeout(id)
  }, [webgl, active, place.lat, place.lon])

  const enter = useCallback(() => {
    if (!webgl) return onEnter()
    setDiving(true)
    setFlight({ kind: 'in', id: ++flightId.current })
  }, [webgl, onEnter])

  // 표면 가까이: '계속 스크롤하면 내려가요' 안내 + 진행 막대 (매 프레임 → DOM 직접)
  // 태양계 (가장 멀리서 계속 축소)
  const [solar, setSolar] = useState<Vec3 | null>(null)
  const [focus, setFocus] = useState<SolarFocus>('sun')
  const [backId, setBackId] = useState(0)
  const solarLabels = useRef<Partial<Record<string, HTMLElement | null>>>({})
  const onOut = useCallback((dirEcef: Vec3) => {
    setFocus('sun')
    setBackId(0)
    setSolar(ecefToEcliptic(dirEcef, new Date(useApp.getState().now)))
  }, [])
  const onSolarBack = useCallback(() => setSolar(null), [])
  useEffect(() => {
    if (!active) setSolar(null)
  }, [active])
  const farRef = useRef<HTMLDivElement>(null)
  const onFar = useCallback((far: boolean, push: number) => {
    const el = farRef.current
    if (!el) return
    el.classList.toggle('is-on', far)
    el.style.setProperty('--push', push.toFixed(3))
  }, [])
  const solarNearRef = useRef<HTMLDivElement>(null)
  const onSolarPush = useCallback((near: boolean, push: number) => {
    const el = solarNearRef.current
    if (!el) return
    el.classList.toggle('is-on', near)
    el.style.setProperty('--push', push.toFixed(3))
  }, [])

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

  const label = placeDisplayName(place, t.location.default) ?? fmtLatLon(place.lat, place.lon)
  const fallback = (
    <div className="globe-fallback" ref={() => onReady?.()}>
      <p>{t.globe.fallback}</p>
    </div>
  )

  return (
    <section className={`globe-stage${diving ? ' globe-stage-diving' : ''}${solar ? ' globe-stage-solar' : ''}`} aria-label={t.stages.globe} data-active={active} aria-hidden={!active}>
      {webgl ? (
        <SceneBoundary fallback={fallback}>
          <Suspense fallback={null}>
            <GlobeScene
              time={now}
              place={place}
              labels={labels}
              onPick={(lat, lon) => choosePlace(lat, lon)}
              onReady={onReady}
              reducedMotion={reducedMotion}
              active={active && !solar}
              flight={flight}
              onOut={onOut}
              onFar={onFar}
              onFlightDone={onFlightDone}
              onMoon={toMoon}
              onDive={onDive}
              onNear={onNear}
              places={places}
            />
          </Suspense>
        </SceneBoundary>
      ) : (
        fallback
      )}

      {webgl && solar && (
        <SceneBoundary fallback={null}>
          <Suspense fallback={null}>
            <SolarScene time={now} active={active} startDir={solar} focus={focus} labels={solarLabels} onBack={onSolarBack} onPush={onSolarPush} backId={backId} />
          </Suspense>
        </SceneBoundary>
      )}
      {solar && (
        <div className="solar-hud">
          <div className="solar-labels">
            {(['sun', ...PLANETS.map((p) => p.key), 'moon'] as const).map((k) => (
              <button
                key={k}
                ref={(el) => void (solarLabels.current[k] = el)}
                className={`solar-label solar-label-${k}${focus === k ? ' is-focus' : ''}`}
                style={{ opacity: 0 }}
                onClick={() => k !== 'moon' && setFocus(k)}
                tabIndex={k === 'moon' ? -1 : 0}
              >
                <i />
                <span>{t.solar.names[k]}</span>
              </button>
            ))}
          </div>
          <div className="solar-head">
            <p className="eyebrow">{t.solar.title}</p>
            <p className="solar-hint">{touch ? t.solar.hintTouch : t.solar.hint}</p>
            <button className="btn-ghost solar-back" onClick={() => setBackId((n) => n + 1)}>
              {t.solar.back}
            </button>
          </div>
          <div ref={solarNearRef} className="globe-near solar-near" aria-hidden>
            <span>{t.solar.push}</span>
            <i />
          </div>
          <p className="solar-note">{t.solar.note}</p>
        </div>
      )}

      {webgl && (
        <div ref={farRef} className="globe-near globe-far" aria-hidden>
          <span>{touch ? t.globe.pullTouch : t.globe.pull}</span>
          <i />
        </div>
      )}

      {webgl && (
        <div className="globe-labels" aria-hidden>
          {PLACES.map((p, i) => (
            <div key={i} ref={(el) => void (placeEls.current[i] = el)} className={`globe-place globe-place-${p.kind}`} style={{ opacity: 0 }}>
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
        <p className="globe-hint">
          <span>{t.globe.hint}</span>
          <span className="dim-text">{t.globe.controls}</span>
        </p>
      )}

      {webgl && (
        <div ref={nearRef} className="globe-near" aria-hidden>
          <span>{touch ? t.globe.pushTouch : t.globe.push}</span>
          <i />
        </div>
      )}

      {(!slot || (active && !solar && !diving)) && (
        <InPanel slot={slot}>
          <LocationPicker onEnter={enter} compact={!!slot} />
        </InPanel>
      )}
      {/* 지구본에서도 시간 이동 — 낮밤 경계·달 직하점이 함께 움직임 */}
      {active && <TimeScrubber className="scrub-globe" autoplay fast={!!solar} />}

      <Legend className="globe-legend">
        <li><i className="lg-pin" />{t.globe.legendPin}</li>
        <li><i className="lg-sublunar" />{t.globe.legendSublunar}</li>
        <li><i className="lg-subsolar" />{t.globe.legendSubsolar}</li>
        <li><i className="lg-orbit" />{t.globe.legendOrbit}</li>
      </Legend>
    </section>
  )
}
