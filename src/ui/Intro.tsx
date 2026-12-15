/**
 * 인트로 — 뒤에서 준비 중인 지구본 메인 화면 위에 밤하늘(IntroSky)을 덮고, 질문 한 줄이 떠오른다
 * ('한 달의 반은 밤하늘에 달이 보이지 않는다' — 저녁 같은 시각 기준 1년 중 약 50%의 밤, 서울 계산).
 * 읽을 시간(최소 3.4 s, 빛나며 떠올라 은은하게 스러짐)이 지나고 다음 단계가 준비되면 막이 걷히며 그대로 메인 화면 (건너뛰기 버튼 없음).
 * 인트로가 곧 로딩 — 지구본 텍스처·셰이더와 지표면 씬을 이 동안 다 데워 두고, 아래 선이 실제 준비 정도만큼 차오른다.
 */
import { useEffect, useRef, useState } from 'react'
import { useT } from '../i18n'
import { useApp } from '../store/app'
import IntroSky from './IntroSky'

const DURATION = 3400

/** 아주 느린 기기·망에서도 이 이상 붙잡지 않음 (App의 지표면 준비 한도 9 s보다 조금 길게) */
const MAX_MS = 11000

export default function Intro({ ready, progress, onDone }: { ready: boolean; progress: number; onDone: () => void }) {
  const t = useT()
  const lang = useApp((s) => s.lang)
  const [leaving, setLeaving] = useState(false)
  const animDone = useRef(false)
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  // 읽을 시간이 지나면 끝 (매 프레임 React 갱신 없이 타이머 하나 — 인트로 동안 메인 스레드를 비워 둠)
  useEffect(() => {
    const id = window.setTimeout(() => (animDone.current = true), reduced ? 0 : DURATION)
    return () => window.clearTimeout(id)
  }, [reduced])

  // 애니메이션 끝 + 준비 완료 → 퇴장
  useEffect(() => {
    if (leaving) return
    const id = window.setInterval(() => {
      if (animDone.current && ready) setLeaving(true)
    }, 100)
    const cap = window.setTimeout(() => setLeaving(true), MAX_MS)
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
      <IntroSky />
      <p className={`intro-q intro-q-${lang}`}>
        {t.intro.question.map((line, i) => (
          // data-t: 같은 글자로 만든 고정 빛 레이어(::before) — 투명도만 움직여 컴포지터에서 부드럽게
          <span key={i} data-t={line} style={{ ['--i' as string]: i }}>
            {line}
          </span>
        ))}
      </p>
      <i className="intro-line" aria-hidden>
        <b style={{ transform: `scaleX(${leaving ? 1 : progress})` }} />
      </i>
    </div>
  )
}
