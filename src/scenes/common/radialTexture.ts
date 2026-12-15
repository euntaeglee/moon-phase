/**
 * 방사형 알파 텍스처 (해 광채·먼지 같은 스프라이트용).
 * 캔버스 2D 그라디언트는 알파를 premultiply해서 저장하고 디더링까지 해서, 알파가 낮은 바깥쪽 픽셀의
 * RGB가 검정·원색으로 깨진다 → 크게 늘이고 블룸을 걸면 해 둘레에 색 점이 생김.
 * 그래서 RGB는 늘 흰색, 알파만 직접 계산해 DataTexture로 만든다.
 */
import * as THREE from 'three'

/** stops [반지름 0–1, 알파] 사이 선형 보간 (캔버스 addColorStop과 같은 규칙, 범위 밖은 끝값) */
export function radialAlpha(stops: readonly (readonly [number, number])[], r: number): number {
  if (r <= stops[0][0]) return stops[0][1]
  for (let i = 1; i < stops.length; i++) {
    const [r1, a1] = stops[i]
    if (r <= r1) {
      const [r0, a0] = stops[i - 1]
      return r1 > r0 ? a0 + ((a1 - a0) * (r - r0)) / (r1 - r0) : a1
    }
  }
  return stops[stops.length - 1][1]
}

export function radialTexture(stops: readonly (readonly [number, number])[], size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4)
  const h = size / 2
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x + 0.5 - h, y + 0.5 - h) / h
      const i = (y * size + x) * 4
      data[i] = data[i + 1] = data[i + 2] = 255
      data[i + 3] = Math.round(THREE.MathUtils.clamp(radialAlpha(stops, r), 0, 1) * 255)
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.needsUpdate = true
  return tex
}
