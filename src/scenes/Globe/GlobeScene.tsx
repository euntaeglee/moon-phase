/**
 * GLOBE — 우주에서 본 지구 (PLAN §2.3, DESIGN §6).
 * - 지구본은 고정, 태양·달 벡터를 지구 고정 좌표로 넣어 낮/밤 경계·달 위치가 실제와 일치
 * - 육지 도트 매트릭스(해안 근접도 = 도트 크기), 30° 격자, 대기 림
 * - 달: 실제 방향, 거리는 축소(궤도 반지름 ORBIT_R), 위상은 태양 방향 조명으로 자연히 맞음
 * - 위치 핀, 달·태양 직하점 마커
 * - 조작: 드래그 회전(관성), 휠/핀치 줌, 클릭 = 위치 선택
 */
import { OrbitControls } from '@react-three/drei'
import { Canvas, type ThreeEvent, useFrame, useThree } from '@react-three/fiber'
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { EARTH_RADIUS_KM, getGlobeSky, latLonToThree, moonAxesEcef, moonOrbitEqd, gastRad, globeToThree, threeToGlobe, threeToLatLon } from '../../astro/globe'
import type { Vec3 } from '../../astro/moon'
import {
  atmosphereFrag,
  atmosphereVert,
  landFrag,
  landVert,
  glowFrag,
  glowVert,
  moonFrag,
  moonVert,
  oceanFrag,
  oceanVert,
  starsFrag,
  starsVert,
} from '../../shaders/globe'
import { TOKENS } from '../../styles/tokens'
import { useAdaptiveDpr } from '../common/perf'
import { loadLandMask } from './landMask'
import { labelTier, landFill } from './lod'
import { handoff } from '../../store/handoff'
import { PLACES } from '../../data/places'

/** 축소 표시한 달 궤도 반지름 (지구 반지름 = 1). 실제는 ≈ 60 */
export const ORBIT_R = 2.05
const MEAN_MOON_R = 384_400 / EARTH_RADIUS_KM
const MOON_R = 0.07
const SHELL = 1.06
const CAM_DIST = 6.6
/** 가장 먼 거리 — 여기서 더 축소하면 태양계 */
const MAX_DIST = 16
const OUT_WHEEL = 520
const C = (hex: string) => new THREE.Color(hex)

export interface GlobeSceneProps {
  /** 표시 시각 (epoch ms) */
  time: number
  place: { lat: number; lon: number }
  /** 캔버스 밖 DOM 라벨 — 씬이 매 프레임 화면 위치만 갱신 (drei Html 대신: React 19에서 라벨 루트가 비는 문제) */
  labels: { pin: RefObject<HTMLElement | null>; moon: RefObject<HTMLElement | null> }
  /** 지구본 클릭으로 위치 선택 */
  onPick: (lat: number, lon: number) => void
  onReady?: () => void
  reducedMotion?: boolean
  /** false면 렌더 루프 정지 (다른 단계로 넘어가 숨겨졌을 때) */
  active?: boolean
  /** 지도로 들어가는 비행(in) / 지도에서 돌아오는 비행(out). id가 바뀔 때마다 시작 */
  flight?: GlobeFlight | null
  /** in 비행이 끝남 → 지도로 넘김 */
  onFlightDone?: () => void
  /** 최소 거리에서 계속 스크롤 → 화면 중심 지점으로 지도 진입 요청 */
  onDive?: (lat: number, lon: number) => void
  /** 표면 가까이(0~1: 최소 거리에서 더 민 정도) — HUD 안내용 */
  onNear?: (near: boolean, push: number) => void
  /** 가장 멀리서 계속 축소 → 태양계로 (지구를 보던 카메라 방향, ECEF 단위벡터) */
  onOut?: (dirEcef: Vec3) => void
  /** 가장 먼 거리 근처 여부·누적(0~1) — HUD 안내 */
  onFar?: (far: boolean, push: number) => void
  /** 지명 라벨 DOM (PLACES 순서). key가 바뀌면(언어) 크기를 다시 잰다 */
  places?: { els: RefObject<(HTMLElement | null)[]>; key: string }
}

export interface GlobeFlight {
  kind: 'in' | 'out'
  id: number
}

/** 지구본 최소 거리 (지구 반지름 = 1, 약 38km 상공 — 지도 시작 높이와 이어짐) — 여기서 더 스크롤하면 그 자리로 지도 진입 */
export const MIN_DIST = 1.006
/** 최소 거리에서 이만큼 더 스크롤(휠 델타 누적)하면 지도로 — 자동 진입 없음, 사용자가 계속 밀어야 함 */
const DIVE_WHEEL = 110
/** 이 고도(지구 반지름 단위)보다 가까우면 카메라가 자전을 완전히 따라가고, CORO_FAR부터는 안 따라감 */
const CORO_NEAR = 0.8
const CORO_FAR = 3.2
const FLY_IN_DIST = 1.025
const FLY_OUT_FROM = 1.3

const v3 = (v: Vec3, s = 1) => new THREE.Vector3(v[0] * s, v[1] * s, v[2] * s)

const SIDEREAL_MS = 27.321661 * 86_400_000
const Y_AXIS = new THREE.Vector3(0, 1, 0)

