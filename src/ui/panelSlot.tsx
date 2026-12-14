/**
 * '오늘의 달' 패널 맨 위 자리 — 지구본의 위치 카드·지도의 위치 카드를 패널 안으로 옮겨 하나로 묶는다.
 * 데스크톱·모바일 모두 (모바일은 하단 시트 안 — 화면 위에 띄우지 않음, 사용자 결정 2026-12-14).
 */
import { type ReactNode, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

export const PANEL_SLOT_ID = 'panel-slot'
export function usePanelSlot(): HTMLElement | null {
  const [el, setEl] = useState<HTMLElement | null>(null)
  useEffect(() => setEl(document.getElementById(PANEL_SLOT_ID)), [])
  return el
}

/** 패널 자리가 있으면 그리로, 없으면 제자리에 */
export function InPanel({ slot, children }: { slot: HTMLElement | null; children: ReactNode }) {
  return slot ? createPortal(<div className="panel-place">{children}</div>, slot) : <>{children}</>
}
