/**
 * 달의 과학 (PLAN §4, M6) — 10챕터 오버레이. 지연 로드.
 * 각 챕터 = 제목 · 리드 · 인터랙티브 다이어그램(지금 상태에서 시작) · 본문.
 * Esc / 닫기, ←/→ 챕터 이동, '지금 상태로' = 다이어그램 초기화.
 */
import { type KeyboardEvent, useEffect, useMemo, useRef } from 'react'
import { en } from '../../content/science/en'
import { ko } from '../../content/science/ko'
import { useApp } from '../../store/app'
import { DIAGRAMS } from './diagrams'
import './science.css'

const SCI = { ko, en }
export const CHAPTERS = Object.keys(DIAGRAMS) as (keyof typeof DIAGRAMS)[]
type Key = (typeof CHAPTERS)[number]

export default function Science() {
  const open = useApp((s) => s.science)
  const setScience = useApp((s) => s.setScience)
  const lang = useApp((s) => s.lang)
  const place = useApp((s) => s.place)
  // 다이어그램 계산은 분 단위로만 (초마다 다시 계산하지 않게)
  const minute = useApp((s) => Math.floor(s.now / 60000))
  const now = useMemo(() => new Date(minute * 60000), [minute])
  const sci = SCI[lang]
  const key: Key = (CHAPTERS as string[]).includes(open ?? '') ? (open as Key) : 'phases'
  // 선택된 챕터 탭을 탭 줄 가운데로 (모바일 가로 탭) — 챕터가 바뀔 때만
  const navRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const nav = navRef.current
    const btn = nav?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!nav || !btn) return
    if (nav.scrollWidth <= nav.clientWidth) return
    const off = btn.getBoundingClientRect().left - nav.getBoundingClientRect().left
    nav.scrollTo({ left: nav.scrollLeft + off - (nav.clientWidth - btn.offsetWidth) / 2, behavior: 'smooth' })
  }, [key])
  const idx = CHAPTERS.indexOf(key)
  const c = sci.chapters[key]
  const Diagram = DIAGRAMS[key]
  const resetId = 0 // 다이어그램은 스스로 반복 재생 — 되돌리기 버튼 없음

  const root = useRef<HTMLDivElement>(null)
  const article = useRef<HTMLElement>(null)
  const restore = useRef<Element | null>(null)
  useEffect(() => {
    restore.current = document.activeElement
    root.current?.querySelector<HTMLElement>('.sci-close')?.focus()
    return () => (restore.current as HTMLElement | null)?.focus?.()
  }, [])
  useEffect(() => {
    article.current?.scrollTo({ top: 0 })
  }, [key])

  // 챕터가 바뀐 방향 (다음 = 1, 이전 = -1) — 새 본문이 그쪽에서 미끄러져 들어옴
  const dir = useRef(0)
  const go = (i: number) => {
    dir.current = i > idx ? 1 : -1
    setScience(CHAPTERS[(i + CHAPTERS.length) % CHAPTERS.length])
  }
  // 모바일: 본문을 좌우로 쓸어넘기면 이전·다음 챕터 (세로 스크롤과 헷갈리지 않게 가로로 뚜렷할 때만)
  const swipe = useRef<{ x: number; y: number; t: number } | null>(null)
  const onTouchStart = (e: React.TouchEvent) => {
    const p = e.touches[0]
    swipe.current = e.touches.length === 1 ? { x: p.clientX, y: p.clientY, t: performance.now() } : null
  }
  const onTouchEnd = (e: React.TouchEvent) => {
    const s0 = swipe.current
    swipe.current = null
    if (!s0) return
    const p = e.changedTouches[0]
    const dx = p.clientX - s0.x, dy = p.clientY - s0.y
    if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.6 && performance.now() - s0.t < 800) go(idx + (dx < 0 ? 1 : -1))
  }
  const close = () => setScience(null)
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close()
    // 포커스 가두기 (모달)
    if (e.key === 'Tab' && root.current) {
      const f = [...root.current.querySelectorAll<HTMLElement>('button, input, [tabindex]:not([tabindex="-1"])')].filter((el) => !el.hasAttribute('disabled'))
      const first = f[0], last = f[f.length - 1]
      if (e.shiftKey && document.activeElement === first) (e.preventDefault(), last.focus())
      else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus())
    }
    const tag = (e.target as HTMLElement).tagName
    if (tag === 'INPUT') return
    if (e.key === 'ArrowRight' && e.altKey) go(idx + 1)
    if (e.key === 'ArrowLeft' && e.altKey) go(idx - 1)
  }
  const num = (i: number) => String(i + 1).padStart(2, '0')

  return (
    <div className="sci" role="dialog" aria-modal="true" aria-labelledby="sci-title" ref={root} onKeyDown={onKey}>
      <div className="sci-backdrop" onClick={close} />
      <div className="sci-sheet">
        <header className="sci-head">
          <p className="eyebrow" id="sci-title">
            {sci.title}
          </p>
          <div className="sci-head-actions">
            <button className="icon-btn sci-close" onClick={close} aria-label={sci.close}>
              <svg viewBox="0 0 16 16" aria-hidden>
                <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
              </svg>
            </button>
          </div>
        </header>

        <nav ref={navRef} className="sci-nav" aria-label={sci.title}>
          <ol>
            {CHAPTERS.map((k, i) => (
              <li key={k}>
                <button
                  aria-current={k === key ? 'page' : undefined}
                  onClick={() => go(CHAPTERS.indexOf(k))}
                >
                  <span className="sci-num">{num(i)}</span>
                  <span className="sci-nav-title">{sci.chapters[k].title}</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <article
          className={`sci-article${dir.current > 0 ? ' sci-in-next' : dir.current < 0 ? ' sci-in-prev' : ''}`}
          ref={article}
          key={key}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          <p className="sci-eyebrow" aria-label={sci.chapterOf(idx + 1, CHAPTERS.length)}>
            <span>{num(idx)}</span>
            <i />
            <span>{num(CHAPTERS.length - 1)}</span>
          </p>
          <h2 className={`sci-title sci-title-${lang}`}>{c.title}</h2>
          <p className="sci-lead">{c.lead}</p>
          <figure className="sci-figure">
            <figcaption>
              <span className="sci-badge">
                <i aria-hidden />
                {sci.nowBadge}
              </span>
              <span>{c.hint}</span>
            </figcaption>
            <Diagram now={now} place={place} lang={lang} sci={sci} resetId={resetId} />
          </figure>
          <div className="sci-body">
            {c.body.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>
          <footer className="sci-pager">
            <button onClick={() => go(idx - 1)}>
              <small>← {sci.prev}</small>
              <span>{sci.chapters[CHAPTERS[(idx + CHAPTERS.length - 1) % CHAPTERS.length]].title}</span>
            </button>
            <button onClick={() => go(idx + 1)} className="is-next">
              <small>{sci.next} →</small>
              <span>{sci.chapters[CHAPTERS[(idx + 1) % CHAPTERS.length]].title}</span>
            </button>
          </footer>
        </article>
      </div>
    </div>
  )
}
