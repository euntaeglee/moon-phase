/**
 * 인트로 (DESIGN §6) — 검은 화면에서 달이 오늘 위상까지 차오르고, 로딩 % 대신 조명률이 올라간다.
 * 다음 단계(지구본)가 준비되고 애니메이션이 끝나면 사라진다. 클릭/키로 건너뛰기.
 */
import { useEffect, useRef, useState } from 'react'
import { useT } from '../i18n'
import { fmtFixed } from '../i18n/format'
import { useApp } from '../store/app'
import { useMoonNow } from './hooks'
import MoonGlyph from './MoonGlyph'

const DURATION = 2400

export default function Intro({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const t = useT()
  const lang = useApp((s) => s.lang)
  const m = useMoonNow()
  const target = m.illumination
  const [k, setK] = useState(0)
  const [leaving, setLeaving] = useState(false)
  const animDone = useRef(false)
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  useEffect(() => {
    if (reduced) {
      setK(1)
      animDone.current = true
      return
    }
    let raf = 0
    const t0 = performance.now()
    const step = (now: number) => {
      const x = Math.min(1, (now - t0) / DURATION)
      // out-quint 계열 — 끝에서 천천히 차오름
      setK(1 - Math.pow(1 - x, 4))
      if (x < 1) raf = requestAnimationFrame(step)
      else animDone.current = true
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [reduced])

  // 애니메이션 끝 + 준비 완료 → 퇴장
  useEffect(() => {
    if (leaving) return
    const id = window.setInterval(() => {
      if (animDone.current && ready) setLeaving(true)
    }, 100)
    // 아주 느린 기기에서도 8초 이상 붙잡지 않음
    const cap = window.setTimeout(() => setLeaving(true), 8000)
    return () => {
      window.clearInterval(id)
      window.clearTimeout(cap)
    }
  }, [ready, leaving])

  useEffect(() => {
    if (!leaving) return
    const id = window.setTimeout(onDone, reduced ? 0 : 900)
    return () => window.clearTimeout(id)
  }, [leaving, onDone, reduced])

  useEffect(() => {
    const skip = () => setLeaving(true)
    window.addEventListener('keydown', skip)
    return () => window.removeEventListener('keydown', skip)
  }, [])

  const illum = target * k
  return (
    <div className={leaving ? 'intro intro-out' : 'intro'} onClick={() => setLeaving(true)} role="status" aria-live="polite">
      <MoonGlyph
        detailed
        size={200}
        illumination={illum}
        limbAngle={m.limbAngle}
        earthshine={0.05 + 0.07 * k}
        className="intro-moon"
        title={t.intro.loading}
      />
      <p className={`intro-tagline intro-tagline-${lang}`}>{t.meta.tagline}</p>
      <p className="intro-illum">
        <span>{fmtFixed(illum * 100, 1, lang)}</span>
        <span className="unit">%</span>
      </p>
      <p className="intro-skip">{t.intro.skip}</p>
    </div>
  )
}