function useSky(time: number) {
  // 초 단위로 충분 (store.now 가 1초 틱)
  // 재생 중엔 매 프레임 (1일/초면 달이 초당 13°씩 움직임) — 실시간일 땐 초 단위
  const live = Math.abs(time - Date.now()) < 3000
  const key = live ? Math.floor(time / 1000) * 1000 : time
  const sky = useMemo(() => getGlobeSky(new Date(key)), [key])
  // 궤도 고리는 관성(EQD) 좌표로 항성월 단위 창마다 한 번만 계산(점선 무늬가 튀지 않게),
  // 지구 자전(항성시)은 매 프레임 회전으로 — 시간 재생 중에도 끊김 없이
  const month = Math.floor(time / SIDEREAL_MS)
  const orbit = useMemo(() => moonOrbitEqd(new Date(month * SIDEREAL_MS), 192, 0), [month])
  const spin = -gastRad(new Date(time))
  // 지구 고정 시점: 실시간이면 실제 자전, 시간을 돌리면 지구는 멈춰 두고(그 순간의 자전각 spin0)
  // 달·해·궤도를 관성 좌표 그대로 그 지구 위에 놓는다 → 달이 라인을 따라 공전
  const spin0 = useRef(spin)
  if (live) spin0.current = spin
  return { sky, orbit, spin, spin0: spin0.current, live, skyTime: key }
}

/* ───────── 바다 + 격자 ───────── */
function Ocean({ sun, onPick, rot = 0 }: { sun: THREE.Vector3; onPick: (lat: number, lon: number) => void; rot?: number }) {
  const uniforms = useMemo(
    () => ({
      uSun: { value: new THREE.Vector3() },
      uInk0: { value: C(TOKENS.ink0) },
      uInk1: { value: C(TOKENS.ink1) },
      uInk2: { value: C(TOKENS.ink2) },
      uDusk: { value: C(TOKENS.dusk) },
      uCool: { value: C(TOKENS.cool) },
      uGrid: { value: 1 },
    }),
    [],
  )
  uniforms.uSun.value.copy(sun)
  const { gl } = useThree()

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4) return // 드래그였으면 무시
    e.stopPropagation()
    const p = e.point.clone().normalize().applyAxisAngle(Y_AXIS, -rot)
    const ll = threeToLatLon([p.x, p.y, p.z])
    onPick(ll.lat, ll.lon)
  }

  return (
    <mesh
      onClick={onClick}
      onPointerOver={() => (gl.domElement.style.cursor = 'crosshair')}
      onPointerOut={() => (gl.domElement.style.cursor = '')}
    >
      <sphereGeometry args={[1, 128, 96]} />
      <shaderMaterial vertexShader={oceanVert} fragmentShader={oceanFrag} uniforms={uniforms} extensions={{ derivatives: true } as never} />
    </mesh>
  )
}

/* ───────── 육지 도트 (절차적 — 확대할수록 촘촘) ───────── */
function Land({ mask, sun }: { mask: THREE.Texture; sun: THREE.Vector3 }) {
  const { camera } = useThree()
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: landVert,
        fragmentShader: landFrag,
        uniforms: {
          uMask: { value: mask },
          uSun: { value: new THREE.Vector3() },
          uFill: { value: 0 },
          uMoon: { value: C(TOKENS.moon) },
          uCool: { value: C(TOKENS.cool) },
          uDusk: { value: C(TOKENS.dusk) },
        },
        transparent: true,
        depthWrite: false,
      }),
    [mask],
  )
  useEffect(() => () => mat.dispose(), [mat])
  mat.uniforms.uSun.value.copy(sun)
  useFrame(() => {
    mat.uniforms.uFill.value = landFill(camera.position.length())
  })
  return (
    <mesh material={mat} scale={1.0015} raycast={() => null}>
      <sphereGeometry args={[1, 192, 128]} />
    </mesh>
  )
}

/* ───────── 대기 림 ───────── */
function Atmosphere({ sun }: { sun: THREE.Vector3 }) {
  const uniforms = useMemo(
    () => ({ uSun: { value: new THREE.Vector3() }, uCool: { value: C(TOKENS.cool) }, uDusk: { value: C(TOKENS.dusk) }, uShell: { value: SHELL } }),
    [],
  )
  uniforms.uSun.value.copy(sun)
  return (
    <mesh scale={SHELL} raycast={() => null}>
      <sphereGeometry args={[1, 96, 64]} />
      <shaderMaterial
        vertexShader={atmosphereVert}
        fragmentShader={atmosphereFrag}
        uniforms={uniforms}
        side={THREE.BackSide}
        transparent
        blending={THREE.AdditiveBlending}
        depthWrite={false}
      />
    </mesh>
  )
}

