/**
 * 날씨 (하늘 장면의 구름·비·눈·안개) — Open-Meteo 예보 API (키 없음).
 * 위치(소수 2자리로 반올림)를 보내 시간별 값을 받고, 타임 스크러버 시각에 맞는 값을 보간한다.
 * 범위: 과거 16일 ~ 앞으로 16일 (스크러버 ±15일을 덮음). 실패하면 null → 맑은 하늘.
 */

export type WeatherKind = 'clear' | 'partly' | 'cloudy' | 'overcast' | 'fog' | 'drizzle' | 'rain' | 'snow' | 'storm'

export interface WeatherHour {
  /** 시각 (ms) */
  t: number
  /** 전체 운량 0~100 */
  cloud: number
  /** 하층운 0~100 */
  low: number
  /** 강수 mm/h */
  precip: number
  /** 적설 cm/h */
  snow: number
  /** WMO weather code */
  code: number
  /** 시정 m (없으면 NaN) */
  vis: number
}

export interface Weather {
  kind: WeatherKind
  /** 운량 0~1 */
  cover: number
  /** 구름 두께감(하층운 비율) 0~1 */
  low: number
  /** 비 세기 0~1 */
  rain: number
  /** 눈 세기 0~1 */
  snow: number
  /** 안개·박무 0~1 */
  fog: number
  /** 뇌우 */
  storm: boolean
}

export const CLEAR: Weather = { kind: 'clear', cover: 0, low: 0, rain: 0, snow: 0, fog: 0, storm: false }

const round2 = (x: number) => Math.round(x * 100) / 100

export function weatherUrl(lat: number, lon: number): string {
  const q = new URLSearchParams({
    latitude: String(round2(lat)),
    longitude: String(round2(lon)),
    hourly: 'cloud_cover,cloud_cover_low,precipitation,snowfall,weather_code,visibility',
    past_days: '16',
    forecast_days: '16',
    timeformat: 'unixtime',
    timezone: 'GMT',
  })
  return `https://api.open-meteo.com/v1/forecast?${q}`
}

interface OpenMeteoJson {
  hourly?: {
    time?: number[]
    cloud_cover?: (number | null)[]
    cloud_cover_low?: (number | null)[]
    precipitation?: (number | null)[]
    snowfall?: (number | null)[]
    weather_code?: (number | null)[]
    visibility?: (number | null)[]
  }
}

/** Open-Meteo JSON → 시간 순 배열 (값이 비어 있는 시간은 건너뜀) */
export function parseOpenMeteo(json: unknown): WeatherHour[] {
  const h = (json as OpenMeteoJson | null)?.hourly
  if (!h?.time || !Array.isArray(h.time)) return []
  const out: WeatherHour[] = []
  for (let i = 0; i < h.time.length; i++) {
    const cloud = h.cloud_cover?.[i]
    const code = h.weather_code?.[i]
    if (cloud == null || code == null) continue
    out.push({
      t: h.time[i] * 1000,
      cloud,
      low: h.cloud_cover_low?.[i] ?? 0,
      precip: h.precipitation?.[i] ?? 0,
      snow: h.snowfall?.[i] ?? 0,
      code,
      vis: h.visibility?.[i] ?? NaN,
    })
  }
  return out
}

const isSnowCode = (c: number) => (c >= 71 && c <= 77) || c === 85 || c === 86
const isRainCode = (c: number) => (c >= 51 && c <= 67) || (c >= 80 && c <= 82)
const isStormCode = (c: number) => c >= 95
const isFogCode = (c: number) => c === 45 || c === 48

