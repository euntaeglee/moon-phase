/**
 * 지구본 실사 지도 로더 — NASA Blue Marble(12월)·Black Marble 2016·Blue Marble Clouds (public/assets/globe/, scripts/build-earth-maps.py)
 * 레이어마다 독립 폴백: 못 불러오면 null → 셰이더가 그 레이어만 절차적으로 그린다.
 * 낮 지도는 2K를 먼저 쓰고 4K로 조용히 교체(같은 그림이라 바뀌는 티가 안 남).
 */
import * as THREE from 'three'

export interface EarthMaps {
  day: THREE.Texture | null
  night: THREE.Texture | null
  clouds: THREE.Texture | null
}

export const EARTH_MAP_URLS = {
  daySm: 'assets/globe/earth-day-2k.webp',
  dayLg: 'assets/globe/earth-day-4k.webp',
  night: 'assets/globe/earth-night-4k.webp',
  clouds: 'assets/globe/earth-clouds-2k.webp',
} as const

/** 첫 화면을 이 시간 넘게 붙잡지 않음 — 늦으면 절차적 표면으로 시작하고 도착하면 교체 */
export const EARTH_MAP_WAIT_MS = 6000

function load(url: string, color: boolean, aniso: number): Promise<THREE.Texture | null> {
  return new THREE.TextureLoader()
    .loadAsync(`${import.meta.env.BASE_URL}${url}`)
    .then((t) => {
      // 등장방형: 구 지오메트리 uv(+0.25 경도 보정)로 샘플 → 날짜변경선에서도 밉맵 이음매 없음
      t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace
      t.wrapS = THREE.RepeatWrapping
      t.wrapT = THREE.ClampToEdgeWrapping
      t.anisotropy = aniso
      t.needsUpdate = true
      return t
    })
    .catch(() => null)
}

/**
 * 지도 셋을 불러와 갱신될 때마다 onChange. 첫 단계(낮 2K·밤·구름)가 끝나면(성공이든 실패든) onSettled.
 * 반환값: 정리 함수(받은 텍스처 해제).
 */
export function loadEarthMaps(
  aniso: number,
  onChange: (m: EarthMaps) => void,
  onSettled: () => void,
  /** lite: 작게 보이는 곳(달 하늘의 지구)용 — 2K 낮·구름만, 밤 지도·4K 없음 (모바일 GPU 메모리) */
  opts: { lite?: boolean } = {},
  /** 4K 낮 지도까지 끝남(성공이든 실패든) — 인트로가 이걸 기다려 화면 시작 후 큰 텍스처 교체로 끊기지 않게 */
  onFull?: () => void,
): () => void {
  let live = true
  const owned: THREE.Texture[] = []
  const maps: EarthMaps = { day: null, night: null, clouds: null }
  const take = (t: THREE.Texture | null) => {
    if (t) owned.push(t)
    return live ? t : null
  }
  const emit = () => live && onChange({ ...maps })
  const first = Promise.all([
    load(EARTH_MAP_URLS.daySm, true, aniso).then((t) => (maps.day = take(t) ?? maps.day)),
    opts.lite ? Promise.resolve(null) : load(EARTH_MAP_URLS.night, false, aniso).then((t) => (maps.night = take(t))),
    load(EARTH_MAP_URLS.clouds, false, aniso).then((t) => (maps.clouds = take(t))),
  ])
  first.then(() => {
    emit()
    if (live) onSettled()
    if (opts.lite) return void (live && onFull?.())
    load(EARTH_MAP_URLS.dayLg, true, aniso).then((t) => {
      const big = take(t)
      if (!big) return void (live && onFull?.())
      const old = maps.day
      maps.day = big
      emit()
      // 4K가 셰이더에 들어간 뒤 2K 해제 (GPU 메모리)
      if (old) setTimeout(() => old.dispose(), 1000)
      if (live) onFull?.()
    })
  })
  return () => {
    live = false
    owned.forEach((t) => t.dispose())
  }
}
