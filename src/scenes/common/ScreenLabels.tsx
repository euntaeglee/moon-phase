/**
 * 3D 위치에 붙는 DOM 라벨 — 라벨 요소는 캔버스 밖(React DOM)에 두고, 씬은 매 프레임 transform/opacity만 쓴다.
 * (drei Html은 React 19에서 라벨 루트가 비거나 언마운트 오류 → 사용하지 않음)
 */
import { useFrame, useThree } from '@react-three/fiber'
import { type RefObject, useMemo } from 'react'
import * as THREE from 'three'

export interface ScreenLabel {
  el: RefObject<HTMLElement | null>
  /** 매 프레임 월드 위치를 out에 써 넣고, 보임 정도(0~1)를 돌려준다 */
  update: (out: THREE.Vector3, camera: THREE.Camera) => number
}

export function ScreenLabels({ items }: { items: ScreenLabel[] }) {
  const { camera, size } = useThree()
  const v = useMemo(() => new THREE.Vector3(), [])
  const w = useMemo(() => new THREE.Vector3(), [])
  useFrame(() => {
    // 컨트롤이 꺼진 채 카메라를 직접 움직이면(하강) 역행렬이 렌더 전까지 갱신되지 않음
    camera.updateMatrixWorld()
    for (const it of items) {
      const el = it.el.current
      if (!el) continue
      let vis = it.update(v, camera)
      // 카메라 뒤 판정은 카메라 공간 z로 (역방향 깊이 버퍼에선 투영 z로 앞뒤를 가를 수 없어 뒤쪽 라벨이 앞에 겹쳐 보였음)
      const behind = w.copy(v).applyMatrix4(camera.matrixWorldInverse).z > -1e-3
      v.project(camera)
      if (behind || !(Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05)) vis = 0
      el.style.transform = `translate3d(${(((v.x + 1) / 2) * size.width).toFixed(1)}px, ${(((1 - v.y) / 2) * size.height).toFixed(1)}px, 0)`
      el.style.opacity = vis.toFixed(3)
    }
  })
  return null
}