export function kindOf(code: number, cover: number): WeatherKind {
  if (isStormCode(code)) return 'storm'
  if (isSnowCode(code)) return 'snow'
  if (code >= 51 && code <= 57) return 'drizzle'
  if (isRainCode(code)) return 'rain'
  if (isFogCode(code)) return 'fog'
  if (cover >= 0.9) return 'overcast'
  if (cover >= 0.6) return 'cloudy'
  if (cover >= 0.2) return 'partly'
  return 'clear'
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

/** 한 시간 값 → 화면용 세기 */
export function toWeather(h: WeatherHour): Weather {
  const cover = clamp01(h.cloud / 100)
  const snowy = isSnowCode(h.code) || (h.snow > 0 && h.snow * 7 >= h.precip)
  const wet = isRainCode(h.code) || isStormCode(h.code) || h.precip > 0.05
  // 코드는 비인데 강수량이 0이면 약하게라도 보이게
  const rain = !snowy && wet ? Math.max(clamp01(h.precip / 4), 0.25) : 0
  const snow = snowy ? Math.max(clamp01(h.snow / 1.2), 0.3) : 0
  // 시정 24km 이상 = 0, 1km 이하 = 1 (로그)
  const visFog = Number.isFinite(h.vis) ? clamp01(1 - Math.log10(Math.max(h.vis, 1) / 1000) / Math.log10(24)) : 0
  const fog = Math.max(visFog, isFogCode(h.code) ? 0.8 : 0)
  return {
    kind: kindOf(h.code, cover),
    cover: Math.max(cover, rain > 0 || snow > 0 ? 0.85 : 0, isFogCode(h.code) ? 0.6 : 0),
    low: clamp01(h.low / 100),
    rain,
    snow,
    fog,
    storm: isStormCode(h.code),
  }
}

/**
 * 시각 → 날씨. 이웃한 두 시간 사이를 보간(종류·뇌우는 가까운 쪽).
 * 데이터 범위에서 1.5시간 넘게 벗어나면 null.
 */
export function weatherAt(hours: WeatherHour[], date: Date): Weather | null {
  if (!hours.length) return null
  const t = date.getTime()
  const HOUR = 3600_000
  if (t < hours[0].t - 1.5 * HOUR || t > hours[hours.length - 1].t + 1.5 * HOUR) return null
  let i = 0
  while (i < hours.length - 1 && hours[i + 1].t <= t) i++
  const a = toWeather(hours[i])
  const nb = hours[i + 1]
  if (!nb || t <= hours[i].t) return a
  const k = clamp01((t - hours[i].t) / (nb.t - hours[i].t))
  const b = toWeather(nb)
  const L = (x: number, y: number) => x + (y - x) * k
  const near = k < 0.5 ? a : b
  return { kind: near.kind, storm: near.storm, cover: L(a.cover, b.cover), low: L(a.low, b.low), rain: L(a.rain, b.rain), snow: L(a.snow, b.snow), fog: L(a.fog, b.fog) }
}

/** 미리보기·디버그용 (?wx=rain 등) */
export const PRESETS: Record<string, Weather> = {
  clear: CLEAR,
  partly: { kind: 'partly', cover: 0.4, low: 0.2, rain: 0, snow: 0, fog: 0, storm: false },
  cloudy: { kind: 'cloudy', cover: 0.72, low: 0.5, rain: 0, snow: 0, fog: 0.1, storm: false },
  overcast: { kind: 'overcast', cover: 0.97, low: 0.8, rain: 0, snow: 0, fog: 0.2, storm: false },
  fog: { kind: 'fog', cover: 0.6, low: 0.9, rain: 0, snow: 0, fog: 0.9, storm: false },
  rain: { kind: 'rain', cover: 0.95, low: 0.8, rain: 0.7, snow: 0, fog: 0.35, storm: false },
  snow: { kind: 'snow', cover: 0.92, low: 0.7, rain: 0, snow: 0.7, fog: 0.4, storm: false },
  storm: { kind: 'storm', cover: 1, low: 0.9, rain: 1, snow: 0, fog: 0.4, storm: true },
}

const cache = new Map<string, Promise<WeatherHour[]>>()

/** 위치별 한 번만 요청 (0.1° 격자 캐시). 실패는 빈 배열 */
export function fetchWeather(lat: number, lon: number): Promise<WeatherHour[]> {
  const key = `${lat.toFixed(1)},${lon.toFixed(1)}`
  let p = cache.get(key)
  if (!p) {
    p = fetch(weatherUrl(lat, lon))
      .then((r) => (r.ok ? r.json() : null))
      .then(parseOpenMeteo)
      .catch(() => {
        cache.delete(key)
        return []
      })
    cache.set(key, p)
  }
  return p
}
