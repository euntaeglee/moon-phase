/**
 * MAP · DESCENT 단계 화면 — 3D 지도(지연 로드) + 위치 카드 + 범례 + 하강 HUD.
 * 지도 원점은 지도에 들어온 위치로 고정, 지도 클릭으로 핀만 옮긴다 (멀리 옮기면 원점도 다시).
 * 타일이 실패해도 바닥 격자·핀·방위선은 남는다.
 */
import { Component, type ReactNode, Suspense, createRef, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { brightLimbAngle, moonLookTarget, getMoonState, horizonToVec } from '../astro/moon'
import { eqjToLocal, moonBodyToLocal } from '../astro/sky'
import { compassIndex } from '../astro/events'
import type { Origin } from '../data/tileMath'
import { toLocal } from '../data/tileMath'
import { useT } from '../i18n'
import { fmtRelative, fmtTime } from '../i18n/format'
import type { MapMode, MapSky } from '../scenes/Map/MapScene'
import { RING_LABELS } from '../scenes/Map/ground'
import { fmtLatLon, placeDisplayName, useApp } from '../store/app'
import { choosePlace } from './LocationPicker'
import MoonGlyph from './MoonGlyph'
import TimeScrubber from './TimeScrubber'
import { InPanel, usePanelSlot } from './panelSlot'
import Legend from './Legend'
import { PRESETS, type WeatherHour, fetchWeather, weatherAt } from '../data/weather'
import { gyro, gyroSupported, onGyro, startGyro, stopGyro } from '../scenes/common/gyro'

export const loadMapScene = () => import('../scenes/Map/MapScene')
const MapScene = lazy(loadMapScene)

/** 지구본에서 위치를 고르는 동안 지도 코드·타일을 미리 받아 둔다 */
export function prefetchMap(origin: Origin) {
  loadMapScene().catch(() => {})
  import('../scenes/Map/useTiles').then((m) => m.prefetchTiles(origin)).catch(() => {})
}

/** 핀을 원점에서 이보다 멀리 옮기면 원점을 다시 잡는다 (타일 영역 밖) */
const REORIGIN_M = 5000

class SceneBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

interface MapStageProps {
  mode: MapMode
  /** 지도에 들어올 때마다 바뀜 */
  enterId: number
  onDescend: () => void
  onExit: () => void
  /** GROUND → 지도 */
  onUp: () => void
  onLanded: () => void
}

export default function MapStage({ mode, enterId, onDescend, onExit, onUp, onLanded }: MapStageProps) {
  const t = useT()
  const lang = useApp((s) => s.lang)
  const place = useApp((s) => s.place)
  const now = useApp((s) => s.now)
  const reducedMotion = useMemo(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false, [])
  const slot = usePanelSlot()

  // 날씨 (Open-Meteo, 하늘 장면에 들어갈 때 위치별로 한 번) — 실패하면 맑음
  const wxPreset = useMemo(() => PRESETS[new URLSearchParams(location.search).get('wx') ?? ''] ?? null, [])
  const [wxHours, setWxHours] = useState<WeatherHour[]>([])
  const wantWx = mode !== 'hidden' && !wxPreset
  useEffect(() => {
    if (!wantWx) return
    let alive = true
    fetchWeather(place.lat, place.lon).then((h) => alive && setWxHours(h))
    return () => {
      alive = false
    }
  }, [wantWx, place.lat, place.lon])
  const wxHour = Math.floor(now / 600_000)
  const weather = useMemo(() => wxPreset ?? weatherAt(wxHours, new Date(wxHour * 600_000)), [wxPreset, wxHours, wxHour])

  // 원점: 지도에 들어올 때의 위치. 핀이 너무 멀어지면 다시
  const [origin, setOrigin] = useState<Origin>(() => ({ lat: place.lat, lon: place.lon }))
  useEffect(() => {
    setOrigin({ lat: place.lat, lon: place.lon })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enterId])
  useEffect(() => {
    const [x, z] = toLocal(place.lon, place.lat, origin)
    if (Math.hypot(x, z) > REORIGIN_M) setOrigin({ lat: place.lat, lon: place.lon })
  }, [place.lat, place.lon, origin])

  // 하늘 상태 — 지도는 분 단위, 땅 위(망원 줌)에선 10초 단위
  // 타임 스크러버로 옮기는 중이면 매 갱신마다 (부드럽게)
  const scrubbing = useApp((s) => s.fixedTime !== null)
  const bucketMs = scrubbing ? 1 : mode === 'ground' ? 10000 : 60000
  const bucket = Math.floor(now / bucketMs) * bucketMs
  const { sky, look, moon, moonAz, sunAz } = useMemo(() => {
    const d = new Date(bucket)
    const m = getMoonState(d, place)
    const look = moonLookTarget(d, place)
    const sky: MapSky = {
      moonDir: m.direction,
      sunDir: m.sunDirection,
      moonAlt: m.horizon.altitude,
      sunAlt: m.sunHorizon.altitude,
      illumination: m.illumination,
      lookDir: horizonToVec({ azimuth: look.azimuth, altitude: look.altitude }),
      below: look.below,
      eqj: eqjToLocal(d, place),
      moonBody: moonBodyToLocal(d, place),
      moonDiamDeg: m.apparentDiameterDeg,
    }
    return { sky, look, moon: { ...m, limbAngle: brightLimbAngle(m.direction, m.sunDirection) }, moonAz: look.azimuth, sunAz: m.sunHorizon.azimuth }
  }, [bucket, place])

  const [progress, setProgress] = useState<[number, number]>([0, 0])
  const onProgress = useCallback((a: number, b: number) => setProgress((p) => (p[0] === a && p[1] === b ? p : [a, b])), [])
  const onPick = useCallback((lat: number, lon: number) => choosePlace(lat, lon), [])
  // 지도 최소 거리에서 계속 스크롤 → 화면 중심(지금 보고 있는 곳)으로 하강
  const onDescendHere = useCallback(
    (lat: number, lon: number) => {
      const p = useApp.getState().place
      const [x, z] = toLocal(lon, lat, { lat: p.lat, lon: p.lon })
      if (Math.hypot(x, z) > 60) choosePlace(lat, lon)
      onDescend()
    },
    [onDescend],
  )
  const pushRef = useRef<HTMLDivElement>(null)
  const onPush = useCallback((near: boolean, v: number) => {
    const el = pushRef.current
    if (!el) return
    el.classList.toggle('is-on', near)
    el.style.setProperty('--push', v.toFixed(3))
  }, [])
  const [skipId, setSkipId] = useState(0)

  const pinRef = useRef<HTMLDivElement>(null)
  const moonRef = useRef<HTMLDivElement>(null)
  const sunRef = useRef<HTMLDivElement>(null)
  const altRef = useRef<HTMLSpanElement>(null)
  const compassRefs = useMemo(() => [0, 1, 2, 3].map(() => createRef<HTMLDivElement>()), [])
  const lookRef = useRef<HTMLDivElement>(null)
  const labels = useMemo(() => ({ pin: pinRef, moon: moonRef, sun: sunRef, compass: compassRefs, look: lookRef }), [compassRefs])
  // GROUND HUD
  const ringRefs = useMemo(() => RING_LABELS.map(() => createRef<HTMLDivElement>()), [])
  const markerRef = useRef<HTMLDivElement>(null)
  const arrowRef = useRef<HTMLButtonElement>(null)
  const arrowDegRef = useRef<HTMLSpanElement>(null)
  const fovRef = useRef<HTMLSpanElement>(null)
  const ground = useMemo(() => ({ ring: ringRefs, marker: markerRef, arrow: arrowRef, arrowDeg: arrowDegRef }), [ringRefs])
  const [emphasis, setEmphasis] = useState(true)
  const [lookId, setLookId] = useState(0)
  const [interacted, setInteracted] = useState(false)
  const onInteract = useCallback(() => setInteracted(true), [])
  const touchDevice = useMemo(() => window.matchMedia?.('(pointer: coarse)').matches ?? false, [])
  // 자이로 (모바일): 버튼으로만 켬 — iOS 권한은 사용자 제스처 안에서
  const gyroOk = useMemo(gyroSupported, [])
  const [gyroOn, setGyroOn] = useState(false)
  const [gyroFail, setGyroFail] = useState(false)
  useEffect(() => onGyro(setGyroOn), [])
  useEffect(() => {
    if (mode !== 'ground') stopGyro()
  }, [mode])
  useEffect(() => () => stopGyro(), [])
  const toggleGyro = async () => {
    if (gyro.on) return stopGyro()
    const ok = await startGyro()
    setGyroFail(!ok)
    if (ok) setInteracted(true)
  }

  const active = mode !== 'hidden'
  const name = placeDisplayName(place, t.location.default) ?? fmtLatLon(place.lat, place.lon)
  const deg = (a: number) => `${t.compass[compassIndex(a)]} ${Math.round(a)}°`
  const status = look.below
    ? [t.map.moonBelow, look.rise ? t.map.riseAt(fmtTime(look.rise, lang, place.tz)) : null, deg(moonAz)].filter(Boolean).join(' · ')
    : `${t.map.moonUp} · ${deg(moonAz)} · ${t.panel.altitude} ${Math.round(look.altitude)}°`
  const loading = progress[1] > 0 && progress[0] < progress[1]
  const ringText = (az: number) => (az % 90 === 0 ? t.compass[az / 22.5] : az % 45 === 0 ? t.compass[az / 22.5] : String(az))
  const ringKind = (az: number) => (az % 90 === 0 ? 'is-cardinal' : az % 45 === 0 ? 'is-inter' : 'is-num')
  const markerText = look.below
    ? `${t.ground.below} · ${look.rise ? t.ground.riseIn(fmtTime(look.rise, lang, place.tz), fmtRelative(look.rise, new Date(now), t)) : t.ground.noRise}`
    : t.ground.position(t.compass[compassIndex(moonAz)], Math.round(moonAz), Math.round(moon.horizon.altitude))

  const fallback = (
    <div className="map-fallback">
      <p>{t.globe.fallback}</p>
    </div>
  )

  return (
    <section className={`map-stage map-stage-${mode}`} aria-label={t.stages.map} data-active={active} aria-hidden={!active}>
      <SceneBoundary fallback={fallback}>
          <Suspense fallback={null}>
            <MapScene
              origin={origin}
              place={place}
              sky={sky}
              mode={mode}
              enterId={enterId}
              skipId={skipId}
              reducedMotion={reducedMotion}
              labels={labels}
              altitudeRef={altRef}
              ground={ground}
              fovRef={fovRef}
              moonScale={emphasis ? 2.5 : 1}
              lookId={lookId}
              onInteract={onInteract}
              onPick={onPick}
              onExit={onExit}
              onUp={onUp}
              onLanded={onLanded}
              onProgress={onProgress}
              onDescendHere={onDescendHere}
              onPush={onPush}
              onAscend={onDescend}
              weather={weather}
            />
          </Suspense>
        </SceneBoundary>

      <div className="map-labels" aria-hidden>
        <div ref={pinRef} className="map-label map-label-pin" style={{ opacity: 0 }}>
          <span>{name}</span>
        </div>
        <div ref={moonRef} className={`map-label map-label-moon${look.below ? ' is-below' : ''}`} style={{ opacity: 0 }}>
          <span>
            {t.map.moonTag} {Math.round(moonAz)}°
          </span>
        </div>
        <div ref={sunRef} className="map-label map-label-sun" style={{ opacity: 0 }}>
          <span>
            {t.map.sunTag} {Math.round(sunAz)}°
          </span>
        </div>
        <div ref={lookRef} className={`map-label map-label-look${look.below ? ' is-below' : ''}`} style={{ opacity: 0 }}>
          <div className="look-inner">
            <i aria-hidden />
            <span>{look.below ? (look.rise ? t.map.riseAt(fmtTime(look.rise, lang, place.tz)) : t.map.moonBelow) : t.map.moonUp}</span>
            <small>{deg(moonAz)}</small>
          </div>
        </div>
        {compassRefs.map((r, i) => (
          <div key={i} ref={r} className="map-label map-label-compass" style={{ opacity: 0 }}>
            <span>{t.compass[i * 4]}</span>
          </div>
        ))}
        {RING_LABELS.map((az, i) => (
          <div key={az} ref={ringRefs[i]} className={`map-label ring-label ${ringKind(az)}`} style={{ opacity: 0 }}>
            <span>{ringText(az)}</span>
          </div>
        ))}
        <div ref={markerRef} className={`moon-marker${look.below ? ' is-below' : ''}`} style={{ opacity: 0 }}>
          <i aria-hidden />
          <span>{markerText}</span>
        </div>
      </div>

      {mode !== 'hidden' && (
        <button
          ref={arrowRef}
          className={`moon-arrow${look.below ? ' is-below' : ''}`}
          style={{ opacity: 0, pointerEvents: 'none' }}
          onClick={() => setLookId((n) => n + 1)}
          aria-label={look.below ? t.ground.toRise : t.ground.toMoon}
          title={look.below ? t.ground.toRise : t.ground.toMoon}
        >
          <svg className="moon-arrow-chevron" viewBox="0 0 24 24" aria-hidden>
            <path d="M9 5l7 7-7 7" />
          </svg>
          <span className="moon-arrow-body">
            <MoonGlyph size={16} illumination={moon.illumination} limbAngle={moon.limbAngle} earthshine={0.1} />
            <span ref={arrowDegRef} className="moon-arrow-deg" />
          </span>
        </button>
      )}

      {mode === 'map' && (
        <div ref={pushRef} className="globe-near map-near" aria-hidden>
          <span>{touchDevice ? t.map.pushTouch : t.map.push}</span>
          <i />
        </div>
      )}

      {mode === 'map' && (
        <>
          <p className="map-hint">
            <span>{t.map.pickHint}</span>
            <span className="dim-text">{t.map.hint}</span>
          </p>

<InPanel slot={slot}>
          <div className="map-card">
            {/* 패널 안에선 위치·달 상태가 패널 첫머리에 있으니 행동 버튼만 */}
            {!slot && (
              <>
                <p className="eyebrow">{t.globe.place}</p>
                <p className="map-card-place">{name}</p>
                <p className={`map-card-status${look.below ? ' is-below' : ''}`}>
                  <i aria-hidden />
                  {status}
                </p>
              </>
            )}
            <div className="map-card-actions">
              <button className="btn-ghost" onClick={onExit}>
                <svg viewBox="0 0 16 16" aria-hidden>
                  <path d="M13 8H3M7 4L3 8l4 4" />
                </svg>
                <span>{t.map.toGlobe}</span>
              </button>
              <button className="btn-primary" onClick={onDescend}>
                <span>{t.map.descend}</span>
                <svg viewBox="0 0 16 16" aria-hidden>
                  <path d="M8 3v10M4 9l4 4 4-4" />
                </svg>
              </button>
            </div>
          </div>
</InPanel>

          <Legend className="map-legend">
            <li>
              <i className={`lg-moon-beam${look.below ? ' is-below' : ''}`} />
              {look.below ? t.map.legendMoonBelow : t.map.legendMoon}
            </li>
            <li>
              <i className="lg-sun-beam" />
              {t.map.legendSun}
            </li>
          </Legend>

          <p className="map-attr">{t.map.attribution}</p>
          {loading && (
            <p className="map-loading" role="status">
              <i aria-hidden />
              {t.map.loading(progress[0], progress[1])}
            </p>
          )}
        </>
      )}

      {mode === 'ground' && (
        <div className="ground-hud">
          <div className="ground-nav">
            <button className="ground-back" onClick={onExit}>
              <svg viewBox="0 0 16 16" aria-hidden>
                <circle cx="8" cy="8" r="6" />
                <path d="M2 8h12M8 2c2 2 2.6 3.8 2.6 6S10 12 8 14M8 2C6 4 5.4 5.8 5.4 8S6 12 8 14" />
              </svg>
              <span>{t.ground.toGlobe}</span>
            </button>
            <button className="ground-back" onClick={onUp}>
              <svg viewBox="0 0 16 16" aria-hidden>
                <path d="M2 4.5l4-1.5 4 1.5 4-1.5v8.5l-4 1.5-4-1.5-4 1.5zM6 3v8.5M10 4.5V13" />
              </svg>
              <span>{t.ground.toMap}</span>
            </button>
            <button className="ground-back" onClick={() => useApp.getState().setStage('lunar')}>
              <svg viewBox="0 0 16 16" aria-hidden>
                <path d="M10.5 2.2A6 6 0 1 0 13.8 10 4.8 4.8 0 0 1 10.5 2.2z" />
              </svg>
              <span>{t.moonwalk.enter}</span>
            </button>
          </div>
          <p className="fps-unlock" aria-hidden>{t.ground.unlock}</p>
          <p className={`ground-hint${interacted ? ' is-done' : ''}`}>{touchDevice ? t.ground.hintTouch : t.ground.hint}</p>
          <TimeScrubber />
          <div className="ground-controls">
            <div className="seg" role="group" aria-label={t.ground.sizeLabel} title={t.ground.emphasisNote}>
              <button aria-pressed={emphasis} onClick={() => setEmphasis(true)}>
                {t.ground.emphasis}
              </button>
              <button aria-pressed={!emphasis} onClick={() => setEmphasis(false)}>
                {t.ground.realSize}
              </button>
            </div>
            {gyroOk && (
              <button className={`gyro-btn${gyroOn ? ' is-on' : ''}`} aria-pressed={gyroOn} onClick={toggleGyro} title={gyroFail ? t.ground.gyroDenied : undefined}>
                <svg viewBox="0 0 16 16" aria-hidden>
                  <rect x="5" y="2" width="6" height="12" rx="1.4" />
                  <path d="M2 6a6 6 0 0 0 0 4M14 6a6 6 0 0 1 0 4" />
                </svg>
                <span>{gyroFail ? t.ground.gyroDenied : t.ground.gyro}</span>
              </button>
            )}
            {weather && (
              <p className="ground-wx" title={t.weather.source}>
                <span className="eyebrow">{t.weather.label}</span>
                <span className="ground-wx-val">
                  {t.weather.kinds[weather.kind]}
                  {weather.kind !== 'fog' && <span className="ground-wx-sub"> · {t.weather.cloud(Math.round(weather.cover * 100))}</span>}
                </span>
              </p>
            )}
            <p className="ground-fov">
              <span className="eyebrow">{t.ground.fov}</span>
              <span ref={fovRef} className="ground-fov-num" />
            </p>
          </div>
          <p className="ground-attr">{t.ground.attribution}</p>
        </div>
      )}

      {mode === 'descent' && (
        <div className="descent-hud">
          <p className="descent-alt">
            <span className="eyebrow">{t.map.altitude}</span>
            <span ref={altRef} className="descent-alt-num" />
          </p>
          <button className="btn-ghost descent-skip" onClick={() => setSkipId((n) => n + 1)}>
            {t.map.skip}
          </button>
        </div>
      )}
    </section>
  )
}
