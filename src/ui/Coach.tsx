/**
 * 첫 방문 안내 — 화면의 주요 자리(내 위치 핀 · 타임라인 · 보는 자리 전환 · 달의 과학)를 헤어라인으로 가리키며
 * 한 번 '이렇게 해 보세요'를 던지고 사라진다. 아무 곳이나 누르거나(그 조작은 그대로 통과) 잠시 뒤 저절로 닫힘.
 * 한 번 본 뒤엔 이 기기에서 다시 띄우지 않음 (localStorage, 위치와 무관한 플래그 하나). `?coach`로 강제 표시(점검용).
 * 대상 위치는 매 프레임 DOM에서 읽어 직접 옮김 — 지구본 핀처럼 움직이는 대상도 따라감 (React 상태 갱신 없음).
 */
import { useEffect, useRef, useState } from 'react'
import { useT } from '../i18n'

const KEY = 'luna.coach.v1'
/** 띄운 뒤 저절로 닫히기까지 (ms) */
const SHOW_MS = 9000
const START_DELAY = 700
const OUT_MS = 500

type ItemKey = 'pin' | 'time' | 'nav' | 'sci'
const ITEMS: ItemKey[] = ['pin', 'time', 'nav', 'sci']

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** 처음 온 사람인가 (또는 ?coach로 강제) */
export function shouldCoach(): boolean {
  if (typeof window === 'undefined') return false
  if (new URLSearchParams(window.location.search).has('coach')) return true
  return storage()?.getItem(KEY) !== '1'
}

function markSeen() {
  try {
    storage()?.setItem(KEY, '1')
  } catch {
    /* 사생활 모드 등 — 이번만 보여 주고 끝 */
  }
}

/** 화면에 실제로 보이는 첫 요소 */
function visible(sel: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(sel)) {
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > window.innerHeight) continue
    // 씬이 투명도로 숨긴 라벨(지구 뒤로 넘어간 핀 등)은 제외
    let e: HTMLElement | null = el
    let hidden = false
    while (e && e !== document.body) {
      const cs = getComputedStyle(e)
      if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.3) {
        hidden = true
        break
      }
      e = e.parentElement
    }
    if (!hidden) return el
  }
  return null
}

interface Placed {
  x: number
  y: number
  ax: number
  ay: number
  right: boolean
}