/* ───────── 별 (배경, 무작위·고정 시드) ───────── */
function Stars() {
  const { gl } = useThree()
  const geom = useMemo(() => {
    let s = 7
    const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646
    const N = 2400
    const pos = new Float32Array(N * 3)
    const size = new Float32Array(N)
    const tint = new Float32Array(N)
    for (let i = 0; i < N; i++) {
      const u = rnd() * 2 - 1
      const t = rnd() * Math.PI * 2
      const r = Math.sqrt(1 - u * u)
      pos.set([r * Math.cos(t) * 60, u * 60, r * Math.sin(t) * 60], i * 3)
      size[i] = 0.8 + Math.pow(rnd(), 6) * 2.6
      tint[i] = rnd() * 0.7
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1))
    g.setAttribute('aTint', new THREE.BufferAttribute(tint, 1))
    return g
  }, [])
  const uniforms = useMemo(
    () => ({ uPixelRatio: { value: gl.getPixelRatio() }, uMoon: { value: C(TOKENS.moon) }, uCool: { value: C(TOKENS.cool) } }),
    [gl],
  )
  return (
    <points geometry={geom} raycast={() => null}>
      <shaderMaterial vertexShader={starsVert} fragmentShader={starsFrag} uniforms={uniforms} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
    </points>
  )
}

/* ───────── 빌보드 글로우 ───────── */
function Glow({ position, size, color, intensity, falloff = 2.2 }: { position: THREE.Vector3; size: number; color: string; intensity: number; falloff?: number }) {
  const ref = useRef<THREE.Mesh>(null)
  const uniforms = useMemo(() => ({ uColor: { value: C(color) }, uIntensity: { value: intensity }, uFalloff: { value: falloff } }), [color, intensity, falloff])
  useFrame(({ camera }) => ref.current?.quaternion.copy(camera.quaternion))
  return (
    <mesh ref={ref} position={position} raycast={() => null} renderOrder={2}>
      <planeGeometry args={[size, size]} />
      <shaderMaterial vertexShader={glowVert} fragmentShader={glowFrag} uniforms={uniforms} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
    </mesh>
  )
}

/* ───────── 달 + 궤도 ───────── */
const MOON_TEX = 'assets/moon/lroc-1k.webp'
/** 달: 실제 지도 + 몸체 축(동주기 자전·칭동)대로 돌림 → 공전하는 동안 늘 같은 면이 지구를 봄 */
function Moon({ pos, sun, basis }: { pos: THREE.Vector3; sun: THREE.Vector3; basis: THREE.Matrix4 }) {
  const uniforms = useMemo(
    () => ({ uSun: { value: new THREE.Vector3() }, uMoon: { value: C(TOKENS.moon) }, uInk1: { value: C(TOKENS.ink1) }, uMap: { value: null as THREE.Texture | null }, uHasMap: { value: 0 } }),
    [],
  )
  uniforms.uSun.value.copy(sun)
  useEffect(() => {
    let live = true
    new THREE.TextureLoader().load(
      `${import.meta.env.BASE_URL}${MOON_TEX}`,
      (tx) => {
        if (!live) return tx.dispose()
        tx.colorSpace = THREE.SRGBColorSpace
        tx.anisotropy = 4
        uniforms.uMap.value = tx
        uniforms.uHasMap.value = 1
      },
      undefined,
      () => {},
    )
    return () => {
      live = false
      uniforms.uMap.value?.dispose()
    }
  }, [uniforms])
  const q = useMemo(() => new THREE.Quaternion().setFromRotationMatrix(basis), [basis])
  return (
    <group position={pos}>
      <mesh raycast={() => null} quaternion={q}>
        <sphereGeometry args={[MOON_R, 64, 40]} />
        <shaderMaterial vertexShader={moonVert} fragmentShader={moonFrag} uniforms={uniforms} />
      </mesh>
      <Glow position={new THREE.Vector3()} size={MOON_R * 9} color={TOKENS.halo} intensity={0.35} falloff={3} />
    </group>
  )
}

function Orbit({ points }: { points: THREE.Vector3[] }) {
  const line = useMemo(() => {
    const g = new THREE.BufferGeometry().setFromPoints(points)
    const m = new THREE.LineDashedMaterial({ color: C(TOKENS.halo), dashSize: 0.045, gapSize: 0.06, transparent: true, opacity: 0.32, depthWrite: false })
    const l = new THREE.Line(g, m)
    l.computeLineDistances()
    return l
  }, [points])
  useEffect(() => () => {
    line.geometry.dispose()
    ;(line.material as THREE.Material).dispose()
  }, [line])
  return <primitive object={line} raycast={() => null} />
}

/* ───────── 표면 마커 (핀, 직하점) ───────── */
function SurfaceMarker({ normal, children }: { normal: THREE.Vector3; children: React.ReactNode }) {
  const q = useMemo(() => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal), [normal])
  return (
    <group position={normal.clone().multiplyScalar(1.002)} quaternion={q}>
      {children}
    </group>
  )
}

