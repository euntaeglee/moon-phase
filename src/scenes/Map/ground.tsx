/**
 * GROUND(1인칭, PLAN §2.6) 전용 씬 요소 — MapScene 안에서 지도·건물과 같은 세계를 공유한다.
 *  - BscStars: 실제 별(BSC5)을 항성시로 회전, 등급·색온도·소광
 *  - MoonSphere: 실제 태양 방향으로 조명, 칭동·자전축 반영한 달 구체 + 빛무리
 *  - Ridges: 지형 타일로 계산한 지평선 산 실루엣 3~4겹
 *  - HorizonRing: 지평선 방위 눈금 HUD
 *  - MoonIndicator: 화면 안 마커 / 화면 밖 가장자리 화살표 (PLAN §2.7)
 */
import { panelInset, topInset } from '../common/panelInset'
import { useFrame, useThree } from '@react-three/fiber'
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import type { Mat3 } from '../../astro/sky'
import { type HorizonProfile, AZ_STEPS } from '../../data/terrain'
import { type StarField, loadStars, tempToRgb } from '../../data/stars'
import { bscFrag, bscVert, moonFrag, moonVert, ridgeFrag, ridgeVert } from '../../shaders/ground'
import { moonDiscVert, moonGlowFrag } from '../../shaders/map'
import { TOKENS } from '../../styles/tokens'
import { type Inset, screenIndicator } from '../common/indicator'

const C = (hex: string) => new THREE.Color(hex)
const DEG = Math.PI / 180

/** 행 우선 Mat3 + 이동 → Matrix4 */
export function setMat4(out: THREE.Matrix4, m: Mat3, t: THREE.Vector3, s = 1) {
  return out.set(m[0] * s, m[1] * s, m[2] * s, t.x, m[3] * s, m[4] * s, m[5] * s, t.y, m[6] * s, m[7] * s, m[8] * s, t.z, 0, 0, 0, 1)
}

/* ───────── 별 ───────── */
export interface StarUniforms {
  uOpacity: { value: number }
  uLimit: { value: number }
  uZoom: { value: number }
  uTime: { value: number }
}

export function BscStars({ eqj, uniforms }: { eqj: Mat3; uniforms: StarUniforms }) {
  const [field, setField] = useState<StarField | null>(null)
  useEffect(() => {
    let live = true
    loadStars().then((f) => live && setField(f))
    return () => {
      live = false
    }
  }, [])
  const geom = useMemo(() => {
    if (!field) return null
    const g = new THREE.BufferGeometry()
    const col = new Float32Array(field.count * 3)
    const seed = new Float32Array(field.count)
    for (let i = 0; i < field.count; i++) {
      col.set(tempToRgb(field.temp[i]), i * 3)
      seed[i] = ((i * 2654435761) % 1000) / 1000
    }
    g.setAttribute('position', new THREE.BufferAttribute(field.dir, 3))
    g.setAttribute('aMag', new THREE.BufferAttribute(field.mag, 1))
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3))
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1))
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2)
    return g
  }, [field])
  const { gl, camera } = useThree()
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: bscVert,
        fragmentShader: bscFrag,
        uniforms: { ...uniforms, uPixelRatio: { value: gl.getPixelRatio() } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [gl, uniforms],
  )
  useEffect(() => () => mat.dispose(), [mat])
  const ref = useRef<THREE.Points>(null)
  useFrame(() => {
    const p = ref.current
    if (!p) return
    mat.uniforms.uPixelRatio.value = gl.getPixelRatio()
    setMat4(p.matrix, eqj, camera.position)
    p.matrixWorldNeedsUpdate = true
  })
  if (!geom) return null
  return <points ref={ref} geometry={geom} material={mat} matrixAutoUpdate={false} renderOrder={-9} frustumCulled={false} raycast={() => null} />
}

