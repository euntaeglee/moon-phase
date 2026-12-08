/**
 * GLOBE 단계 화면 — 3D 지구본(지연 로드) + 위치 고르기 + 범례.
 * WebGL이 없거나 씬이 실패하면 위치 고르기만 남는 폴백 (PLAN §6).
 */
import { Component, type ReactNode, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GlobeFlight } from '../scenes/Globe/GlobeScene'
import { useT } from '../i18n'
import { fmtInt } from '../i18n/format'
import { fmtLatLon, placeDisplayName, useApp } from '../store/app'
import { angularDistance, getGlobeSky } from '../astro/globe'
import LocationPicker, { choosePlace } from './LocationPicker'
import { PLACES } from '../data/places'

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
const DIVE_REPICK_DEG = 4

interface GlobeStageProps {
  active?: boolean
  /** 지도에서 돌아올 때마다 바뀜 → 표면에서 멀어지는 비행 */
  returnId?: number
  onEnter: () => void
  onReady?: () => void
}

export default function GlobeStage({ active = true, returnId = 0, onEnter, onReady }: GlobeStageProps) {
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
  const flightId = useRef(0)

  useEffect(() => {
    if (!returnId) return
    setDiving(false)
    setFlight({ kind: 'out', id: ++flightId.current })
  }, [returnId])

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
    <section className={`globe-stage${diving ? ' globe-stage-diving' : ''}`} aria-label={t.stages.globe} data-active={active} aria-hidden={!active}>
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
              active={active}
              flight={flight}
              onFlightDone={onEnter}
              onDive={onDive}
              places={places}
            />
          </Suspense>
        </SceneBoundary>
      ) : (
        fallback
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

      <LocationPicker onEnter={enter} />

      <ul className="globe-legend" aria-label="Legend">
        <li><i className="lg-pin" />{t.globe.legendPin}</li>
        <li><i className="lg-sublunar" />{t.globe.legendSublunar}</li>
        <li><i className="lg-subsolar" />{t.globe.legendSubsolar}</li>
        <li><i className="lg-orbit" />{t.globe.legendOrbit}</li>
      </ul>
    </section>
  )
}
