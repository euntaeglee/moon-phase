/**
 * 달 위를 걷기 — 실제 고도(LOLA) + 절차적 크레이터 지형, 실제 하늘(해·지구·별), 1/6 중력.
 * 시간은 앱 시각(타임 스크러버)을 따른다 → 재생하면 해가 천천히 움직이고 그림자가 돈다, 지구는 거의 제자리에서 위상만 바뀜.
 * 좌표: x = 동, y = 위, z = 남 (m). 원점 = 착륙 지점.
 */
import { PanelViewOffset, panelInset } from '../common/panelInset'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { type LunarSky, LUNAR_SITES, lunarSky, viewSun } from '../../astro/onMoon'
import type { Vec3 } from '../../astro/moon'
import { earthFrag, earthHaloFrag, earthVert, sunFrag, sunVert } from '../../shaders/moonwalk'
import { loadEarthMaps } from '../Globe/earthMaps'
import { TOKENS } from '../../styles/tokens'
import { useApp } from '../../store/app'
import { loadLandMask } from '../Globe/landMask'
import { BscStars, type StarUniforms } from '../Map/ground'
import Rabbits from './rabbits'
import { type Ldem, type Terrain, loadLdem, makeTerrain, vnoise } from './terrain'

const C = (hex: string) => new THREE.Color(hex)
const DEG = Math.PI / 180

/* ── 크기·속도 ── */
const EYE = 1.65
const GRAVITY = 1.62
const WALK = 6
const RUN = 16
const JUMP_V = 2.6 // → 약 2 m 높이
const LOPE_V = 1.1 // 달리기: 캥거루 뛰기
const FOV = 62
const FOV_MIN = 4
const SKY_D = 14000
/** 해 그림자: 시선 앞쪽 ±SHADOW_R m, 4096² → 약 2.7 cm 텍셀 */
const SHADOW_R = 55
/** 그림자 맵 해상도 — 휴대폰은 GPU 메모리 때문에 절반 */
const SHADOW_MAP = typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) < 600 ? 2048 : 4096
const SUN_DIAM = 0.533 * DEG

/* ── 지형 메시 ── */
const RINGS = 180
const SEGS = 384
const R0 = 0.3
const R1 = 7500
const RECENTER = 18
const BOULDER_R = 170
const BOULDER_CELL = 5
const BOULDER_MAX = 4000
/** 실시간이 밤이어도 보기 좋게: 해를 이 고도까지 띄워 조명 (방위는 실제) */
const MIN_SUN_ALT = 22
export type MoonSky = LunarSky & { lit: Vec3; litAlt: number }

const ringR = (i: number) => R0 * (R1 / R0) ** (i / (RINGS - 1))
/** 링 반지름 → 생략할 작은 크레이터 층 (샘플 간격보다 작은 건 계단만 만든다) */
const minCellAt = (r: number) => Math.max(0, r - 15) * 0.22

export interface MoonInfo {
  sky: MoonSky
  /** 시선 방위·고도(°) */
  heading: number
  pitch: number
  walked: number
  earthScreen: { x: number; y: number; on: boolean; angle: number; rpx: number } | null
}

export interface MoonControls {
  lookAtEarth: () => void
}

/** 지구 표식 DOM — 매 프레임 직접 옮김 (React 상태 4 Hz로 옮기면 끊겨 보임) */
export interface EarthMarkEls {
  /** 화면 밖일 때: 가장자리 표식 (CSS --a로 화살표 방향) */
  beacon: RefObject<HTMLElement | null>
  /** 화면 안일 때: 지구 아래 이름·위상 */
  tag: RefObject<HTMLElement | null>
}

interface Props {
  earthMarks?: EarthMarkEls
  siteKey: string
  onInfo: (i: MoonInfo) => void
  controls: RefObject<MoonControls | null>
  onInteract: () => void
  /** WebGL 컨텍스트를 잃음 (모바일 GPU 메모리 부족 등) — 부모가 장면을 다시 띄움 */
  onLost?: () => void
}

/** 휴대폰: 해상도 배율을 낮춰 GPU 메모리 여유 (지구본·지표면 캔버스도 함께 떠 있음) */
const MOBILE = typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) < 600

export default function MoonScene(props: Props) {
  return (
    <Canvas
      className="moon-canvas"
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      dpr={MOBILE ? [1, 1.5] : [1, 2]}
      shadows={{ type: THREE.PCFShadowMap }}
      camera={{ fov: FOV, near: 0.05, far: 40000, position: [0, EYE, 0] }}
      onCreated={({ gl }) => {
        // 컨텍스트를 잃으면 검은 화면으로 멈추지 않게 부모에게 알려 다시 띄움
        gl.domElement.addEventListener('webglcontextlost', (e) => {
          e.preventDefault()
          props.onLost?.()
        })
        gl.toneMapping = THREE.ACESFilmicToneMapping
        gl.toneMappingExposure = 1.05
        gl.setClearColor(TOKENS.ink0, 1)
      }}
    >
      <PanelViewOffset />
      <World {...props} />
    </Canvas>
  )
}

