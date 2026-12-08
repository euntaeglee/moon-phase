/**
 * 육지 마스크 텍스처 로더 — public/assets/globe/land-mask.png (scripts/build-land-mask.mjs 로 생성)
 * 실패하면 null → 지구본은 바다·격자만으로 그려진다 (레이어 독립 폴백).
 */
import * as THREE from 'three'

let cache: Promise<THREE.Texture | null> | null = null

export function loadLandMask(): Promise<THREE.Texture | null> {
  cache ??= new THREE.TextureLoader()
    .loadAsync(`${import.meta.env.BASE_URL}assets/globe/land-mask.png`)
    .then((t) => {
      // 데이터 텍스처: 색 변환 없음, 첫 행 = 북쪽(v=0)
      t.colorSpace = THREE.NoColorSpace
      t.flipY = false
      t.generateMipmaps = false
      t.minFilter = THREE.LinearFilter
      t.magFilter = THREE.LinearFilter
      t.wrapS = THREE.RepeatWrapping
      t.needsUpdate = true
      return t
    })
    .catch(() => null)
  return cache
}
