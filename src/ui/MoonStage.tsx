/**
 * LUNAR 단계 — 달 표면 걷기 (지연 로드). 지형·하늘은 MoonScene, 여기선 HUD:
 * 돌아가기 · 착륙 지점 · 해/지구 고도와 지구 위상 · 화면 밖 지구 방향 표시 · 시간 이동.
 */
import { type CSSProperties, Component, type ReactNode, Suspense, lazy, useCallback, useMemo, useRef, useState } from 'react'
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
import { InPanel, usePanelSlot } from './panelSlot'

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
  const es = info?.earthScreen

  return (
    <section className="map-stage lunar-stage" aria-label={t.moonwalk.title} data-active>
      {webgl ? (
        <Boundary fallback={<div className="map-fallback">{t.moonwalk.title}</div>}>
          <Suspense fallback={<div className="lunar-loading" aria-hidden />}>
            <MoonScene key={site} siteKey={site} onInfo={setInfo} controls={controls} onInteract={onInteract} />
          </Suspense>
        </Boundary>
      ) : (
        <div className="map-fallback">{t.moonwalk.title}</div>
      )}

      {/* 지구 표식: 화면 안이면 아래에 이름·위상, 밖이면 달 방향 표시와 같은 빛나는 표식(실사 지구 + 고리 + 빛줄기 화살표) */}
      {es && earthUp && es.on && (
        <div className="lunar-earth is-on" style={{ left: `${(es.x * 0.5 + 0.5) * 100}%`, top: `calc(${(0.5 - es.y * 0.5) * 100}% + ${Math.round(es.rpx)}px)` }}>
          <span>
            {t.moonwalk.earth} · {t.moonwalk.earthPhase(Math.round(s!.earthIllum * 100))}
          </span>
        </div>
      )}
      {es && earthUp && !es.on && (
        <button
          className="moon-arrow lunar-earth-arrow"
          style={{ ...edgePos(es.angle), ['--a' as string]: `${(-es.angle).toFixed(3)}rad` }}
          onClick={() => controls.current?.lookAtEarth()}
          aria-label={t.moonwalk.lookEarth}
          title={t.moonwalk.lookEarth}
        >
          <BeaconInner
            icon={<TexEarth size={40} sun={phaseSun((Math.acos(1 - 2 * s!.earthIllum) * 180) / Math.PI)} />}
            label={
              <>
                <b>{t.moonwalk.earth}</b>
                <span className="moon-arrow-deg">{t.moonwalk.earthPhase(Math.round(s!.earthIllum * 100))}</span>
              </>
            }
          />
        </button>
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
        <p className="ground-attr">{t.moonwalk.note}</p>
      </div>
    </section>
  )
}

/** 화면 가장자리 위치 (각도: 화면 오른쪽 = 0, 위 = +) */
function edgePos(a: number): CSSProperties {
  const c = Math.cos(a), s = Math.sin(a)
  // 표식(아이콘 56px + 화살표·라벨)이 잘리지 않게 가장자리에서 넉넉히 안쪽
  const k = 1 / Math.max(Math.abs(c) / 0.74, Math.abs(s) / 0.56)
  return { left: `${(0.5 + c * k * 0.5) * 100}%`, top: `${(0.5 - s * k * 0.5) * 100}%` }
}
