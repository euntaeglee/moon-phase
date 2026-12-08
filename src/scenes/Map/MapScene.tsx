/**
 * MAP + DESCENT (PLAN §2.4–2.5) — 로컬 미터 좌표 (x=동, y=위, z=남), 원점 = 지도를 연 위치.
 *
 * MAP: 위에서 내려다본 스타일라이즈드 지도 (OpenFreeMap). 내 위치 핀, 달·해 방위선, 나침반 링.
 *      드래그 이동 · 휠 확대 · 우클릭/두 손가락 회전. 아주 멀리 축소하면 onExit → 지구본.
 * DESCENT: 상공 → 베지어 곡선 하강 → 눈높이 1.7m, 시선은 아래 → 달(지평선 아래면 월출 방위).
 *      건물이 안쪽부터 솟아오르고, 안개·별·FOV가 함께 바뀐다. 약 3.6초, 스킵 가능.
 */
import { MapControls } from '@react-three/drei'
import { Canvas, type ThreeEvent, useFrame, useThree } from '@react-three/fiber'
import { type RefObject, useCallback, useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { type Origin, fromLocal, toLocal } from '../../data/tileMath'
import {
  beamFrag,
  beamVert,
  buildingFrag,
  buildingVert,
  flatVert,
  greenFrag,
  groundFrag,
  moonDiscFrag,
  moonDiscVert,
  moonGlowFrag,
  roadFrag,
  skyFrag,
  skyVert,
  starsFrag,
  starsVert,
  waterFrag,
} from '../../shaders/map'
import { TOKENS } from '../../styles/tokens'
import { type ScreenLabel, ScreenLabels } from '../common/ScreenLabels'
import { dayFactor, skyColors } from './sky'
import { type TileGeoms, innerRect, useTiles } from './useTiles'

type V3 = [number, number, number]

export interface MapSky {
  /** 달·해 방향 (로컬 단위벡터, x=동 y=위 z=남) */
  moonDir: V3
  sunDir: V3
  moonAlt: number
  sunAlt: number
  illumination: number
  /** 하강 끝 시선 방향 (달, 또는 월출 방위의 지평선) */
  lookDir: V3
  below: boolean
}

export type MapMode = 'map' | 'descent' | 'hidden'

export interface MapSceneProps {
  origin: Origin
  place: { lat: number; lon: number }
  sky: MapSky
  mode: MapMode
  /** 지도로 들어올 때마다 바뀌는 값 → 위에서 내려오는 진입 애니메이션 */
  enterId: number
  /** 바뀌면 하강을 끝으로 건너뜀 */
  skipId: number
  reducedMotion?: boolean
  labels: { pin: RefObject<HTMLElement | null>; moon: RefObject<HTMLElement | null>; sun: RefObject<HTMLElement | null>; compass: RefObject<HTMLElement | null>[]; look: RefObject<HTMLElement | null> }
  altitudeRef: RefObject<HTMLElement | null>
  onPick: (lat: number, lon: number) => void
  onExit: () => void
  onLanded: () => void
  onProgress?: (loaded: number, total: number) => void
}

const C = (hex: string) => new THREE.Color(hex)
const EYE = 1.7
const TOP_H = 2300
const EXIT_DIST = 15000
const DESCENT_S = 3.6
const END_FOV = 55
const FOG_MAP = 0.000022
const FOG_EYE = 0.00017
/** 건물을 시선보다 이만큼(rad) 아래로 */
const SIGHT_MARGIN = (2.5 * Math.PI) / 180
/** 눈 위치를 찾을 반경(m) — 핀이 건물 안이면 가까운 길 위로 */
const EYE_SEARCH = 260

/** CSS cubic-bezier 이징 (x→y) */
function cubicBezier(x1: number, y1: number, x2: number, y2: number) {
  const bx = (t: number) => 3 * x1 * t * (1 - t) ** 2 + 3 * x2 * t * t * (1 - t) + t ** 3
  const by = (t: number) => 3 * y1 * t * (1 - t) ** 2 + 3 * y2 * t * t * (1 - t) + t ** 3
  return (x: number) => {
    let lo = 0, hi = 1
    for (let i = 0; i < 30; i++) {
      const m = (lo + hi) / 2
      if (bx(m) < x) lo = m
      else hi = m
    }
    return by((lo + hi) / 2)
  }
}
/** 시작은 천천히 → 중간 빠르게 → 착지 전 길게 감속 (DESIGN §5) */
const descentEase = cubicBezier(0.62, 0, 0.12, 1)
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3

/* ───────── 공유 uniform (한 번 만들고 매 프레임 값만 갱신) ───────── */
function useShared() {
  return useMemo(
    () => ({
      uFogColor: { value: new THREE.Color() },
      uFogDensity: { value: FOG_MAP },
      uDay: { value: 0 },
      uMoonDir: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3() },
      uMoonLight: { value: 0 },
      uTime: { value: 0 },
      uGrow: { value: 0 },
      uSpread: { value: 1800 },
      uPin: { value: new THREE.Vector2() },
      uLookH: { value: new THREE.Vector2(0, -1) },
      uSightTan: { value: 0 },
      uClear: { value: 0 },
      uInk0: { value: C(TOKENS.ink0) },
      uInk1: { value: C(TOKENS.ink1) },
      uInk2: { value: C(TOKENS.ink2) },
      uCool: { value: C(TOKENS.cool) },
      uMoon: { value: C(TOKENS.moon) },
      uHalo: { value: C(TOKENS.halo) },
      uDusk: { value: C(TOKENS.dusk) },
    }),
    [],
  )
}
type Shared = ReturnType<typeof useShared>

