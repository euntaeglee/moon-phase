/**
 * 태양계 (지구본에서 계속 줌아웃) — 실제 위치·궤도(astronomy-engine), 1단위 = 1AU.
 *  - 지구본 카메라 방향을 그대로 이어 받아 지구 곁(달 궤도가 보이는 거리)에서 시작해 멀어짐
 *  - 행성은 실제 크기면 점보다 작으니 화면에서 최소 크기 보장(실제 크기가 더 크면 실제 크기)
 *  - 시간 이동하면 공전, 지구 곁에선 달이 실제 궤도를 따라 돎
 *  - 지구에 가까이 붙어 계속 확대하면 지구본으로 돌아감
 */
import { OrbitControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import type { Vec3 } from '../../astro/moon'
import { KM_PER_AU, PLANETS, type PlanetKey, SUN_RADIUS_AU, eclToThree, getSolarState, moonOrbitPath, orbitPath, saturnPole } from '../../astro/solar'
import { type StarField, loadStars } from '../../data/stars'
import { moonDiscVert, moonGlowFrag } from '../../shaders/map'
import { TOKENS } from '../../styles/tokens'
import { useAdaptiveDpr } from '../common/perf'

export type SolarFocus = 'sun' | PlanetKey

export interface SolarSceneProps {
  time: number
  active: boolean
  /** 지구본 카메라가 지구를 보던 방향(황도 단위벡터) — 여기서 이어 시작 */
  startDir: Vec3
  focus: SolarFocus
  /** 라벨 DOM (key: 'sun' | PlanetKey | 'moon') */
  labels: RefObject<Partial<Record<string, HTMLElement | null>>>
  /** 지구에 붙어 계속 확대 → 지구본으로 */
  onBack: () => void
  /** 확대 누적(0~1) — HUD 안내 */
  onPush?: (near: boolean, push: number) => void
  /** 바뀌면 지구로 날아가 돌아감 */
  backId: number
}

const C = (hex: string) => new THREE.Color(hex)
const DAY = 86_400_000
const MOON_R = 1737.4 / KM_PER_AU
/** 지구에서 이 거리(AU) 안에서 더 확대하면 지구본으로 */
const BACK_DIST = 0.0035
const BACK_WHEEL = 520
/** 처음·끝 지구 곁 거리 (달 궤도 0.0026AU가 화면에 들어오게) */
/** 지구본 최대 거리(지구 반지름 16배 ≈ 10만 km)와 같은 곳에서 시작 → 끊김 없이 뒤로 빠짐 */
const NEAR_EARTH = 0.0007

const PLANET_COLOR: Record<PlanetKey, string> = {
  mercury: TOKENS.mare,
  venus: TOKENS.halo,
  earth: TOKENS.cool,
  mars: TOKENS.dusk,
  jupiter: TOKENS.facadeSand,
  saturn: TOKENS.halo,
  uranus: TOKENS.cool,
  neptune: TOKENS.earthshine,
}
/** 화면 최소 크기 배율 (큰 행성은 조금 크게) */
const PLANET_PX: Record<PlanetKey, number> = { mercury: 0.7, venus: 0.95, earth: 1, mars: 0.8, jupiter: 1.6, saturn: 1.4, uranus: 1.15, neptune: 1.1 }

const v3 = (v: Vec3, s = 1) => new THREE.Vector3(...eclToThree(v, s))

const planetVert = /* glsl */ `
  varying vec3 vN;
  varying vec3 vW;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    vN = normalize(mat3(modelMatrix) * position);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`
const planetFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uRim;
  uniform float uSelected;
  varying vec3 vN;
  varying vec3 vW;
  void main() {
    vec3 n = normalize(vN);
    vec3 toSun = normalize(-vW);
    float lit = max(dot(n, toSun), 0.0);
    vec3 v = normalize(cameraPosition - vW);
    float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    vec3 col = uColor * (0.05 + 1.05 * lit) + uRim * rim * (0.15 + 0.5 * uSelected) * (0.3 + 0.7 * lit);
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`
const sunFrag = /* glsl */ `
  uniform vec3 uCore;
  uniform vec3 uEdge;
  varying vec3 vN;
  varying vec3 vW;
  void main() {
    vec3 v = normalize(cameraPosition - vW);
    float mu = max(dot(normalize(vN), v), 0.0);
    // 주연 감광: 가장자리로 갈수록 붉고 어둡게
    vec3 col = mix(uEdge, uCore, pow(mu, 0.45)) * (0.75 + 0.6 * mu);
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`
const starVert = /* glsl */ `
  attribute float aMag;
  uniform float uPixelRatio;
  varying float vA;
  void main() {
    float b = pow(10.0, -0.4 * (aMag - 1.0));
    vA = clamp(0.15 + 0.8 * sqrt(b), 0.0, 1.0) * smoothstep(6.2, 4.5, aMag);
    vec4 mv = modelViewMatrix * vec4(position * 800.0, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(1.2 + 2.0 * sqrt(b), 1.0, 5.0) * uPixelRatio;
  }
`
const starFrag = /* glsl */ `
  uniform vec3 uColor;
  varying float vA;
  void main() {
    float r = length(gl_PointCoord - 0.5);
    float a = (1.0 - smoothstep(0.15, 0.5, r)) * vA;
    gl_FragColor = vec4(uColor, a);
    #include <colorspace_fragment>
  }
`

/** 화면에서 px 픽셀이 되는 월드 크기 */
function worldPerPx(cam: THREE.PerspectiveCamera, dist: number, h: number) {
  return (2 * dist * Math.tan((cam.fov * Math.PI) / 360)) / h
}

function line(points: THREE.Vector3[], color: string, opacity: number) {
  const g = new THREE.BufferGeometry().setFromPoints(points)
  const m = new THREE.LineBasicMaterial({ color: C(color), transparent: true, opacity, depthWrite: false })
  return new THREE.Line(g, m)
}

/* ───────── 별 (BSC5, 황도 좌표로) ───────── */
function Stars() {
  const [field, setField] = useState<StarField | null>(null)
  useEffect(() => {
    let live = true
    loadStars().then((f) => live && setField(f))
    return () => {
      live = false
    }
  }, [])
  const { gl } = useThree()
  const obj = useMemo(() => {
    if (!field) return null
    // EQJ → 황도: x축으로 −23.44° (J2000 황도 경사)
    const e = (23.4392911 * Math.PI) / 180
    const ce = Math.cos(e), se = Math.sin(e)
    const pos = new Float32Array(field.count * 3)
    for (let i = 0; i < field.count; i++) {
      const x = field.dir[i * 3], y = field.dir[i * 3 + 1], z = field.dir[i * 3 + 2]
      const ecl: Vec3 = [x, ce * y + se * z, -se * y + ce * z]
      pos.set(eclToThree(ecl), i * 3)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('aMag', new THREE.BufferAttribute(field.mag, 1))
    const m = new THREE.ShaderMaterial({
      vertexShader: starVert,
      fragmentShader: starFrag,
      uniforms: { uColor: { value: C(TOKENS.moon) }, uPixelRatio: { value: gl.getPixelRatio() } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    const p = new THREE.Points(g, m)
    p.frustumCulled = false
    p.renderOrder = -10
    return p
  }, [field, gl])
  useEffect(() => () => {
    obj?.geometry.dispose()
    ;(obj?.material as THREE.Material | undefined)?.dispose()
  }, [obj])
  const { camera } = useThree()
  useFrame(() => obj?.position.copy(camera.position))
  return obj ? <primitive object={obj} /> : null
}

/* ───────── 본체 ───────── */
function World({ time, startDir, focus, labels, onBack, onPush, backId }: SolarSceneProps) {
  const { camera, size, gl } = useThree()
  const cam = camera as THREE.PerspectiveCamera
  const controls = useRef<OrbitControlsImpl>(null)

  const minute = Math.floor(time / 60_000)
  const state = useMemo(() => getSolarState(new Date(minute * 60_000)), [minute])
  const pos = useMemo(() => {
    const m = new Map<string, THREE.Vector3>()
    for (const p of state.planets) m.set(p.key, v3(p.pos))
    m.set('sun', new THREE.Vector3())
    m.set('moon', m.get('earth')!.clone().add(v3(state.moon)))
    return m
  }, [state])

  // 궤도는 30일 창마다
  const bucket = Math.floor(time / (30 * DAY))
  const orbits = useMemo(() => {
    const d = new Date(bucket * 30 * DAY)
    return PLANETS.map((p) => line(orbitPath(p, d, p.key === 'mercury' ? 120 : 200).map((q) => v3(q)), p.key === 'earth' ? TOKENS.halo : TOKENS.cool, p.key === 'earth' ? 0.42 : 0.2))
  }, [bucket])
  useEffect(() => () => orbits.forEach((o) => (o.geometry.dispose(), (o.material as THREE.Material).dispose())), [orbits])
  const moonBucket = Math.floor(time / (7 * DAY))
  const moonOrbit = useMemo(() => line(moonOrbitPath(new Date(moonBucket * 7 * DAY - 13 * DAY)).map((q) => v3(q)), TOKENS.halo, 0.35), [moonBucket])
  useEffect(() => () => (moonOrbit.geometry.dispose(), (moonOrbit.material as THREE.Material).dispose()), [moonOrbit])
  const moonOrbitGrp = useRef<THREE.Group>(null)

  const sphere = useMemo(() => new THREE.SphereGeometry(1, 48, 32), [])
  const mats = useMemo(() => {
    const m: Partial<Record<string, THREE.ShaderMaterial>> = {}
    for (const p of PLANETS)
      m[p.key] = new THREE.ShaderMaterial({
        vertexShader: planetVert,
        fragmentShader: planetFrag,
        uniforms: { uColor: { value: C(PLANET_COLOR[p.key]) }, uRim: { value: C(TOKENS.halo) }, uSelected: { value: 0 } },
      })
    m.moon = new THREE.ShaderMaterial({ vertexShader: planetVert, fragmentShader: planetFrag, uniforms: { uColor: { value: C(TOKENS.moon) }, uRim: { value: C(TOKENS.halo) }, uSelected: { value: 0 } } })
    m.sun = new THREE.ShaderMaterial({ vertexShader: planetVert, fragmentShader: sunFrag, uniforms: { uCore: { value: C(TOKENS.halo) }, uEdge: { value: C(TOKENS.dusk) } } })
    m.glow = new THREE.ShaderMaterial({
      vertexShader: moonDiscVert,
      fragmentShader: moonGlowFrag,
      uniforms: { uHalo: { value: C(TOKENS.halo) }, uOpacity: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    m.ring = new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; varying vec2 vP;
        void main(){
          float r = length(vP);
          float band = smoothstep(1.24, 1.3, r) * (1.0 - smoothstep(2.2, 2.27, r));
          float gap = 1.0 - 0.75 * (smoothstep(1.92, 1.95, r) * (1.0 - smoothstep(1.99, 2.02, r))); // 카시니 간극
          float a = band * gap * (0.55 + 0.25 * sin(r * 40.0));
          gl_FragColor = vec4(uColor, a * 0.8);
          #include <colorspace_fragment>
        }`,
      uniforms: { uColor: { value: C(TOKENS.halo) } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    return m
  }, [])
  useEffect(() => () => {
    sphere.dispose()
    Object.values(mats).forEach((m) => m?.dispose())
  }, [sphere, mats])

  const meshes = useRef<Partial<Record<string, THREE.Mesh | null>>>({})
  const ringRef = useRef<THREE.Mesh>(null)
  const ringQ = useMemo(() => {
    const n = v3(saturnPole(new Date(minute * 60_000))).normalize()
    return new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n)
    // 극은 거의 안 변함
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Math.floor(minute / 1440 / 30)])

  /* ── 카메라: 지구 곁에서 시작 → 태양계 전체로 물러남. 초점 바꾸면 그쪽으로 ── */
  const fly = useRef<{ t: number; dur: number; fromT: THREE.Vector3; fromD: number; toD: number; fromDir: THREE.Vector3; toDir: THREE.Vector3; done?: () => void; intro?: boolean } | null>(null)
  const followed = useRef<SolarFocus>('sun')
  const offset = useMemo(() => new THREE.Vector3(), [])
  const mounted = useRef(false)
  useEffect(() => {
    const earth = pos.get('earth')!
    const dir = v3(startDir).normalize()
    camera.position.copy(earth).addScaledVector(dir, NEAR_EARTH)
    camera.lookAt(earth)
    controls.current?.target.copy(earth)
    // 끝: 태양을 보며 황도 위 57°
    const e = earth.clone().setY(0).normalize().negate() // 태양 건너편에서 → 지구가 화면 위쪽(스크러버에 안 가림)
    const toDir = e.multiplyScalar(Math.cos(1.0)).add(new THREE.Vector3(0, Math.sin(1.0), 0)).normalize()
    followed.current = 'sun'
    fly.current = { t: 0, dur: 5.2, fromT: earth.clone(), fromD: NEAR_EARTH, toD: 3.9, fromDir: dir, toDir, intro: true }
    mounted.current = true
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 초점 변경 → 그 천체로 (거리는 천체에 맞게)
  useEffect(() => {
    if (!mounted.current || focus === followed.current) return
    const c = controls.current
    if (!c) return
    const d = camera.position.distanceTo(c.target)
    const toD = focus === 'sun' ? Math.max(d, 2.5) : focus === 'earth' ? 0.03 : ['jupiter', 'saturn', 'uranus', 'neptune'].includes(focus) ? 0.9 : 0.25
    const dir = camera.position.clone().sub(c.target).normalize()
    fly.current = { t: 0, dur: 2.2, fromT: c.target.clone(), fromD: d, toD, fromDir: dir, toDir: dir }
    followed.current = focus
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus])

  // 지구로 돌아가기 버튼 → 지구 곁까지 날아가서 넘김
  useEffect(() => {
    if (!backId) return
    const c = controls.current
    if (!c) return
    const d = camera.position.distanceTo(c.target)
    const dir = camera.position.clone().sub(c.target).normalize()
    fly.current = { t: 0, dur: 2.4, fromT: c.target.clone(), fromD: d, toD: BACK_DIST * 0.9, fromDir: dir, toDir: dir, done: onBack }
    followed.current = 'earth'
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backId])

  // 지구 곁에서 계속 확대 → 지구본
  const push = useRef({ v: 0, t: 0 })
  useEffect(() => {
    const el = gl.domElement
    const wheel = (e: WheelEvent) => {
      const v = -(e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY)
      const P = push.current
      const c = controls.current
      if (!c || fly.current || followed.current !== 'earth') return
      const near = camera.position.distanceTo(c.target) < BACK_DIST * 1.05
      if (v <= 0 || !near) {
        P.v = Math.max(0, P.v + Math.min(v, 0) * 2)
        return
      }
      P.v += v
      P.t = performance.now()
      if (P.v > BACK_WHEEL) {
        P.v = 0
        onBack()
      }
    }
    el.addEventListener('wheel', wheel, { passive: true })
    return () => el.removeEventListener('wheel', wheel)
  }, [gl, camera, onBack])

  const tmp = useMemo(() => new THREE.Vector3(), [])
  const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2)
  useFrame((_, dt) => {
    const c = controls.current
    if (!c) return
    const target = pos.get(followed.current)!
    const F = fly.current
    if (F) {
      F.t = Math.min(1, F.t + dt / F.dur)
      const k = ease(F.t)
      // 진입: 지구를 바라본 채 곧장 뒤로 물러나고(처음부터 속도감 있게), 멀어진 뒤에야 시선이 태양 쪽으로 옮겨 감
      const kd = F.intro ? 1 - (1 - F.t) ** 2.2 : k
      const d = Math.exp(THREE.MathUtils.lerp(Math.log(F.fromD), Math.log(F.toD), kd))
      const kt = F.intro ? ease(THREE.MathUtils.clamp((F.t - 0.4) / 0.6, 0, 1)) : ease(Math.min(1, F.t * 1.4))
      // 진입 중엔 출발점이 '지금의 지구' (빠른 재생으로 지구가 움직여도 지구에서 물러나는 그림 유지)
      if (F.intro) F.fromT.copy(pos.get('earth')!)
      c.target.lerpVectors(F.fromT, target, kt)
      const dir = tmp.copy(F.fromDir).lerp(F.toDir, F.intro ? ease(THREE.MathUtils.clamp((F.t - 0.25) / 0.75, 0, 1)) : k).normalize()
      camera.position.copy(c.target).addScaledVector(dir, d)
      if (F.t >= 1) {
        fly.current = null
        offset.copy(camera.position).sub(target)
        F.done?.()
      }
    } else {
      // 초점 천체를 따라감 (공전해도 화면에서 고정)
      offset.copy(camera.position).sub(c.target)
      c.target.copy(target)
      camera.position.copy(target).add(offset)
    }
    c.update()

    // 크기: 실제 크기와 화면 최소 크기 중 큰 쪽
    const h = size.height
    for (const p of PLANETS) {
      const m = meshes.current[p.key]
      if (!m) continue
      const P = pos.get(p.key)!
      m.position.copy(P)
      const dist = camera.position.distanceTo(P)
      m.scale.setScalar(Math.max(p.radiusKm / KM_PER_AU, worldPerPx(cam, dist, h) * 3.2 * PLANET_PX[p.key]))
      mats[p.key]!.uniforms.uSelected.value = followed.current === p.key ? 1 : 0
    }
    const earth = pos.get('earth')!
    const dE = camera.position.distanceTo(earth)
    const mm = meshes.current.moon
    if (mm) {
      mm.position.copy(pos.get('moon')!)
      mm.scale.setScalar(Math.max(MOON_R, worldPerPx(cam, camera.position.distanceTo(mm.position), h) * 2.2))
      mm.visible = dE < 0.08
    }
    if (moonOrbitGrp.current) {
      moonOrbitGrp.current.position.copy(earth)
      const op = 1 - THREE.MathUtils.smoothstep(dE, 0.03, 0.09)
      ;(moonOrbit.material as THREE.LineBasicMaterial).opacity = 0.4 * op
      moonOrbitGrp.current.visible = op > 0.01
    }
    const sun = meshes.current.sun
    const dS = camera.position.length()
    if (sun) sun.scale.setScalar(Math.max(SUN_RADIUS_AU, worldPerPx(cam, dS, h) * 7))
    const glow = meshes.current.glow
    if (glow) {
      glow.scale.setScalar(Math.max(SUN_RADIUS_AU * 14, worldPerPx(cam, dS, h) * 90))
      mats.glow!.uniforms.uOpacity.value = 0.9
    }
    if (ringRef.current) {
      ringRef.current.position.copy(pos.get('saturn')!)
      ringRef.current.quaternion.copy(ringQ)
      ringRef.current.scale.setScalar(meshes.current.saturn?.scale.x ?? 0.001)
    }
    // 지구본으로 돌아가는 안내
    const near = followed.current === 'earth' && !fly.current && dE < BACK_DIST * 1.6
    const P = push.current
    if (performance.now() - P.t > 500) P.v = Math.max(0, P.v - dt * 600)
    onPush?.(near, Math.min(1, P.v / BACK_WHEEL))

    // 라벨
    const L = labels.current
    for (const key of ['sun', 'moon', ...PLANETS.map((p) => p.key)]) {
      const el = L?.[key]
      if (!el) continue
      const w = pos.get(key)!
      tmp.copy(w).project(camera)
      const behind = tmp.z > 1
      let op = behind ? 0 : 1
      if (key === 'moon') op *= 1 - THREE.MathUtils.smoothstep(dE, 0.02, 0.06)
      // 지구 곁에선 다른 행성 라벨이 한 점에 겹치지 않게 그대로 두되, 너무 가까운 지구 라벨은 위로
      el.style.opacity = String(op)
      el.style.transform = `translate(${((tmp.x + 1) / 2) * size.width}px, ${((1 - tmp.y) / 2) * h}px)`
    }
  })

  return (
    <>
      <Stars />
      <OrbitControls
        ref={controls}
        enablePan={false}
        enableDamping
        dampingFactor={0.08}
        rotateSpeed={0.5}
        zoomSpeed={0.9}
        minDistance={BACK_DIST}
        maxDistance={90}
      />
      {orbits.map((o, i) => (
        <primitive key={i} object={o} />
      ))}
      <group ref={moonOrbitGrp}>
        <primitive object={moonOrbit} />
      </group>
      <mesh ref={(m) => void (meshes.current.glow = m)} material={mats.glow} renderOrder={-5}>
        <planeGeometry args={[2, 2]} />
      </mesh>
      <mesh ref={(m) => void (meshes.current.sun = m)} geometry={sphere} material={mats.sun} />
      {PLANETS.map((p) => (
        <mesh key={p.key} ref={(m) => void (meshes.current[p.key] = m)} geometry={sphere} material={mats[p.key]} />
      ))}
      <mesh ref={(m) => void (meshes.current.moon = m)} geometry={sphere} material={mats.moon} />
      <mesh ref={ringRef} material={mats.ring} renderOrder={2}>
        <ringGeometry args={[1.2, 2.3, 96, 1]} />
      </mesh>
    </>
  )
}

export default function SolarScene(props: SolarSceneProps) {
  const [dpr, monitor] = useAdaptiveDpr()
  return (
    <Canvas
      className="solar-canvas"
      frameloop={props.active ? 'always' : 'never'}
      dpr={dpr}
      camera={{ fov: 40, near: 1e-6, far: 2000, position: [0, 1, 3] }}
      gl={{ antialias: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' }}
    >
      {monitor}
      <World {...props} />
    </Canvas>
  )
}

