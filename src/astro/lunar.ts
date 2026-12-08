/**
 * 한국 음력 (kor-lunar, 한국천문연구원 데이터 기반, 양력 1890-01-21 ~ 2050-12-31).
 * 관측지 시간대의 '오늘' 양력 날짜를 음력으로 바꾼다.
 * 주의: 한국 음력은 KST 기준으로 삭일을 정하므로, 해외 관측지에서는 그 지역 날짜를
 * 한국 달력에 대입한 값이다 (월령은 moon.ts의 ageDays가 물리적으로 정확).
 */
import { toLunar } from 'kor-lunar'
import { zonedParts } from './time'

export interface KoreanLunarDate {
  year: number
  month: number
  day: number
  isLeapMonth: boolean
  /** 간지 연도 (예: 병오) */
  secha: string
}

export function koreanLunarDate(date: Date, tz: string): KoreanLunarDate | null {
  const p = zonedParts(date, tz)
  try {
    const l = toLunar(p.year, p.month, p.day)
    return { year: l.year, month: l.month, day: l.day, isLeapMonth: l.isLeapMonth, secha: l.secha }
  } catch {
    return null // 지원 범위 밖
  }
}