function Pin({ normal, reducedMotion }: { normal: THREE.Vector3; reducedMotion?: boolean }) {
  const ring = useRef<THREE.Mesh>(null)
  const grp = useRef<THREE.Group>(null)
  useFrame(({ clock, camera }) => {
    // 화면에서 거의 같은 크기로 (확대해도 핀이 땅을 덮지 않게)
    if (grp.current) grp.current.scale.setScalar(THREE.MathUtils.clamp((camera.position.length() - 1) / (CAM_DIST - 1), 0.0006, 1))
    if (ring.current && !reducedMotion) {
      const t = (clock.elapsedTime % 2.4) / 2.4
      ring.current.scale.setScalar(1 + t * 2.2)
      ;(ring.current.material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - t)
    }
  })
  return (
    <SurfaceMarker normal={normal}>
      <group ref={grp}>
      <mesh raycast={() => null}>
        <circleGeometry args={[0.012, 24]} />
        <meshBasicMaterial color={C(TOKENS.halo)} toneMapped={false} />
      </mesh>
      <mesh ref={ring} raycast={() => null}>
        <ringGeometry args={[0.018, 0.021, 48]} />
        <meshBasicMaterial color={C(TOKENS.halo)} transparent opacity={0.6} depthWrite={false} toneMapped={false} />
      </mesh>
      <Glow position={new THREE.Vector3(0, 0, 0.004)} size={0.12} color={TOKENS.halo} intensity={0.5} falloff={2.6} />
      </group>
    </SurfaceMarker>
  )
}

/** 월드 좌표 → 캔버스 픽셀. 지구 뒤에 가려지면 숨김 */
function LabelTracker({ items }: { items: { el: RefObject<HTMLElement | null>; pos: THREE.Vector3; surface?: boolean }[] }) {
  const { camera, size } = useThree()
  const v = useMemo(() => new THREE.Vector3(), [])
  const ray = useMemo(() => new THREE.Ray(), [])
  const sphere = useMemo(() => new THREE.Sphere(new THREE.Vector3(), 1), [])
  const hit = useMemo(() => new THREE.Vector3(), [])
  useFrame(() => {
    // 이번 프레임에 움직인 카메라의 역행렬로 (안 그러면 한 프레임 늦게 따라가 스크롤 중 글씨가 떨림)
    camera.updateMatrixWorld()
    for (const it of items) {
      const el = it.el.current
      if (!el) continue
      v.copy(it.pos).project(camera)
      let vis = v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1 ? 1 : 0
      if (it.surface) {
        // 표면 점: 카메라 쪽을 향할수록 보임
        const facing = camera.position.clone().normalize().dot(it.pos.clone().normalize())
        vis *= THREE.MathUtils.smoothstep(facing, 0.12, 0.35)
      } else {
        // 공간의 점: 카메라→점 사이를 지구가 가리는지
        ray.origin.copy(camera.position)
        ray.direction.copy(it.pos).sub(camera.position)
        const dist = ray.direction.length()
        ray.direction.normalize()
        if (ray.intersectSphere(sphere, hit) && hit.distanceTo(camera.position) < dist) vis = 0
      }
      el.style.transform = `translate3d(${(((v.x + 1) / 2) * size.width).toFixed(1)}px, ${(((1 - v.y) / 2) * size.height).toFixed(1)}px, 0)`
      el.style.opacity = String(vis)
    }
  })
  return null
}

/**
 * 지명 라벨 — 확대 단계(tier)·카메라를 향하는 정도로 거르고, 화면에서 겹치면 우선순위(배열 순서) 낮은 것을 숨김.
 * 핀 라벨 자리는 먼저 비워 둔다. 투명도 전환은 CSS transition.
 */
const PLACE_POS = PLACES.map((p) => v3(latLonToThree(p.lat, p.lon)))
type Rect = [number, number, number, number]
const PAD = 6
const overlaps = (a: Rect, b: Rect) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]

function PlaceLabels({ els, sizeKey, pin, pinEl, rot = 0 }: { els: RefObject<(HTMLElement | null)[]>; sizeKey: string; pin: THREE.Vector3; pinEl: RefObject<HTMLElement | null>; rot?: number }) {
  const pw = useMemo(() => new THREE.Vector3(), [])
  const { camera, size } = useThree()
  const sizes = useRef<Map<HTMLElement, [number, number]>>(new Map())
  useEffect(() => sizes.current.clear(), [sizeKey])
  const v = useMemo(() => new THREE.Vector3(), [])
  const camDir = useMemo(() => new THREE.Vector3(), [])
  const measure = (el: HTMLElement): [number, number] => {
    let s = sizes.current.get(el)
    if (!s) {
      const sp = el.firstElementChild as HTMLElement | null
      s = [sp?.offsetWidth ?? 0, sp?.offsetHeight ?? 0]
      if (s[0] > 0) sizes.current.set(el, s)
    }
    return s
  }
  const toScreen = (p: THREE.Vector3) => {
    v.copy(p).project(camera)
    return [((v.x + 1) / 2) * size.width, ((1 - v.y) / 2) * size.height] as const
  }
  useFrame(() => {
    const list = els.current
    if (!list) return
    camera.updateMatrixWorld()
    const dist = camera.position.length()
    const maxTier = labelTier(dist)
    camDir.copy(camera.position).normalize()
    const taken: Rect[] = []
    // 핀 라벨 자리 (라벨은 핀 오른쪽 알약)
    const pe = pinEl.current
    if (pe && camDir.dot(pin) > 0.12) {
      const [x, y] = toScreen(pin)
      const [w, h] = measure(pe)
      taken.push([x - 10, y - h / 2 - PAD, x + 14 + w + PAD, y + h / 2 + PAD])
    }
    for (let i = 0; i < PLACES.length; i++) {
      const el = list[i]
      if (!el) continue
      const p = PLACES[i]
      pw.copy(PLACE_POS[i]).applyAxisAngle(Y_AXIS, rot)
      const facing = camDir.dot(pw)
      let vis = p.tier <= maxTier ? THREE.MathUtils.smoothstep(facing, 0.3, 0.55) : 0
      const [x, y] = toScreen(pw)
      if (vis > 0) {
        const [w, h] = measure(el)
        const r: Rect = p.kind === 'city' ? [x - 4, y - h / 2 - PAD, x + 8 + w + PAD, y + h / 2 + PAD] : [x - w / 2 - PAD, y - h / 2 - PAD, x + w / 2 + PAD, y + h / 2 + PAD]
        if (r[2] < 0 || r[0] > size.width || r[3] < 0 || r[1] > size.height || taken.some((t) => overlaps(t, r))) vis = 0
        else taken.push(r)
      }
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
      el.style.opacity = vis > 0.02 ? vis.toFixed(2) : '0'
    }
  })
  return null
}