/* ───────── 달 ───────── */
export const MOON_D = 40000
/** NASA SVS CGI Moon Kit (LRO LROC WAC 색 지도) — public/assets/CREDITS.md */
const MOON_MAP_SM = 'assets/moon/lroc-1k.webp'
const MOON_MAP_LG = 'assets/moon/lroc-4k.webp'
/** LOLA 고도(CGI Moon Kit ldem_4)에서 만든 경사 지도 — scripts/build-moon-dem.py */
const MOON_SLOPE = 'assets/moon/slope-4.webp'
/** slope-4.webp 인코딩 배율 (build-moon-dem.py의 K) */
export const SLOPE_K = 1.3285
/** 하늘 화면 달 강조 배율 (기본) — 달이 화면의 주인공 (사용자 결정 2.5 → 4) */
export const MOON_EMPHASIS = 4
/** 화면에서 보이게 지형 경사 과장 */
const SLOPE_EXAGGERATE = 2.2
/** 지도 고지대(sRGB 177 ≈ 선형 0.447)를 --moon 토큰 밝기로 */
const MAP_GAIN = 1 / 0.447

export interface MoonProps {
  dir: THREE.Vector3
  body: Mat3
  sunDir: THREE.Vector3
  /** 실제 각지름(°) */
  diamDeg: number
  /** 강조 배율 (MOON_EMPHASIS 또는 1) */
  scaleRef: RefObject<number>
  illumination: number
  moonAlt: number
  day: number
}

