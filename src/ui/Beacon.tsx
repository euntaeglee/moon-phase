/**
 * 화면 밖 천체 표시 (달 방향 · 달에서 본 지구) — 상자 없이: 빛나는 천체 아이콘 + 퍼지는 고리 +
 * 그쪽으로 뻗는 빛줄기 화살표 + 화살표 반대편 라벨. 방향은 부모의 CSS 변수 --a(rad, 화면 아래가 +)로.
 */
import { type ReactNode, useId } from 'react'

export function BeaconInner({ icon, label }: { icon: ReactNode; label: ReactNode }) {
  const id = useId()
  const grad = `beam-${id.replace(/:/g, '')}`
  return (
    <>
      <span className="moon-arrow-ring" aria-hidden />
      <span className="moon-arrow-pointer" aria-hidden>
        <svg viewBox="0 0 60 24">
          <defs>
            {/* 수평선은 경계 상자 높이가 0 → 좌표 기준 그라디언트여야 그려짐 */}
            <linearGradient id={grad} gradientUnits="userSpaceOnUse" x1="2" x2="50" y1="12" y2="12">
              <stop offset="0" stopColor="currentColor" stopOpacity="0" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0.9" />
            </linearGradient>
          </defs>
          <path d="M2 12 H50" stroke={`url(#${grad})`} strokeWidth="3" strokeLinecap="round" />
          <path d="M41 3 L55 12 L41 21" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <span className="moon-arrow-moon">{icon}</span>
      <span className="moon-arrow-label">{label}</span>
    </>
  )
}