function SubpointMarker({ normal, color, dashed }: { normal: THREE.Vector3; color: string; dashed?: boolean }) {
  return (
    <SurfaceMarker normal={normal}>
      <mesh raycast={() => null}>
        <ringGeometry args={[0.026, 0.03, dashed ? 12 : 48, 1, 0, Math.PI * 2]} />
        <meshBasicMaterial color={C(color)} transparent opacity={dashed ? 0.65 : 0.5} depthWrite={false} wireframe={dashed} toneMapped={false} />
      </mesh>
      <mesh raycast={() => null}>
        <circleGeometry args={[0.006, 16]} />
        <meshBasicMaterial color={C(color)} transparent opacity={0.8} toneMapped={false} />
      </mesh>
    </SurfaceMarker>
  )
}

/* ───────── 카메라: 위치가 바뀌면 그 위로 부드럽게 이동 · 지도 진입/복귀 비행 ───────── */
interface RigProps {
  target: THREE.Vector3
  /** 지구 자전 표시각 (지역 → 화면 좌표) */
  rot?: number
  reducedMotion?: boolean
  flight?: GlobeFlight | null
  onFlightDone?: () => void
  onDive?: (lat: number, lon: number) => void
  onNear?: (near: boolean, push: number) => void
  /** 달 궤도 고리의 회전(−항성시, rad) — 카메라도 같이 돌려 고리·달은 우주에 고정, 지구가 자전해 보이게 */
  spin: number
  onOut?: (dirEcef: Vec3) => void
  onFar?: (far: boolean, push: number) => void
}

interface Anim {
  from: THREE.Vector3
  to: THREE.Vector3
  t: number
  dur: number
  ease: (t: number) => number
  done?: () => void
}

const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
/** 처음엔 천천히 → 표면으로 빨려 들어가듯 가속 (지도 진입 애니메이션이 감속을 이어받음) */
const easeInQuart = (t: number) => t * t * (0.35 + 0.65 * t * t)
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3

