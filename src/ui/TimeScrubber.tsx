/**
 * 타임 스크러버 (PLAN §2.8) — 지금 ±15일. 드래그하면 하늘·달·별이 그 시각으로 움직인다.
 *  - 위상 썸네일 띠(날짜별 달 모양) + 삭·상현·망·하현 마커
 *  - 재생 속도: 실시간 / 1분=1초 / 1시간=1초 / 1일=1초
 *  - '지금' = 실시간으로 복귀, '이 하늘 공유' = 누를 때만 링크 생성
 */
import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { dailyPhases, quartersBetween } from '../astro/moon'
import { useT } from '../i18n'
import { fmtShortDate, fmtTime } from '../i18n/format'
import { useApp } from '../store/app'
import { buildShareUrl } from '../store/url'
import MoonGlyph from './MoonGlyph'

const DAY = 86400e3
const SPAN = 15 * DAY
const SPEEDS = [1, 60, 3600, 86400]

export default function TimeScrubber({ className = '' }: { className?: string }) {
  const t = useT()
  const lang = useApp((s) => s.lang)
  const place = useApp((s) => s.place)
  const now = useApp((s) => s.now)
  const fixed = useApp((s) => s.fixedTime)
  const setFixedTime = useApp((s) => s.setFixedTime)
  const live = fixed === null

  // 기준 = 실제 지금. '지금'을 누르거나 실시간이면 따라감
  // 공유 링크로 시각이 정해져 왔으면 그 시각이 기준
  const [base, setBase] = useState(() => Math.floor((useApp.getState().fixedTime ?? Date.now()) / 60000) * 60000)
  useEffect(() => {
    if (live) setBase(Math.floor(now / 3600e3) * 3600e3)
  }, [live, now])
  const start = base - SPAN
  const end = base + SPAN
  const frac = Math.min(1, Math.max(0, (now - start) / (end - start)))

  const days = useMemo(() => dailyPhases(new Date(start), 31), [start])
  const quarters = useMemo(() => quartersBetween(new Date(start), new Date(end)), [start, end])

  /* ── 재생 ── */
  const [speedIdx, setSpeedIdx] = useState(2)
  const [playing, setPlaying] = useState(false)
  const raf = useRef(0)
  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    const step = (ts: number) => {
      const dt = Math.min(0.1, (ts - last) / 1000)
      last = ts
      const cur = useApp.getState().fixedTime ?? Date.now()
      const next = cur + dt * 1000 * SPEEDS[speedIdx]
      if (next >= end) {
        setFixedTime(end)
        setPlaying(false)
        return
      }
      setFixedTime(next)
      raf.current = requestAnimationFrame(step)
    }
    raf.current = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf.current)
  }, [playing, speedIdx, end, setFixedTime])

  /* ── 드래그 ── */
  const track = useRef<HTMLDivElement>(null)
  const timeAt = useCallback(
    (clientX: number) => {
      const r = track.current!.getBoundingClientRect()
      const k = Math.min(1, Math.max(0, (clientX - r.left) / r.width))
      return start + k * (end - start)
    },
    [start, end],
  )
  const dragging = useRef(false)
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    dragging.current = true
    e.currentTarget.setPointerCapture(e.pointerId)
    setPlaying(false)
    setFixedTime(timeAt(e.clientX))
  }
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (dragging.current) setFixedTime(timeAt(e.clientX))
  }
  const onUp = () => {
    dragging.current = false
  }
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const stepH = e.shiftKey ? 24 : 1
    const cur = fixed ?? now
    const map: Record<string, number> = { ArrowLeft: -stepH * 3600e3, ArrowRight: stepH * 3600e3, PageDown: -DAY, PageUp: DAY }
    if (e.key in map) setFixedTime(Math.min(end, Math.max(start, cur + map[e.key])))
    else if (e.key === 'Home') setFixedTime(start)
    else if (e.key === 'End') setFixedTime(end)
    else return
    e.preventDefault()
    setPlaying(false)
  }

  const toNow = () => {
    setPlaying(false)
    setFixedTime(null)
  }

  /* ── 공유 ── */
  const [copied, setCopied] = useState(false)
  const share = async () => {
    const url = buildShareUrl(window.location.href, { lat: place.lat, lon: place.lon, name: place.name, t: now, lang })
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) {
        await navigator.share({ title: t.scrub.shareTitle, url })
        return
      }
      await navigator.clipboard.writeText(url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2200)
    } catch {
      /* 사용자가 취소 */
    }
  }

  const offset = now - base
  const absH = Math.round(Math.abs(offset) / 3600e3)
  const offsetText = live ? t.time.live : t.scrub.offset(Math.floor(absH / 24), absH % 24, absH === 0 ? '±' : offset < 0 ? '−' : '+')
  const pct = (ms: number) => `${(((ms - start) / (end - start)) * 100).toFixed(3)}%`
  const d = new Date(now)

  return (
    <div className={`scrub ${className}`} aria-label={t.scrub.label}>
      <div className="scrub-head">
        <div className="scrub-play">
          <button className="icon-btn scrub-btn" onClick={() => setPlaying((p) => !p)} aria-label={playing ? t.scrub.pause : t.scrub.play} aria-pressed={playing}>
            <svg viewBox="0 0 16 16" aria-hidden>
              {playing ? <path d="M5 3v10M11 3v10" /> : <path d="M5 3l8 5-8 5z" />}
            </svg>
          </button>
          <div className="seg seg-sm" role="group" aria-label={t.scrub.speedLabel}>
            {t.scrub.speeds.map((s, i) => (
              <button key={s} aria-pressed={speedIdx === i} onClick={() => setSpeedIdx(i)}>
                {s}
              </button>
            ))}
          </div>
        </div>
        <p className="scrub-read" aria-live="polite">
          <span className="scrub-date">{fmtShortDate(d, lang, place.tz)}</span>
          <span className="scrub-time">{fmtTime(d, lang, place.tz)}</span>
          <span className={`scrub-offset${live ? ' is-live' : ''}`}>
            {live && <i aria-hidden />}
            {offsetText}
          </span>
        </p>
        <div className="scrub-actions">
          <button className="btn-ghost scrub-now" onClick={toNow} disabled={live}>
            {t.scrub.now}
          </button>
          <button className="btn-ghost scrub-share" onClick={share}>
            <svg viewBox="0 0 16 16" aria-hidden>
              <path d="M8 2v8M5 5l3-3 3 3M3 9v4h10V9" />
            </svg>
            <span>{copied ? t.scrub.copied : t.scrub.share}</span>
          </button>
        </div>
      </div>

      <div
        ref={track}
        className="scrub-track"
        role="slider"
        tabIndex={0}
        aria-label={t.scrub.label}
        aria-valuemin={start}
        aria-valuemax={end}
        aria-valuenow={Math.round(now)}
        aria-valuetext={`${fmtShortDate(d, lang, place.tz)} ${fmtTime(d, lang, place.tz)}`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onKeyDown={onKey}
      >
        <div className="scrub-days" aria-hidden>
          {days.map((p) => (
            <span key={p.date.getTime()} className="scrub-day" style={{ left: pct(p.date.getTime()) }}>
              <MoonGlyph size={11} illumination={p.illumination} waxing={p.waxing} />
            </span>
          ))}
        </div>
        <div className="scrub-rail" aria-hidden>
          <i className="scrub-now-tick" style={{ left: pct(base) }} />
          {quarters.map((q) => (
            <span key={q.date.getTime()} className={`scrub-q scrub-q-${q.phase}`} style={{ left: pct(q.date.getTime()) }}>
              <b>{t.quarter[q.phase]}</b>
              <small>{fmtShortDate(q.date, lang, place.tz)}</small>
            </span>
          ))}
        </div>
        <div className="scrub-handle" style={{ left: `${(frac * 100).toFixed(3)}%` }} aria-hidden>
          <i />
        </div>
      </div>
    </div>
  )
}
