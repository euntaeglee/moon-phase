/**
 * 정보 패널 (PLAN §3) — 위계: ① 지금 내 하늘의 달(위상·한 문장 답) ② 단계별 행동(지도로·위치 바꾸기)
 * ③ 오늘 하늘(24시간 띠·월출몰·해) ④ 다가오는 달(위상·보름·월식) ⑤ 궤도와 칭동(접힘).
 * 데스크톱: 우측 고정 패널 / 모바일: 하단 시트.
 */
import { SUPERMOON_KM, compassIndex } from '../astro/events'
import { useT } from '../i18n'
import { fmtFixed, fmtInt, fmtRelative, fmtShortDate, fmtSignedDeg, fmtTime } from '../i18n/format'
import { fmtLatLon, placeDisplayName, useApp } from '../store/app'
import { DayTimeline, DistanceGauge, LibrationDial } from './graphics'
import { useAlmanacNow, useMoonNow } from './hooks'
import MoonGlyph from './MoonGlyph'
import { PANEL_CREDITS_ID, PANEL_SLOT_ID } from './panelSlot'
import { type ReactNode, useEffect, useRef } from 'react'

function Row({ label, children, accent }: { label: ReactNode; children: ReactNode; accent?: boolean }) {
  return (
    <div className={accent ? 'row row-accent' : 'row'}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

/** sci = 관련 '달의 과학' 챕터 — 제목 줄 끝에 '왜?' 버튼 */
function Section({ title, children, index, sci, className }: { title: string; children: ReactNode; index: number; sci?: string; className?: string }) {
  const t = useT()
  const setScience = useApp((s) => s.setScience)
  return (
    <section className={className ? `panel-section ${className}` : 'panel-section'} style={{ ['--i' as string]: index }}>
      <h3>
        {title}
        {sci && (
          <button className="sci-why" onClick={() => setScience(sci)} aria-haspopup="dialog" aria-label={`${title} — ${t.science.why}`}>
            {t.science.why}
          </button>
        )}
      </h3>
      {children}
    </section>
  )
}

/**
 * 모바일 하단 시트: 끌어서 열고 닫기. 머리(손잡이)는 어디서나, 본문은 맨 위로 스크롤돼 있을 때 아래로 끌면.
 * 끄는 동안 시트가 손가락을 따라오고, 놓으면 거리·속도로 열기/닫기 결정.
 */
function useSheetDrag(panel: React.RefObject<HTMLElement | null>, head: React.RefObject<HTMLElement | null>, body: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = panel.current
    if (!el) return
    const mq = window.matchMedia?.('(max-width: 860px)')
    let start = 0, lastY = 0, lastT = 0, vel = 0, dragging = false, fromBody = false, armed = false
    const down = (e: PointerEvent) => {
      if (!mq?.matches || e.pointerType === 'mouse' && e.button !== 0) return
      const inHead = head.current?.contains(e.target as Node)
      const inBody = body.current?.contains(e.target as Node)
      if (!inHead && !inBody) return
      fromBody = !inHead
      // 본문은 맨 위에서 아래로 끌 때만 (안쪽 스크롤과 다투지 않게)
      if (fromBody && (!useApp.getState().panelOpen || (body.current?.scrollTop ?? 0) > 0)) return
      armed = true
      dragging = false
      start = lastY = e.clientY
      lastT = performance.now()
      vel = 0
    }
    const move = (e: PointerEvent) => {
      if (!armed) return
      const dy = e.clientY - start
      const open = useApp.getState().panelOpen
      if (!dragging) {
        if (Math.abs(dy) < 8) return
        // 본문에서 위로 끌면 그냥 스크롤
        if (fromBody && dy < 0) return void (armed = false)
        dragging = true
        el.classList.add('panel-dragging')
      }
      const now = performance.now()
      vel = (e.clientY - lastY) / Math.max(now - lastT, 1)
      lastY = e.clientY
      lastT = now
      const off = open ? Math.max(0, dy) : Math.min(0, dy)
      el.style.setProperty('--drag', `${off}px`)
      if (e.cancelable) e.preventDefault()
    }
    const up = () => {
      if (!armed) return
      armed = false
      if (!dragging) return
      dragging = false
      const dy = lastY - start
      const open = useApp.getState().panelOpen
      el.classList.remove('panel-dragging')
      el.style.removeProperty('--drag')
      if (open && (dy > 80 || vel > 0.5)) useApp.getState().togglePanel(false)
      else if (!open && (dy < -40 || vel < -0.5)) useApp.getState().togglePanel(true)
    }
    el.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => {
      el.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
  }, [panel, head, body])
}

export default function InfoPanel() {
  const t = useT()
  const lang = useApp((s) => s.lang)
  const place = useApp((s) => s.place)
  const open = useApp((s) => s.panelOpen)
  const togglePanel = useApp((s) => s.togglePanel)
  const setScience = useApp((s) => s.setScience)
  const stage = useApp((s) => s.stage)
  const replayCoach = useApp((s) => s.replayCoach)
  const nowMs = useApp((s) => s.now)
  const now = new Date(nowMs)
  const m = useMoonNow()
  const a = useAlmanacNow()
  const tz = place.tz
  const panelRef = useRef<HTMLElement>(null)
  const headRef = useRef<HTMLElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  useSheetDrag(panelRef, headRef, bodyRef)

  const time = (d: Date | null) => (d ? fmtTime(d, lang, tz) : '—')
  /** 다른 날이면 날짜도 붙인다 */
  const timeWithDay = (d: Date) => {
    const sameDay = d.getTime() >= a.dayStart.getTime() && d.getTime() < a.dayEnd.getTime()
    return sameDay ? time(d) : `${fmtShortDate(d, lang, tz)} ${time(d)}`
  }
  const up = m.horizon.altitude > 0
  const dir = t.compass[compassIndex(m.horizon.azimuth)]
  const placeName = placeDisplayName(place, t.location.default) ?? fmtLatLon(place.lat, place.lon)

  const e = a.events
  const ecl = a.eclipse
  const fm = a.fullMoon
  const mo = a.meteors
  const moName = t.meteor.shower(t.meteor.names[mo.shower.id])
  const moHr = mo.tonight ? Math.round(mo.tonight.maxHr) : 0
  // 한 문장 답: 떠 있으면 어디에·언제 지는지, 아래면 언제 뜨는지
  const nextSet = up ? (e.moonset && e.moonset > now ? e.moonset : a.nextMoonset) : null
  const nextRise = !up ? a.nextMoonrise : null

  return (
    <aside ref={panelRef} className={open ? 'panel' : 'panel panel-closed'} aria-label={t.panel.title}>
      <header ref={headRef} className="panel-head">
        <h2 className="eyebrow">{t.panel.title}</h2>
        <span className="panel-summary" aria-hidden>
          <MoonGlyph size={14} illumination={m.illumination} limbAngle={m.limbAngle} />
          <span className="panel-summary-text">
            {t.phase[m.phase]} · {fmtFixed(m.illumination * 100, 0, lang)}% · {up ? `${dir} ${fmtSignedDeg(m.horizon.altitude, 0)}` : t.panel.belowHorizon}
          </span>
        </span>
        <button
          className="icon-btn"
          onClick={() => togglePanel()}
          aria-expanded={open}
          aria-label={open ? t.panel.collapse : t.panel.expand}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
            <path d={open ? 'M4 6l4 4 4-4' : 'M4 10l4-4 4 4'} />
          </svg>
        </button>
      </header>

      <div ref={bodyRef} className="panel-body">
        {/* ── ① 지금 내 하늘의 달 ── */}
        <section className="sky-now" aria-live="polite">
          <p className="sky-now-where">{t.panel.skyOf(placeName)}</p>
          <div className="sky-now-moon">
            <button className="sky-now-glyph" onClick={() => setScience('phases')} aria-haspopup="dialog" aria-label={`${t.phase[m.phase]} — ${t.science.why}`}>
              <MoonGlyph detailed size={92} illumination={m.illumination} limbAngle={m.limbAngle} earthshine={m.illumination < 0.3 ? 0.08 : 0.04} />
            </button>
            <div className="sky-now-text">
              <h3 className={`sky-now-phase sky-now-phase-${lang}`}>{t.phase[m.phase]}</h3>
              <p className="sky-now-stats">
                <span className="sky-now-illum">
                  {fmtFixed(m.illumination * 100, 1, lang)}
                  <span className="unit">%</span>
                </span>
                {a.lunar && <span>{t.panel.lunarDate} {t.lunar(a.lunar.month, a.lunar.day, a.lunar.isLeapMonth)}</span>}
              </p>
            </div>
          </div>
          <p className={up ? 'sky-now-answer' : 'sky-now-answer is-below'}>
            <i aria-hidden />
            <span>
              <strong>{up ? t.panel.skyUp(dir, Math.round(m.horizon.altitude)) : t.panel.skyBelow}</strong>
              {nextSet && <small>{t.panel.setsAt(timeWithDay(nextSet), fmtRelative(nextSet, now, t))}</small>}
              {nextRise && <small>{t.panel.risesAt(timeWithDay(nextRise), fmtRelative(nextRise, now, t))}</small>}
              {!nextSet && !nextRise && a.moonAllDay && <small>{a.moonAllDay === 'up' ? t.panel.allDayUp : t.panel.allDayDown}</small>}
            </span>
          </p>
        </section>

        {/* ── ② 단계별 행동 (지구본: 지도로 · 위치 바꾸기 / 지도: 지구본·하늘로) ── */}
        <div id={PANEL_SLOT_ID} className="panel-slot" />

        {/* ── ③ 핵심 세 숫자: 월출 · 월몰 · 다음 보름 (나머지는 '자세히'로) ── */}
        <div className="quick" style={{ ['--i' as string]: 0 }}>
          <div>
            <span className="label">{t.panel.moonrise}</span>
            <span className="val">{time(e.moonrise)}</span>
          </div>
          <div>
            <span className="label">{t.panel.moonset}</span>
            <span className="val">{time(e.moonset)}</span>
          </div>
          <div className={fm.size === 'supermoon' ? 'is-super' : undefined}>
            <span className="label">{fm.isCurrent ? t.fullMoon.thisFull : t.fullMoon.nextFull}</span>
            <span className="val">
              {fmtShortDate(fm.date, lang, tz)}
              {fm.size === 'supermoon' && <small className="tag tag-halo">{t.fullMoon.supermoon}</small>}
            </span>
          </div>
        </div>

        {/* ── 유성우 기간이고 오늘 밤 보일 만하면 한 줄 ── */}
        {mo.active && moHr >= 3 && (
          <p className="meteor-line" style={{ ['--i' as string]: 1 }}>
            <span className="meteor-mark" aria-hidden />
            <span>
              <b>{moName}</b> · {t.meteor.rate(moHr)}
              <small>
                {t.meteor.bestAt(time(mo.tonight!.at))} · {t.meteor.moon[mo.tonight!.moon]} · {t.meteor.basis}
              </small>
            </span>
          </p>
        )}

        {/* ── ⑤ 궤도와 칭동 (자세히) ── */}
        <details className="panel-more" style={{ ['--i' as string]: 2 }}>
          <summary>
            <span>{t.panel.details}</span>
          </summary>
          <div className="panel-more-body">
            {/* 오늘 하늘 */}
            <Section title={t.panel.skyToday} index={0} className="panel-sub" sci="riseLater">
              <DayTimeline
                dayStart={a.dayStart}
                dayEnd={a.dayEnd}
                now={now}
                moonUp={a.moonUp}
                sunUp={a.sunUp}
                civilLight={a.civilLight}
                tz={tz}
                lang={lang}
                t={t}
              />
              <div className="triad">
                <div>
                  <span className="label">{t.panel.moonrise}</span>
                  <span className="val">{time(e.moonrise)}</span>
                </div>
                <div>
                  <span className="label">{t.panel.transit}</span>
                  <span className="val">
                    {time(e.moonTransit)}
                    {a.moonTransitAltitude !== null && <small> {a.moonTransitAltitude.toFixed(0)}°</small>}
                  </span>
                </div>
                <div>
                  <span className="label">{t.panel.moonset}</span>
                  <span className="val">{time(e.moonset)}</span>
                </div>
              </div>
              <p className="sun-line">
                <span className="sun-line-label">{t.panel.sunLine}</span>
                <span>
                  {t.panel.sunrise} <b>{time(e.sunrise)}</b>
                </span>
                <span>
                  {t.panel.sunset} <b>{time(e.sunset)}</b>
                </span>
                <span>
                  {t.panel.civilDusk} <b>{time(e.civilDusk)}</b>
                </span>
              </p>
            </Section>

            {/* 다가오는 달 */}
            <Section title={t.panel.upcoming} index={1} className="panel-sub" sci="eclipses">
              <ol className="phases" aria-label={t.panel.nextPhases}>
                {a.quarters.map((q) => (
                  <li key={q.date.getTime()} className={q.phase === 'full' && fm.size === 'supermoon' ? 'is-super' : undefined}>
                    <MoonGlyph
                      size={22}
                      illumination={{ new: 0, firstQuarter: 0.5, full: 1, lastQuarter: 0.5 }[q.phase]}
                      waxing={q.phase === 'firstQuarter'}
                      limbAngle={place.lat < 0 ? (q.phase === 'firstQuarter' ? 270 : 90) : undefined}
                    />
                    <span className="label">{t.quarter[q.phase]}</span>
                    <span className="val">{fmtShortDate(q.date, lang, tz)}</span>
                  </li>
                ))}
              </ol>
              <dl className="upcoming-list">
                <Row label={fm.isCurrent ? t.fullMoon.thisFull : t.fullMoon.nextFull} accent={fm.size === 'supermoon'}>
                  {fmtShortDate(fm.date, lang, tz)}{' '}
                  <span className={fm.size === 'supermoon' ? 'tag tag-halo' : 'tag'}>{t.fullMoon[fm.size]}</span>
                </Row>
                <Row label={`${t.panel.eclipse} · ${t.eclipse[ecl.kind]}`} accent={ecl.visibility !== 'none'}>
                  {fmtShortDate(ecl.peak, lang, tz)} {time(ecl.peak)}
                  <small className={ecl.visibility === 'none' ? 'row-sub dim-text' : 'row-sub'}>{t.eclipse[`visible_${ecl.visibility}`]}</small>
                </Row>
                <Row label={`${mo.active ? t.meteor.label : t.meteor.next} · ${t.meteor.names[mo.shower.id]}`} accent={mo.active && moHr >= 3}>
                  {(mo.peak < now ? t.meteor.peakPast : t.meteor.peak)(fmtShortDate(mo.peak, lang, tz))}
                  {mo.active && mo.tonight && moHr >= 1 ? (
                    <>
                      <small className="row-sub">{t.meteor.tonight(moHr, time(mo.tonight.at))}</small>
                      <small className="row-sub dim-text">{t.meteor.moon[mo.tonight.moon]}</small>
                    </>
                  ) : (
                    mo.active && <small className="row-sub dim-text">{t.meteor.tonightFew}</small>
                  )}
                </Row>
              </dl>
            </Section>


            <DistanceGauge
              distanceKm={m.distanceKm}
              perigeeKm={a.orbit.perigee.distanceKm}
              apogeeKm={a.orbit.apogee.distanceKm}
              supermoonKm={SUPERMOON_KM}
              t={t}
              lang={lang}
            />
            <dl>
              <Row label={t.panel.distance}>
                {fmtInt(m.distanceKm, lang)}
                <span className="unit">{t.units.km}</span>
              </Row>
              <Row label={t.panel.age}>
                {fmtFixed(m.ageDays, 1, lang)}
                {t.units.days}
              </Row>
              <Row label={t.panel.apparentSize}>{m.apparentDiameterDeg.toFixed(3)}°</Row>
              <Row label={`${t.panel.azimuth} / ${t.panel.altitude}`}>
                {m.horizon.azimuth.toFixed(0)}° · <span className={up ? undefined : 'below'}>{fmtSignedDeg(m.horizon.altitude)}</span>
              </Row>
            </dl>
            <div className="libration-row">
              <LibrationDial lat={m.libration.lat} lon={m.libration.lon} />
              <dl>
                <Row label={t.panel.libration}>
                  {t.panel.librationLat} {fmtSignedDeg(m.libration.lat)}
                </Row>
                <Row label="">
                  {t.panel.librationLon} {fmtSignedDeg(m.libration.lon)}
                </Row>
              </dl>
            </div>
            <button className="sci-why panel-more-why" onClick={() => setScience('libration')} aria-haspopup="dialog">
              {t.science.why}
            </button>
          </div>
        </details>
        <div id={PANEL_CREDITS_ID} className="credits-slot">
          <p className="credits">{t.credits}</p>
        </div>
        {(stage === 'globe' || stage === 'ground') && (
          <button className="coach-again" onClick={replayCoach} aria-keyshortcuts="?">
            {t.coach.again}
          </button>
        )}
      </div>
    </aside>
  )
}
