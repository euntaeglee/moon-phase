/**
 * '오늘의 달' 패널 맨 위 자리 — 지구본의 위치 카드·지도의 위치 카드를 패널 안으로 옮겨 하나로 묶는다.
 * 데스크톱·모바일 모두 (모바일은 하단 시트 안 — 화면 위에 띄우지 않음, 사용자 결정 2026-12-14).
 */
import { type ReactNode, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

export const PANEL_SLOT_ID = 'panel-slot'
/** 패널 맨 아래 출처 자리 — 단계별 데이터 출처(지형·지도·날씨·모델)를 계산 출처 옆에 모음 */
export const PANEL_CREDITS_ID = 'panel-credits'
export function usePanelSlot(id: string = PANEL_SLOT_ID): HTMLElement | null {
  const [el, setEl] = useState<HTMLElement | null>(null)
  useEffect(() => setEl(document.getElementById(id)), [id])
  return el
}

/** 단계 화면의 데이터 출처 — 화면 위(타임라인·독 사이)에 끼우지 않고 패널 출처 줄로 */
export function StageCredits({ children }: { children: ReactNode }) {
  const slot = usePanelSlot(PANEL_CREDITS_ID)
  return slot ? createPortal(<p className="credits">{children}</p>, slot) : null
}

/** 패널 자리가 있으면 그리로, 없으면 제자리에 */
export function InPanel({ slot, children }: { slot: HTMLElement | null; children: ReactNode }) {
  return slot ? createPortal(<div className="panel-place">{children}</div>, slot) : <>{children}</>
}