export function MoonSphere({ dir, body, sunDir, diamDeg, scaleRef, illumination, moonAlt, day }: MoonProps) {
  const { camera, size } = useThree()
  const cam = camera as THREE.PerspectiveCamera
  const mats = useMemo(
    () => ({
      moon: new THREE.ShaderMaterial({
        vertexShader: moonVert,
        fragmentShader: moonFrag,
        uniforms: {
          uSunDir: { value: new THREE.Vector3() },
          uMoon: { value: C(TOKENS.moon) },
          uMare: { value: C(TOKENS.mare) },
          uEarthshineCol: { value: C(TOKENS.earthshine) },
          uDusk: { value: C(TOKENS.dusk) },
          uEarthshine: { value: 0 },
          uRedden: { value: 0 },
          uOpacity: { value: 1 },
          uDetail: { value: 0 },
          uMap: { value: null as THREE.Texture | null },
          uHasMap: { value: 0 },
          uMapGain: { value: MAP_GAIN },
          uSlope: { value: null as THREE.Texture | null },
          uHasSlope: { value: 0 },
          uSlopeScale: { value: (2 / SLOPE_K) * SLOPE_EXAGGERATE },
        },
        transparent: true,
        depthWrite: false,
        depthTest: false,
      }),
      glow: new THREE.ShaderMaterial({
        vertexShader: moonDiscVert,
        fragmentShader: moonGlowFrag,
        uniforms: { uHalo: { value: C(TOKENS.halo) }, uOpacity: { value: 0 } },
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
      }),
    }),
    [],
  )
  useEffect(() => () => (mats.moon.dispose(), mats.glow.dispose()), [mats])
  // NASA LRO 지도: 작은 것(56KB) 먼저, 큰 것(1MB)으로 교체. 실패하면 절차적 표면 그대로
  useEffect(() => {
    let live = true
    const loader = new THREE.TextureLoader()
    const owned: THREE.Texture[] = []
    const use = (url: string, then?: () => void) =>
      loader.load(
        url,
        (tex) => {
          owned.push(tex)
          if (!live) return
          tex.colorSpace = THREE.SRGBColorSpace
          tex.wrapS = THREE.RepeatWrapping
          tex.anisotropy = 4
          mats.moon.uniforms.uMap.value = tex
          mats.moon.uniforms.uHasMap.value = 1
          then?.()
        },
        undefined,
        () => then?.(),
      )
    use(MOON_MAP_SM, () => use(MOON_MAP_LG))
    loader.load(MOON_SLOPE, (tex) => {
      owned.push(tex)
      if (!live) return
      tex.colorSpace = THREE.NoColorSpace
      tex.wrapS = THREE.RepeatWrapping
      mats.moon.uniforms.uSlope.value = tex
      mats.moon.uniforms.uHasSlope.value = 1
    })
    return () => {
      live = false
      owned.forEach((t) => t.dispose())
    }
  }, [mats])
  const u = mats.moon.uniforms
  u.uSunDir.value.copy(sunDir)
  u.uEarthshine.value = 0.02 + 0.12 * (1 - illumination) ** 2
  u.uRedden.value = 0.6 * THREE.MathUtils.smoothstep(12 - moonAlt, 0, 12)
  u.uOpacity.value = 1 - 0.35 * day
  const aboveK = THREE.MathUtils.smoothstep(moonAlt, -1.2, 1.5)
  const glowBase = (0.2 + 0.8 * Math.sqrt(illumination)) * aboveK * (1 - 0.7 * day)

  const sphere = useRef<THREE.Mesh>(null)
  const glow = useRef<THREE.Mesh>(null)
  const pos = useMemo(() => new THREE.Vector3(), [])
  useFrame(() => {
    const k = scaleRef.current ?? 1
    const r = Math.tan((diamDeg / 2) * k * DEG) * MOON_D
    pos.copy(camera.position).addScaledVector(dir, MOON_D)
    const m = sphere.current
    if (m) {
      setMat4(m.matrix, body, pos, r)
      m.matrixWorldNeedsUpdate = true
    }
    if (glow.current) {
      glow.current.position.copy(pos)
      glow.current.scale.setScalar(r * 9)
    }
    // 망원으로 당기면 빛무리가 화면을 덮지 않게
    mats.glow.uniforms.uOpacity.value = glowBase * (0.06 + 0.94 * THREE.MathUtils.smoothstep(cam.fov, 6, 34))
    // 화면에서의 반지름(px) → 크레이터 요철 켜기
    const px = (r / MOON_D / Math.tan((cam.fov / 2) * DEG)) * (size.height / 2)
    u.uDetail.value = THREE.MathUtils.smoothstep(px, 30, 140)
  })
  // 달은 건물·나무(renderOrder 30~31) 위에 그린다 — 건물이 달을 가리지 않게 (깊이 테스트 없음)
  return (
    <>
      {/* 헤일로(대기 산란)는 달 원반 앞 — 어두운 면이 검은 구멍처럼 헤일로를 뚫지 않게 */}
      <mesh ref={glow} material={mats.glow} renderOrder={35} frustumCulled={false} raycast={() => null}>
        <planeGeometry args={[2, 2]} />
      </mesh>
      <mesh ref={sphere} material={mats.moon} matrixAutoUpdate={false} renderOrder={34} frustumCulled={false} raycast={() => null}>
        <sphereGeometry args={[1, 96, 64]} />
      </mesh>
    </>
  )
}

/* ───────── 지평선 산 실루엣 ───────── */
const RIDGE_R = 30000
const RIDGE_BOTTOM = -0.08 * DEG

export interface RidgeColors {
  near: THREE.Color
  far: THREE.Color
  line: THREE.Color
}