function CameraRig({ target: targetLocal, rot = 0, reducedMotion, flight, onFlightDone, onDive, onNear, onOut, onFar }: RigProps) {
  const controls = useRef<OrbitControlsImpl>(null)
  // 지구가 자전하므로 핀의 화면상 위치 = 지역 좌표를 자전각만큼 돌린 것 (리스너 클로저에서도 최신값을 쓰게 ref)
  const targetW = useRef(new THREE.Vector3())
  targetW.current.copy(targetLocal).applyAxisAngle(Y_AXIS, rot)
  const rotRef = useRef(rot)
  rotRef.current = rot
  const target = targetW.current
  const { camera, size, gl } = useThree()
  // 세로 화면에선 가로 시야가 좁으니 뒤로 물러나 지구본 전체가 보이게
  const startDist = CAM_DIST * Math.max(1, 0.9 / (size.width / size.height))
  const anim = useRef<Anim | null>(null)
  const first = useRef(true)
  const diving = useRef(false)
  const doneRef = useRef(onFlightDone)
  doneRef.current = onFlightDone

  // 살짝 남쪽에서 비스듬히 → 북반구가 위로 보이며 입체감
  const tiltedDir = (v: THREE.Vector3, tilt = 0.18) => v.clone().normalize().add(new THREE.Vector3(0, -tilt, 0)).normalize()

  useEffect(() => {
    if (first.current) {
      first.current = false
      camera.position.copy(tiltedDir(target).multiplyScalar(startDist))
      controls.current?.update()
      return
    }
    const to = tiltedDir(target).multiplyScalar(camera.position.length())
    if (reducedMotion) {
      camera.position.copy(to)
      controls.current?.update()
      return
    }
    anim.current = { from: camera.position.clone(), to, t: 0, dur: 1.6, ease: easeInOutCubic }
  }, [targetLocal, camera, reducedMotion]) // eslint-disable-line react-hooks/exhaustive-deps

  // 위치 변경 효과 다음에 선언 → 같은 커밋이면 비행이 이긴다
  useEffect(() => {
    if (!flight) return
    if (flight.kind === 'in') {
      diving.current = true
      // 핀 바로 위로 (기울기 없이) 표면까지
      const to = target.clone().normalize().multiplyScalar(FLY_IN_DIST)
      const done = () => doneRef.current?.()
      if (reducedMotion) {
        camera.position.copy(to)
        controls.current?.update()
        done()
        return
      }
      const far = camera.position.distanceTo(to)
      // 스크롤로 표면까지 왔으면 짧게 이어서 (지도가 같은 높이에서 시작)
      if (handoff.byScroll) {
        anim.current = { from: camera.position.clone(), to: target.clone().normalize().multiplyScalar(1.0035), t: 0, dur: 0.35, ease: easeInOutCubic, done }
        return
      }
      anim.current = { from: camera.position.clone(), to, t: 0, dur: THREE.MathUtils.clamp(0.9 + far * 0.18, 1.1, 2.0), ease: easeInQuart, done }
    } else {
      diving.current = false
      if (handoff.byScroll) {
        // 지도에서 스크롤로 올라왔으면 그 높이 그대로 — 이후는 사용자 스크롤
        handoff.byScroll = false
        camera.position.copy(target.clone().normalize().multiplyScalar(MIN_DIST * 1.002))
        anim.current = null
        controls.current?.update()
        return
      }
      const from = target.clone().normalize().multiplyScalar(FLY_OUT_FROM)
      const to = tiltedDir(target).multiplyScalar(startDist)
      camera.position.copy(reducedMotion ? to : from)
      controls.current?.update()
      anim.current = reducedMotion ? null : { from, to, t: 0, dur: 1.8, ease: easeOutCubic }
    }
  }, [flight?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // 최소 거리에서 더 확대(휠·핀치) → 누적 → 화면 중심으로 진입. 멈추거나 축소하면 서서히 풀림
  const push = useRef({ v: 0, t: 0, near: false })
  const pull = useRef({ v: 0, t: 0, far: false })
  const onOutRef = useRef(onOut)
  onOutRef.current = onOut
  const lastD = useRef(0)
  const zoomGoal = useRef<number | null>(null)
  const tmp = useMemo(() => new THREE.Vector3(), [])
  const dive = () => {
    if (diving.current || !onDive) return
    diving.current = true
    push.current.v = 0
    handoff.byScroll = true
    // 선택한 위치가 화면에 보이면 그곳으로, 아니면 화면 가운데(보이는 그대로, 뷰 오프셋 포함)에 있는 지점으로
    const pinScreen = target.clone().normalize().project(camera)
    const pinFacing = target.clone().normalize().dot(camera.position.clone().normalize()) > 0.2
    if (pinFacing && Math.abs(pinScreen.x) < 0.98 && Math.abs(pinScreen.y) < 0.98) {
      const ll = threeToLatLon(targetLocal.clone().normalize().toArray() as Vec3)
      onDive(ll.lat, ll.lon)
      return
    }
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(0, 0), camera)
    const hit = ray.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), 1), tmp)
    const ll = threeToLatLon((hit ?? tmp.copy(camera.position)).normalize().applyAxisAngle(Y_AXIS, -rotRef.current).toArray() as Vec3)
    onDive(ll.lat, ll.lon)
  }
  useEffect(() => {
    const el = gl.domElement
    const atMin = () => camera.position.length() < MIN_DIST * 1.004 && !anim.current
    const atMax = () => camera.position.length() > MAX_DIST * 0.97 && !anim.current
    const add = (v: number) => {
      // 고도(지표에서의 높이) 비례 줌 — 스크롤한 만큼 같은 비율로 다가감 (표면 앞에서 멈칫하지 않게)
      if (v !== 0 && !anim.current) {
        const h0 = zoomGoal.current ?? camera.position.length() - 1
        zoomGoal.current = THREE.MathUtils.clamp(h0 * Math.exp(-v * 0.0021), MIN_DIST - 1, MAX_DIST - 1)
      }
      const P = push.current
      if (v <= 0) {
        P.v = Math.max(0, P.v + v * 2)
        // 가장 멀리서 계속 축소 → 태양계
        if (v < 0 && atMax()) {
          const O = pull.current
          O.v += -v
          O.t = performance.now()
          if (O.v > OUT_WHEEL) {
            O.v = 0
            const d = threeToGlobe(camera.position.clone().normalize().toArray() as Vec3)
            onOutRef.current?.(d)
          }
        } else pull.current.v = Math.max(0, pull.current.v - Math.max(v, 0) * 2)
        return
      }
      pull.current.v = Math.max(0, pull.current.v - v * 2)
      if (!atMin()) return
      P.v += v
      P.t = performance.now()
      if (P.v > DIVE_WHEEL) dive()
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      add(-(e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY))
    }
    const pts = new Map<number, { x: number; y: number }>()
    let pinch = 0
    const down = (e: PointerEvent) => pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const move = (e: PointerEvent) => {
      const p = pts.get(e.pointerId)
      if (!p) return
      p.x = e.clientX
      p.y = e.clientY
      if (pts.size === 2) {
        const [a, b] = [...pts.values()]
        const d = Math.hypot(a.x - b.x, a.y - b.y)
        if (pinch) add((d - pinch) * 2.2)
        pinch = d
      }
    }
    const up = (e: PointerEvent) => {
      pts.delete(e.pointerId)
      pinch = 0
    }
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    return () => {
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, camera])

  useFrame((_, dt) => {
    const O = pull.current
    if (performance.now() - O.t > 500) O.v = Math.max(0, O.v - dt * 600)
    const far = camera.position.length() > MAX_DIST * 0.97 && !anim.current
    if (far || far !== O.far) {
      O.far = far
      onFar?.(far, Math.min(1, O.v / OUT_WHEEL))
    }
  }, -1)

  // 지구와 함께 돌기: 가까이 갈수록 카메라가 자전을 따라가 화면 속 지점이 멈춰 있음 → 원하는 곳으로 들어가기 쉬움.
  // 멀리선 그대로 두어 자전이 보임. 비행 중엔 출발·도착점도 지구와 함께 돌려 목표를 놓치지 않게
  const lastRot = useRef(rot)
  useFrame(() => {
    const dr = rotRef.current - lastRot.current
    lastRot.current = rotRef.current
    if (!dr) return
    const a = anim.current
    if (a) {
      a.from.applyAxisAngle(Y_AXIS, dr)
      a.to.applyAxisAngle(Y_AXIS, dr)
      return
    }
    const w = 1 - THREE.MathUtils.smoothstep(camera.position.length() - 1, CORO_NEAR, CORO_FAR)
    if (w <= 0) return
    camera.position.applyAxisAngle(Y_AXIS, dr * w)
    controls.current?.update()
  }, -1)

  useFrame((_, dt) => {
    const c = controls.current
    if (!c) return
    // 줌 목표 고도로 부드럽게 (로그 공간 보간)
    if (zoomGoal.current !== null) {
      if (anim.current) zoomGoal.current = null
      else {
        const h = camera.position.length() - 1
        const lh = Math.log(h) + (Math.log(zoomGoal.current) - Math.log(h)) * (1 - Math.exp(-dt * 9))
        camera.position.setLength(1 + Math.exp(lh))
        if (Math.abs(Math.log(zoomGoal.current / h)) < 1e-3) zoomGoal.current = null
        c.update()
      }
    }
    // 가까울수록 회전을 느리게
    const d = camera.position.length()
    // 표면 가까이선 near 평면을 당겨 지구가 잘리지 않게
    const pc = camera as THREE.PerspectiveCamera
    const nearP = THREE.MathUtils.clamp((d - 1) * 0.3, 0.0004, 0.05)
    if (Math.abs(pc.near - nearP) > pc.near * 0.05) {
      pc.near = nearP
      pc.updateProjectionMatrix()
    }
    c.rotateSpeed = THREE.MathUtils.clamp((d - 1) * 0.16, 0.08, 0.6)
    const a = anim.current
    // 확대하는 동안(거리가 줄 때만) 선택한 위치 쪽으로 시선이 서서히 모임 → 확대하면 '내 자리'로 들어감.
    // 회전만 할 땐 건드리지 않음. 위치에서 35° 넘게 떨어져 보고 있으면(다른 곳을 탐색 중) 그대로
    const prevD = lastD.current
    lastD.current = d
    if (!a && d < prevD - 1e-5) {
      const pinDir = tmp.copy(target).normalize()
      const camDir = camera.position.clone().normalize()
      const ang = camDir.angleTo(pinDir)
      if (ang < 0.6 && ang > 1e-4) {
        const zoomFrac = (prevD - d) / Math.max(prevD - 1, 1e-3)
        const k = THREE.MathUtils.clamp(zoomFrac * 2.2, 0, 0.25)
        const q = new THREE.Quaternion().setFromUnitVectors(camDir, pinDir)
        camera.position.applyQuaternion(new THREE.Quaternion().slerp(q, k))
        c.update()
      }
    }
    if (!a) {
      const P = push.current
      // 잠시 멈추면 누적이 서서히 풀림 (의도치 않은 진입 방지)
      if (performance.now() - P.t > 500) P.v = Math.max(0, P.v - dt * 600)
      if (d > MIN_DIST * 1.05) diving.current = false
      const near = d < MIN_DIST * 1.02
      if (near !== P.near || near) {
        P.near = near
        onNear?.(near, Math.min(1, P.v / DIVE_WHEEL))
      }
      return
    }
    a.t = Math.min(1, a.t + dt / a.dur)
    const e = a.ease(a.t)
    const len = THREE.MathUtils.lerp(a.from.length(), a.to.length(), e)
    const dir = a.from.clone().normalize()
    const q = new THREE.Quaternion().setFromUnitVectors(dir, a.to.clone().normalize())
    dir.applyQuaternion(new THREE.Quaternion().slerp(q, e))
    camera.position.copy(dir.multiplyScalar(len))
    c.update()
    if (a.t >= 1) {
      anim.current = null
      a.done?.()
    }
  }, -1)

  return (
    <OrbitControls
      ref={controls}
      enablePan={false}
      enableDamping
      dampingFactor={0.06}
      enableZoom={false}
      minDistance={MIN_DIST}
      maxDistance={MAX_DIST}
      onStart={() => {
        // 지도 진입 비행 중엔 끊지 않음
        if (anim.current && !anim.current.done) anim.current = null
      }}
    />
  )
}

