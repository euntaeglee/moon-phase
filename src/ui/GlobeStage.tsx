/**
 * GLOBE 단계 화면 — 3D 지구본(지연 로드) + 위치 고르기 + 범례.
 * WebGL이 없거나 씬이 실패하면 위치 고르기만 남는 폴백 (PLAN §6).
 */
import { Component, type ReactNode, Suspense, lazy, useMemo, useRef, useState } from 'react'
import { useT } from '../i18n'
import { fmtInt } from '../i18n/format'
import { fmtLatLon, placeDisplayName, useApp } from '../store/app'
import { getGlobeSky } from '../astro/globe'
import LocationPicker, { choosePlace } from './LocationPicker'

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

export default function GlobeStage({ active = true, onEnter, onReady }: { active?: boolean; onEnter: () => void; onReady?: () => void }) {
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
  const label = placeDisplayName(place, t.location.default) ?? fmtLatLon(place.lat, place.lon)
  const fallback = (
    <div className="globe-fallback" ref={() => onReady?.()}>
      <p>{t.globe.fallback}</p>
    </div>
  )

  return (
    <section className="globe-stage" aria-label={t.stages.globe} hidden={!active}>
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
            />
          </Suspense>
        </SceneBoundary>
      ) : (
        fallback
      )}

      {webgl && (
        <div className="globe-labels" aria-hidden>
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

      <LocationPicker onEnter={onEnter} />

      <ul className="globe-legend" aria-label="Legend">
        <li><i className="lg-pin" />{t.globe.legendPin}</li>
        <li><i className="lg-sublunar" />{t.globe.legendSublunar}</li>
        <li><i className="lg-subsolar" />{t.globe.legendSubsolar}</li>
        <li><i className="lg-orbit" />{t.globe.legendOrbit}</li>
      </ul>
    </section>
  )
}