export default function Coach({ onDone }: { onDone: () => void }) {
  const t = useT()
  const [phase, setPhase] = useState<'wait' | 'in' | 'out'>('wait')
  const root = useRef<HTMLDivElement>(null)
  const boxes = useRef<Record<ItemKey, HTMLDivElement | null>>({ pin: null, time: null, nav: null, sci: null })
  const lines = useRef<Record<ItemKey, SVGLineElement | null>>({ pin: null, time: null, nav: null, sci: null })
  const rings = useRef<Record<ItemKey, SVGGElement | null>>({ pin: null, time: null, nav: null, sci: null })
  const head = useRef<HTMLDivElement>(null)
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  // 등장 → 자동 닫힘
  useEffect(() => {
    const a = window.setTimeout(() => setPhase('in'), START_DELAY)
    const b = window.setTimeout(() => setPhase((p) => (p === 'in' ? 'out' : p)), START_DELAY + SHOW_MS)
    return () => {
      window.clearTimeout(a)
      window.clearTimeout(b)
    }
  }, [])

  // 아무 조작이나 하면 닫힘 — 그 조작은 막지 않고 그대로 통과
  useEffect(() => {
    if (phase !== 'in') return
    const close = () => setPhase('out')
    const opts = { capture: true, passive: true } as const
    window.addEventListener('pointerdown', close, opts)
    window.addEventListener('wheel', close, opts)
    window.addEventListener('keydown', close, opts)
    return () => {
      window.removeEventListener('pointerdown', close, opts)
      window.removeEventListener('wheel', close, opts)
      window.removeEventListener('keydown', close, opts)
    }
  }, [phase])

  useEffect(() => {
    if (phase !== 'out') return
    markSeen()
    const id = window.setTimeout(onDone, reduced ? 0 : OUT_MS)
    return () => window.clearTimeout(id)
  }, [phase, onDone, reduced])

  // 안내가 떠 있는 동안 화면 위 조작 안내 문구는 잠시 숨김 (겹치지 않게)
  useEffect(() => {
    document.documentElement.classList.add('coach-on')
    return () => document.documentElement.classList.remove('coach-on')
  }, [])
  // 다 보기 전에 화면이 바뀌어 내려가도(여정 시작·달의 과학) 한 번 보여 준 것으로 — 다시 띄우지 않음
  const shown = useRef(false)
  if (phase !== 'wait') shown.current = true
  const doneRef = useRef(onDone)
  doneRef.current = onDone
  useEffect(
    () => () => {
      if (!shown.current) return
      markSeen()
      doneRef.current()
    },
    [],
  )

  // 매 프레임 대상 위치 → 라벨·선·고리 배치
  useEffect(() => {
    if (phase === 'wait') return
    let raf = 0
    const frame = () => {
      const W = window.innerWidth
      const H = window.innerHeight
      const mobile = W <= 860
      // 데스크톱: 오른쪽 정보 패널을 피함
      const panel = mobile ? null : document.querySelector<HTMLElement>('.panel:not(.panel-closed)')
      const stageR = panel ? panel.getBoundingClientRect().left : W
      const topbar = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 56
      const placed: Partial<Record<ItemKey, Placed>> = {}
      const size = (k: ItemKey) => ({ w: boxes.current[k]?.offsetWidth ?? 0, h: boxes.current[k]?.offsetHeight ?? 0 })
      const clampX = (x: number, w: number) => Math.max(16, Math.min(x, stageR - 16 - w))

      // 타임라인 — 지금 시각 손잡이 (손잡이는 폭 0인 기준점이라 트랙으로 찾고 x만 손잡이에서)
      const trackEl = visible('.scrub-track')
      if (trackEl) {
        const track = trackEl.getBoundingClientRect()
        const hr = trackEl.querySelector('.scrub-handle')?.getBoundingClientRect()
        const { w, h } = size('time')
        const ax = hr ? hr.left + hr.width / 2 : track.left + track.width / 2
        placed.time = { x: mobile ? 16 : clampX(track.left, w), y: track.top - (mobile ? 40 : 52) - h, ax, ay: track.top + 2, right: false }
      }
      // 보는 자리 전환 — 옆에 자리가 있으면 오른쪽, 없으면 위로 (기준: '지표면' 버튼)
      const nav = visible('.dock .stage-nav')
      if (nav) {
        const r = nav.getBoundingClientRect()
        const { w, h } = size('nav')
        if (!mobile && stageR - r.right >= w + 72) {
          placed.nav = { x: r.right + 56, y: Math.min(H - 12 - h, r.top + r.height / 2 - h / 2), ax: r.right + 4, ay: r.top + r.height / 2, right: false }
        } else {
          const btn = (nav.querySelectorAll<HTMLElement>('.stage-nav-btn')[1] ?? nav).getBoundingClientRect()
          const above = placed.time ? placed.time.y - 22 : r.top - 90
          placed.nav = { x: Math.max(16, Math.min(W, stageR) - 16 - w), y: above - h, ax: btn.left + btn.width / 2, ay: btn.top - 3, right: true }
        }
      }
      // 달의 과학 버튼 — 아래로
      const sci = visible('.sci-open')
      if (sci) {
        const r = sci.getBoundingClientRect()
        const { w } = size('sci')
        // 데스크톱: 버튼 왼쪽 아래로 비스듬히 (바로 아래엔 지구본 범례 버튼)
        placed.sci = mobile
          ? { x: Math.max(16, Math.min(r.right, W - 16) - w), y: r.bottom + 56, ax: r.left + r.width / 2, ay: r.bottom + 4, right: true }
          : { x: Math.max(16, r.left - 28 - w), y: r.bottom + 44, ax: r.left + r.width / 2, ay: r.bottom + 4, right: true }
      }
      // 내 위치 핀(지구본) — 오른쪽 위로
      const pin = visible('.globe-label-pin')
      if (pin) {
        const r = pin.getBoundingClientRect()
        const { w, h } = size('pin')
        const y = Math.max(topbar + (mobile ? 150 : 110), r.top - (mobile ? 56 : 64) - h)
        placed.pin = { x: clampX(r.right + (mobile ? 12 : 48), w), y, ax: r.left + r.width / 2, ay: r.top - 3, right: false }
      }

      for (const k of ITEMS) {
        const box = boxes.current[k]
        const line = lines.current[k]
        const ring = rings.current[k]
        const p = placed[k]
        if (!box || !line || !ring) continue
        if (!p) {
          box.style.opacity = '0'
          line.style.opacity = '0'
          ring.style.opacity = '0'
          continue
        }
        box.style.opacity = ''
        line.style.opacity = ''
        ring.style.opacity = ''
        box.classList.toggle('is-right', p.right)
        box.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`
        // 라벨 상자에서 대상에 가장 가까운 점 → 대상 (양 끝 6px 띄움)
        const bw = box.offsetWidth
        const bh = box.offsetHeight
        let lx = Math.max(p.x, Math.min(p.ax, p.x + bw))
        let ly = Math.max(p.y, Math.min(p.ay, p.y + bh))
        const dx = p.ax - lx
        const dy = p.ay - ly
        const len = Math.hypot(dx, dy) || 1
        lx += (dx / len) * 6
        ly += (dy / len) * 6
        line.setAttribute('x1', lx.toFixed(1))
        line.setAttribute('y1', ly.toFixed(1))
        line.setAttribute('x2', (p.ax - (dx / len) * 7).toFixed(1))
        line.setAttribute('y2', (p.ay - (dy / len) * 7).toFixed(1))
        ring.setAttribute('transform', `translate(${p.ax.toFixed(1)} ${p.ay.toFixed(1)})`)
      }
      if (head.current) {
        const hw = head.current.offsetWidth
        const x = mobile ? 16 : Math.max(16, stageR / 2 - hw / 2)
        head.current.style.transform = `translate3d(${x.toFixed(1)}px, ${(topbar + (mobile ? 18 : 26)).toFixed(1)}px, 0)`
      }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [phase])

  return (
    <div ref={root} className={`coach coach-${phase}`} style={{ ['--coach-ms' as string]: `${SHOW_MS}ms` }} role="note" aria-label={t.coach.title}>
      <div className="coach-backdrop" aria-hidden />
      <svg className="coach-lines" aria-hidden>
        {ITEMS.map((k, i) => (
          <g key={k} style={{ ['--i' as string]: i }} className="coach-g">
            <line ref={(el) => void (lines.current[k] = el)} className="coach-line" />
            <g ref={(el) => void (rings.current[k] = el)}>
              <circle r={4} className="coach-dot" />
              <circle r={4} className="coach-ring" />
            </g>
          </g>
        ))}
      </svg>
      <div ref={head} className="coach-head">
        <b>{t.coach.title}</b>
        <span>{t.coach.dismiss}</span>
        <i className="coach-timer" aria-hidden />
      </div>
      {ITEMS.map((k, i) => (
        <div key={k} ref={(el) => void (boxes.current[k] = el)} className={`coach-item coach-item-${k}`} style={{ ['--i' as string]: i }}>
          <span className="coach-num">{String(i + 1).padStart(2, '0')}</span>
          <b>{t.coach[k].title}</b>
          <span className="coach-sub">{t.coach[k].sub}</span>
        </div>
      ))}
    </div>
  )
}