function flatMaterial(frag: string, shared: Shared, y: number, extra: Record<string, THREE.IUniform> = {}, transparent = true) {
  return new THREE.ShaderMaterial({
    vertexShader: flatVert,
    fragmentShader: frag,
    uniforms: { ...shared, uY: { value: y }, uInner: { value: new THREE.Vector4(1, 1, -1, -1) }, ...extra },
    transparent,
    depthWrite: false,
    depthTest: false,
    // [x,z]→(x,0,z)로 옮기면 와인딩이 뒤집힌다 + 도로 띠는 방향이 제각각 → 양면
    side: THREE.DoubleSide,
  })
}

/* ───────── 타일 레이어 ───────── */
function TileLayers({ tiles, shared, inner }: { tiles: TileGeoms[]; shared: Shared; inner: THREE.Vector4 }) {
  const mats = useMemo(() => {
    const mk = (frag: string, masked: boolean) => {
      const m = flatMaterial(frag, shared, 0)
      if (masked) m.uniforms.uInner = { value: inner }
      return m
    }
    // transparent 큐에 넣어 평면 레이어(깊이 검사 없음) 다음에 그려지게 — 불투명하게 보임
    const building = new THREE.ShaderMaterial({ vertexShader: buildingVert, fragmentShader: buildingFrag, uniforms: shared, transparent: true, depthWrite: true, side: THREE.DoubleSide })
    return {
      high: { water: mk(waterFrag, false), green: mk(greenFrag, false), roads: mk(roadFrag, false) },
      low: { water: mk(waterFrag, true), green: mk(greenFrag, true), roads: mk(roadFrag, true) },
      building,
    }
  }, [shared, inner])
  useEffect(() => () => {
    for (const set of [mats.high, mats.low]) for (const m of Object.values(set)) m.dispose()
    mats.building.dispose()
  }, [mats])

  // 그리는 순서: 개략 → 상세, 물 → 녹지 → 도로 → 건물
  const order = { water: 1, green: 2, roads: 3 } as const
  return (
    <>
      {tiles.map((t) =>
        (['water', 'green', 'roads'] as const).map((k) =>
          t[k] ? (
            <mesh
              key={`${t.key}-${k}`}
              geometry={t[k]!}
              material={mats[t.detail][k]}
              frustumCulled={false}
              renderOrder={order[k] + (t.detail === 'high' ? 10 : 0)}
              raycast={() => null}
            />
          ) : null,
        ),
      )}
      {tiles.map((t) =>
        t.buildings ? <mesh key={`${t.key}-b`} geometry={t.buildings} material={mats.building} renderOrder={30} raycast={() => null} /> : null,
      )}
    </>
  )
}

