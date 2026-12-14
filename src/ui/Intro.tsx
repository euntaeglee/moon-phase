/**
 * 인트로 — 뒤에 이미 떠 있는 지구본 메인 화면 위에 옅은 막을 덮고, 질문 한 줄이 떠오른다
 * ('한 달의 반은 밤하늘에 달이 보이지 않는다' — 저녁 같은 시각 기준 1년 중 약 50%의 밤, 서울 계산).
 * 읽을 시간(최소 3.4 s, 빛나며 떠올라 은은하게 스러짐)이 지나고 다음 단계가 준비되면 막이 걷히며 그대로 메인 화면 (건너뛰기 버튼 없음).
 */
import { useEffect, useRef, useState } from 'react'
import { useT } from '../i18n'
import { useApp } from '../store/app'

const DURATION = 3400

export default function Intro({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const t = useT()
  const lang = useApp((s) => s.lang)
  const [, setK] = useState(0)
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
      setK(x)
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
    // 아주 느린 기기에서도 5초 이상 붙잡지 않음
    const cap = window.setTimeout(() => setLeaving(true), 6000)
    return () => {
      window.clearInterval(id)
      window.clearTimeout(cap)
    }
  }, [ready, leaving])

  useEffect(() => {
    if (!leaving) return
    const id = window.setTimeout(onDone, reduced ? 0 : 1400)
    return () => window.clearTimeout(id)
  }, [leaving, onDone, reduced])

  return (
    <div className={leaving ? 'intro intro-out' : 'intro'} role="status" aria-live="polite" aria-label={t.intro.loading}>
      <p className={`intro-q intro-q-${lang}`}>
        {t.intro.question.map((line, i) => (
          <span key={i} style={{ ['--i' as string]: i }}>
            {line}
          </span>
        ))}
      </p>
      <i className="intro-line" aria-hidden />
    </div>
  )
}
