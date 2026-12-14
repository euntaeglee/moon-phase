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
/** 재생 속도 (초당 진행 초). 라벨은 i18n scrub.speeds 같은 순서. 마지막(30일/초)은 태양계 보기 전용 */
const SPEEDS = [1, 60, 600, 3600, 6 * 3600, 86400, 30 * 86400]
const HOUR = 3
/** 단계별 고를 수 있는 속도 (SPEEDS 인덱스) */
const SETS = {
  // 지구본 = 서울 상공 정지위성 시점: 해·달·궤도·별이 하루 한 바퀴 지구 둘레를 돎 → 1시간/초(15°/초, 하루 24초)까지만
  globe: [0, 1, 2, HOUR],
  // 우주 시점: 하늘은 멈추고 지구만 자전 → 달의 공전이 보이게 1일/초까지
  space: [0, 1, 2, HOUR, 4, 5],
  sky: [0, 1, HOUR, 4, 5],
  fast: [0, 1, HOUR, 4, 5, 6],
}

export default function TimeScrubber({ className = '', autoplay = false, fast = false, globe = false }: { className?: string; autoplay?: boolean; fast?: boolean; globe?: boolean }) {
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
  // 자동 재생(지구본 첫 화면): 1시간=1초 — 낮밤 경계가 천천히 지나가고 달이 궤도를 따라 움직이는 게 보이게. 사용자가 건드리지 않고 떠나면 실시간으로 되돌림
  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const [speedIdx, setSpeedIdx] = useState(HOUR)
  const [playing, setPlaying] = useState(autoplay && !reduced)
  const touched = useRef(false)
  // 태양계: 행성 공전이 보이게 30일/초로 재생, 나오면 1일/초로
  const globeView = useApp((s) => s.globeView)
  const set = fast ? SETS.fast : globe ? (globeView === 'space' ? SETS.space : SETS.globe) : SETS.sky
  useEffect(() => {
    if (fast) {
      setSpeedIdx(SPEEDS.length - 1)
      if (!reduced) setPlaying(true)
    } else setSpeedIdx((i) => (set.includes(i) ? i : HOUR))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fast, globe, globeView, reduced])
  // 되감는 중에 사라지면(지구본을 떠남) 그 자리에 멈추지 않고 실시간으로
  const rewinding = useRef(false)
  useEffect(() => {
    if (!autoplay) return
    return () => {
      if (!touched.current || rewinding.current) useApp.getState().setFixedTime(null)
    }
  }, [autoplay])
  const raf = useRef(0)
  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    const step = (ts: number) => {
      const dt = Math.min(0.1, (ts - last) / 1000)
      last = ts
      // '달의 과학'이 열려 있으면 뒤의 시간은 멈춤 (가려져 있고, 매 프레임 갱신이 창 렌더를 밀어냄)
      if (useApp.getState().science !== null) {
        raf.current = requestAnimationFrame(step)
        return
      }
      const cur = useApp.getState().fixedTime ?? Date.now()
      const next = cur + dt * 1000 * SPEEDS[speedIdx]
      // 창 끝에 닿으면 창을 옮겨 계속 재생
      if (next >= end) setBase(Math.floor(next / 3600e3) * 3600e3)
      // 3D 씬이 무거울 때 React가 중첩 갱신 한도로 한 번 튕겨낼 수 있음(간헐) — 그 한 프레임만 건너뛰고 재생은 계속
      try {
        setFixedTime(next)
      } catch {
        /* 다음 프레임에 다시 */
      }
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
    cancelAnimationFrame(nowAnim.current)
    touched.current = true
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

  // 지금으로: 띡 건너뛰지 않고 시간이 빠르게 감겨 돌아옴 (달·하늘이 함께 움직임)
  const nowAnim = useRef(0)
  useEffect(() => () => cancelAnimationFrame(nowAnim.current), [])
  /** home: 다 감기면 지구본도 내 자리 구도로 ('지금' 버튼). 출발하며 감을 땐 카메라는 여정에 맡김 */
  const toNow = (home = true) => {
    touched.current = true
    setPlaying(false)
    cancelAnimationFrame(nowAnim.current)
    const from = useApp.getState().fixedTime
    const goHome = useApp.getState().goHome
    if (from === null || reduced) {
      setFixedTime(null)
      return home && goHome()
    }
    rewinding.current = true
    const gapH = Math.abs(Date.now() - from) / 3600e3
    const dur = Math.min(1600, 600 + Math.log10(gapH + 1) * 450)
    const t0 = performance.now()
    const step = (ts: number) => {
      const k = Math.min(1, (ts - t0) / dur)
      const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2
      // 진행 중에도 '지금'은 계속 흐르므로 매 프레임 현재 시각을 목표로
      // 시간이 다 감기면 지구본도 내 자리 구도로 (지구 자전이 멈춘 뒤라 목표가 흔들리지 않음)
      if (k >= 1) {
        rewinding.current = false
        setFixedTime(null)
        return home && goHome()
      }
      setFixedTime(from + (Date.now() - from) * e)
      nowAnim.current = requestAnimationFrame(step)
    }
    nowAnim.current = requestAnimationFrame(step)
  }

  // 외부 요청('지표면'으로 출발 등) — 카메라는 건드리지 않고 시간만 감음
  const nowId = useApp((s) => s.nowId)
  const seenNow = useRef(nowId)
  useEffect(() => {
    if (nowId === seenNow.current) return
    seenNow.current = nowId
    toNow(false)
  }, [nowId]) // eslint-disable-line react-hooks/exhaustive-deps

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
      <button
        className="icon-btn scrub-btn"
        onClick={() => {
          touched.current = true
          cancelAnimationFrame(nowAnim.current)
          setPlaying((p) => !p)
        }}
        aria-label={playing ? t.scrub.pause : t.scrub.play}
        aria-pressed={playing}
      >
        <svg viewBox="0 0 16 16" aria-hidden>
          {playing ? <path d="M5 3v10M11 3v10" /> : <path d="M5 3l8 5-8 5z" />}
        </svg>
      </button>
      <button
        className="scrub-speed"
        onClick={() => {
          touched.current = true
          setSpeedIdx((i) => set[(set.indexOf(i) + 1) % set.length])
        }}
        aria-label={`${t.scrub.speedLabel}: ${t.scrub.speeds[speedIdx]}`}
      >
        {t.scrub.speeds[speedIdx]}
      </button>
      <p className="scrub-read" aria-live="polite">
        <span className="scrub-time">
          {live && <i aria-hidden />}
          {fmtTime(d, lang, place.tz)}
        </span>
        <span className="scrub-date">{live ? offsetText : fmtShortDate(d, lang, place.tz)}</span>
      </p>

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
              <MoonGlyph size={9} illumination={p.illumination} waxing={p.waxing} />
            </span>
          ))}
        </div>
        <div className="scrub-rail" aria-hidden>
          <i className="scrub-now-tick" style={{ left: pct(base) }} />
          {quarters.map((q) => (
            <span key={q.date.getTime()} className={`scrub-q scrub-q-${q.phase}`} style={{ left: pct(q.date.getTime()) }} title={`${t.quarter[q.phase]} ${fmtShortDate(q.date, lang, place.tz)}`} />
          ))}
        </div>
        <div className="scrub-handle" style={{ left: `${(frac * 100).toFixed(3)}%` }} aria-hidden>
          <i />
        </div>
      </div>

      {/* 지금: 실시간이면 '살아 있는' 표시, 시간을 옮겼으면 눈에 띄는 돌아오기 버튼 */}
      <button className={`scrub-now${live ? ' is-live' : ''}`} onClick={() => toNow()} title={live ? t.time.live : undefined}>
        {live ? (
          <i className="scrub-now-dot" aria-hidden />
        ) : (
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M3.2 8a4.8 4.8 0 1 0 1.5-3.5M3 2.5v3h3" />
          </svg>
        )}
        <span>{t.scrub.now}</span>
      </button>
      <button className="icon-btn scrub-btn scrub-share" onClick={share} aria-label={copied ? t.scrub.copied : t.scrub.share} title={copied ? t.scrub.copied : t.scrub.share}>
        <svg viewBox="0 0 16 16" aria-hidden>
          {copied ? <path d="M3.5 8.5l3 3 6-7" /> : <path d="M8 2v8M5 5l3-3 3 3M3 9v4h10V9" />}
        </svg>
      </button>
    </div>
  )
}