/* ───────── 지형 ───────── */
function bumpTexture(): THREE.DataTexture {
  // 타일되는 잔 요철(발자국 크기 흙 덩이) — 3 m 반복
  const N = 256
  const d = new Uint8Array(N * N * 4)
  const P = [8, 16, 32, 64]
  const hash = (x: number, y: number, k: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(k, 2246822519)
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
  }
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      let v = 0, a = 0.5
      for (const p of P) {
        const fx = (x / N) * p, fy = (y / N) * p
        const xi = Math.floor(fx), yi = Math.floor(fy)
        const tx = fx - xi, ty = fy - yi
        const u = tx * tx * (3 - 2 * tx), w = ty * ty * (3 - 2 * ty)
        const g = (i: number, j: number) => hash(((xi + i) % p + p) % p, ((yi + j) % p + p) % p, p)
        v += a * ((g(0, 0) * (1 - u) + g(1, 0) * u) * (1 - w) + (g(0, 1) * (1 - u) + g(1, 1) * u) * w)
        a *= 0.55
      }
      const b = Math.max(0, Math.min(255, v * 255))
      d.set([b, b, b, 255], (y * N + x) * 4)
    }
  const t = new THREE.DataTexture(d, N, N)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.anisotropy = 8
  t.needsUpdate = true
  return t
}

/** 잔 요철 텍스처는 가까이에서만 — 멀리선 3 m 반복 무늬가 물결(모아레)처럼 보인다 */
function fadeBump(sh: { fragmentShader: string }) {
  sh.fragmentShader = sh.fragmentShader.replace(
    '#include <bumpmap_pars_fragment>',
    THREE.ShaderChunk.bumpmap_pars_fragment.replace(/bumpScale \*/g, 'bumpScale * (1.0 - smoothstep(4.0, 22.0, length(vViewPosition))) *'),
  )
}

function makeTerrainGeometry(): THREE.BufferGeometry {
  const n = 1 + RINGS * SEGS
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2))
  const idx: number[] = []
  for (let j = 0; j < SEGS; j++) idx.push(0, 1 + ((j + 1) % SEGS), 1 + j)
  for (let i = 0; i < RINGS - 1; i++)
    for (let j = 0; j < SEGS; j++) {
      const a = 1 + i * SEGS + j, b = 1 + i * SEGS + ((j + 1) % SEGS)
      const c = a + SEGS, d = b + SEGS
      idx.push(a, b, c, b, d, c)
    }
  g.setIndex(idx)
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), R1 * 1.1)
  return g
}

/** 지형을 여러 프레임에 나눠 계산 (걸을 때 끊김 없이) — 끝나면 true */
function* fillTerrain(g: THREE.BufferGeometry, t: Terrain, cx: number, cz: number, dark: THREE.Color, light: THREE.Color) {
  const pos = g.getAttribute('position') as THREE.BufferAttribute
  const col = g.getAttribute('color') as THREE.BufferAttribute
  const uv = g.getAttribute('uv') as THREE.BufferAttribute
  const P = pos.array as Float32Array, Cc = col.array as Float32Array, U = uv.array as Float32Array
  const put = (k: number, x: number, z: number, mc: number) => {
    const wx = cx + x, wz = cz + z
    P[k * 3] = x
    P[k * 3 + 1] = t.height(wx, wz, mc, cx, cz)
    P[k * 3 + 2] = z
    // 알베도: 넓은 얼룩(분출물·고지/바다 경계 느낌) + 잔 얼룩
    const a = 0.5 + 0.6 * (vnoise(wx / 230, wz / 230, 11) - 0.5) + 0.35 * (vnoise(wx / 31, wz / 31, 12) - 0.5) + 0.15 * (vnoise(wx / 4, wz / 4, 13) - 0.5)
    const s = Math.min(1, Math.max(0, a))
    Cc[k * 3] = dark.r + (light.r - dark.r) * s
    Cc[k * 3 + 1] = dark.g + (light.g - dark.g) * s
    Cc[k * 3 + 2] = dark.b + (light.b - dark.b) * s
    U[k * 2] = wx / 3
    U[k * 2 + 1] = wz / 3
  }
  put(0, 0, 0, 0)
  for (let i = 0; i < RINGS; i++) {
    const r = ringR(i)
    const mc = minCellAt(r)
    for (let j = 0; j < SEGS; j++) {
      const a = (j / SEGS) * Math.PI * 2 + (i % 2) * (Math.PI / SEGS)
      put(1 + i * SEGS + j, Math.cos(a) * r, Math.sin(a) * r, mc)
    }
    if (i % 10 === 9) yield false
  }
  g.computeVertexNormals()
  pos.needsUpdate = col.needsUpdate = uv.needsUpdate = true
  ;(g.getAttribute('normal') as THREE.BufferAttribute).needsUpdate = true
  return true
}

function rockGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 2)
  const p = g.getAttribute('position') as THREE.BufferAttribute
  const v = new THREE.Vector3()
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i)
    const k = 0.72 + 0.5 * vnoise(v.x * 1.7 + 3, v.z * 1.7 + v.y * 2.1, 5) + 0.12 * vnoise(v.x * 5, v.y * 5 + v.z, 6)
    v.multiplyScalar(k)
    // 아래는 평평하게 (땅에 박힌 돌)
    if (v.y < -0.35) v.y = -0.35 + (v.y + 0.35) * 0.3
    p.setXYZ(i, v.x, v.y, v.z)
  }
  g.computeVertexNormals()
  return g
}