/* ───────── 바닥 (클릭 = 위치 선택) ───────── */
function Ground({ shared, onPick }: { shared: Shared; onPick: (x: number, z: number) => void }) {
  // 거대한 사각형 2장은 눈높이에서 보간 정밀도가 무너짐 → 중심에서 바깥으로 로그 간격 링의 원판
  const geom = useMemo(() => {
    const R = 60000
    const SEG = 64
    const radii = [0]
    for (let r = 2; r < R; r *= 1.32) radii.push(r)
    radii.push(R)
    const pos: number[] = []
    const ang = (i: number) => (i / SEG) * Math.PI * 2
    for (let k = 0; k + 1 < radii.length; k++) {
      const r0 = radii[k], r1 = radii[k + 1]
      for (let i = 0; i < SEG; i++) {
        const a0 = ang(i), a1 = ang(i + 1)
        const p00 = [Math.cos(a0) * r0, Math.sin(a0) * r0], p01 = [Math.cos(a1) * r0, Math.sin(a1) * r0]
        const p10 = [Math.cos(a0) * r1, Math.sin(a0) * r1], p11 = [Math.cos(a1) * r1, Math.sin(a1) * r1]
        pos.push(...p00, ...p10, ...p11)
        if (r0 > 0) pos.push(...p00, ...p11, ...p01)
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 2))
    g.setAttribute('aRank', new THREE.BufferAttribute(new Float32Array(pos.length / 2), 1))
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), R)
    return g
  }, [])
  const mat = useMemo(() => {
    const m = flatMaterial(groundFrag, shared, 0, {}, false)
    m.depthWrite = true
    m.depthTest = true
    return m
  }, [shared])
  // 레이캐스트용 보이지 않는 평면 (2D position 속성은 레이캐스트 불가)
  const { gl } = useThree()
  const click = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4) return
    e.stopPropagation()
    onPick(e.point.x, e.point.z)
  }
  return (
    <>
      <mesh geometry={geom} material={mat} frustumCulled={false} renderOrder={0} raycast={() => null} />
      <mesh
        rotation-x={-Math.PI / 2}
        onClick={click}
        onPointerOver={() => (gl.domElement.style.cursor = 'crosshair')}
        onPointerOut={() => (gl.domElement.style.cursor = '')}
        visible={false}
      >
        <planeGeometry args={[120000, 120000]} />
      </mesh>
    </>
  )
}

/* ───────── 하늘 + 별 + 달 ───────── */
function Sky({ shared, sky, starsRef }: { shared: Shared; sky: MapSky; starsRef: RefObject<THREE.ShaderMaterial | null> }) {
  const domeMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: skyVert,
        fragmentShader: skyFrag,
        uniforms: { uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uDusk: shared.uDusk, uSunDir: shared.uSunDir, uSunAlt: { value: 0 } },
        side: THREE.BackSide,
        depthWrite: false,
      }),
    [shared],
  )
  useEffect(() => () => domeMat.dispose(), [domeMat])
  const uniforms = domeMat.uniforms
  const cols = useMemo(() => skyColors(sky.sunAlt), [sky.sunAlt])
  uniforms.uZenith.value.copy(cols[0])
  uniforms.uHorizon.value.copy(cols[1])
  uniforms.uSunAlt.value = (sky.sunAlt * Math.PI) / 180
  shared.uFogColor.value.copy(cols[1])

  const { camera, gl } = useThree()
  const dome = useRef<THREE.Mesh>(null)
  const stars = useRef<THREE.Points>(null)
  useFrame(() => {
    dome.current?.position.copy(camera.position)
    stars.current?.position.copy(camera.position)
  })

  const starGeom = useMemo(() => {
    let s = 11
    const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646
    const N = 1800
    const pos = new Float32Array(N * 3)
    const size = new Float32Array(N)
    for (let i = 0; i < N; i++) {
      const u = rnd() * 0.98 + 0.02 // 위쪽 반구만
      const t = rnd() * Math.PI * 2
      const r = Math.sqrt(1 - u * u)
      pos.set([r * Math.cos(t) * 50000, u * 50000, r * Math.sin(t) * 50000], i * 3)
      size[i] = 0.7 + Math.pow(rnd(), 7) * 2.8
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1))
    return g
  }, [])
  const starUniforms = useMemo(() => ({ uPixelRatio: { value: gl.getPixelRatio() }, uMoon: shared.uMoon, uOpacity: { value: 0 } }), [gl, shared])

  return (
    <>
      <mesh ref={dome} material={domeMat} renderOrder={-10} frustumCulled={false} raycast={() => null}>
        <sphereGeometry args={[55000, 48, 24]} />
      </mesh>
      <points ref={stars} geometry={starGeom} renderOrder={-9} frustumCulled={false} raycast={() => null}>
        <shaderMaterial
          ref={starsRef}
          vertexShader={starsVert}
          fragmentShader={starsFrag}
          uniforms={starUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>
    </>
  )
}