/** 데스크톱에선 왼쪽 위치 카드에 가리지 않게 지구본을 화면 오른쪽으로 살짝 */
function ViewOffset() {
  const { camera, size } = useThree()
  useEffect(() => {
    const cam = camera as THREE.PerspectiveCamera
    const shift = size.width > 860 ? size.width * 0.07 : 0
    if (shift) cam.setViewOffset(size.width, size.height, -shift, 0, size.width, size.height)
    else cam.clearViewOffset()
    cam.updateProjectionMatrix()
  }, [camera, size])
  return null
}

function Ready({ onReady }: { onReady?: () => void }) {
  const done = useRef(false)
  useFrame(() => {
    if (!done.current) {
      done.current = true
      onReady?.()
    }
  })
  return null
}

function World({ time, place, labels, onPick, onReady, reducedMotion, flight, onFlightDone, onDive, onNear, places, onOut, onFar }: GlobeSceneProps) {
  const { sky, orbit, spin, spin0, skyTime } = useSky(time)
  // ECEF(지금 자전) → 지구 고정 표시 좌표: Y축으로 (spin0 − spin) 회전
  const fix = spin0 - spin
  const fixV = (v: THREE.Vector3) => v.applyAxisAngle(Y_AXIS, fix)
  const [mask, setMask] = useState<THREE.Texture | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    loadLandMask().then((m) => live && setMask(m))
    return () => {
      live = false
    }
  }, [])

  const k = ORBIT_R / MEAN_MOON_R
  // 지구 고정 좌표(지역) 기준 해 방향 — 지구 셰이더는 지역 법선을 씀
  const sunLocal = useMemo(() => v3(globeToThree(sky.sun)), [sky])
  const sun = useMemo(() => fixV(sunLocal.clone()), [sunLocal, fix])
  const moonPos = useMemo(() => fixV(v3(globeToThree(sky.moon), (sky.moonDistanceKm / EARTH_RADIUS_KM) * k)), [sky, k, fix])
  const orbitPts = useMemo(() => orbit.map((p) => v3(globeToThree(p), k)), [orbit, k])
  const pinN = useMemo(() => v3(latLonToThree(place.lat, place.lon)), [place.lat, place.lon])
  const subLunar = useMemo(() => v3(latLonToThree(sky.sublunar.lat, sky.sublunar.lon)), [sky])
  const subSolar = useMemo(() => v3(latLonToThree(sky.subsolar.lat, sky.subsolar.lon)), [sky])
  // 달 몸체 축 → 화면 좌표: 지역(X 앞면, P 북극, −Y) 기저. 구 지오메트리의 경도 0°가 +X, 동경 90°가 −Z
  const moonBasis = useMemo(() => {
    const ax = moonAxesEcef(new Date(skyTime))
    const f = (v: Vec3) => fixV(v3(globeToThree(v)))
    return new THREE.Matrix4().makeBasis(f(ax.X), f(ax.P), f(ax.Y).negate())
  }, [skyTime, fix])
  const pinW = useMemo(() => pinN.clone().applyAxisAngle(Y_AXIS, fix), [pinN, fix])

  return (
    <>
      <Stars />
      {/* 지구(자전): 지구에 붙은 것은 모두 이 그룹 안 — 시간을 돌리면 지구가 돌고, 달은 고리를 따라 공전 */}
      <group rotation-y={fix}>
        <Ocean sun={sunLocal} onPick={onPick} rot={fix} />
        {mask && <Land mask={mask} sun={sunLocal} />}
        <Atmosphere sun={sunLocal} />
        <SubpointMarker normal={subLunar} color={TOKENS.halo} dashed />
        <SubpointMarker normal={subSolar} color={TOKENS.dusk} />
        <Pin normal={pinN} reducedMotion={reducedMotion} />
      </group>
      <group rotation-y={spin0}>
        <Orbit points={orbitPts} />
      </group>
      <Moon pos={moonPos} sun={sun} basis={moonBasis} />
      {places && <PlaceLabels els={places.els} sizeKey={places.key} pin={pinW} pinEl={labels.pin} rot={fix} />}
      <LabelTracker
        items={[
          { el: labels.pin, pos: pinW, surface: true },
          { el: labels.moon, pos: moonPos },
        ]}
      />
      <CameraRig target={pinN} rot={fix} reducedMotion={reducedMotion} flight={flight} onFlightDone={onFlightDone} onDive={onDive} onNear={onNear} spin={spin} onOut={onOut} onFar={onFar} />
      <ViewOffset />
      {mask !== undefined && <Ready onReady={onReady} />}
    </>
  )
}

export default function GlobeScene(props: GlobeSceneProps) {
  const [dpr, monitor] = useAdaptiveDpr()
  return (
    <Canvas
      frameloop={props.active === false ? 'never' : 'always'}
      className="globe-canvas"
      dpr={dpr}
      camera={{ fov: 30, near: 0.05, far: 200, position: [0, 0, CAM_DIST] }}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      onCreated={({ gl }) => gl.setClearColor(0x000000, 0)}
    >
      {monitor}
      <World {...props} />
    </Canvas>
  )
}
