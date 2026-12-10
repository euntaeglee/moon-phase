/**
 * M1 임시 무대 — 3D 씬(M2~M4)이 들어오기 전, 패널과 짝을 이루는 히어로.
 * 큰 위상 아이콘(실제 하늘 기울기 반영) + 위상 이름 + 지평선 방위 띠.
 */
import { compassIndex } from '../astro/events'
import { DICTS, useT } from '../i18n'
import { fmtClock, fmtFixed, fmtLongDate, fmtSignedDeg, fmtTzName } from '../i18n/format'
import { placeDisplayName, useApp, type Stage } from '../store/app'
import { useMoonNow } from './hooks'
import MoonGlyph from './MoonGlyph'

export function TopBar() {
  const t = useT()
  const lang = useApp((s) => s.lang)
  const setLang = useApp((s) => s.setLang)
  const openScience = useApp((s) => s.setScience)
  const place = useApp((s) => s.place)
  const live = useApp((s) => s.fixedTime === null)
  const now = new Date(useApp((s) => s.now))
  const m = useMoonNow()

  const lat = `${Math.abs(place.lat).toFixed(2)}°${place.lat >= 0 ? 'N' : 'S'}`
  const lon = `${Math.abs(place.lon).toFixed(2)}°${place.lon >= 0 ? 'E' : 'W'}`

  return (
    <header className="topbar">
      <div className="wordmark">
        <MoonGlyph size={18} illumination={m.illumination} limbAngle={m.limbAngle} earthshine={0.12} />
        <span>MOON</span>
      </div>
      <div className="place">
        <span className="place-name">{placeDisplayName(place, t.location.default) ?? t.location.unnamed}</span>
        <span className="coords">
          {lat} {lon}
        </span>
      </div>
      <StageNav />
      <div className="topbar-right">
        <button className="sci-open" onClick={() => openScience('phases')} aria-haspopup="dialog">
          <svg viewBox="0 0 16 16" aria-hidden>
            <circle cx="8" cy="8" r="5.5" />
            <path d="M8 2.5a5.5 5.5 0 0 1 0 11a3.2 5.5 0 0 0 0-11z" />
          </svg>
          <span>{t.science.open}</span>
        </button>
        <div className="clock">
          {live && <span className="live-dot" aria-label={t.time.live} />}
          <span className="clock-date">{fmtLongDate(now, lang, place.tz)}</span>
          <span className="clock-time">{fmtClock(now, lang, place.tz)}</span>
          <span className="clock-tz">{fmtTzName(now, lang, place.tz)}</span>
        </div>
        <div className="lang" role="group" aria-label="Language">
          {(['ko', 'en'] as const).map((l) => (
            <button key={l} aria-pressed={lang === l} onClick={() => setLang(l)}>
              {l === 'ko' ? '한' : 'EN'}
            </button>
          ))}
        </div>
      </div>
    </header>
  )
}

export function Hero() {
  const t = useT()
  const lang = useApp((s) => s.lang)
  const other = DICTS[lang === 'ko' ? 'en' : 'ko']
  const m = useMoonNow()

  return (
    <section className="hero">
      <div className="hero-moon">
        <MoonGlyph
          detailed
          size={520}
          illumination={m.illumination}
          limbAngle={m.limbAngle}
          earthshine={m.illumination < 0.3 ? 0.06 : 0.03}
          title={t.phase[m.phase]}
          className="hero-glyph"
        />
      </div>
      <div className="hero-text">
        <p className="eyebrow">{t.meta.tagline}</p>
        <h1 className={`phase-name phase-name-${lang}`}>{t.phase[m.phase]}</h1>
        <p className={`phase-sub phase-sub-${lang === 'ko' ? 'en' : 'ko'}`}>{other.phase[m.phase]}</p>
        <p className="hero-illum">
          <span className="num-xl">{fmtFixed(m.illumination * 100, 1, lang)}</span>
          <span className="unit">%</span>
          <span className="hero-illum-label">{t.panel.illumination}</span>
        </p>
      </div>
    </section>
  )
}

/** 지평선 방위 띠: 0~360° 눈금, N/E/S/W, 달 위치 마커 (지평선 아래면 점선) */
export function HorizonStrip() {
  const t = useT()
  const m = useMoonNow()
  const az = m.horizon.azimuth
  const alt = m.horizon.altitude
  const up = alt > 0
  const W = 1440
  const x = (deg: number) => (deg / 360) * W
  const cardinal = [0, 4, 8, 12]

  return (
    <div className="horizon" aria-label={`${t.panel.azimuth} ${az.toFixed(0)}° · ${t.panel.altitude} ${alt.toFixed(0)}°`}>
      <svg viewBox={`0 0 ${W} 56`} preserveAspectRatio="none" className="horizon-svg" aria-hidden>
        <line x1={0} x2={W} y1={28} y2={28} className="hz-line" />
        {Array.from({ length: 73 }, (_, i) => i * 5).map((d) => (
          <line key={d} x1={x(d)} x2={x(d)} y1={28} y2={d % 45 === 0 ? 40 : d % 15 === 0 ? 35 : 32} className="hz-tick" />
        ))}
        <g className={up ? 'hz-moon' : 'hz-moon hz-moon-below'}>
          <line x1={x(az)} x2={x(az)} y1={up ? 4 : 28} y2={up ? 28 : 52} />
          <circle cx={x(az)} cy={up ? 4 : 52} r={3.5} />
        </g>
      </svg>
      <div className="horizon-labels" aria-hidden>
        {cardinal.map((ci) => (
          <span key={ci} style={{ left: `${(ci * 22.5 * 100) / 360}%` }}>
            {t.compass[ci]}
          </span>
        ))}
        <span className="hz-moon-label" style={{ left: `${(az * 100) / 360}%` }}>
          {t.compass[compassIndex(az)]} {az.toFixed(0)}° · {fmtSignedDeg(alt, 0)}
        </span>
      </div>
    </div>
  )
}

/** 단계 표시(브레드크럼) — 지구 · 지도 · 하늘 */
export function StageNav() {
  const t = useT()
  const stage = useApp((s) => s.stage)
  const setStage = useApp((s) => s.setStage)
  const items: { key: string; label: string; stage: Stage | null }[] = [
    { key: 'globe', label: t.stages.globe, stage: 'globe' },
    { key: 'map', label: t.stages.map, stage: 'map' },
    // 지도에서 '하늘'을 누르면 하강 연출로
    { key: 'sky', label: t.stages.sky, stage: stage === 'map' ? 'descent' : 'ground' },
    { key: 'moon', label: t.stages.moon, stage: 'lunar' },
  ]
  const current = stage === 'ground' || stage === 'descent' ? 'sky' : stage === 'map' ? 'map' : stage === 'lunar' ? 'moon' : 'globe'
  return (
    <nav className="stage-nav" aria-label={t.stages.nav}>
      {items.map((it, i) => (
        <span key={it.key} className="stage-nav-item">
          {i > 0 && <i className="stage-nav-sep" aria-hidden />}
          <button
            aria-current={current === it.key ? 'step' : undefined}
            disabled={stage === 'intro' || stage === 'descent'}
            onClick={() => current !== it.key && it.stage && (it.stage === 'lunar' ? useApp.getState().goMoon() : setStage(it.stage))}
          >
            <i className="stage-nav-dot" aria-hidden />
            {it.label}
          </button>
        </span>
      ))}
    </nav>
  )
}
