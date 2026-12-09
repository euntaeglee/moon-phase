/**
 * 정보 패널 (PLAN §3) — 천문 연감의 표처럼: 작은 라벨 + 모노스페이스 숫자.
 * 데스크톱: 우측 고정 패널 / 모바일: 하단 시트 (M7에서 제스처 보강).
 */
import { SUPERMOON_KM, compassIndex } from '../astro/events'
import { useT } from '../i18n'
import { fmtFixed, fmtInt, fmtRelative, fmtShortDate, fmtSignedDeg, fmtTime } from '../i18n/format'
import { useApp } from '../store/app'
import { DayTimeline, DistanceGauge, LibrationDial } from './graphics'
import { useAlmanacNow, useMoonNow } from './hooks'
import MoonGlyph from './MoonGlyph'
import { PANEL_SLOT_ID } from './panelSlot'
import type { ReactNode } from 'react'

function Row({ label, children, accent }: { label: ReactNode; children: ReactNode; accent?: boolean }) {
  return (
    <div className={accent ? 'row row-accent' : 'row'}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

/** sci = 관련 '달의 과학' 챕터 — 제목 줄 끝에 '왜?' 버튼 */
function Section({ title, children, index, sci }: { title: string; children: ReactNode; index: number; sci?: string }) {
  const t = useT()
  const setScience = useApp((s) => s.setScience)
  return (
    <section className="panel-section" style={{ ['--i' as string]: index }}>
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

export default function InfoPanel() {
  const t = useT()
  const lang = useApp((s) => s.lang)
  const place = useApp((s) => s.place)
  const open = useApp((s) => s.panelOpen)
  const togglePanel = useApp((s) => s.togglePanel)
  const nowMs = useApp((s) => s.now)
  const now = new Date(nowMs)
  const m = useMoonNow()
  const a = useAlmanacNow()
  const tz = place.tz

  const time = (d: Date | null) => (d ? fmtTime(d, lang, tz) : '—')
  /** 다른 날이면 날짜도 붙인다 */
  const timeWithDay = (d: Date) => {
    const sameDay = d.getTime() >= a.dayStart.getTime() && d.getTime() < a.dayEnd.getTime()
    return sameDay ? time(d) : `${fmtShortDate(d, lang, tz)} ${time(d)}`
  }
  const up = m.horizon.altitude > 0
  const dir = t.compass[compassIndex(m.horizon.azimuth)]

  const e = a.events

  const ecl = a.eclipse
  const fm = a.fullMoon

  return (
    <aside className={open ? 'panel' : 'panel panel-closed'} aria-label={t.panel.title}>
      <header className="panel-head">
        <h2 className="eyebrow">{t.panel.title}</h2>
        <span className="panel-summary" aria-hidden>
          <MoonGlyph size={14} illumination={m.illumination} limbAngle={m.limbAngle} />
          {fmtFixed(m.illumination * 100, 1, lang)}% · {dir} {m.horizon.azimuth.toFixed(0)}° {fmtSignedDeg(m.horizon.altitude, 0)}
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

      <div className="panel-body">
        <div id={PANEL_SLOT_ID} className="panel-slot" />
        {/* ── 지금 ── */}
        <Section title={t.panel.now} index={0} sci="phases">
          <dl>
            <Row label={t.panel.illumination} accent>
              <span className="num-lg">{fmtFixed(m.illumination * 100, 1, lang)}</span>
              <span className="unit">%</span>
            </Row>
            <Row label={t.panel.age}>
              {fmtFixed(m.ageDays, 1, lang)}
              <span className="unit">{t.units.days}</span>
            </Row>
            <Row label={`${t.panel.azimuth} / ${t.panel.altitude}`}>
              <span className="dim-text">{dir}</span> {m.horizon.azimuth.toFixed(0)}° ·{' '}
              <span className={up ? undefined : 'below'}>{fmtSignedDeg(m.horizon.altitude)}</span>
            </Row>
            {!up && (
              <Row label={t.panel.belowHorizon}>
                {a.nextMoonrise ? (
                  <>
                    {t.panel.nextRise} {timeWithDay(a.nextMoonrise)}{' '}
                    <span className="dim-text">· {fmtRelative(a.nextMoonrise, now, t)}</span>
                  </>
                ) : (
                  '—'
                )}
              </Row>
            )}
          </dl>
        </Section>

        {/* ── 오늘 ── */}
        <Section title={t.panel.today} index={1} sci="riseLater">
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
          {a.moonAllDay && (
            <p className="note note-accent">{a.moonAllDay === 'up' ? t.panel.allDayUp : t.panel.allDayDown}</p>
          )}
          {!e.moonrise && !a.moonAllDay && a.nextMoonrise && (
            <p className="note">
              {t.panel.nextRise} {timeWithDay(a.nextMoonrise)}
            </p>
          )}
        </Section>

        {/* ── 궤도 ── */}
        <Section title={t.panel.orbit} index={2} sci="libration">
          <dl>
            <Row label={t.panel.distance}>
              {fmtInt(m.distanceKm, lang)}
              <span className="unit">{t.units.km}</span>
            </Row>
          </dl>
          <DistanceGauge
            distanceKm={m.distanceKm}
            perigeeKm={a.orbit.perigee.distanceKm}
            apogeeKm={a.orbit.apogee.distanceKm}
            supermoonKm={SUPERMOON_KM}
            t={t}
            lang={lang}
          />
          <dl>
            <Row label={t.panel.apparentSize}>{m.apparentDiameterDeg.toFixed(3)}°</Row>
            <Row label={fm.isCurrent ? t.fullMoon.thisFull : t.fullMoon.nextFull} accent={fm.size === 'supermoon'}>
              {fmtShortDate(fm.date, lang, tz)} ·{' '}
              <span className={fm.size === 'supermoon' ? 'tag tag-halo' : 'tag'}>{t.fullMoon[fm.size]}</span>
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
        </Section>

        {/* ── 달력 ── */}
        <Section title={t.panel.calendar} index={3}>
          <dl>
            {a.lunar && (
              <Row label={t.panel.lunarDate}>{t.lunar(a.lunar.month, a.lunar.day, a.lunar.isLeapMonth)}</Row>
            )}
          </dl>
          <ol className="phases" aria-label={t.panel.nextPhases}>
            {a.quarters.map((q) => (
              <li key={q.date.getTime()}>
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
        </Section>

        {/* ── 다음 월식 ── */}
        <Section title={t.panel.eclipse} index={4} sci="eclipses">
          <dl>
            <Row label={t.eclipse[ecl.kind]}>
              {fmtShortDate(ecl.peak, lang, tz)} {time(ecl.peak)}
            </Row>
            <Row label="" accent={ecl.visibility !== 'none'}>
              <span className={ecl.visibility === 'none' ? 'dim-text' : undefined}>
                {t.eclipse[`visible_${ecl.visibility}`]}
              </span>
            </Row>
          </dl>
        </Section>

        {/* ── 해 ── */}
        <Section title={t.panel.sun} index={5}>
          <div className="triad triad-sun">
            <div>
              <span className="label">{t.panel.sunrise}</span>
              <span className="val">{time(e.sunrise)}</span>
            </div>
            <div>
              <span className="label">{t.panel.sunset}</span>
              <span className="val">{time(e.sunset)}</span>
            </div>
            <div>
              <span className="label">{t.panel.civilDusk}</span>
              <span className="val">{time(e.civilDusk)}</span>
            </div>
          </div>
        </Section>
        <p className="credits">{t.credits}</p>
      </div>
    </aside>
  )
}
