/**
 * 범례 — 평소엔 작은 '범례' 버튼만, 누르면 위로 펼침 (화면은 그래픽이 주인공).
 * 바깥을 누르거나 Esc로 닫힘.
 */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useT } from '../i18n'

export default function Legend({ className, children }: { className: string; children: ReactNode }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
    }
  }, [open])
  return (
    <div ref={ref} className={`legend ${className}${open ? ' is-open' : ''}`}>
      {open && (
        <ul className="legend-list" aria-label={t.globe.legend}>
          {children}
        </ul>
      )}
      <button className="legend-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <svg viewBox="0 0 16 16" aria-hidden>
          <circle cx="8" cy="8" r="6.2" />
          <path d="M8 7.2v4M8 4.9v.1" />
        </svg>
        <span>{t.globe.legend}</span>
      </button>
    </div>
  )
}