export function Ridges({ profile, colors, moonAz, moonLight, opacityRef, day = 0 }: { profile: HorizonProfile; colors: RidgeColors; moonAz: number; moonLight: number; opacityRef: RefObject<number>; day?: number }) {
  const n = profile.layers.length
  const geoms = useMemo(
    () =>
      profile.layers.map((layer) => {
        const pos = new Float32Array((AZ_STEPS + 1) * 2 * 3)
        const ang = new Float32Array((AZ_STEPS + 1) * 2)
        for (let i = 0; i <= AZ_STEPS; i++) {
          const az = (i / AZ_STEPS) * Math.PI * 2
          const a = layer[i % AZ_STEPS]
          pos.set([az, 0, 0, az, 1, 0], i * 6)
          ang[i * 2] = a
          ang[i * 2 + 1] = a
        }
        const idx: number[] = []
        for (let i = 0; i < AZ_STEPS; i++) {
          const a = i * 2, b = a + 1, c = a + 2, d = a + 3
          idx.push(a, c, b, b, c, d)
        }
        const g = new THREE.BufferGeometry()
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
        g.setAttribute('aAngle', new THREE.BufferAttribute(ang, 1))
        g.setIndex(idx)
        g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), RIDGE_R * 2)
        return g
      }),
    [profile],
  )
  useEffect(() => () => geoms.forEach((g) => g.dispose()), [geoms])
  const mats = useMemo(
    () =>
      profile.layers.map(
        (_, i) =>
          new THREE.ShaderMaterial({
            vertexShader: ridgeVert,
            fragmentShader: ridgeFrag,
            uniforms: {
              uNear: { value: colors.near },
              uFar: { value: colors.far },
              uLine: { value: colors.line },
              uHalo: { value: C(TOKENS.halo) },
              uK: { value: n > 1 ? i / (n - 1) : 0 },
              uMoonAz: { value: 0 },
              uMoonLight: { value: 0 },
              uOpacity: { value: 0 },
              uDay: { value: 0 },
              uBottom: { value: RIDGE_BOTTOM },
              uRadius: { value: RIDGE_R },
            },
            transparent: true,
            depthWrite: false,
            depthTest: false,
            side: THREE.DoubleSide,
          }),
      ),
    [profile, colors, n],
  )
  useEffect(() => () => mats.forEach((m) => m.dispose()), [mats])
  const group = useRef<THREE.Group>(null)
  const { camera } = useThree()
  const born = useRef(0)
  useFrame((_, dt) => {
    group.current?.position.copy(camera.position)
    born.current = Math.min(1, born.current + dt / 1.5)
    const op = (opacityRef.current ?? 0) * born.current
    for (const m of mats) {
      m.uniforms.uOpacity.value = op
      m.uniforms.uMoonAz.value = moonAz * DEG
      m.uniforms.uMoonLight.value = moonLight
      m.uniforms.uDay.value = day
    }
  })
  // 먼 층부터 그린다 (가까운 층이 위)
  return (
    <group ref={group}>
      {geoms.map((g, i) => (
        <mesh key={i} geometry={g} material={mats[i]} renderOrder={24 - i} frustumCulled={false} raycast={() => null} />
      ))}
    </group>
  )
}

/* ───────── 방위 눈금 링 ───────── */
const RING_R = 1000
/** 지평선 이름표(산·명소) 최대 개수 */
export const HZ_LABELS = 10

export const RING_LABELS = [0, 90, 180, 270, 45, 135, 225, 315, 30, 60, 120, 150, 210, 240, 300, 330]

export function HorizonRing({ opacityRef }: { opacityRef: RefObject<number> }) {
  const geom = useMemo(() => {
    const pts: number[] = []
    const at = (az: number, alt: number) => {
      const a = az * DEG, e = alt * DEG
      return [Math.sin(a) * Math.cos(e) * RING_R, Math.sin(e) * RING_R, -Math.cos(a) * Math.cos(e) * RING_R]
    }
    for (let d = 0; d < 360; d += 1) pts.push(...at(d, 0), ...at(d + 1, 0))
    for (let d = 0; d < 360; d += 5) {
      const len = d % 45 === 0 ? 1.1 : d % 15 === 0 ? 0.6 : 0.3
      pts.push(...at(d, 0), ...at(d, -len))
    }
    return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
  }, [])
  // 깊이 검사: 건물·나무 뒤로 숨어 트인 지평선에만 보임 (장면을 가로지르는 줄이 되지 않게)
  const mat = useMemo(() => new THREE.LineBasicMaterial({ color: C(TOKENS.moon), transparent: true, opacity: 0, depthTest: true, depthWrite: false }), [])
  useEffect(() => () => (geom.dispose(), mat.dispose()), [geom, mat])
  const ref = useRef<THREE.LineSegments>(null)
  const { camera } = useThree()
  useFrame(() => {
    ref.current?.position.copy(camera.position)
    mat.opacity = 0.2 * (opacityRef.current ?? 0)
  })
  return <lineSegments ref={ref} geometry={geom} material={mat} renderOrder={50} frustumCulled={false} raycast={() => null} />
}

