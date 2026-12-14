/**
 * 달의 과학 — 챕터별 다이어그램 (SVG). 값은 모두 src/astro 결과.
 * 조작(드래그·슬라이더) 대신 '지금 상태'에서 시작해 스스로 천천히 반복 재생된다 (사용자 결정 2026-12-14).
 * 아래 진행 막대는 지금 어디쯤인지 보여 주는 표시일 뿐 조작하지 않는다.
 */
import { useEffect, useMemo, useState } from 'react'
import { brightLimbAngle, getMoonState, quartersBetween } from '../../astro/moon'
import { SIDEREAL_MONTH, meanRiseDelay, moonEclipticLatitude, moonriseSeries, nextApsides, nextEclipses, librationTrack } from '../../astro/science'
import { zonedParts } from '../../astro/time'
import type { ScienceDict } from '../../content/science/ko'
import { fmtShortDate, fmtTime } from '../../i18n/format'
import type { Lang, Place } from '../../store/app'
import { SvgSphere, TexEarth, TexMoon } from './TexSphere'

export interface DiagramProps {
  now: Date
  place: Place
  lang: Lang
  sci: ScienceDict
  resetId: number
}

const DEG = Math.PI / 180
const illumOf = (e: number) => (1 - Math.cos(e * DEG)) / 2
const SYNODIC = 29.530588853

/** 지금 이각(°) 0~360 */
function nowElong(now: Date) {
  return getMoonState(now, { lat: 0, lon: 0 }).elongation
}

const REDUCED = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/**
 * start에서 시작해 [min, max)를 period초에 한 바퀴씩 계속 도는 값 (약 30fps로 갱신).
 * resetId가 바뀌면 다시 start부터. 움직임 줄이기 설정이면 start에 멈춤.
 */
