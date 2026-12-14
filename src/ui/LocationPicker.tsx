/**
 * 위치 고르기 — 내 위치(Geolocation) · 장소 검색(Photon) · (지구본 클릭은 GlobeStage)
 * 위치는 store(메모리)에만 둔다. 외부로 나가는 건 검색어/역지오코딩 요청뿐.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { type GeoResult, localPlaces, reverseGeocode, searchPlaces } from '../data/geocode'
import { useT } from '../i18n'
import { fmtLatLon, placeDisplayName, useApp } from '../store/app'

/** 좌표로 위치를 바꾸고, 이름이 없으면 역지오코딩으로 채운다 */
export function choosePlace(lat: number, lon: number, name: string | null = null) {
  const s = useApp.getState()
  s.setPlace(lat, lon, name)
  if (!name) reverseGeocode(lat, lon, s.lang).then((n) => n && useApp.getState().setPlaceName(lat, lon, n))
}

type LocateState = 'idle' | 'locating' | 'denied' | 'failed'

/** compact = 패널 안(데스크톱): 위치 이름은 패널 첫머리에 있으니 행동 버튼 + 접힌 '위치 바꾸기'만 */
export default function LocationPicker({ onEnter, compact = false }: { onEnter: () => void; compact?: boolean }) {
  const t = useT()
  const lang = useApp((s) => s.lang)
  const place = useApp((s) => s.place)
  const remember = useApp((s) => s.remember)
  const setRemember = useApp((s) => s.setRemember)
  const [q, setQ] = useState('')
  const [results, setResults] = useState<GeoResult[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [active, setActive] = useState(0)
  const [locate, setLocate] = useState<LocateState>('idle')
  const [tools, setTools] = useState(false)
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)

  // 검색 (디바운스 + 이전 요청 취소)
  useEffect(() => {
    if (!q.trim()) {
      setResults(null)
      return
    }
    // 내장 주요 도시는 바로 보여 주고, 네트워크 결과가 오면 합친다
    const local = localPlaces(q, lang)
    setResults(local.length ? local : null)
    setActive(0)
    if (q.trim().length < 2) return
    const ac = new AbortController()
    setBusy(true)
    const id = window.setTimeout(() => {
      searchPlaces(q, lang, ac.signal).then((r) => {
        if (!ac.signal.aborted) {
          setResults(r)
          setActive(0)
          setBusy(false)
        }
      })
    }, 280)
    return () => {
      ac.abort()
      window.clearTimeout(id)
    }
  }, [q, lang])

  const pick = (r: GeoResult) => {
    choosePlace(r.lat, r.lon, r.name)
    setQ('')
    setResults(null)
    inputRef.current?.blur()
  }

  const useMine = () => {
    if (!('geolocation' in navigator)) return setLocate('failed')
    setLocate('locating')
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocate('idle')
        choosePlace(pos.coords.latitude, pos.coords.longitude)
      },
      (err) => setLocate(err.code === err.PERMISSION_DENIED ? 'denied' : 'failed'),
      { enableHighAccuracy: false, timeout: 12_000, maximumAge: 600_000 },
    )
  }

  const name = placeDisplayName(place, t.location.default)
  const open = results !== null || busy

  const enterBtn = (
    <button className="btn-primary" onClick={onEnter}>
      <span>{t.globe.enter}</span>
      <svg viewBox="0 0 16 16" aria-hidden>
        <path d="M3 8h10M9 4l4 4-4 4" />
      </svg>
    </button>
  )
  const findJsx = (
    <>
      <div className="picker-search" role="combobox" aria-expanded={open} aria-owns={listId} aria-haspopup="listbox">
        <svg viewBox="0 0 16 16" aria-hidden className="picker-icon">
          <circle cx="7" cy="7" r="4.5" />
          <path d="M10.5 10.5 14 14" />
        </svg>
        <input
          ref={inputRef}
          type="search"
          value={q}
          placeholder={t.globe.search}
          aria-label={t.globe.search}
          aria-autocomplete="list"
          aria-controls={listId}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (!results?.length) return
            if (e.key === 'ArrowDown') (e.preventDefault(), setActive((a) => (a + 1) % results.length))
            else if (e.key === 'ArrowUp') (e.preventDefault(), setActive((a) => (a - 1 + results.length) % results.length))
            else if (e.key === 'Enter') (e.preventDefault(), pick(results[active]))
            else if (e.key === 'Escape') setResults(null)
          }}
        />
        {open && (
          <ul className="picker-results" role="listbox" id={listId}>
            {busy && !results?.length && <li className="picker-status">{t.globe.searching}</li>}
            {results && !results.length && !busy && <li className="picker-status">{t.globe.noResults}</li>}
            {results?.map((r, i) => (
              <li
                key={`${r.lat},${r.lon},${i}`}
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => (e.preventDefault(), pick(r))}
              >
                <span>{r.name}</span>
                <small>{r.detail}</small>
              </li>
            ))}
          </ul>
        )}
      </div>

      <button className="btn-ghost" onClick={useMine} disabled={locate === 'locating'}>
        <svg viewBox="0 0 16 16" aria-hidden>
          <circle cx="8" cy="8" r="3" />
          <path d="M8 1v3M8 12v3M1 8h3M12 8h3" />
        </svg>
        {locate === 'locating' ? t.globe.locating : t.globe.useMyLocation}
      </button>
      {(locate === 'denied' || locate === 'failed') && (
        <p className="picker-error" role="status">
          {locate === 'denied' ? t.globe.locateDenied : t.globe.locateFailed}
        </p>
      )}
    </>
  )
  const keepJsx = (
    <>
      <label className="picker-remember">
        <input type="checkbox" role="switch" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
        <i aria-hidden />
        <span>
          {t.globe.remember}
          <small>{t.globe.rememberNote}</small>
        </span>
      </label>
      <p className="picker-privacy">
        {t.globe.privacy}
        <br />
        <span className="picker-attr">{t.globe.attribution}</span>
      </p>
    </>
  )

  if (compact)
    return (
      <div className="picker picker-compact">
        {enterBtn}
        <button className="picker-toggle" aria-expanded={tools} onClick={() => setTools((v) => !v)}>
          <svg viewBox="0 0 16 16" aria-hidden className="picker-icon">
            <circle cx="7" cy="7" r="4.5" />
            <path d="M10.5 10.5 14 14" />
          </svg>
          <span>{t.globe.changePlace}</span>
          <span className="coords">{fmtLatLon(place.lat, place.lon)}</span>
          <svg viewBox="0 0 16 16" aria-hidden className="picker-chev">
            <path d={tools ? 'M4 10l4-4 4 4' : 'M4 6l4 4 4-4'} />
          </svg>
        </button>
        {tools && (
          <div className="picker-tools">
            {findJsx}
            {keepJsx}
          </div>
        )}
      </div>
    )

  return (
    <div className="picker">
      <p className="eyebrow">{t.globe.place}</p>
      <div className="picker-place">
        <span className={name ? 'picker-name' : 'picker-name picker-name-dim'}>{name ?? t.location.unnamed}</span>
        <span className="coords">{fmtLatLon(place.lat, place.lon)}</span>
      </div>

      {findJsx}
      {enterBtn}
      {keepJsx}
    </div>
  )
}