/** 방위 라벨 위치 (지평선 바로 아래) */
export function ringLabelPos(az: number, cam: THREE.Vector3, out: THREE.Vector3) {
  const a = az * DEG
  const e = -1.6 * DEG
  return out.set(cam.x + Math.sin(a) * Math.cos(e) * RING_R, cam.y + Math.sin(e) * RING_R, cam.z - Math.cos(a) * Math.cos(e) * RING_R)
}

/* ───────── 화면 밖 화살표 ───────── */
export interface IndicatorEls {
  marker: RefObject<HTMLElement | null>
  arrow: RefObject<HTMLElement | null>
  arrowDeg: RefObject<HTMLElement | null>
}

export function MoonIndicator({ target, els, opacityRef, insetRef }: { target: THREE.Vector3; els: IndicatorEls; opacityRef: RefObject<number>; insetRef: RefObject<Inset> }) {
  const { camera, size } = useThree()
  const cam = camera as THREE.PerspectiveCamera
  const v = useMemo(() => new THREE.Vector3(), [])
  const q = useMemo(() => new THREE.Quaternion(), [])
  const fwd = useMemo(() => new THREE.Vector3(), [])
  const lastDeg = useRef(-1)
  useFrame(() => {
    const op = opacityRef.current ?? 0
    const marker = els.marker.current
    const arrow = els.arrow.current
    if (!marker || !arrow) return
    camera.updateMatrixWorld()
    q.copy(camera.quaternion).invert()
    v.copy(target).applyQuaternion(q)
    // 패널이 겹친 오른쪽은 빼고, 화면 중심 이동(setViewOffset)만큼 좌표를 되돌림
    const half = panelInset() / 2, top = topInset()
    const ins = insetRef.current ?? { top: 60, right: 60, bottom: 60, left: 60 }
    const r = screenIndicator([v.x, v.y, v.z], Math.tan((cam.fov / 2) * DEG), cam.aspect, size.width, size.height, {
      top: ins.top + top / 2, bottom: ins.bottom + top / 2, left: ins.left + half, right: ins.right + half,
    })
    r.x -= half
    r.y += top / 2
    if (r.onScreen) {
      marker.style.transform = `translate3d(${r.x.toFixed(1)}px, ${r.y.toFixed(1)}px, 0)`
      // 망원으로 달이 커지면 십자·라벨은 비켜 준다
      marker.style.opacity = (op * THREE.MathUtils.smoothstep(cam.fov, 12, 24)).toFixed(3)
      arrow.style.opacity = '0'
      arrow.style.pointerEvents = 'none'
    } else {
      marker.style.opacity = '0'
      arrow.style.transform = `translate3d(${r.x.toFixed(1)}px, ${r.y.toFixed(1)}px, 0)`
      arrow.style.setProperty('--a', `${r.angle.toFixed(3)}rad`)
      arrow.style.opacity = op.toFixed(3)
      arrow.style.pointerEvents = op > 0.5 ? 'auto' : 'none'
      camera.getWorldDirection(fwd)
      const deg = Math.round(fwd.angleTo(target) / DEG)
      if (deg !== lastDeg.current && els.arrowDeg.current) {
        lastDeg.current = deg
        els.arrowDeg.current.textContent = `${deg}°`
      }
    }
  })
  return null
}