function hashI(x: number, y: number, k: number) {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(k, 0x9e3779b1)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296
}

function placeBoulders(mesh: THREE.InstancedMesh, t: Terrain, cx: number, cz: number) {
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler()
  let n = 0
  const c0x = Math.floor((cx - BOULDER_R) / BOULDER_CELL), c1x = Math.floor((cx + BOULDER_R) / BOULDER_CELL)
  const c0z = Math.floor((cz - BOULDER_R) / BOULDER_CELL), c1z = Math.floor((cz + BOULDER_R) / BOULDER_CELL)
  for (let gz = c0z; gz <= c1z && n < BOULDER_MAX; gz++)
    for (let gx = c0x; gx <= c1x && n < BOULDER_MAX; gx++) {
      // 군집: 큰 얼룩 안에서 더 많이 (분출물 덩어리)
      const cluster = vnoise(gx / 9, gz / 9, 21)
      if (hashI(gx, gz, 1) > 0.08 + 0.5 * cluster ** 3) continue
      const x = (gx + hashI(gx, gz, 2)) * BOULDER_CELL, z = (gz + hashI(gx, gz, 3)) * BOULDER_CELL
      if (Math.hypot(x - cx, z - cz) > BOULDER_R) continue
      if (Math.hypot(x, z) < 7) continue // 착지 자리·앉은 토끼 주변은 비움
      const size = 0.08 + 1.5 * hashI(gx, gz, 4) ** 4 + 0.12 * hashI(gx, gz, 8)
      const y = t.height(x, z, 0, cx, cz)
      p.set(x - cx, y - size * 0.18, z - cz)
      e.set((hashI(gx, gz, 5) - 0.5) * 0.5, hashI(gx, gz, 6) * 6.28, (hashI(gx, gz, 7) - 0.5) * 0.5)
      q.setFromEuler(e)
      s.set(size * (0.8 + 0.5 * hashI(gx, gz, 9)), size * (0.45 + 0.35 * hashI(gx, gz, 10)), size * (0.8 + 0.5 * hashI(gx, gz, 11)))
      mesh.setMatrixAt(n++, m.compose(p, q, s))
    }
  mesh.count = n
  mesh.instanceMatrix.needsUpdate = true
  mesh.computeBoundingSphere()
}

/* ───────── 하늘 ───────── */
function Earth({ skyRef, timeRef }: { skyRef: RefObject<MoonSky | null>; timeRef: RefObject<number> }) {
  const [mask, setMask] = useState<THREE.Texture | null>(null)
  useEffect(() => {
    let live = true
    loadLandMask().then((m) => live && setMask(m))
    return () => {
      live = false
    }
  }, [])
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: earthVert,
        fragmentShader: earthFrag,
        uniforms: {
          uMask: { value: null },
          uHasMask: { value: 0 },
          uBody: { value: new THREE.Matrix3() },
          uSun: { value: new THREE.Vector3(0, 1, 0) },
          uOcean: { value: C(TOKENS.earthOcean) },
          uLand: { value: C(TOKENS.earthLand) },
          uCloud: { value: C(TOKENS.earthCloud) },
          uCool: { value: C(TOKENS.cool) },
          uCity: { value: C(TOKENS.cityLight) },
          uTime: { value: 0 },
          uDay: { value: null },
          uNight: { value: null },
          uClouds: { value: null },
          uHasDay: { value: 0 },
          uHasNight: { value: 0 },
          uHasClouds: { value: 0 },
        },
      }),
    [],
  )
  // 지구본과 같은 실사 지도 (Blue Marble 낮·Black Marble 밤·구름) — 못 받으면 절차적
  const { gl } = useThree()
  useEffect(() => {
    const u = mat.uniforms
    return loadEarthMaps(
      gl.capabilities.getMaxAnisotropy(),
      (m) => {
        u.uDay.value = m.day
        u.uNight.value = m.night
        u.uClouds.value = m.clouds
        u.uHasDay.value = m.day ? 1 : 0
        u.uHasNight.value = m.night ? 1 : 0
        u.uHasClouds.value = m.clouds ? 1 : 0
      },
      () => {},
      { lite: true },
    )
  }, [gl, mat])
  const halo = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: earthVert,
        fragmentShader: earthHaloFrag,
        uniforms: { uSun: mat.uniforms.uSun, uCool: mat.uniforms.uCool },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.BackSide,
      }),
    [mat],
  )
  useEffect(() => {
    mat.uniforms.uMask.value = mask
    mat.uniforms.uHasMask.value = mask ? 1 : 0
  }, [mask, mat])
  useEffect(
    () => () => {
      mat.dispose()
      halo.dispose()
    },
    [mat, halo],
  )
  const g = useRef<THREE.Group>(null)
  const { camera } = useThree()
  useFrame(() => {
    const s = skyRef.current
    if (!s || !g.current) return
    const r = SKY_D * (6371 / s.earthKm)
    g.current.position.set(s.earth[0], s.earth[1], s.earth[2]).multiplyScalar(SKY_D).add(camera.position)
    g.current.scale.setScalar(r)
    const b = s.earthBody
    ;(mat.uniforms.uBody.value as THREE.Matrix3).set(b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8])
    ;(mat.uniforms.uSun.value as THREE.Vector3).set(s.sun[0], s.sun[1], s.sun[2])
    mat.uniforms.uTime.value = timeRef.current / 3.6e6
  })
  return (
    <group ref={g}>
      <mesh material={mat} renderOrder={-5}>
        <sphereGeometry args={[1, 128, 96]} />
      </mesh>
      <mesh material={halo} scale={1.06} renderOrder={-4}>
        <sphereGeometry args={[1, 48, 32]} />
      </mesh>
    </group>
  )
}

