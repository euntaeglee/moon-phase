/**
 * M1: 정보 패널 + 임시 히어로 무대. 3D 씬(Globe → Map → Descent → Ground)은 M2~M4에서 stage 영역을 교체한다.
 */
import { useEffect } from 'react'
import { useT } from './i18n'
import { useApp } from './store/app'
import { parseUrlState } from './store/url'
import { useClock } from './ui/hooks'
import InfoPanel from './ui/InfoPanel'
import { Hero, HorizonStrip, TopBar } from './ui/Stage'
import './ui/ui.css'

function useUrlState() {
  useEffect(() => {
    const u = parseUrlState(window.location.search)
    const s = useApp.getState()
    if (u.lat !== undefined && u.lon !== undefined) s.setPlace(u.lat, u.lon, u.name ?? null)
    if (u.t !== undefined) s.setFixedTime(u.t)
    if (u.lang) s.setLang(u.lang)
  }, [])
}

function useDocumentLang() {
  const lang = useApp((s) => s.lang)
  const t = useT()
  useEffect(() => {
    document.documentElement.lang = lang
    document.title = t.meta.title
  }, [lang, t])
}

export default function App() {
  useUrlState()
  useClock()
  useDocumentLang()

  return (
    <div className="app">
      <TopBar />
      <Hero />
      <HorizonStrip />
      <InfoPanel />
    </div>
  )
}
