/**
 * M0 스캐폴드 — 계산 코어가 동작하는지 확인하는 임시 화면.
 * M1부터 docs/PLAN.md 순서대로 Globe → Map → Descent → FirstPerson 씬으로 교체한다.
 */
import { useMemo } from 'react'
import { getDayEvents, getMoonState, upcomingQuarters } from './astro/moon'

const SEOUL = { lat: 37.5665, lon: 126.978 }

const fmt = (d: Date | null) =>
  d ? d.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'

export default function App() {
  const now = useMemo(() => new Date(), [])
  const s = useMemo(() => getMoonState(now, SEOUL), [now])
  const dayStart = new Date(now)
  dayStart.setHours(0, 0, 0, 0)
  const ev = getDayEvents(dayStart, SEOUL)
  const qs = upcomingQuarters(now, 4)

  return (
    <main className="scaffold">
      <p className="eyebrow">MOON · M0 scaffold · Seoul</p>
      <h1>{s.phase}</h1>
      <dl>
        <dt>조명</dt><dd>{(s.illumination * 100).toFixed(1)}%</dd>
        <dt>월령</dt><dd>{s.ageDays.toFixed(1)}일</dd>
        <dt>방위 / 고도</dt><dd>{s.horizon.azimuth.toFixed(1)}° / {s.horizon.altitude.toFixed(1)}°</dd>
        <dt>거리</dt><dd>{Math.round(s.distanceKm).toLocaleString()} km</dd>
        <dt>월출 / 남중 / 월몰</dt><dd>{fmt(ev.moonrise)} / {fmt(ev.moonTransit)} / {fmt(ev.moonset)}</dd>
        <dt>다음 위상</dt><dd>{qs.map((q) => `${q.phase} ${fmt(q.date)}`).join(' · ')}</dd>
      </dl>
    </main>
  )
}
