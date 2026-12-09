/**
 * '오늘의 달' 패널 맨 위 자리 — 지구본의 위치 카드·지도의 위치 카드를 패널 안으로 옮겨 하나로 묶는다.
 * 데스크톱(패널이 옆에 고정)에서만. 모바일은 패널이 접히는 시트라 기존처럼 화면 위에 띄운다.
 */
import { type ReactNode, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

export const PANEL_SLOT_ID = 'panel-slot'
const DESKTOP = '(min-width: 861px)'

export function usePanelSlot(): HTMLElement | null {
  const [el, setEl] = useState<HTMLElement | null>(null)
  useEffect(() => {
    const mq = window.matchMedia?.(DESKTOP)
    const sync = () => setEl(mq?.matches ? document.getElementById(PANEL_SLOT_ID) : null)
    sync()
    mq?.addEventListener('change', sync)
    return () => mq?.removeEventListener('change', sync)
  }, [])
  return el
}

/** 패널 자리가 있으면 그리로, 없으면 제자리에 */
export function InPanel({ slot, children }: { slot: HTMLElement | null; children: ReactNode }) {
  return slot ? createPortal(<div className="panel-place">{children}</div>, slot) : <>{children}</>
}
