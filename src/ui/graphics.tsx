/**
 * 정보 패널의 작은 데이터 그래픽 — "정확함이 장식이다" (DESIGN §1-2).
 * 모두 SVG + CSS 변수 색. 값은 src/astro 결과만 받는다.
 */
import type { Interval } from '../astro/almanac'
import type { Lang } from '../store/app'
import type { Dict } from '../i18n'
import { fmtTime } from '../i18n/format'

/* ───────── 24시간 타임라인: 밤/박명/낮 띠 + 달이 떠 있는 구간 + 지금 ───────── */

export function DayTimeline({
  dayStart,
  dayEnd,
  now,
  moonUp,
  sunUp,
  civilLight,
  tz,
  lang,
  t,
}: {
  dayStart: Date
  dayEnd: Date
  now: Date
  moonUp: Interval[]
  sunUp: Interval[]
  civilLight: Interval[]
  tz: string
  lang: Lang
  t: Dict
}) {
  const W = 300
  const span = dayEnd.getTime() - dayStart.getTime()
  const x = (d: Date) => ((d.getTime() - dayStart.getTime()) / span) * W
  const nowX = x(now)
  const inDay = nowX >= 0 && nowX <= W
  const hours = Math.round(span / 3600e3)

  return (
    <figure className="timeline" aria-label={t.panel.moonUp}>
      <svg viewBox={`0 -14 ${W} 46`} preserveAspectRatio="none" className="timeline-svg">
        {/* 하늘 밝기 띠 */}
        <rect x={0} y={0} width={W} height={10} className="tl-night" />
        {civilLight.map(([a, b], i) => (
          <rect key={`c${i}`} x={x(a)} y={0} width={x(b) - x(a)} height={10} className="tl-twilight" />
        ))}
        {sunUp.map(([a, b], i) => (
          <rect key={`s${i}`} x={x(a)} y={0} width={x(b) - x(a)} height={10} className="tl-day" />
        ))}
        {/* 달이 떠 있는 구간 */}
        {moonUp.map(([a, b], i) => (
          <g key={`m${i}`}>
            <line x1={x(a)} x2={x(b)} y1={18} y2={18} className="tl-moon" />
            <line x1={x(a)} x2={x(a)} y1={14} y2={22} className="tl-moon-cap" />
            <line x1={x(b)} x2={x(b)} y1={14} y2={22} className="tl-moon-cap" />
          </g>
        ))}
        {/* 시간 눈금 (3시간마다, 6시간마다 길게) */}
        {Array.from({ length: hours + 1 }, (_, h) => (
          <line
            key={h}
            x1={(h / hours) * W}
            x2={(h / hours) * W}
            y1={h % 6 === 0 ? 24 : 26}
            y2={30}
            className={h % 3 === 0 ? 'tl-tick' : 'tl-tick tl-tick-minor'}
          />
        ))}
        {inDay && (
          <g className="tl-now">
            <line x1={nowX} x2={nowX} y1={-4} y2={30} />
            <circle cx={nowX} cy={-8} r={2.2} />
          </g>
        )}
      </svg>
      <figcaption className="timeline-axis" aria-hidden>
        <span>00</span>
        <span>06</span>
        <span>12</span>
        <span>18</span>
        <span>24</span>
      </figcaption>
      {inDay && (
        <span className="sr-only">
          {t.panel.now} {fmtTime(now, lang, tz)}
        </span>
      )}
    </figure>
  )
}

/* ───────── 거리 게이지: 물리적 최소~최대(356,400–406,700 km) 위에 현재·이번 근/원지점·슈퍼문 경계 ───────── */

export const DIST_MIN = 356_400
export const DIST_MAX = 406_700

export function DistanceGauge({
  distanceKm,
  perigeeKm,
  apogeeKm,
  supermoonKm,
  t,
  lang,
}: {
  distanceKm: number
  perigeeKm: number
  apogeeKm: number
  supermoonKm: number
  t: Dict
  lang: Lang
}) {
  const W = 300
  const x = (km: number) => Math.min(W, Math.max(0, ((km - DIST_MIN) / (DIST_MAX - DIST_MIN)) * W))
  const fmt = (n: number) => Math.round(n / 1000).toLocaleString(lang === 'ko' ? 'ko-KR' : 'en-GB')
  return (
    <figure className="gauge" aria-hidden>
      <svg viewBox={`0 -10 ${W} 30`} className="gauge-svg">
        <line x1={0} x2={W} y1={6} y2={6} className="g-track" />
        {/* 슈퍼문 구간 */}
        <rect x={0} y={4} width={x(supermoonKm)} height={4} className="g-super" />
        {[perigeeKm, apogeeKm].map((km, i) => (
          <line key={i} x1={x(km)} x2={x(km)} y1={2} y2={10} className="g-apsis" />
        ))}
        <g transform={`translate(${x(distanceKm)} 6)`} className="g-now">
          <circle r={3.4} />
          <line y1={-10} y2={-5} />
        </g>
      </svg>
      <figcaption className="gauge-axis">
        <span>
          {t.panel.perigee} {fmt(perigeeKm)}k
        </span>
        <span>
          {t.panel.apogee} {fmt(apogeeKm)}k
        </span>
      </figcaption>
    </figure>
  )
}

/* ───────── 칭동 다이얼: 원판 중심에서 보이는 면의 치우침 (±8°) ───────── */

export function LibrationDial({ lat, lon, size = 56 }: { lat: number; lon: number; size?: number }) {
  const k = 0.9 / 8 // 8° → 반지름 0.9
  // 경도 +면 동쪽(달 지도상 오른쪽) 가장자리가 더 보임, 위도 +면 북쪽(위) 가장자리
  const cx = Math.max(-1, Math.min(1, lon * k))
  const cy = Math.max(-1, Math.min(1, -lat * k))
  return (
    <svg viewBox="-1.25 -1.25 2.5 2.5" width={size} height={size} className="libration" aria-hidden>
      <circle r={1} className="lb-disc" />
      <circle r={0.5} className="lb-ring" />
      <line x1={-1.2} x2={1.2} y1={0} y2={0} className="lb-axis" />
      <line y1={-1.2} y2={1.2} x1={0} x2={0} className="lb-axis" />
      <line x1={0} y1={0} x2={cx} y2={cy} className="lb-vec" />
      <circle cx={cx} cy={cy} r={0.12} className="lb-dot" />
    </svg>
  )
}