/** 하늘의 달: 각지름 0.52° × 2.5배 강조 (PLAN §2.6) */
const MOON_ANG_R = ((0.52 / 2) * 2.5 * Math.PI) / 180
const MOON_D = 40000
function SkyMoon({ shared, sky }: { shared: Shared; sky: MapSky }) {
  const ref = useRef<THREE.Group>(null)
  const { camera } = useThree()
  const mats = useMemo(
    () => ({
      disc: new THREE.ShaderMaterial({
        vertexShader: moonDiscVert,
        fragmentShader: moonDiscFrag,
        uniforms: { uSunDir: shared.uSunDir, uMoon: shared.uMoon, uInk1: shared.uInk1, uOpacity: { value: 1 } },
        transparent: true,
        depthWrite: false,
      }),
      // 빛무리: 밝을수록 진하게, 지평선 아래면 없음
      glow: new THREE.ShaderMaterial({
        vertexShader: moonDiscVert,
        fragmentShader: moonGlowFrag,
        uniforms: { uHalo: shared.uHalo, uOpacity: { value: 0 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    }),
    [shared],
  )
  useEffect(() => () => (mats.disc.dispose(), mats.glow.dispose()), [mats])
  mats.glow.uniforms.uOpacity.value = (0.25 + 0.75 * Math.sqrt(sky.illumination)) * THREE.MathUtils.smoothstep(sky.moonAlt, -1.5, 2)
  const dir = useMemo(() => new THREE.Vector3(...sky.moonDir), [sky.moonDir])
  useFrame(() => {
    ref.current?.position.copy(camera.position).addScaledVector(dir, MOON_D)
  })
  const s = Math.tan(MOON_ANG_R) * MOON_D
  return (
    <group ref={ref}>
      <mesh scale={s * 9} material={mats.glow} renderOrder={-9} frustumCulled={false} raycast={() => null}>
        <planeGeometry args={[2, 2]} />
      </mesh>
      <mesh scale={s} material={mats.disc} renderOrder={-8} frustumCulled={false} raycast={() => null}>
        <planeGeometry args={[2, 2]} />
      </mesh>
    </group>
  )
}

/* ───────── 방위선·핀·나침반 (카메라 높이에 맞춰 크기 조절) ───────── */
function Beam({ az, color, opacity, dashed, pin, scaleRef }: { az: number; color: string; opacity: number; dashed: boolean; pin: THREE.Vector3; scaleRef: RefObject<number> }) {
  const ref = useRef<THREE.Mesh>(null)
  const geom = useMemo(() => new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0), [])
  // 머티리얼을 직접 만들어 uniform 객체를 확실히 공유 (JSX uniforms prop은 매 프레임 갱신이 반영되지 않을 수 있음)
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: beamVert,
        fragmentShader: beamFrag,
        uniforms: { uColor: { value: C(color) }, uOpacity: { value: opacity }, uDashed: { value: dashed ? 1 : 0 }, uLength: { value: 1 }, uFogColor: { value: new THREE.Color() }, uFogDensity: { value: 0 } },
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    [color, opacity, dashed],
  )
  useEffect(() => () => mat.dispose(), [mat])
  const uniforms = mat.uniforms
  useFrame(() => {
    const m = ref.current
    if (!m) return
    const k = scaleRef.current
    const len = THREE.MathUtils.clamp(k * 14, 60, 4000)
    m.position.set(pin.x, 0, pin.z)
    // 방위각: 북(-z)에서 시계방향 → 로컬 x축(동)을 기준으로 회전
    m.rotation.set(0, Math.PI / 2 - (az * Math.PI) / 180, 0)
    m.scale.set(len, 1, THREE.MathUtils.clamp(k * 0.09, 0.6, 80))
    uniforms.uLength.value = len
    // 눈높이에선 발밑 선이 거슬림 → 사라짐
    uniforms.uOpacity.value = opacity * THREE.MathUtils.smoothstep(k, 15, 90)
  })
  return (
    <mesh ref={ref} geometry={geom} material={mat} renderOrder={40} frustumCulled={false} raycast={() => null} />
  )
}

function Compass({ pin, scaleRef }: { pin: THREE.Vector3; scaleRef: RefObject<number> }) {
  const ref = useRef<THREE.LineSegments>(null)
  const geom = useMemo(() => {
    const pts: number[] = []
    const N = 128
    for (let i = 0; i < N; i++) {
      const a0 = (i / N) * Math.PI * 2
      const a1 = ((i + 1) / N) * Math.PI * 2
      pts.push(Math.cos(a0), 0, Math.sin(a0), Math.cos(a1), 0, Math.sin(a1))
    }
    for (let d = 0; d < 360; d += 10) {
      const a = (d * Math.PI) / 180
      const len = d % 90 === 0 ? 0.14 : d % 30 === 0 ? 0.08 : 0.045
      // 방위 d: 북(-z)에서 시계방향 → (sin, -cos)
      const x = Math.sin(a)
      const z = -Math.cos(a)
      pts.push(x, 0, z, x * (1 - len), 0, z * (1 - len))
    }
    return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
  }, [])
  const mat = useMemo(() => new THREE.LineBasicMaterial({ color: C(TOKENS.moon), transparent: true, opacity: 0.35, depthTest: false, depthWrite: false }), [])
  useFrame(() => {
    const m = ref.current
    if (!m) return
    const k = scaleRef.current
    m.position.set(pin.x, 0.5, pin.z)
    m.scale.setScalar(THREE.MathUtils.clamp(k * 0.2, 2, 1600))
    mat.opacity = 0.35 * THREE.MathUtils.smoothstep(k, 25, 120)
  })
  return <lineSegments ref={ref} geometry={geom} material={mat} renderOrder={41} frustumCulled={false} raycast={() => null} />
}

function Pin({ pin, scaleRef, reducedMotion }: { pin: THREE.Vector3; scaleRef: RefObject<number>; reducedMotion?: boolean }) {
  const g = useRef<THREE.Group>(null)
  const ring = useRef<THREE.Mesh>(null)
  const mats = useMemo(
    () => ({
      dot: new THREE.MeshBasicMaterial({ color: C(TOKENS.halo), transparent: true, depthTest: false, depthWrite: false }),
      ring: new THREE.MeshBasicMaterial({ color: C(TOKENS.halo), transparent: true, depthTest: false, depthWrite: false }),
    }),
    [],
  )
  useFrame(({ clock }) => {
    if (!g.current) return
    const k = scaleRef.current
    g.current.position.set(pin.x, 0.6, pin.z)
    g.current.scale.setScalar(THREE.MathUtils.clamp(k * 0.012, 0.15, 90))
    const vis = THREE.MathUtils.smoothstep(k, 8, 60)
    mats.dot.opacity = vis
    if (ring.current) {
      const t = reducedMotion ? 0.3 : (clock.elapsedTime % 2.4) / 2.4
      ring.current.scale.setScalar(1 + t * 2.4)
      mats.ring.opacity = 0.75 * (1 - t) * vis
    }
  })
  return (
    <group ref={g} rotation-x={-Math.PI / 2}>
      <mesh material={mats.dot} renderOrder={45} raycast={() => null}>
        <circleGeometry args={[1, 32]} />
      </mesh>
      <mesh ref={ring} material={mats.ring} renderOrder={44} raycast={() => null}>
        <ringGeometry args={[1.5, 1.75, 48]} />
      </mesh>
    </group>
  )
}

/**
 * 하강 끝 눈 위치: 핀에서 가장 가까운 길 위 (핀이 건물 안이어도 하늘이 보이게).
 * 상세 타일의 도로 삼각형 중심 중 골목 이상(rank ≥ 0.3)만. 없으면 핀 그대로.
 */
function findEye(tiles: TileGeoms[], pin: THREE.Vector3): THREE.Vector3 {
  let best = EYE_SEARCH * EYE_SEARCH
  let bx = pin.x, bz = pin.z
  for (const t of tiles) {
    if (t.detail !== 'high' || !t.roads) continue
    const p = t.roads.attributes.position.array as Float32Array
    const r = t.roads.attributes.aRank.array as Float32Array
    for (let i = 0; i < r.length; i += 3) {
      if (r[i] < 0.3) continue
      const x = (p[i * 2] + p[i * 2 + 2] + p[i * 2 + 4]) / 3
      const z = (p[i * 2 + 1] + p[i * 2 + 3] + p[i * 2 + 5]) / 3
      const d = (x - pin.x) ** 2 + (z - pin.z) ** 2
      if (d < best) {
        best = d
        bx = x
        bz = z
      }
    }
  }
  return new THREE.Vector3(bx, EYE, bz)
}

/* ───────── 카메라: 진입 · 지도 조작 · 하강 ───────── */
interface RigProps {
  pin: THREE.Vector3
  sky: MapSky
  mode: MapMode
  enterId: number
  skipId: number
  reducedMotion?: boolean
  shared: Shared
  starsRef: RefObject<THREE.ShaderMaterial | null>
  scaleRef: RefObject<number>
  altitudeRef: RefObject<HTMLElement | null>
  onExit: () => void
  onLanded: () => void
  eyeFor: () => THREE.Vector3
}

function Rig({ pin, sky, mode, enterId, skipId, reducedMotion, shared, starsRef, scaleRef, altitudeRef, onExit, onLanded, eyeFor }: RigProps) {
  const controls = useRef<OrbitControlsImpl>(null)
  const { camera } = useThree()
  const cam = camera as THREE.PerspectiveCamera
  const enter = useRef<{ from: THREE.Vector3; fromT: THREE.Vector3; to: THREE.Vector3; t: number } | null>(null)
  const descent = useRef<{ s: THREE.Vector3; c1: THREE.Vector3; c2: THREE.Vector3; e: THREE.Vector3; look0: THREE.Vector3; look1: THREE.Vector3; t: number; fov0: number } | null>(null)
  const exited = useRef(false)
  const landed = useRef(false)

  const topPose = () => pin.clone().add(new THREE.Vector3(0, TOP_H, TOP_H * 0.32))

  // 진입: 높은 곳에서 지도 위로 내려옴 (지구본 줌인의 연장)
  useEffect(() => {
    if (mode !== 'map') return
    exited.current = false
    landed.current = false
    descent.current = null
    shared.uGrow.value = 0
    shared.uClear.value = 0
    shared.uPin.value.set(pin.x, pin.z)
    cam.fov = 45
    cam.updateProjectionMatrix()
    const to = topPose()
    const from = reducedMotion ? to.clone() : pin.clone().add(new THREE.Vector3(0, 16000, 3000))
    camera.position.copy(from)
    camera.up.set(0, 1, 0)
    controls.current?.target.copy(pin)
    controls.current?.update()
    enter.current = reducedMotion ? null : { from, fromT: pin.clone(), to, t: 0 }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enterId])

  // 하강 시작
  useEffect(() => {
    if (mode !== 'descent') return
    landed.current = false
    enter.current = null
    const s = camera.position.clone()
    const look0 = controls.current?.target.clone() ?? pin.clone()
    const D = new THREE.Vector3(...sky.lookDir).normalize()
    const Dh = new THREE.Vector3(D.x, 0, D.z)
    if (Dh.lengthSq() < 1e-6) Dh.set(0, 0, -1)
    Dh.normalize()
    const e = eyeFor()
    shared.uPin.value.set(e.x, e.z)
    const h = Math.max(s.y, 300)
    // 달 반대쪽 뒤에서 미끄러져 들어오며 고개를 듦
    const c1 = new THREE.Vector3(e.x, h * 0.42, e.z).addScaledVector(Dh, -h * 0.28)
    const c2 = new THREE.Vector3(e.x, 40, e.z).addScaledVector(Dh, -70)
    const look1 = e.clone().addScaledVector(D, 5000)
    descent.current = { s, c1, c2, e, look0, look1, t: reducedMotion ? 1 : 0, fov0: cam.fov }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])

  useEffect(() => {
    if (descent.current) descent.current.t = 1
  }, [skipId])

  const bez = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, t: number, out: THREE.Vector3) => {
    const u = 1 - t
    return out
      .copy(a)
      .multiplyScalar(u * u * u)
      .addScaledVector(b, 3 * u * u * t)
      .addScaledVector(c, 3 * u * t * t)
      .addScaledVector(d, t * t * t)
  }
  const tmp = useMemo(() => new THREE.Vector3(), [])
  const look = useMemo(() => new THREE.Vector3(), [])

  useFrame((_, dt) => {
    shared.uTime.value += dt
    const day = shared.uDay.value
    const c = controls.current
    if (mode === 'hidden') return

    const en = enter.current
    if (en && c) {
      en.t = Math.min(1, en.t + dt / 1.7)
      const k = easeOutCubic(en.t)
      camera.position.lerpVectors(en.from, en.to, k)
      c.target.copy(pin)
      c.update()
      if (en.t >= 1) enter.current = null
    }

    const d = descent.current
    if (mode === 'descent' && d) {
      d.t = Math.min(1, d.t + dt / DESCENT_S)
      const e = descentEase(d.t)
      bez(d.s, d.c1, d.c2, d.e, e, camera.position)
      const lk = THREE.MathUtils.smoothstep(e, 0.22, 0.97)
      look.lerpVectors(d.look0, d.look1, lk)
      camera.lookAt(look)
      cam.fov = THREE.MathUtils.lerp(d.fov0, END_FOV, THREE.MathUtils.smoothstep(e, 0.3, 1))
      cam.updateProjectionMatrix()
      shared.uGrow.value = THREE.MathUtils.clamp((d.t - 0.08) / 0.62, 0, 1)
      shared.uClear.value = THREE.MathUtils.smoothstep(e, 0.45, 0.85)
      if (d.t >= 1 && !landed.current) {
        landed.current = true
        onLanded()
      }
    }

    // 카메라 높이 → 표식 크기, 안개, 별
    const h = Math.max(camera.position.y, 1)
    scaleRef.current = h
    const eyeK = 1 - THREE.MathUtils.smoothstep(h, 30, 2500)
    shared.uFogDensity.value = THREE.MathUtils.lerp(FOG_MAP, FOG_EYE, eyeK)
    if (starsRef.current) starsRef.current.uniforms.uOpacity.value = (1 - day) * THREE.MathUtils.smoothstep(1 - h / 2500, 0.2, 1)
    if (altitudeRef.current) altitudeRef.current.textContent = `${Math.round(h).toLocaleString()} m`

    // 아주 멀리 축소 → 지구본으로
    if (mode === 'map' && !en && c) {
      const dist = camera.position.distanceTo(c.target)
      if (dist > EXIT_DIST && !exited.current) {
        exited.current = true
        onExit()
      }
      // 핀에서 너무 멀리 끌고 가지 않게 (타일 영역 안)
      tmp.copy(c.target).sub(pin)
      tmp.y = 0
      const max = 9000
      if (tmp.length() > max) {
        tmp.setLength(tmp.length() - max)
        c.target.sub(tmp)
        camera.position.sub(tmp)
      }
    }
  })

  return (
    <MapControls
      ref={controls}
      enabled={mode === 'map'}
      enableDamping
      dampingFactor={0.08}
      screenSpacePanning={false}
      minDistance={90}
      maxDistance={EXIT_DIST * 1.15}
      maxPolarAngle={1.05}
      zoomSpeed={0.9}
      onStart={() => (enter.current = null)}
    />
  )
}

function World(props: MapSceneProps) {
  const { origin, place, sky, mode, enterId, skipId, reducedMotion, labels, altitudeRef, onPick, onExit, onLanded, onProgress } = props
  const shared = useShared()
  const starsRef = useRef<THREE.ShaderMaterial>(null)
  const scaleRef = useRef(TOP_H)
  const { tiles, loaded, total } = useTiles(origin)
  useEffect(() => onProgress?.(loaded, total), [loaded, total, onProgress])

  const inner = useMemo(() => {
    const [a, b, c, d] = innerRect(origin)
    return new THREE.Vector4(a, b, c, d)
  }, [origin])

  const pin = useMemo(() => {
    const [x, z] = toLocal(place.lon, place.lat, origin)
    return new THREE.Vector3(x, 0, z)
  }, [place.lat, place.lon, origin])
  const tilesRef = useRef(tiles)
  tilesRef.current = tiles
  const eyeFor = useCallback(() => findEye(tilesRef.current, pin), [pin])

  {
    const h = Math.hypot(sky.lookDir[0], sky.lookDir[2]) || 1
    shared.uLookH.value.set(sky.lookDir[0] / h, sky.lookDir[2] / h)
    const alt = Math.atan2(sky.lookDir[1], h)
    shared.uSightTan.value = Math.tan(Math.max(alt - SIGHT_MARGIN, 0))
  }
  shared.uMoonDir.value.set(...sky.moonDir)
  shared.uSunDir.value.set(...sky.sunDir)
  shared.uDay.value = dayFactor(sky.sunAlt)
  shared.uMoonLight.value = Math.sqrt(sky.illumination) * THREE.MathUtils.smoothstep(sky.moonAlt, -1, 4)

  const moonAz = useMemo(() => ((Math.atan2(sky.lookDir[0], -sky.lookDir[2]) * 180) / Math.PI + 360) % 360, [sky.lookDir])
  const sunAz = useMemo(() => ((Math.atan2(sky.sunDir[0], -sky.sunDir[2]) * 180) / Math.PI + 360) % 360, [sky.sunDir])

  const labelItems = useMemo<ScreenLabel[]>(() => {
    const k = () => scaleRef.current
    const fadeLow = () => THREE.MathUtils.smoothstep(k(), 25, 120)
    // 방위 라벨은 나침반 링 바로 바깥 (방위선 끝은 화면 밖으로 나가기 쉬움)
    const along = (az: number, f: number, out: THREE.Vector3) => {
      const len = THREE.MathUtils.clamp(k() * 0.2, 2, 1600) * f
      const a = (az * Math.PI) / 180
      return out.set(pin.x + Math.sin(a) * len, 0, pin.z - Math.cos(a) * len)
    }
    const compass = labels.compass.map((el, i) => ({
      el,
      update: (out: THREE.Vector3) => {
        const r = THREE.MathUtils.clamp(k() * 0.2, 2, 1600) * 1.14
        const a = (i * 90 * Math.PI) / 180
        out.set(pin.x + Math.sin(a) * r, 0, pin.z - Math.cos(a) * r)
        return fadeLow() * 0.9
      },
    }))
    const lookD = new THREE.Vector3(...sky.lookDir).normalize()
    return [
      // 하강 끝: 달(또는 월출 방위 지평선)을 가리키는 표식
      { el: labels.look, update: (out, cam) => (out.copy(cam.position).addScaledVector(lookD, 3000), THREE.MathUtils.smoothstep(shared.uClear.value, 0.6, 1)) },
      { el: labels.pin, update: (out) => (out.copy(pin), fadeLow()) },
      { el: labels.moon, update: (out) => (along(moonAz, 1.55, out), fadeLow()) },
      { el: labels.sun, update: (out) => (along(sunAz, 1.4, out), fadeLow() * 0.85) },
      ...compass,
    ]
  }, [labels, pin, moonAz, sunAz, sky.lookDir, shared])

  return (
    <>
      <Sky shared={shared} sky={sky} starsRef={starsRef} />
      <SkyMoon shared={shared} sky={sky} />
      <Ground
        shared={shared}
        onPick={(x, z) => {
          const ll = fromLocal(x, z, origin)
          onPick(ll.lat, ll.lon)
        }}
      />
      <TileLayers tiles={tiles} shared={shared} inner={inner} />
      <Beam az={sunAz} color={TOKENS.dusk} opacity={sky.sunAlt > 0 ? 0.45 : 0.22} dashed={sky.sunAlt <= 0} pin={pin} scaleRef={scaleRef} />
      <Beam az={moonAz} color={TOKENS.halo} opacity={sky.below ? 0.8 : 1} dashed={sky.below} pin={pin} scaleRef={scaleRef} />
      <Compass pin={pin} scaleRef={scaleRef} />
      <Pin pin={pin} scaleRef={scaleRef} reducedMotion={reducedMotion} />
      <Rig
        pin={pin}
        sky={sky}
        mode={mode}
        enterId={enterId}
        skipId={skipId}
        reducedMotion={reducedMotion}
        shared={shared}
        starsRef={starsRef}
        scaleRef={scaleRef}
        altitudeRef={altitudeRef}
        onExit={onExit}
        onLanded={onLanded}
        eyeFor={eyeFor}
      />
      <ScreenLabels items={labelItems} />
    </>
  )
}

export default function MapScene(props: MapSceneProps) {
  return (
    <Canvas
      className="map-canvas"
      frameloop={props.mode === 'hidden' ? 'never' : 'always'}
      dpr={[1, 2]}
      camera={{ fov: 45, near: 1, far: 120000, position: [0, TOP_H, TOP_H * 0.32] }}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
    >
      <World {...props} />
    </Canvas>
  )
}