function Sun({ skyRef }: { skyRef: RefObject<MoonSky | null> }) {
  const size = SKY_D * Math.tan(SUN_DIAM / 2) * 14
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: sunVert,
        fragmentShader: sunFrag,
        uniforms: { uColor: { value: C(TOKENS.sunDisc) }, uDisc: { value: 1 / 14 }, uVis: { value: 1 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [],
  )
  useEffect(() => () => mat.dispose(), [mat])
  const ref = useRef<THREE.Mesh>(null)
  const { camera } = useThree()
  useFrame(() => {
    const s = skyRef.current
    if (!s || !ref.current) return
    ref.current.position.set(s.lit[0], s.lit[1], s.lit[2]).multiplyScalar(SKY_D).add(camera.position)
    // 지평선에 걸치면 원반이 가려짐 (해 지름 0.53°)
    mat.uniforms.uVis.value = THREE.MathUtils.smoothstep(s.litAlt, -0.6, 0.4)
  })
  return (
    <mesh ref={ref} material={mat} renderOrder={-6} frustumCulled={false}>
      <planeGeometry args={[size * 2, size * 2]} />
    </mesh>
  )
}

/* ───────── 세계 ───────── */
function World({ siteKey, onInfo, controls, onInteract, earthMarks }: Props) {
  const site = LUNAR_SITES.find((s) => s.key === siteKey) ?? LUNAR_SITES[0]
  const { camera, gl, scene } = useThree()
  const cam = camera as THREE.PerspectiveCamera
  const [ldem, setLdem] = useState<Ldem | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    loadLdem().then((d) => live && setLdem(d))
    return () => {
      live = false
    }
  }, [])
  const terrain = useMemo(() => (ldem === undefined ? null : makeTerrain(ldem, site.lat, site.lon)), [ldem, site.lat, site.lon])

  const timeRef = useRef(useApp.getState().now)
  const skyRef = useRef<MoonSky | null>(null)
  const skyAt = useRef(-1)
  const computeSky = () => {
    const now = useApp.getState().now
    timeRef.current = now
    if (Math.abs(now - skyAt.current) > 20000 || !skyRef.current) {
      const raw = lunarSky(new Date(now), site.lat, site.lon)
      const lit = viewSun(raw.sun, MIN_SUN_ALT)
      skyRef.current = { ...raw, lit, litAlt: Math.asin(lit[1]) / DEG }
      skyAt.current = now
    }
    return skyRef.current
  }
  useMemo(() => {
    skyAt.current = -1
  }, [site.key]) // eslint-disable-line react-hooks/exhaustive-deps

  /* 재질·지오메트리 */
  const bump = useMemo(bumpTexture, [])
  const terrainMat = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, bumpMap: bump, bumpScale: 2.2 })
    m.onBeforeCompile = fadeBump
    return m
  }, [bump])
  const rockMat = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ color: C(TOKENS.regolithDark), roughness: 0.95, metalness: 0, bumpMap: bump, bumpScale: 3 })
    m.onBeforeCompile = fadeBump
    return m
  }, [bump])
  const rockGeo = useMemo(rockGeometry, [])
  const geos = useMemo(() => [makeTerrainGeometry(), makeTerrainGeometry()], [])
  useEffect(
    () => () => {
      terrainMat.dispose()
      rockMat.dispose()
      rockGeo.dispose()
      bump.dispose()
      geos.forEach((g) => g.dispose())
    },
    [terrainMat, rockMat, rockGeo, bump, geos],
  )
  const dark = useMemo(() => C(TOKENS.regolithDark), [])
  const light = useMemo(() => C(TOKENS.regolith), [])

  const terrainRef = useRef<THREE.Mesh>(null)
  const rocksRef = useRef<THREE.InstancedMesh>(null)
  const sunL = useRef<THREE.DirectionalLight>(null)
  const earthL = useRef<THREE.DirectionalLight>(null)
  const bounce = useRef<THREE.HemisphereLight>(null)

  /* 플레이어 */
  /** 시선 관성 (드래그 속도) */
  const lookV = useRef({ vy: 0, vp: 0, t: 0, drag: false })
  const P = useRef({ x: 0, z: 0, y: 0, vx: 0, vz: 0, vy: 0, yaw: 0, pitch: 0.12, ground: true, fov: FOV, walked: 0, bob: 0, anim: null as null | { yaw: number; pitch: number; fov: number } })
  const center = useRef({ x: 0, z: 0, ready: false, active: 0, job: null as Generator<boolean, boolean> | null, jx: 0, jz: 0 })

  // 지형/장소가 바뀌면 처음부터
  useEffect(() => {
    if (!terrain) return
    const p = P.current
    p.x = p.z = p.vx = p.vz = p.vy = 0
    p.walked = 0
    p.y = terrain.height(0, 0, 0, 0, 0)
    const s = computeSky()
    // 지구 쪽 방위를 보며 시작 (지구가 너무 높으면 지평선은 보이게)
    const toward = s.earthAlt > -3 ? s.earthAz : (Math.atan2(s.sun[0], -s.sun[2]) / DEG + 360) % 360
    p.yaw = toward * DEG
    p.pitch = -0.06
    p.fov = FOV
    const c = center.current
    c.x = c.z = 0
    c.ready = false
    // 첫 지형은 한 번에
    const g = geos[0]
    const job = fillTerrain(g, terrain, 0, 0, dark, light)
    while (!job.next().done);
    c.active = 0
    c.job = null
    c.ready = true
    if (terrainRef.current) {
      terrainRef.current.geometry = g
      terrainRef.current.position.set(0, 0, 0)
    }
    if (rocksRef.current) {
      placeBoulders(rocksRef.current, terrain, 0, 0)
      rocksRef.current.position.set(0, 0, 0)
    }
  }, [terrain]) // eslint-disable-line react-hooks/exhaustive-deps

  /* 입력 */
  const keys = useRef(new Set<string>())
  useEffect(() => {
    controls.current = {
      lookAtEarth: () => {
        const s = skyRef.current
        if (!s) return
        const p = P.current
        let yaw = s.earthAz * DEG
        while (yaw - p.yaw > Math.PI) yaw -= Math.PI * 2
        while (yaw - p.yaw < -Math.PI) yaw += Math.PI * 2
        p.anim = { yaw, pitch: THREE.MathUtils.clamp(s.earthAlt * DEG, -0.3, 1.45), fov: 7 }
      },
    }
    return () => {
      controls.current = null
    }
  }, [controls])
  useEffect(() => {
    const el = gl.domElement
    const p = P.current
    const look = lookV.current
    const locked = () => document.pointerLockElement === el
    const unlock = () => {
      if (locked()) document.exitPointerLock()
    }
    const lockChange = () => {
      el.style.cursor = locked() ? 'none' : 'grab'
      document.body.classList.toggle('fps-lock', locked())
    }
    const radPerPx = () => (cam.fov * DEG) / Math.max(el.clientHeight, 1)
    const onMove = (e: MouseEvent) => {
      if (!locked()) return
      const k = 0.0024 * (cam.fov / FOV)
      p.anim = null
      p.yaw += e.movementX * k
      p.pitch = THREE.MathUtils.clamp(p.pitch - e.movementY * k, -1.45, 1.52)
    }
    const pts = new Map<number, { x: number; y: number; t: number; moved: boolean }>()
    let holdWalk = 0
    const down = (e: PointerEvent) => {
      onInteract()
      // 포인터 잠금 없이 드래그로만 둘러보기
      unlock()
      look.vy = look.vp = 0 // 잡으면 관성 멈춤
      look.t = performance.now()
      try {
        el.setPointerCapture(e.pointerId)
      } catch {
        /* 무시 */
      }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now(), moved: false })
      // 터치: 가만히 누르고 있으면 앞으로 걷기
      if (e.pointerType !== 'mouse') {
        window.clearTimeout(holdWalk)
        holdWalk = window.setTimeout(() => {
          const q = pts.get(e.pointerId)
          if (q && !q.moved && pts.size === 1) keys.current.add('touchwalk')
        }, 350)
      }
    }
    const move = (e: PointerEvent) => {
      const q = pts.get(e.pointerId)
      if (!q || locked()) return
      const dx = e.clientX - q.x, dy = e.clientY - q.y
      if (Math.abs(dx) + Math.abs(dy) > 3) q.moved = true
      q.x = e.clientX
      q.y = e.clientY
      const k = radPerPx()
      p.anim = null
      p.yaw -= dx * k
      p.pitch = THREE.MathUtils.clamp(p.pitch + dy * k, -1.45, 1.52)
      // 관성: 끄는 속도를 기억했다가 놓으면 조금 더 흘러가게 (지표면과 같은 느낌)
      const now = performance.now()
      const dts = Math.max((now - look.t) / 1000, 1 / 120)
      look.t = now
      look.vy = THREE.MathUtils.lerp(look.vy, (-dx * k) / dts, 0.5)
      look.vp = THREE.MathUtils.lerp(look.vp, (dy * k) / dts, 0.5)
      look.drag = true
    }
    const up = (e: PointerEvent) => {
      look.drag = false
      // 잠깐 멈췄다 놓으면 관성 없음
      if (performance.now() - look.t > 90) look.vy = look.vp = 0
      pts.delete(e.pointerId)
      if (!pts.size) keys.current.delete('touchwalk')
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      onInteract()
      p.anim = null
      p.fov = THREE.MathUtils.clamp(p.fov * Math.exp(e.deltaY * 0.0015), FOV_MIN, FOV)
    }
    const kd = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (e.key === 'Escape' || e.key === 'Tab') unlock()
      const k = e.code
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'Space'].includes(k)) {
        if (k.startsWith('Arrow') || k === 'Space') e.preventDefault()
        keys.current.add(k)
        onInteract()
      }
    }
    const ku = (e: KeyboardEvent) => keys.current.delete(e.code)
    const blur = () => {
      keys.current.clear()
      unlock()
    }
    el.style.cursor = 'grab'
    el.style.touchAction = 'none'
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('wheel', wheel, { passive: false })
    document.addEventListener('mousemove', onMove)
    document.addEventListener('pointerlockchange', lockChange)
    window.addEventListener('keydown', kd)
    window.addEventListener('keyup', ku)
    window.addEventListener('blur', blur)
    return () => {
      window.clearTimeout(holdWalk)
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      el.removeEventListener('wheel', wheel)
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('pointerlockchange', lockChange)
      window.removeEventListener('keydown', kd)
      window.removeEventListener('keyup', ku)
      window.removeEventListener('blur', blur)
      unlock()
      document.body.classList.remove('fps-lock')
    }
  }, [gl, cam, onInteract])

  /* 매 프레임 */
  const starU = useMemo<StarUniforms>(() => ({ uOpacity: { value: 1 }, uLimit: { value: 6.5 }, uZoom: { value: 1 }, uTime: { value: 0 } }), [])
  const eqjRef = useRef<LunarSky['eqj']>([1, 0, 0, 0, 1, 0, 0, 0, 1])
  const lastInfo = useRef(0)
  const v3 = useMemo(() => new THREE.Vector3(), [])
  const shadowTmp = useMemo(
    () => ({ dir: new THREE.Vector3(), c: new THREE.Vector3(), m: new THREE.Matrix4(), inv: new THREE.Matrix4(), zero: new THREE.Vector3(), yAxis: new THREE.Vector3(0, 1, 0), zAxis: new THREE.Vector3(0, 0, 1) }),
    [],
  )
  // 카메라를 먼저 옮기고(priority −1) 해·지구·토끼·HUD가 그 뒤에 따라가게
  useFrame((st, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const s = computeSky()
    eqjRef.current = s.eqj
    const p = P.current
    const c = center.current
    const k = keys.current

    if (terrain && c.ready) {
      /* 걷기 */
      const fx = Math.sin(p.yaw), fz = -Math.cos(p.yaw)
      let mf = 0, ms = 0
      if (k.has('KeyW') || k.has('ArrowUp') || k.has('touchwalk')) mf += 1
      if (k.has('KeyS') || k.has('ArrowDown')) mf -= 1
      if (k.has('KeyD')) ms += 1
      if (k.has('KeyA')) ms -= 1
      if (k.has('ArrowLeft')) p.yaw -= 1.6 * dt
      if (k.has('ArrowRight')) p.yaw += 1.6 * dt
      if (mf || ms) p.anim = null
      const run = k.has('ShiftLeft') || k.has('ShiftRight')
      const sp = run ? RUN : WALK
      const len = Math.hypot(mf, ms) || 1
      const tx = ((fx * mf - fz * ms) / len) * sp * (mf || ms ? 1 : 0)
      const tz = ((fz * mf + fx * ms) / len) * sp * (mf || ms ? 1 : 0)
      // 땅에선 발로 속도를 바꾸지만, 공중에선 관성 그대로 (저중력)
      const grip = p.ground ? 1 - Math.exp(-dt * 7) : 1 - Math.exp(-dt * 0.4)
      p.vx += (tx - p.vx) * grip
      p.vz += (tz - p.vz) * grip
      const nx = p.x + p.vx * dt, nz = p.z + p.vz * dt
      // 큰 바위·급경사는 못 넘음: 한 걸음에 0.6 m 넘게 올라가면 막힘
      const hNow = terrain.height(p.x, p.z, 0, c.x, c.z)
      const hNext = terrain.height(nx, nz, 0, c.x, c.z)
      if (!(p.ground && hNext - hNow > 0.6 * Math.max(0.2, Math.hypot(nx - p.x, nz - p.z) * 4))) {
        p.walked += Math.hypot(nx - p.x, nz - p.z)
        p.x = nx
        p.z = nz
      } else {
        p.vx *= 0.2
        p.vz *= 0.2
      }
      const gH = terrain.height(p.x, p.z, 0, c.x, c.z)
      if (p.ground && k.has('Space')) {
        p.vy = JUMP_V
        p.ground = false
        k.delete('Space')
      } else if (p.ground && run && Math.hypot(p.vx, p.vz) > 3) {
        // 달 위의 달리기: 깡충깡충
        p.vy = LOPE_V
        p.ground = false
      }
      p.vy -= GRAVITY * dt
      p.y += p.vy * dt
      if (p.y <= gH) {
        p.y = gH
        p.vy = 0
        p.ground = true
      } else if (p.ground && p.y - gH < 0.25) {
        p.y = gH // 내리막에 붙어서
        p.vy = 0
      } else p.ground = false
      const speed = Math.hypot(p.vx, p.vz)
      if (p.ground) p.bob += dt * speed * 2.1
      const bob = p.ground ? Math.sin(p.bob) * 0.025 * Math.min(1, speed / WALK) : 0

      /* 지형 다시 중심 잡기 — 여러 프레임에 걸쳐 */
      if (!c.job && Math.hypot(p.x - c.x, p.z - c.z) > RECENTER) {
        c.jx = Math.round(p.x)
        c.jz = Math.round(p.z)
        c.job = fillTerrain(geos[1 - c.active], terrain, c.jx, c.jz, dark, light)
      }
      if (c.job && c.job.next().done) {
        c.job = null
        c.active = 1 - c.active
        // 곡률 기준이 바뀌니 발 높이도 새 기준으로
        const oldH = terrain.height(p.x, p.z, 0, c.x, c.z)
        c.x = c.jx
        c.z = c.jz
        p.y += terrain.height(p.x, p.z, 0, c.x, c.z) - oldH
        if (terrainRef.current) {
          terrainRef.current.geometry = geos[c.active]
          terrainRef.current.position.set(c.x, 0, c.z)
        }
        if (rocksRef.current) {
          placeBoulders(rocksRef.current, terrain, c.x, c.z)
          rocksRef.current.position.set(c.x, 0, c.z)
        }
      }
      cam.position.set(p.x, p.y + EYE + bob, p.z)
    }

    /* 시선 — 드래그를 놓은 뒤 관성 (점점 느려짐) */
    const lk = lookV.current
    if (p.anim) lk.vy = lk.vp = 0
    if (!lk.drag && (Math.abs(lk.vy) > 1e-4 || Math.abs(lk.vp) > 1e-4)) {
      p.yaw += lk.vy * dt
      p.pitch = THREE.MathUtils.clamp(p.pitch + lk.vp * dt, -1.45, 1.52)
      const f = Math.exp(-dt * 4.5)
      lk.vy *= f
      lk.vp *= f
    }
    if (p.anim) {
      const a = 1 - Math.exp(-dt * 3)
      p.yaw += (p.anim.yaw - p.yaw) * a
      p.pitch += (p.anim.pitch - p.pitch) * a
      p.fov += (p.anim.fov - p.fov) * a
      if (Math.abs(p.anim.yaw - p.yaw) + Math.abs(p.anim.pitch - p.pitch) + Math.abs(p.anim.fov - p.fov) * 0.01 < 0.002) p.anim = null
    }
    cam.rotation.set(p.pitch, -p.yaw, 0, 'YXZ')
    if (Math.abs(cam.fov - p.fov) > 1e-3) {
      cam.fov += (p.fov - cam.fov) * (1 - Math.exp(-dt * 10))
      cam.updateProjectionMatrix()
    }

    /* 빛 — 해(진공: 아주 날카로운 그림자), 지면 반사광, 지구조 */
    const sunUp = THREE.MathUtils.smoothstep(s.litAlt, -0.5, 0.6)
    if (sunL.current) {
      const l = sunL.current
      l.intensity = 3.4 * sunUp
      // 그림자 범위를 시선 앞쪽으로 당기고, 빛 공간에서 텍셀 단위로 맞춰 움직일 때 가장자리가 떨리지 않게
      const sd = shadowTmp.dir.set(s.lit[0], s.lit[1], s.lit[2])
      const ahead = shadowTmp.c.set(Math.sin(P.current.yaw), 0, -Math.cos(P.current.yaw)).multiplyScalar(SHADOW_R * 0.45).add(cam.position)
      shadowTmp.m.lookAt(sd, shadowTmp.zero, Math.abs(sd.y) > 0.99 ? shadowTmp.zAxis : shadowTmp.yAxis)
      shadowTmp.inv.copy(shadowTmp.m).transpose()
      ahead.applyMatrix4(shadowTmp.inv)
      const texel = (SHADOW_R * 2) / SHADOW_MAP
      ahead.x = Math.round(ahead.x / texel) * texel
      ahead.y = Math.round(ahead.y / texel) * texel
      ahead.applyMatrix4(shadowTmp.m)
      l.position.copy(sd).multiplyScalar(600).add(ahead)
      l.target.position.copy(ahead)
      l.target.updateMatrixWorld()
      l.castShadow = sunUp > 0
    }
    if (bounce.current) bounce.current.intensity = 0.32 * sunUp * Math.max(0.15, Math.sin(Math.max(0, s.litAlt) * DEG))
    if (earthL.current) {
      earthL.current.intensity = 2.4 * s.earthIllum ** 1.5 * THREE.MathUtils.smoothstep(s.earthAlt, -1, 2)
      earthL.current.position.set(s.earth[0], s.earth[1], s.earth[2]).multiplyScalar(600).add(cam.position)
      earthL.current.target.position.copy(cam.position)
      earthL.current.target.updateMatrixWorld()
    }
    // 낮에도 별은 보이지만(대기 없음) 밝은 땅에 눈이 적응 → 흐리게
    starU.uOpacity.value = 1 - 0.55 * sunUp
    starU.uLimit.value = 6.4 - 1.6 * sunUp
    starU.uZoom.value = FOV / cam.fov
    starU.uTime.value = st.clock.elapsedTime

    /* 지구 표식 — 매 프레임 (부드럽게) */
    if (earthMarks) {
      const b = earthMarks.beacon.current
      const tg = earthMarks.tag.current
      v3.set(s.earth[0], s.earth[1], s.earth[2]).multiplyScalar(SKY_D).add(cam.position).project(cam)
      const behind = v3.z > 1
      // 데스크톱: 오른쪽 패널 밑은 빼고, 보이는 영역(W0) 기준 좌표로
      const W = gl.domElement.clientWidth, H = gl.domElement.clientHeight
      const W0 = W - panelInset()
      const px = (v3.x * 0.5 + 0.5) * W, py = (0.5 - v3.y * 0.5) * H
      const on = !behind && px > W0 * 0.04 && px < W0 * 0.96 && Math.abs(v3.y) < 0.88
      if (on) {
        const rpx = ((6371 / s.earthKm) / Math.tan((cam.fov * DEG) / 2)) * (H / 2)
        if (tg) {
          tg.style.transform = `translate3d(${px.toFixed(1)}px, ${(py + rpx).toFixed(1)}px, 0) translate(-50%, 12px)`
          tg.style.opacity = '0.85'
        }
        if (b) {
          b.style.opacity = '0'
          b.style.pointerEvents = 'none'
        }
      } else {
        // 보이는 영역 가운데 기준 방향 (정규화: 가로 W0/2, 세로 H/2)
        const nx = (px - W0 / 2) / (W0 / 2), ny = (H / 2 - py) / (H / 2)
        const sx = behind ? -nx : nx, sy = behind ? -ny : ny
        const a = Math.atan2(sy, sx)
        const c = Math.cos(a), sn = Math.sin(a)
        // 표식(아이콘 56px + 화살표·라벨)이 잘리지 않게 가장자리에서 넉넉히 안쪽
        const k = 1 / Math.max(Math.abs(c) / 0.74, Math.abs(sn) / 0.56)
        if (b) {
          b.style.transform = `translate3d(${((0.5 + c * k * 0.5) * W0).toFixed(1)}px, ${((0.5 - sn * k * 0.5) * H).toFixed(1)}px, 0)`
          b.style.setProperty('--a', `${(-a).toFixed(3)}rad`)
          b.style.opacity = '1'
          b.style.pointerEvents = 'auto'
        }
        if (tg) tg.style.opacity = '0'
      }
    }

    /* HUD 정보 (4Hz) */
    const now = performance.now()
    if (now - lastInfo.current > 250) {
      lastInfo.current = now
      v3.set(s.earth[0], s.earth[1], s.earth[2]).multiplyScalar(SKY_D).add(cam.position).project(cam)
      const behind = v3.z > 1
      const on = !behind && Math.abs(v3.x) < 0.92 && Math.abs(v3.y) < 0.88
      let sx = v3.x, sy = v3.y
      if (behind) {
        sx = -sx
        sy = -sy
      }
      onInfo({
        sky: s,
        heading: ((p.yaw / DEG) % 360 + 360) % 360,
        pitch: p.pitch / DEG,
        walked: p.walked,
        earthScreen: { x: sx, y: sy, on, angle: Math.atan2(sy, sx), rpx: ((6371 / s.earthKm) / Math.tan((cam.fov * DEG) / 2)) * (gl.domElement.clientHeight / 2) },
      })
    }
  }, -1)

  // 배경은 검정 — 진공
  useEffect(() => {
    scene.background = C(TOKENS.ink0)
  }, [scene])

  return (
    <>
      <directionalLight
        ref={sunL}
        color={TOKENS.sunDisc}
        castShadow
        shadow-mapSize={[SHADOW_MAP, SHADOW_MAP]}
        shadow-camera-left={-SHADOW_R}
        shadow-camera-right={SHADOW_R}
        shadow-camera-top={SHADOW_R}
        shadow-camera-bottom={-SHADOW_R}
        shadow-camera-near={1}
        shadow-camera-far={1400}
        shadow-bias={-0.0003}
        shadow-normalBias={0.09}
        shadow-radius={1.6}
      />
      <hemisphereLight ref={bounce} args={[TOKENS.ink0, TOKENS.regolith, 0.2]} />
      <directionalLight ref={earthL} color={TOKENS.earthshine} />
      <StarsFollow eqjRef={eqjRef} uniforms={starU} />
      <Sun skyRef={skyRef} />
      <Earth skyRef={skyRef} timeRef={timeRef} />
      <mesh ref={terrainRef} geometry={geos[0]} material={terrainMat} castShadow receiveShadow frustumCulled={false} />
      {terrain && <Rabbits terrain={terrain} center={center} player={P} />}
      <instancedMesh ref={rocksRef} args={[rockGeo, rockMat, BOULDER_MAX]} castShadow receiveShadow frustumCulled={false} />
    </>
  )
}

/** BscStars는 eqj 행렬을 렌더 때 읽음 → 매 프레임 바뀌는 ref 값을 넘기려고 감싼다 */
function StarsFollow({ eqjRef, uniforms }: { eqjRef: RefObject<LunarSky['eqj']>; uniforms: StarUniforms }) {
  const [eqj, setEqj] = useState(eqjRef.current)
  const last = useRef(eqjRef.current)
  useFrame(() => {
    if (eqjRef.current !== last.current) {
      last.current = eqjRef.current
      setEqj(eqjRef.current)
    }
  })
  return <BscStars eqj={eqj} uniforms={uniforms} />
}
