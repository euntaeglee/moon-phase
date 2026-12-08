/**
 * 날짜·숫자 포맷 — 항상 관측지 시간대(tz) 기준. Intl만 사용.
 */
import type { Lang } from '../store/app'
import type { Dict } from './ko'

const LOCALE: Record<Lang, string> = { ko: 'ko-KR', en: 'en-GB' }
const cache = new Map<string, Intl.DateTimeFormat>()

function dtf(lang: Lang, tz: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${lang}|${tz}|${JSON.stringify(opts)}`
  let f = cache.get(key)
  if (!f) cache.set(key, (f = new Intl.DateTimeFormat(LOCALE[lang], { timeZone: tz, ...opts })))
  return f
}

/** 21:43 */
export const fmtTime = (d: Date, lang: Lang, tz: string) =>
  dtf(lang, tz, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)

/** 21:43:07 */
export const fmtClock = (d: Date, lang: Lang, tz: string) =>
  dtf(lang, tz, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(d)

/** 12월 24일 (ko) · 24 Dec (en) */
export const fmtShortDate = (d: Date, lang: Lang, tz: string) =>
  dtf(lang, tz, lang === 'ko' ? { month: 'long', day: 'numeric' } : { day: 'numeric', month: 'short' }).format(d)

/** 2026년 12월 8일 (화) · Tue 8 Dec 2026 */
export const fmtLongDate = (d: Date, lang: Lang, tz: string) =>
  dtf(lang, tz, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }).format(d)

/** GMT+9 같은 짧은 시간대 이름 */
export const fmtTzName = (d: Date, lang: Lang, tz: string) =>
  dtf(lang, tz, { timeZoneName: 'short' }).formatToParts(d).find((p) => p.type === 'timeZoneName')?.value ?? tz

export const fmtInt = (n: number, lang: Lang) => Math.round(n).toLocaleString(LOCALE[lang])

export const fmtFixed = (n: number, digits: number, lang: Lang) =>
  n.toLocaleString(LOCALE[lang], { minimumFractionDigits: digits, maximumFractionDigits: digits })

/** 부호 포함 각도: +3.2° */
export const fmtSignedDeg = (n: number, digits = 1) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(digits)}°`

/** 지금부터 target까지 "2시간 10분 후" / "35분 전" */
export function fmtRelative(target: Date, now: Date, t: Dict): string {
  const diff = target.getTime() - now.getTime()
  const total = Math.round(Math.abs(diff) / 60000)
  const h = Math.floor(total / 60)
  const m = total % 60
  return diff >= 0 ? t.time.in(h, m) : t.time.ago(h, m)
}
