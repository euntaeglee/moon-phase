/**
 * LUNAR 단계 — 달 표면 걷기 (지연 로드). 지형·하늘은 MoonScene, 여기선 HUD:
 * 돌아가기 · 착륙 지점 · 해/지구 고도와 지구 위상 · 화면 밖 지구 방향 표시 · 시간 이동.
 */
import { Component, type ReactNode, Suspense, lazy, useCallback, useMemo, useRef, useState } from 'react'
import { LUNAR_SITES } from '../astro/onMoon'
import { compassIndex } from '../astro/events'
import { useT } from '../i18n'
import { fmtInt } from '../i18n/format'
import type { MoonControls, MoonInfo } from '../scenes/Moon/MoonScene'
import { useApp } from '../store/app'
import { hasWebGL } from './GlobeStage'
import TimeScrubber from './TimeScrubber'
import { BeaconInner } from './Beacon'
import { TexEarth, phaseSun } from './science/TexSphere'
import { InPanel, StageCredits, usePanelSlot } from './panelSlot'

const MoonScene = lazy(() => import('../scenes/Moon/MoonScene'))

class Boundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

export default function MoonStage() {
  const t = useT()
  const slot = usePanelSlot()
  const lang = useApp((s) => s.lang)
  const [site, setSite] = useState(LUNAR_SITES[0].key)
  const [info, setInfo] = useState<MoonInfo | null>(null)
  const [interacted, setInteracted] = useState(false)
  const controls = useRef<MoonControls | null>(null)
  const onInteract = useCallback(() => setInteracted(true), [])
  const touch = useMemo(() => window.matchMedia?.('(pointer: coarse)').matches ?? false, [])
  const [webgl] = useState(hasWebGL)

  const s = info?.sky
  const deg = (v: number) => `${Math.round(v)}°`
  const dir = (az: number) => t.compass[compassIndex(az)]
  const walked = info ? (info.walked < 1000 ? `${fmtInt(info.walked, lang)} m` : `${(info.walked / 1000).toFixed(2)} km`) : ''
  const earthUp = s ? s.earthAlt > -0.5 : false
  // WebGL 컨텍스트를 잃으면 잠시 뒤 장면을 새로 띄움 (최대 3번)
  const [gen, setGen] = useState(0)
  const onLost = useCallback(() => {
    window.setTimeout(() => setGen((g) => (g < 3 ? g + 1 : g)), 400)
  }, [])
  const earthTag = useRef<HTMLDivElement>(null)
  const earthBeacon = useRef<HTMLButtonElement>(null)
  const earthMarks = useMemo(() => ({ beacon: earthBeacon, tag: earthTag }), [])
  // 지구 구슬은 위상이 1% 바뀔 때만 다시 그림 (CPU 렌더)
  const earthPct = s ? Math.round(s.earthIllum * 100) : 0
  const earthIcon = useMemo(() => <TexEarth size={40} sun={phaseSun((Math.acos(1 - 2 * (earthPct / 100)) * 180) / Math.PI)} />, [earthPct])

  return (
    <section className="map-stage lunar-stage" aria-label={t.moonwalk.title} data-active>
      {webgl ? (
        <Boundary fallback={<div className="map-fallback">{t.moonwalk.title}</div>}>
          <Suspense fallback={<div className="lunar-loading" aria-hidden />}>
            <MoonScene key={`${site}-${gen}`} siteKey={site} onInfo={setInfo} controls={controls} onInteract={onInteract} earthMarks={earthMarks} onLost={onLost} />
          </Suspense>
        </Boundary>
      ) : (
        <div className="map-fallback">{t.moonwalk.title}</div>
      )}

      {/* 지구 표식: 화면 안이면 아래에 이름·위상, 밖이면 달 방향 표시와 같은 빛나는 표식. 위치는 씬이 매 프레임 직접 옮김 */}
      {s && earthUp && (
        <>
          <div ref={earthTag} className="lunar-earth is-on" style={{ opacity: 0 }}>
            <span>
              {t.moonwalk.earth} · {t.moonwalk.earthPhase(earthPct)}
            </span>
          </div>
          <button
            ref={earthBeacon}
            className="moon-arrow lunar-earth-arrow"
            style={{ opacity: 0, pointerEvents: 'none' }}
            onClick={() => controls.current?.lookAtEarth()}
            aria-label={t.moonwalk.lookEarth}
            title={t.moonwalk.lookEarth}
          >
            <BeaconInner
              icon={earthIcon}
              label={
                <>
                  <b>{t.moonwalk.earth}</b>
                  <span className="moon-arrow-deg">{t.moonwalk.earthPhase(earthPct)}</span>
                </>
              }
            />
          </button>
        </>
      )}

      <div className="ground-hud lunar-hud">
        <div className="ground-nav">
          {earthUp && (
            <button className="ground-back" onClick={() => controls.current?.lookAtEarth()}>
              <svg viewBox="0 0 16 16" aria-hidden>
                <circle cx="8" cy="8" r="5.5" />
                <path d="M8 2.5a5.5 5.5 0 0 1 0 11" />
              </svg>
              <span>{t.moonwalk.lookEarth}</span>
            </button>
          )}
        </div>
        <p className={`ground-hint${interacted ? ' is-done' : ''}`}>{touch ? t.moonwalk.hintTouch : t.moonwalk.hint}</p>

        {/* 착륙지·해·지구 정보는 정보 패널 안으로 (모바일은 하단 시트) — 화면을 가리지 않게 */}
        <InPanel slot={slot}>
        <div className="lunar-card">
          <p className="eyebrow">{t.moonwalk.title}</p>
          <label className="lunar-site">
            <span className="sr-only">{t.moonwalk.site}</span>
            <select value={site} onChange={(e) => setSite(e.target.value)}>
              {LUNAR_SITES.map((x) => (
                <option key={x.key} value={x.key}>
                  {t.moonwalk.sites[x.key]}
                </option>
              ))}
            </select>
          </label>
          {s && (
            <dl className="lunar-read">
              <div>
                <dt>{t.moonwalk.sun}</dt>
                <dd>{s.sunAlt > -0.3 ? `${deg(s.sunAlt)} · ${dir(Math.atan2(s.sun[0], -s.sun[2]) / (Math.PI / 180))}` : t.moonwalk.sunDown}</dd>
              </div>
              <div>
                <dt>{t.moonwalk.earth}</dt>
                <dd>
                  {earthUp ? `${deg(s.earthAlt)} · ${dir(s.earthAz)} · ${t.moonwalk.earthPhase(Math.round(s.earthIllum * 100))}` : t.moonwalk.earthBelow}
                </dd>
              </div>
            </dl>
          )}
          {s && s.sunAlt < s.litAlt - 0.5 && <p className="lunar-sub lunar-lifted">{t.moonwalk.lifted}</p>}
          <p className="lunar-sub">
            {t.moonwalk.gravity}
            {info && info.walked > 1 && <> · {t.moonwalk.walked(walked)}</>}
          </p>
        </div>
        </InPanel>
        <TimeScrubber />
        <StageCredits>{t.moonwalk.note}</StageCredits>
      </div>
    </section>
  )
}
