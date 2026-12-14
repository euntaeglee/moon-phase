/**
 * 데스크톱: 오른쪽 정보 패널은 캔버스 위에 반투명 검정으로 겹친다.
 * 캔버스는 패널·제목줄 밑까지 넓게 그리고, 카메라 화면 중심은 보이는 영역 가운데로 옮긴다 (setViewOffset).
 * 모바일(≤860px)은 패널이 바텀시트라 0.
 */
import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import type * as THREE from 'three'

function cssPx(name: string): number {
  if (typeof window === 'undefined' || window.innerWidth <= 860) return 0
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name))
  return Number.isFinite(v) ? v : 0
}
/** 캔버스 오른쪽을 덮는 패널 폭 (px) */
export const panelInset = () => cssPx('--panel-w')
/** 캔버스 위쪽을 덮는 제목줄 높이 (px) — 장면이 화면 맨 위부터 그려짐 */
export const topInset = () => cssPx('--top-h')

/** 화면 가운데를 패널 왼쪽 영역 가운데로. shift: 거기서 오른쪽으로 더 미는 px, up: 위로 미는 px */
export function PanelViewOffset({ shift = 0, up = 0 }: { shift?: number; up?: number }) {
  const { camera, size } = useThree()
  useEffect(() => {
    const cam = camera as THREE.PerspectiveCamera
    const x = panelInset() / 2 - shift
    const y = up - topInset() / 2
    if (x || y) cam.setViewOffset(size.width, size.height, x, y, size.width, size.height)
    else cam.clearViewOffset()
    cam.updateProjectionMatrix()
  }, [camera, size, shift, up])
  return null
}