function useLoop(start: number, min: number, max: number, period: number, resetId: number): number {
  const [v, setV] = useState(start)
  useEffect(() => {
    if (REDUCED) return setV(start)
    let raf = 0
    let last = 0
    const t0 = performance.now()
    const span = max - min
    const step = (ts: number) => {
      raf = requestAnimationFrame(step)
      if (ts - last < 33) return
      last = ts
      const x = (start - min + ((ts - t0) / 1000 / period) * span) % span
      setV(min + x)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetId, min, max, period])
  return v
}

/** 진행 표시 (조작 불가) — 지금 루프가 어디쯤인지 */
function Progress({ value, min, max, marks }: { value: number; min: number; max: number; marks?: { at: number; label: string }[] }) {
  const pct = ((value - min) / (max - min)) * 100
  return (
    <div className="sd-slider sd-progress" aria-hidden>
      <div className="sd-track">
        <i className="sd-fill" style={{ width: `${pct}%` }} />
        <i className="sd-thumb" style={{ left: `${pct}%` }} />
      </div>
      {marks && (
        <div className="sd-marks">
          {marks.map((m) => (
            <span key={m.label} style={{ left: `${((m.at - min) / (max - min)) * 100}%` }}>
              {m.label}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

/* ───────── 1. 위상 ───────── */
export function PhasesDiagram({ now, place, sci, resetId }: DiagramProps) {
  const e0 = useMemo(() => nowElong(now), []) // eslint-disable-line react-hooks/exhaustive-deps
  const e = useLoop(e0, 0, 360, 14, resetId)
  const cx = 150, cy = 150, R = 105
  // 위에서 본 궤도: 해는 왼쪽, 달은 반시계 방향. 삭(0°)이면 해 쪽(왼쪽)
  const th = (180 + e) * DEG
  const mx = cx + Math.cos(th) * R, my = cy - Math.sin(th) * R
  const k = illumOf(e)
  return (
    <div className="sd sd-two">
      <svg viewBox="0 0 300 300" className="sd-svg" role="img" aria-label={sci.chapters.phases.hint}>
        {[-60, -30, 0, 30, 60].map((y) => (
          <line key={y} x1={2} x2={26} y1={cy + y} y2={cy + y} className="sd-sunray" />
        ))}
        <circle cx={cx} cy={cy} r={R} className="sd-orbit" />
        {[0, 90, 180, 270].map((q) => {
          const a = (180 + q) * DEG
          return <circle key={q} cx={cx + Math.cos(a) * R} cy={cy - Math.sin(a) * R} r={2} className="sd-tick" />
        })}
        <SvgSphere x={cx} y={cy} r={22} kind="earth" sun={[-1, 0, 0.1]} lon0={place.lon} />
        <line x1={cx} y1={cy} x2={mx} y2={my} className="sd-guide" />
        <SvgSphere x={mx} y={my} r={12} kind="moon" sun={[-1, 0, 0.1]} />
        <circle cx={mx} cy={my} r={18} className="sd-handle" />
      </svg>
      <div className="sd-side">
        <TexMoon size={170} e={e} shine={0.1} className="sd-hero-moon" />
        <p className="sd-read">
          <span>{e.toFixed(0)}°</span>
          <small>{(k * 100).toFixed(0)}%</small>
        </p>
      </div>
    </div>
  )
}

/* ───────── 2. 삭망월 vs 항성월 ───────── */
export function MonthsDiagram({ now, sci, resetId }: DiagramProps) {
  const c = sci.chapters.months
  const ageNow = useMemo(() => (nowElong(now) / 360) * SYNODIC, [now])
  const d = useLoop(ageNow, 0, 30, 12, resetId)
  // 해 중심 큰 원호 위의 지구 (30일 ≈ 29.6°) — 비율은 실제 그대로
  const sx = 40, sy = 260, R = 360
  const a0 = -62 * DEG
  const ea = a0 + (d / 365.256) * 2 * Math.PI
  const ex = sx + Math.cos(ea) * R, ey = sy + Math.sin(ea) * R
  // 달: 0일째 해 쪽(삭). 별 기준 각속도 360/27.32
  const sunDir0 = Math.atan2(sy - (sy + Math.sin(a0) * R), sx - (sx + Math.cos(a0) * R))
  const ma = sunDir0 + (d / SIDEREAL_MONTH) * 2 * Math.PI
  const r = 46
  const mx = ex + Math.cos(ma) * r, my = ey + Math.sin(ma) * r
  const sunDir = Math.atan2(sy - ey, sx - ex)
  const e = (((ma - sunDir) / DEG) % 360 + 360) % 360
  return (
    <div className="sd sd-two">
      {/* 지구가 궤도 위쪽(해 기준 −62°)까지 가고 달 궤도(r 46)도 그 위로 나가므로 그만큼 위를 포함 */}
      <svg viewBox="0 -120 420 420" className="sd-svg" role="img" aria-label={c.hint}>
        <circle cx={sx} cy={sy} r={16} className="sd-sun" />
        <path d={`M${sx + Math.cos(a0) * R} ${sy + Math.sin(a0) * R} A${R} ${R} 0 0 1 ${sx + Math.cos(a0 + 0.62) * R} ${sy + Math.sin(a0 + 0.62) * R}`} className="sd-orbit" />
        {/* 먼 별 방향 (고정) */}
        <line x1={ex} y1={ey} x2={ex + Math.cos(sunDir0) * 120} y2={ey + Math.sin(sunDir0) * 120} className="sd-star-line" />
        <line x1={ex} y1={ey} x2={sx} y2={sy} className="sd-guide" />
        <circle cx={ex} cy={ey} r={r} className="sd-orbit sd-orbit-sm" />
        <SvgSphere x={ex} y={ey} r={10} kind="earth" sun={[Math.cos(sunDir), -Math.sin(sunDir), 0.1]} />
        <SvgSphere x={mx} y={my} r={6.5} kind="moon" sun={[Math.cos(Math.atan2(sy - my, sx - mx)), -Math.sin(Math.atan2(sy - my, sx - mx)), 0.1]} />
      </svg>
      <div className="sd-side">
        <TexMoon size={130} e={e} />
        <p className="sd-read">
          <span>{c.day(d.toFixed(1))}</span>
        </p>
      </div>
      <Progress value={d} min={0} max={30} marks={[{ at: SIDEREAL_MONTH, label: '27.3' }, { at: SYNODIC, label: '29.5' }]} />
      <ul className="sd-legend">
        <li className="is-star">{c.sidereal}</li>
        <li className="is-sun">{c.synodic}</li>
      </ul>
    </div>
  )
}

/* ───────── 3. 월출 지연 ───────── */
export function RiseLaterDiagram({ now, place, lang, sci }: DiagramProps) {
  const c = sci.chapters.riseLater
  const series = useMemo(() => moonriseSeries(now, 15, place, place.tz), [now, place])
  const delay = Math.round(meanRiseDelay(series))
  const W = 420, H = 260, L = 36, B = 30
  const x = (i: number) => L + (i / 14) * (W - L - 12)
  const y = (h: number) => 12 + (h / 24) * (H - B - 12)
  const pts = series.map((s, i) => {
    if (!s.rise) return null
    const p = zonedParts(s.rise, place.tz)
    return { i, h: p.hour + p.minute / 60, s }
  })
  return (
    <div className="sd">
      <svg viewBox={`0 0 ${W} ${H}`} className="sd-svg" role="img" aria-label={c.hint}>
        {[0, 6, 12, 18, 24].map((h) => (
          <g key={h}>
            <line x1={L} x2={W - 8} y1={y(h)} y2={y(h)} className="sd-grid" />
            <text x={L - 6} y={y(h) + 3} className="sd-axis" textAnchor="end">
              {String(h).padStart(2, '0')}
            </text>
          </g>
        ))}
        {pts.map((p, k) => {
          const q = pts[k + 1]
          return p && q && q.h > p.h ? <line key={`l${k}`} x1={x(p.i)} y1={y(p.h)} x2={x(q.i)} y2={y(q.h)} className="sd-path" /> : null
        })}
        {pts.map((p) =>
          p ? (
            <g key={p.i}>
              <circle cx={x(p.i)} cy={y(p.h)} r={p.i === 0 ? 5 : 3.2} className={p.i === 0 ? 'sd-dot-now' : 'sd-dot'} />
              {p.i % 2 === 0 && (
                <text x={x(p.i)} y={y(p.h) - 9} className="sd-label" textAnchor="middle">
                  {fmtTime(p.s.rise!, lang, place.tz)}
                </text>
              )}
            </g>
          ) : null,
        )}
        {series.map((s, i) =>
          i % 2 === 0 ? (
            // 첫 칸만 월/일, 나머지는 날짜 숫자만 (좁은 화면에서 겹치거나 잘리지 않게)
            <text key={i} x={x(i)} y={H - 10} className="sd-axis" textAnchor={i === 0 ? 'start' : 'middle'}>
              {i === 0 ? `${zonedParts(s.day, place.tz).month}/${zonedParts(s.day, place.tz).day}` : zonedParts(s.day, place.tz).day}
            </text>
          ) : null,
        )}
      </svg>
      <p className="sd-caption">{Number.isFinite(delay) ? c.delay(delay) : c.none}</p>
    </div>
  )
}

/* ───────── 4. 위상과 뜨는 시간 ───────── */
export function PhaseRiseDiagram({ now, sci, resetId }: DiagramProps) {
  const c = sci.chapters.phaseRise
  const e0 = useMemo(() => nowElong(now), []) // eslint-disable-line react-hooks/exhaustive-deps
  const e = useLoop(e0, 0, 360, 14, resetId)
  const cx = 150, cy = 150, R = 110
  // 24시간 원: 위 = 정오, 아래 = 자정, 시계 방향
  const at = (h: number, r = R) => {
    const a = ((h - 12) / 24) * 2 * Math.PI
    return [cx + Math.sin(a) * r, cy - Math.cos(a) * r]
  }
  const rise = (6 + e / 15) % 24
  const set = (18 + e / 15) % 24
  const arc = (h0: number, h1: number, r: number) => {
    const span = ((h1 - h0) % 24 + 24) % 24
    const [x0, y0] = at(h0, r), [x1, y1] = at(h0 + span, r)
    return `M${x0} ${y0} A${r} ${r} 0 ${span > 12 ? 1 : 0} 1 ${x1} ${y1}`
  }
  const hh = (h: number) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60) % 60).padStart(2, '0')}`
  return (
    <div className="sd sd-two">
      <svg viewBox="0 0 300 300" className="sd-svg" role="img" aria-label={c.hint}>
        <circle cx={cx} cy={cy} r={R} className="sd-orbit" />
        {Array.from({ length: 24 }, (_, h) => {
          const [x0, y0] = at(h, R - 4), [x1, y1] = at(h, R + (h % 6 === 0 ? 8 : 4))
          return <line key={h} x1={x0} y1={y0} x2={x1} y2={y1} className="sd-tick-line" />
        })}
        <path d={arc(6, 18, R - 16)} className="sd-arc-sun" />
        <path d={arc(rise, set, R - 28)} className="sd-arc-moon" />
        {(() => {
          const [nx, ny] = at(12, R + 22), [mx, my] = at(0, R + 22)
          return (
            <>
              <text x={nx} y={ny + 4} className="sd-axis" textAnchor="middle">{c.noon}</text>
              <text x={mx} y={my + 4} className="sd-axis" textAnchor="middle">{c.midnight}</text>
            </>
          )
        })()}
        {(() => {
          const [rx, ry] = at(rise, R - 28), [sx2, sy2] = at(set, R - 28)
          return (
            <>
              <circle cx={rx} cy={ry} r={5} className="sd-dot-now" />
              <circle cx={sx2} cy={sy2} r={4} className="sd-dot" />
            </>
          )
        })()}
      </svg>
      <div className="sd-side">
        <TexMoon size={130} e={e} />
        <p className="sd-read">
          <span>
            {c.rise} {hh(rise)}
          </span>
          <small>
            {c.set} {hh(set)}
          </small>
        </p>
      </div>
      <Progress value={e} min={0} max={360} marks={[{ at: 0, label: '●' }, { at: 90, label: '◐' }, { at: 180, label: '○' }, { at: 270, label: '◑' }]} />
    </div>
  )
}

/* ───────── 5. 칭동 ───────── */
export function LibrationDiagram({ now, sci }: DiagramProps) {
  const c = sci.chapters.libration
  const track = useMemo(() => librationTrack(now, 30, 0.5), [now])
  const S = 300, cx = 150, cy = 150, k = 13 // px per degree
  const p = (lon: number, lat: number) => [cx + lon * k, cy - lat * k]
  const path = track.map((t, i) => `${i ? 'L' : 'M'}${p(t.lon, t.lat).join(' ')}`).join('')
  const cur = track[0]
  return (
    <div className="sd sd-two">
      <svg viewBox={`0 0 ${S} ${S}`} className="sd-svg" role="img" aria-label={c.hint}>
        <circle cx={cx} cy={cy} r={10 * k} className="sd-moon-face" />
        {[-8, -4, 0, 4, 8].map((g) => (
          <g key={g}>
            <line x1={cx + g * k} x2={cx + g * k} y1={cy - 9 * k} y2={cy + 9 * k} className="sd-grid" />
            <line y1={cy + g * k} y2={cy + g * k} x1={cx - 9 * k} x2={cx + 9 * k} className="sd-grid" />
          </g>
        ))}
        <path d={path} className="sd-path" />
        {track.filter((_, i) => i % 4 === 0).map((t) => {
          const [x, y] = p(t.lon, t.lat)
          return <circle key={t.date.getTime()} cx={x} cy={y} r={2.2} className="sd-dot" />
        })}
        <circle cx={p(cur.lon, cur.lat)[0]} cy={p(cur.lon, cur.lat)[1]} r={6} className="sd-dot-now" />
        <text x={cx + 9 * k} y={cy - 4} className="sd-axis" textAnchor="end">+8°</text>
        <text x={cx + 4} y={cy - 8.4 * k} className="sd-axis">+8°</text>
      </svg>
      <div className="sd-side">
        <p className="sd-read">
          <span>
            {c.lon} {cur.lon >= 0 ? '+' : '−'}
            {Math.abs(cur.lon).toFixed(1)}°
          </span>
          <small>
            {c.lat} {cur.lat >= 0 ? '+' : '−'}
            {Math.abs(cur.lat).toFixed(1)}°
          </small>
        </p>
      </div>
    </div>
  )
}

/* ───────── 6. 북반구·남반구 ───────── */
const CITIES = [
  { key: 'seoul', lat: 37.5665, lon: 126.978 },
  { key: 'singapore', lat: 1.3521, lon: 103.8198 },
  { key: 'sydney', lat: -33.8688, lon: 151.2093 },
] as const

export function HemispheresDiagram({ now, sci, resetId }: DiagramProps) {
  const c = sci.chapters.hemispheres
  // 삭 무렵엔 셋 다 보이지 않으니, 날짜를 넘겨 볼 수 있게 (0 = 지금)
  // 하루씩 또박또박 (하루 ≈ 1.6 s) — 세 도시의 달이 같은 날 어떻게 다른지 읽을 시간
  const dayF = useLoop(0, 0, 29.5, 48, resetId)
  const days = Math.floor(dayF)
  const items = useMemo(
    () =>
      CITIES.map((city) => {
        const m = getMoonState(new Date(now.getTime() + days * 86400e3), city)
        return { ...city, k: m.illumination, limb: brightLimbAngle(m.direction, m.sunDirection), below: m.horizon.altitude < 0 }
      }),
    [now, days],
  )
  return (
    <div className="sd">
      <div className="sd sd-row">
        {items.map((it) => (
          <figure key={it.key} className={`sd-city${it.below ? ' is-below' : ''}`}>
            <TexMoon size={130} k={it.k} limbAngle={it.limb} shine={0.1} />
            <figcaption>
              <b>{c.cities[it.key]}</b>
              <small>
                {it.lat >= 0 ? `${it.lat.toFixed(0)}°N` : `${(-it.lat).toFixed(0)}°S`}
                {it.below ? ` · ${c.below}` : ''}
              </small>
            </figcaption>
          </figure>
        ))}
      </div>
      <p className="sd-caption">{c.later(Math.floor(days))}</p>
      <Progress value={dayF} min={0} max={29.5} />
    </div>
  )
}

/* ───────── 7. 지구조 ───────── */
export function EarthshineDiagram({ now, sci, resetId }: DiagramProps) {
  const c = sci.chapters.earthshine
  const e0 = useMemo(() => nowElong(now), []) // eslint-disable-line react-hooks/exhaustive-deps
  const e = useLoop(e0, 0, 360, 14, resetId)
  const k = illumOf(e)
  const earthK = 1 - k
  return (
    <div className="sd sd-two">
      <div className="sd-pair">
        <figure>
          <TexMoon size={160} e={e} shine={0.04 + 0.5 * earthK ** 2} />
          <figcaption>{c.weSee}</figcaption>
        </figure>
        <figure>
          {/* 달에서 본 지구: 반대 위상 (밝은 쪽도 반대) */}
          <TexEarth size={130} sun={[-Math.sin(e * DEG), 0, Math.cos(e * DEG)]} />
          <figcaption>
            {c.moonSees} · {(earthK * 100).toFixed(0)}%
          </figcaption>
        </figure>
      </div>
      <Progress value={e} min={0} max={360} />
    </div>
  )
}

/* ───────── 8. 근지점·원지점 ───────── */
export function PerigeeDiagram({ now, lang, place, sci }: DiagramProps) {
  const c = sci.chapters.perigee
  const aps = useMemo(() => nextApsides(now, 4), [now])
  const dist = useMemo(() => getMoonState(now, place).distanceKm, [now, place])
  const per = aps.find((a) => a.kind === 'perigee')!
  const apo = aps.find((a) => a.kind === 'apogee')!
  const base = 84 * 356500 // 반지름 px × km
  const r = (km: number) => base / km
  return (
    <div className="sd">
      <svg viewBox="0 0 420 260" className="sd-svg" role="img" aria-label={c.hint}>
        <SvgSphere x={110} y={120} r={r(per.distanceKm)} kind="moon" sun={[0.12, 0.08, 1]} className="sd-tex-moon" />
        <SvgSphere x={310} y={120} r={r(apo.distanceKm)} kind="moon" sun={[0.12, 0.08, 1]} className="sd-tex-moon" />
        <circle cx={310} cy={120} r={r(per.distanceKm)} className="sd-ring-dashed" />
        <circle cx={110} cy={120} r={r(dist)} className="sd-ring-now" />
        <text x={110} y={232} className="sd-label" textAnchor="middle">
          {c.perigee} · {fmtShortDate(per.date, lang, place.tz)} · {Math.round(per.distanceKm).toLocaleString()} km
        </text>
        <text x={310} y={232} className="sd-label" textAnchor="middle">
          {c.apogee} · {fmtShortDate(apo.date, lang, place.tz)} · {Math.round(apo.distanceKm).toLocaleString()} km
        </text>
      </svg>
      <p className="sd-caption">
        <i className="sd-key-now" /> {c.now} {Math.round(dist).toLocaleString()} km · {c.diff(Math.round((apo.distanceKm / per.distanceKm - 1) * 100))}
      </p>
    </div>
  )
}

/* ───────── 9. 식 ───────── */
export function EclipsesDiagram({ now, lang, place, sci }: DiagramProps) {
  const c = sci.chapters.eclipses
  const days = 365
  const W = 440, H = 220, L = 30, mid = 110, k = 16 // px per degree
  const lat = useMemo(() => Array.from({ length: days / 2 + 1 }, (_, i) => moonEclipticLatitude(new Date(now.getTime() + i * 2 * 86400e3))), [now])
  const quarters = useMemo(() => quartersBetween(now, new Date(now.getTime() + days * 86400e3)).filter((q) => q.phase === 'new' || q.phase === 'full'), [now])
  const ecl = useMemo(() => nextEclipses(now, 3).filter((e) => e.date.getTime() < now.getTime() + days * 86400e3), [now])
  const x = (t: number) => L + ((t - now.getTime()) / (days * 86400e3)) * (W - L - 10)
  const path = lat.map((v, i) => `${i ? 'L' : 'M'}${x(now.getTime() + i * 2 * 86400e3).toFixed(1)} ${(mid - v * k).toFixed(1)}`).join('')
  return (
    <div className="sd">
      <svg viewBox={`0 0 ${W} ${H}`} className="sd-svg" role="img" aria-label={c.hint}>
        <rect x={L} y={mid - 1.5 * k} width={W - L - 10} height={3 * k} className="sd-band" />
        <line x1={L} x2={W - 10} y1={mid} y2={mid} className="sd-grid-strong" />
        {[-5, 5].map((v) => (
          <g key={v}>
            <line x1={L} x2={W - 10} y1={mid - v * k} y2={mid - v * k} className="sd-grid" />
            <text x={L - 5} y={mid - v * k + 3} className="sd-axis" textAnchor="end">
              {v > 0 ? '+5°' : '−5°'}
            </text>
          </g>
        ))}
        <path d={path} className="sd-path" />
        {quarters.map((q) => {
          const v = moonEclipticLatitude(q.date)
          return <circle key={q.date.getTime()} cx={x(q.date.getTime())} cy={mid - v * k} r={3} className={q.phase === 'full' ? 'sd-dot-full' : 'sd-dot-new'} />
        })}
        {ecl.map((e, i) => {
          const v = moonEclipticLatitude(e.date)
          const ex = x(e.date.getTime())
          return (
            <g key={e.date.getTime()}>
              <circle cx={ex} cy={mid - v * k} r={8} className="sd-ring-now" />
              <text x={ex} y={i % 2 ? mid + 5.6 * k + 4 : mid - 5.6 * k} className="sd-num" textAnchor="middle">
                {i + 1}
              </text>
            </g>
          )
        })}
      </svg>
      <ul className="sd-list">
        {ecl.map((e, i) => (
          <li key={e.date.getTime()}>
            <span>
              <i className="sd-num-key">{i + 1}</i>
              {fmtShortDate(e.date, lang, place.tz)}
            </span>
            <b>
              {c.kinds[e.kind]} {e.body === 'lunar' ? c.lunar : c.solar}
            </b>
          </li>
        ))}
      </ul>
    </div>
  )
}

/* ───────── 10. 달 착시 ───────── */
export function IllusionDiagram({ sci, resetId }: DiagramProps) {
  const c = sci.chapters.illusion
  // 재 보기 표시가 스스로 켜졌다 꺼짐 (두 달이 같은 크기임을 번갈아 보여 줌)
  const tick = useLoop(0, 0, 2, 6, resetId)
  const measure = tick >= 1
  const r = 17
  return (
    <div className="sd">
      <div className={`sd-illusion${measure ? ' is-measure' : ''}`}>
        <svg viewBox="0 0 420 240" className="sd-svg" aria-hidden>
          <rect x={0} y={0} width={420} height={240} className="sd-sky" />
          <circle cx={300} cy={60} r={r * 2.4} className="sd-moon-glow" />
          <SvgSphere x={300} y={60} r={r} kind="moon" sun={[0.1, 0.1, 1]} />
          <circle cx={120} cy={186} r={r * 2.4} className="sd-moon-glow sd-moon-glow-low" />
          <SvgSphere x={120} y={186} r={r} kind="moon" sun={[0.1, 0.1, 1]} className="sd-moon-low" />
          <path d="M0 240 V205 h30 v-16 h22 v10 h18 v-28 h26 v22 h14 v-12 h30 v30 h20 v-8 h40 v-20 h24 v26 h30 v-14 h26 v18 h40 v-30 h22 v20 h30 v-6 h48 V240 Z" className="sd-skyline" />
          {measure && (
            <>
              <circle cx={300} cy={60} r={r + 4} className="sd-ring-dashed" />
              <circle cx={120} cy={186} r={r + 4} className="sd-ring-dashed" />
              <line x1={120 - r} x2={120 + r} y1={186 - r - 10} y2={186 - r - 10} className="sd-ruler" />
              <line x1={300 - r} x2={300 + r} y1={60 + r + 10} y2={60 + r + 10} className="sd-ruler" />
            </>
          )}
        </svg>
        <span className="sd-illusion-cta">{c.measure}</span>
      </div>
    </div>
  )
}

export const DIAGRAMS = {
  phases: PhasesDiagram,
  months: MonthsDiagram,
  riseLater: RiseLaterDiagram,
  phaseRise: PhaseRiseDiagram,
  libration: LibrationDiagram,
  hemispheres: HemispheresDiagram,
  earthshine: EarthshineDiagram,
  perigee: PerigeeDiagram,
  eclipses: EclipsesDiagram,
  illusion: IllusionDiagram,
} as const
