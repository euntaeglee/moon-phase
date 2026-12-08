/**
 * 위상 아이콘 — 조명률·차고 기욺·밝은 가장자리 방향을 그대로 그린다 (DESIGN §4 "모든 아이콘 속 달은 실제 위상").
 * 계산은 하지 않는다: illumination / waxing / limbAngle은 src/astro 결과를 받는다.
 */
import { useId } from 'react'

export interface MoonGlyphProps {
  /** 0~1 */
  illumination: number
  /** 밝은 가장자리 방향(°, 0=위, 90=오른쪽). 없으면 차는 달=오른쪽, 기우는 달=왼쪽 */
  limbAngle?: number
  waxing?: boolean
  size?: number
  /** 어두운 면의 지구조 */
  earthshine?: number
  /** 헤일로·표면 질감 등 히어로용 디테일 */
  detailed?: boolean
  className?: string
  title?: string
}

/** 밝은 면을 오른쪽에 둔, 반지름 r 원의 조명 영역 path (중심 0,0) */
export function litPath(illumination: number, r = 1): string {
  const k = Math.min(1, Math.max(0, illumination))
  const rx = Math.abs(1 - 2 * k) * r
  // 오른쪽 반원(위→아래, 시계) + 터미네이터 타원(아래→위)
  // 초승(k<.5): 터미네이터가 오른쪽으로 볼록 → 반시계(sweep 0) / 볼록(k>.5): 왼쪽으로 → 시계(sweep 1)
  const sweep = k < 0.5 ? 0 : 1
  return `M0 ${-r} A${r} ${r} 0 0 1 0 ${r} A${rx.toFixed(4)} ${r} 0 0 ${sweep} 0 ${-r}Z`
}

export default function MoonGlyph({
  illumination,
  limbAngle,
  waxing = true,
  size = 24,
  earthshine = 0.06,
  detailed = false,
  className,
  title,
}: MoonGlyphProps) {
  const id = useId().replace(/:/g, '')
  const angle = limbAngle ?? (waxing ? 90 : 270)
  const rot = angle - 90 // litPath는 오른쪽(90°)이 기준

  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="-1.2 -1.2 2.4 2.4"
      role={title ? 'img' : 'presentation'}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <defs>
        {/* 주변 감광(limb darkening) — 가장자리로 갈수록 살짝 어둡게 */}
        <radialGradient id={`lit${id}`} gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1">
          <stop offset="0" style={{ stopColor: 'var(--moon)' }} />
          <stop offset="0.7" style={{ stopColor: 'var(--moon)', stopOpacity: 0.95 }} />
          <stop offset="1" style={{ stopColor: 'var(--halo)', stopOpacity: 0.72 }} />
        </radialGradient>
        <radialGradient id={`halo${id}`} r="0.5">
          <stop offset="0.8" style={{ stopColor: 'var(--halo)', stopOpacity: 0.14 * illumination + 0.03 }} />
          <stop offset="1" style={{ stopColor: 'var(--halo)', stopOpacity: 0 }} />
        </radialGradient>
        {detailed && (
          // 바다(mare) 같은 얼룩 — 프랙탈 노이즈를 임계값으로 잘라 잉크색으로. 실제 지형은 M4 텍스처에서
          <filter id={`maria${id}`} x="-1" y="-1" width="2" height="2" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="5" seed="11" result="n" />
            <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  7 0 0 0 -3.55" result="a" />
            <feFlood style={{ floodColor: 'var(--ink-2)' }} result="c" />
            <feComposite in="c" in2="a" operator="in" />
          </filter>
        )}
        <clipPath id={`disc${id}`}>
          <circle r="1" />
        </clipPath>
        <clipPath id={`lit-clip${id}`}>
          <path d={litPath(illumination)} />
        </clipPath>
      </defs>

      {detailed && <circle r="1.2" fill={`url(#halo${id})`} />}
      {/* 어두운 면: 지구조 + 가장자리 헤어라인 */}
      <circle r="1" style={{ fill: 'var(--ink-0)' }} />
      <circle r="1" style={{ fill: 'var(--moon)' }} opacity={earthshine} />
      <circle r="0.995" fill="none" style={{ stroke: 'var(--moon)' }} strokeOpacity={0.18} strokeWidth={detailed ? 0.006 : 0.06} />
      <g transform={`rotate(${rot.toFixed(2)})`} clipPath={`url(#disc${id})`}>
        <path d={litPath(illumination)} fill={`url(#lit${id})`} />
        {detailed && (
          <g clipPath={`url(#lit-clip${id})`} opacity={0.13}>
            <rect x={-1} y={-1} width={2} height={2} filter={`url(#maria${id})`} transform={`rotate(${(-rot).toFixed(2)})`} />
          </g>
        )}
      </g>
    </svg>
  )
}
