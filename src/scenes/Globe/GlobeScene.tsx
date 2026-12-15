/**
 * GLOBE — 우주에서 본 지구 (PLAN §2.3, DESIGN §6).
 * - 지구본은 고정, 태양·달 벡터를 지구 고정 좌표로 넣어 낮/밤 경계·달 위치가 실제와 일치
 * - 실사 지구: 육지 마스크 기반 생물군계·대륙붕·바다 반사, 흐르는 구름(위도별 바람·소용돌이), 밤 쪽 도시 불빛, 대기 산란 · 블룸
 * - 달: 실제 방향, 거리는 축소(궤도 반지름 ORBIT_R), 위상은 태양 방향 조명으로 자연히 맞음
 * - 위치 핀, 달·태양 직하점 마커
 * - 조작: 드래그 회전(관성), 휠/핀치 줌, 클릭 = 위치 선택
 */
import { PanelViewOffset, panelInset } from '../common/panelInset'
import { radialTexture } from '../common/radialTexture'
import { SHOWERS, showerZhr, solarLongitude } from '../../astro/meteors'
import { OrbitControls } from '@react-three/drei'
import { Bloom, EffectComposer } from '@react-three/postprocessing'
import { Canvas, type ThreeEvent, useFrame, useThree } from '@react-three/fiber'
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { EARTH_RADIUS_KM, getGlobeSky, latLonToThree, moonAxesEcef, moonOrbitEqd, gastRad, globeToThree, threeToGlobe, threeToLatLon } from '../../astro/globe'
import type { Vec3 } from '../../astro/moon'
import {
  atmosphereFrag,
  atmosphereVert,
  cloudFrag,
  orbitFrag,
  orbitVert,
  cloudVert,
  earthFrag,
  earthVert,
  glowFrag,
  glowVert,
  meteorFrag,
  meteorVert,
  milkyWayFrag,
  milkyWayVert,
  moonFrag,
  moonVert,
  starsFrag,
  starsVert,
} from '../../shaders/globe'
import { TOKENS } from '../../styles/tokens'
import { useAdaptiveDpr } from '../common/perf'
import { loadLandMask } from './landMask'
import { EARTH_MAP_WAIT_MS, type EarthMaps, loadEarthMaps } from './earthMaps'
import { labelTier } from './lod'
import { handoff } from '../../store/handoff'
import { useApp } from '../../store/app'
import { PLACES } from '../../data/places'
import { loadStars, tempToRgb } from '../../data/stars'
import { raDecToVec } from '../../astro/sky'

/** 축소 표시한 달 궤도 반지름 (지구 반지름 = 1). 실제는 ≈ 60 */
export const ORBIT_R = 2.05
const MEAN_MOON_R = 384_400 / EARTH_RADIUS_KM
/** 달이 주인공 — 실제 비율(0.27)보다 작지만 지도·지형이 읽히는 크기 */
const MOON_R = 0.15
const SHELL = 1.06
const CAM_DIST = 9.4
/** 화면 높이 대비 궤도 아래 끝까지의 거리 계수 (CAM_DIST에서 0.354H) */
const FIT_K = 3.35
/** 가장 먼 거리 — 여기서 더 축소하면 태양계 */
const MAX_DIST = 16
const OUT_WHEEL = 520
/** 첫 구도에서 달 궤도면을 내려다보는 최소 각 — 궤도 반지름 2.05·sin(이 각) > 지구+달 반지름이면 달이 지구 뒤로 안 숨음 */
const ORBIT_VIEW = (40 * Math.PI) / 180
const C = (hex: string) => new THREE.Color(hex)

export interface GlobeSceneProps {
  /** 표시 시각 (epoch ms) */
  time: number
  /** 우주 시점: 별에 고정(관성) — 지구가 자전, 달은 궤도선을 따라. 아니면 내 위치 상공 정지위성 시점(지구 고정) */
  space?: boolean
  /** 바뀌면 선택한 위치가 보이는 처음 구도로 돌아옴 ('지금' 버튼) */
  homeId?: number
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
  onFlightDone?: (kind: GlobeFlight['kind']) => void
  /** 달을 눌렀을 때 */
  onMoon?: () => void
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
  /** in: 지도로 내려감 · out: 지도에서 올라옴 · moon: 달로 날아감 · moonOut: 달에서 물러나 지구로 */
  kind: 'in' | 'out' | 'moon' | 'moonOut'
  /** 여정 중 — 물러나는 비행을 짧게 */
  fast?: boolean
  /** moon: 지구 표면 근처(지도에서 막 올라온 자리)에서 바로 달로 — 멈춤 없이 이어지게 */
  fromSurface?: boolean
  /** moonOut: 달에서 곧장 핀 위 대기권까지 가속하며 (이어서 지도·하강) */
  toPin?: boolean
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
  return { sky, orbit, spin, live, skyTime: key }
}

/** 시뮬레이션 시각 → 구름 흐름 시간(일). 부동소수 정밀도를 위해 10년 주기로 접음 */
const cloudDays = (time: number) => (time / 86_400_000) % 3650

/* ───────── 지구 (실사 표면 · 도시 불빛 · 클릭으로 위치 선택) ───────── */
/** 낮 지도 밝기 배율 — Blue Marble(sRGB→선형)을 기존 절차적 표면과 비슷한 노출로 */
const DAY_GAIN = 1.25
const NO_MAPS: EarthMaps = { day: null, night: null, clouds: null }

function Earth({ sun, time, mask, maps, onPick, rot = 0 }: { sun: THREE.Vector3; time: number; mask: THREE.Texture | null; maps: EarthMaps; onPick: (lat: number, lon: number) => void; rot?: number }) {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: earthVert,
        fragmentShader: earthFrag,
        uniforms: {
          uMask: { value: null as THREE.Texture | null },
          uHasMask: { value: 0 },
          uDay: { value: null as THREE.Texture | null },
          uHasDay: { value: 0 },
          uDayGain: { value: DAY_GAIN },
          uNight: { value: null as THREE.Texture | null },
          uHasNight: { value: 0 },
          uCloudMap: { value: null as THREE.Texture | null },
          uHasCloudMap: { value: 0 },
          uSun: { value: new THREE.Vector3() },
          uTime: { value: 0 },
          uDeep: { value: C(TOKENS.earthDeep) },
          uShallow: { value: C(TOKENS.earthShallow) },
          uForest: { value: C(TOKENS.earthForest) },
          uSteppe: { value: C(TOKENS.earthSteppe) },
          uDesert: { value: C(TOKENS.earthDesert) },
          uTundra: { value: C(TOKENS.earthTundra) },
          uIce: { value: C(TOKENS.earthIce) },
          uAtmo: { value: C(TOKENS.earthAtmo) },
          uCity: { value: C(TOKENS.cityLight) },
          uDusk: { value: C(TOKENS.dusk) },
          uHalo: { value: C(TOKENS.halo) },
          uInk0: { value: C(TOKENS.ink0) },
        },
      }),
    [],
  )
  useEffect(() => () => mat.dispose(), [mat])
  mat.uniforms.uSun.value.copy(sun)
  mat.uniforms.uTime.value = cloudDays(time)
  mat.uniforms.uMask.value = mask
  mat.uniforms.uHasMask.value = mask ? 1 : 0
  setMaps(mat, maps)
  const { gl } = useThree()
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4) return // 드래그였으면 무시
    e.stopPropagation()
    // 월드 → 지구 몸체 좌표 (지구 그룹이 자전각만큼 돌아 있음)
    const p = e.point.clone().normalize().applyAxisAngle(Y_AXIS, -rot)
    const ll = threeToLatLon([p.x, p.y, p.z])
    onPick(ll.lat, ll.lon)
  }
  return (
    <mesh material={mat} onClick={onClick} onPointerOver={() => (gl.domElement.style.cursor = 'crosshair')} onPointerOut={() => (gl.domElement.style.cursor = '')}>
      <sphereGeometry args={[1, 160, 120]} />
    </mesh>
  )
}

/** 실제 지도 uniform 갱신 — 없는 레이어는 셰이더가 절차적으로 */
function setMaps(mat: THREE.ShaderMaterial, maps: EarthMaps) {
  const u = mat.uniforms
  if (u.uDay) {
    u.uDay.value = maps.day
    u.uHasDay.value = maps.day ? 1 : 0
  }
  u.uNight.value = maps.night
  u.uHasNight.value = maps.night ? 1 : 0
  u.uCloudMap.value = maps.clouds
  u.uHasCloudMap.value = maps.clouds ? 1 : 0
}

/* ───────── 구름 (실제 구름 지도를 위도별 바람으로 흘림 · 없으면 절차적 소용돌이) ───────── */
function Clouds({ sun, time, maps }: { sun: THREE.Vector3; time: number; maps: EarthMaps }) {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: cloudVert,
        fragmentShader: cloudFrag,
        uniforms: {
          uSun: { value: new THREE.Vector3() },
          uTime: { value: 0 },
          uCloud: { value: C(TOKENS.earthCloud) },
          uDusk: { value: C(TOKENS.dusk) },
          uInk1: { value: C(TOKENS.ink1) },
          uCity: { value: C(TOKENS.cityLight) },
          uNight: { value: null as THREE.Texture | null },
          uHasNight: { value: 0 },
          uCloudMap: { value: null as THREE.Texture | null },
          uHasCloudMap: { value: 0 },
        },
        transparent: true,
        premultipliedAlpha: true,
        depthWrite: false,
      }),
    [],
  )
  useEffect(() => () => mat.dispose(), [mat])
  mat.uniforms.uSun.value.copy(sun)
  mat.uniforms.uTime.value = cloudDays(time)
  setMaps(mat, maps)
  return (
    <mesh material={mat} scale={1.009} raycast={() => null} renderOrder={1}>
      <sphereGeometry args={[1, 160, 120]} />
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

/* ───────── 우주: 실제 별(BSC5) · 은하수 · 성운 · 유성 ───────── */
const SKY_R = 60
const v3e = (v: Vec3) => v3(globeToThree(v))
// 은하 북극 (RA 192.86°, Dec +27.13°) · 은하 중심 (RA 266.40°, Dec −28.94°), J2000
const GAL_POLE = v3e(raDecToVec(192.859, 27.128))
const GAL_CENTER = v3e(raDecToVec(266.405, -28.936))

/** 별·은하수는 관성 좌표(J2000) — 달 궤도와 같은 그룹(rotation-y = 항성시)에 넣어 실제 하늘과 같은 자리 */
function SkyField({ reducedMotion }: { reducedMotion?: boolean }) {
  const { gl } = useThree()
  const [geom, setGeom] = useState<THREE.BufferGeometry | null>(null)
  useEffect(() => {
    let live = true
    loadStars().then((cat) => {
      if (!live) return
      // 실제 별 + 은하면 쪽에 몰린 희미한 먼지별 (맨눈 한계 너머의 깊이감)
      let seed = 11
      const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
      const DUST = 5200
      const n = (cat?.count ?? 0) + DUST
      const pos = new Float32Array(n * 3)
      const size = new Float32Array(n)
      const col = new Float32Array(n * 3)
      const ph = new Float32Array(n)
      let k = 0
      if (cat) {
        for (let i = 0; i < cat.count; i++, k++) {
          const d = v3e([cat.dir[i * 3], cat.dir[i * 3 + 1], cat.dir[i * 3 + 2]]).multiplyScalar(SKY_R)
          pos.set([d.x, d.y, d.z], k * 3)
          const m = cat.mag[i]
          size[k] = THREE.MathUtils.clamp(5.2 * Math.pow(10, -0.4 * (m - 1) * 0.42), 0.7, 7)
          const [r, g, b] = tempToRgb(cat.temp[i])
          const lum = THREE.MathUtils.clamp(Math.pow(10, -0.4 * (m - 2.2)) * 0.95, 0.26, 1.8)
          // 색은 살짝만 (채도 40%)
          const avg = (r + g + b) / 3
          col.set([(avg + (r - avg) * 0.55) * lum, (avg + (g - avg) * 0.55) * lum, (avg + (b - avg) * 0.55) * lum], k * 3)
          ph[k] = rnd()
        }
      }
      const tmp = new THREE.Vector3()
      for (let i = 0; i < DUST; i++, k++) {
        // 은하면 쪽으로 몰리게: 무작위 방향을 은위가 작아지도록 당김
        const u = rnd() * 2 - 1
        const t = rnd() * Math.PI * 2
        const r = Math.sqrt(1 - u * u)
        tmp.set(r * Math.cos(t), u, r * Math.sin(t))
        if (rnd() < 0.55) {
          const b = tmp.dot(GAL_POLE)
          tmp.addScaledVector(GAL_POLE, -b * (0.6 + 0.35 * rnd())).normalize()
        }
        tmp.multiplyScalar(SKY_R)
        pos.set([tmp.x, tmp.y, tmp.z], k * 3)
        size[k] = 0.6 + Math.pow(rnd(), 4) * 1.1
        const l = 0.12 + 0.2 * rnd()
        const c = rnd()
        col.set([l * (0.9 + 0.1 * c), l * 0.95, l * (1.05 - 0.1 * c)], k * 3)
        ph[k] = rnd()
      }
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
      g.setAttribute('aSize', new THREE.BufferAttribute(size, 1))
      g.setAttribute('aColor', new THREE.BufferAttribute(col, 3))
      g.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1))
      setGeom(g)
    })
    return () => {
      live = false
    }
  }, [])
  useEffect(() => () => geom?.dispose(), [geom])
  const starU = useMemo(() => ({ uPixelRatio: { value: gl.getPixelRatio() }, uTime: { value: 0 }, uTwinkle: { value: reducedMotion ? 0 : 1 } }), [gl, reducedMotion])
  const mwU = useMemo(
    () => ({
      uPole: { value: GAL_POLE },
      uCenter: { value: GAL_CENTER },
      uMoon: { value: C(TOKENS.moon) },
      uCool: { value: C(TOKENS.cool) },
      uDusk: { value: C(TOKENS.dusk) },
      uHalo: { value: C(TOKENS.halo) },
      uInk2: { value: C(TOKENS.ink2) },
      uStrength: { value: 1 },
    }),
    [],
  )
  useFrame(({ clock }) => {
    starU.uTime.value = clock.elapsedTime
  })
  return (
    <>
      <mesh raycast={() => null} renderOrder={-20} frustumCulled={false}>
        <sphereGeometry args={[SKY_R * 1.4, 64, 32]} />
        <shaderMaterial vertexShader={milkyWayVert} fragmentShader={milkyWayFrag} uniforms={mwU} side={THREE.BackSide} depthWrite={false} />
      </mesh>
      {geom && (
        <points geometry={geom} raycast={() => null} renderOrder={-19} frustumCulled={false}>
          <shaderMaterial vertexShader={starsVert} fragmentShader={starsFrag} uniforms={starU} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
        </points>
      )}
    </>
  )
}

/**
 * 유성 — 시야 안 하늘을 비스듬히 긋고 사라짐 (모션 줄이기면 없음).
 * 평소엔 드물게(15~40초에 하나), 큰 유성우 기간(실제 달력, ZHR)에는 잦게.
 */
function Meteors({ reducedMotion, zhr = 0 }: { reducedMotion?: boolean; zhr?: number }) {
  const zhrRef = useRef(zhr)
  zhrRef.current = zhr
  const ref = useRef<THREE.Mesh>(null)
  const u = useMemo(() => ({ uColor: { value: C(TOKENS.halo) }, uAlpha: { value: 0 } }), [])
  const st = useRef({ t: -1, next: 8, dur: 0.9, from: new THREE.Vector3(), dir: new THREE.Vector3(), len: 6 })
  const tmp = useMemo(() => ({ a: new THREE.Vector3(), b: new THREE.Vector3(), r: new THREE.Vector3(), up: new THREE.Vector3() }), [])
  useFrame(({ camera, clock }, dt) => {
    const m = ref.current
    if (!m || reducedMotion) return
    const S = st.current
    const now = clock.elapsedTime
    if (S.t < 0) {
      if (now < S.next) {
        m.visible = false
        return
      }
      // 화면 안 무작위 지점, 지구 뒤 먼 하늘(카메라 앞 40)에서 비스듬히
      const fwd = tmp.a.set(0, 0, -1).applyQuaternion(camera.quaternion)
      const right = tmp.r.set(1, 0, 0).applyQuaternion(camera.quaternion)
      const up = tmp.up.set(0, 1, 0).applyQuaternion(camera.quaternion)
      const sx = (Math.random() * 2 - 1) * 14
      const sy = Math.random() * 9 + 2
      S.from.copy(camera.position).addScaledVector(fwd, 40).addScaledVector(right, sx).addScaledVector(up, sy)
      const ang = -0.35 - Math.random() * 0.8
      const side = sx > 0 ? -1 : 1
      S.dir.copy(right).multiplyScalar(Math.cos(ang) * side).addScaledVector(up, Math.sin(ang)).normalize()
      S.len = 4 + Math.random() * 5
      S.dur = 0.7 + Math.random() * 0.6
      S.t = 0
    }
    S.t += dt / S.dur
    if (S.t >= 1) {
      S.t = -1
      // 평균 간격: 평소 ~27초, ZHR 100이면 ~5초
      const k = 1 + Math.min(zhrRef.current, 150) / 25
      S.next = now + (15 + Math.random() * 25) / k
      m.visible = false
      return
    }
    const e = S.t
    // 머리 위치가 앞으로, 꼬리는 길게 늘었다가 줄어듦
    const head = tmp.b.copy(S.from).addScaledVector(S.dir, S.len * 2.2 * e)
    const tail = Math.sin(Math.PI * Math.min(1, e * 1.2)) * S.len
    m.visible = true
    m.position.copy(head).addScaledVector(S.dir, -tail / 2)
    m.quaternion.setFromUnitVectors(tmp.a.set(1, 0, 0), S.dir)
    // 폭 방향을 카메라 쪽으로 (빌보드 띠)
    const toCam = tmp.r.copy(camera.position).sub(m.position).normalize()
    const side = tmp.up.crossVectors(S.dir, toCam).normalize()
    const zAxis = new THREE.Vector3().crossVectors(S.dir, side)
    m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(S.dir, side, zAxis))
    m.scale.set(Math.max(tail, 0.01), 0.06, 1)
    u.uAlpha.value = Math.sin(Math.PI * e) * 0.9
  })
  if (reducedMotion) return null
  return (
    <mesh ref={ref} raycast={() => null} renderOrder={-18} frustumCulled={false} visible={false}>
      <planeGeometry args={[1, 1]} />
      <shaderMaterial vertexShader={meteorVert} fragmentShader={meteorFrag} uniforms={u} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
    </mesh>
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

const ORIGIN = new THREE.Vector3()

/* ───────── 달 + 궤도 ───────── */
const MOON_TEX_SM = 'assets/moon/lroc-1k.webp'
const MOON_TEX_LG = 'assets/moon/lroc-4k.webp'
/** LOLA 경사 지도 — 인코딩 배율은 하늘 화면(ground.tsx SLOPE_K)과 같음 */
const MOON_SLOPE = 'assets/moon/slope-4.webp'
const SLOPE_K = 1.3285
/** 달: 실제 지도 + 지형 + 몸체 축(동주기 자전·칭동)대로 돌림 → 공전하는 동안 늘 같은 면이 지구를 봄 */
/** 둥근 빛 번짐 텍스처 (가운데 1 → 가장자리 0), stops: [반지름 0~1, 밝기] */
/** 태양 — 카메라에서 늘 같은 거리(하늘 구처럼 시차 없음), 실제 해 방향. 지구에 가리면 깊이로 가려짐 */
const SUN_D = 52
const SUN_DISC = 0.008 // 원반 반지름 (방향 단위, ≈0.46° — 실제 해(0.27°)보다 조금 크게, 지구본 연출 배율)
function Sun({ dir }: { dir: THREE.Vector3 }) {
  const res = useMemo(() => {
    const disc = new THREE.SpriteMaterial({
      map: radialTexture([[0, 1], [0.55, 1], [0.78, 0.8], [0.9, 0.3], [1, 0]]),
      color: new THREE.Color(TOKENS.sunDisc).multiplyScalar(3),
      toneMapped: false,
      depthWrite: false,
      transparent: true,
    })
    const glow = new THREE.SpriteMaterial({
      map: radialTexture([[0, 1], [0.06, 0.55], [0.16, 0.18], [0.4, 0.04], [1, 0]]),
      color: new THREE.Color(TOKENS.sunDisc).lerp(new THREE.Color(TOKENS.dusk), 0.2).multiplyScalar(1.4),
      toneMapped: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.AdditiveBlending,
    })
    // 아주 넓고 옅은 산란광 — 해 쪽 하늘이 살짝 밝아짐
    const halo = new THREE.SpriteMaterial({
      map: radialTexture([[0, 0.5], [0.2, 0.12], [0.5, 0.03], [1, 0]]),
      color: new THREE.Color(TOKENS.sunDisc).lerp(new THREE.Color(TOKENS.dusk), 0.45).multiplyScalar(0.5),
      toneMapped: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.AdditiveBlending,
    })
    return { disc, glow, halo }
  }, [])
  useEffect(
    () => () => {
      for (const m of [res.disc, res.glow, res.halo]) {
        m.map?.dispose()
        m.dispose()
      }
    },
    [res],
  )
  const g = useRef<THREE.Group>(null)
  const n = useMemo(() => new THREE.Vector3(), [])
  useFrame(({ camera }) => {
    if (!g.current) return
    n.copy(dir).normalize().multiplyScalar(SUN_D)
    g.current.position.copy(camera.position).add(n)
  })
  const r = SUN_D * SUN_DISC
  return (
    <group ref={g} renderOrder={-1}>
      <sprite material={res.halo} scale={[r * 70, r * 70, 1]} />
      <sprite material={res.glow} scale={[r * 16, r * 16, 1]} />
      <sprite material={res.disc} scale={[r * 2, r * 2, 1]} />
    </group>
  )
}

function Moon({ pos, sun, basis, onClick, onLoaded }: { pos: THREE.Vector3; sun: THREE.Vector3; basis: THREE.Matrix4; onClick?: () => void; onLoaded?: () => void }) {
  const uniforms = useMemo(
    () => ({
      uSun: { value: new THREE.Vector3() },
      uMoon: { value: C(TOKENS.moon) },
      uInk1: { value: C(TOKENS.ink1) },
      uHalo: { value: C(TOKENS.halo) },
      uEarthshineCol: { value: C(TOKENS.earthshine) },
      uEarthshine: { value: 0.3 },
      uMap: { value: null as THREE.Texture | null },
      uHasMap: { value: 0 },
      uMapGain: { value: 1 / 0.447 },
      uSlope: { value: null as THREE.Texture | null },
      uHasSlope: { value: 0 },
      uSlopeScale: { value: (2 / SLOPE_K) * 2.6 },
    }),
    [],
  )
  // 머티리얼을 직접 만들어 넘김 — JSX uniforms 프롭은 복사돼서, 나중에 받은 지도가 셰이더에 안 들어감
  const mat = useMemo(() => new THREE.ShaderMaterial({ vertexShader: moonVert, fragmentShader: moonFrag, uniforms, transparent: true }), [uniforms])
  useEffect(() => () => mat.dispose(), [mat])
  uniforms.uSun.value.copy(sun)
  // 위상각(지구에서 본 해–달) → 초승·그믐일수록 지구조가 셈
  const toEarth = pos.clone().negate().normalize()
  const phaseCos = sun.dot(toEarth)
  uniforms.uEarthshine.value = 0.04 + 0.2 * ((1 - phaseCos) / 2) ** 2
  const { gl } = useThree()
  useEffect(() => {
    let live = true
    const owned: THREE.Texture[] = []
    const loader = new THREE.TextureLoader()
    const aniso = Math.min(8, gl.capabilities.getMaxAnisotropy())
    const use = (url: string, then?: () => void) =>
      loader.load(
        `${import.meta.env.BASE_URL}${url}`,
        (tx) => {
          owned.push(tx)
          if (!live) return
          tx.colorSpace = THREE.SRGBColorSpace
          tx.wrapS = THREE.RepeatWrapping
          tx.anisotropy = aniso
          uniforms.uMap.value = tx
          uniforms.uHasMap.value = 1
          then?.()
        },
        undefined,
        () => then?.(),
      )
    // 작은 지도(56KB) 먼저, 4K(1MB)로 교체 — 실패하면 그 전 단계 그대로. 4K까지 끝나면 알림(인트로가 기다림)
    use(MOON_TEX_SM, () => use(MOON_TEX_LG, () => live && onLoaded?.()))
    loader.load(`${import.meta.env.BASE_URL}${MOON_SLOPE}`, (tx) => {
      owned.push(tx)
      if (!live) return
      tx.colorSpace = THREE.NoColorSpace
      tx.wrapS = THREE.RepeatWrapping
      tx.anisotropy = aniso
      uniforms.uSlope.value = tx
      uniforms.uHasSlope.value = 1
    })
    return () => {
      live = false
      owned.forEach((t) => t.dispose())
    }
  }, [uniforms, gl])
  const q = useMemo(() => new THREE.Quaternion().setFromRotationMatrix(basis), [basis])
  // 헤일로: 밝은 면이 클수록(보름) 넓고 밝게
  const lit = (1 + phaseCos) / 2
  return (
    <group position={pos}>
      <Glow position={new THREE.Vector3()} size={MOON_R * 16} color={TOKENS.halo} intensity={0.08 + 0.22 * lit} falloff={2.6} />
      <Glow position={new THREE.Vector3()} size={MOON_R * 5} color={TOKENS.halo} intensity={0.1 + 0.35 * lit} falloff={2.2} />
      {/* 누르면 달로 날아감 — 작은 달도 누르기 쉽게 보이지 않는 큰 구로 받음 */}
      <mesh
        visible={false}
        onClick={(e) => {
          if (e.delta > 4 || !onClick) return
          e.stopPropagation()
          onClick()
        }}
        onPointerOver={() => onClick && (gl.domElement.style.cursor = 'pointer')}
        onPointerOut={() => (gl.domElement.style.cursor = '')}
      >
        <sphereGeometry args={[MOON_R * 1.8, 16, 12]} />
      </mesh>
      <mesh raycast={() => null} quaternion={q} renderOrder={3} material={mat}>
        <sphereGeometry args={[MOON_R, 128, 96]} />
      </mesh>
    </group>
  )
}

/** 궤도 점 개수: 2°마다 (항성월 27.3일 → 약 3.6시간 간격) */
const ORBIT_DOTS = 180
/** 달 궤도 — 화면 일정 굵기 띠 + 시간에 고정된 점 + 달이 지나온 자국 (셰이더: orbitFrag) */
function Orbit({ points, moonT }: { points: THREE.Vector3[]; moonT: number }) {
  const { size, viewport } = useThree()
  const geom = useMemo(() => {
    // 한 항성월 샘플은 정확히 닫히지 않음(궤도 세차·이심) → 끝점 어긋남을 고리 전체에 고르게 나눠 붙여 이음매 없이 닫음
    const n0 = points.length - 1
    const gap = points[0].clone().sub(points[n0])
    const closed = points.slice(0, n0).map((p, i) => p.clone().addScaledVector(gap, i / n0))
    const curve = new THREE.CatmullRomCurve3(closed, true, 'centripetal')
    const N = 960
    const pts = curve.getPoints(N) // 닫힌 곡선: N+1개, 마지막 = 처음
    const pos: number[] = [], prev: number[] = [], next: number[] = [], side: number[] = [], tt: number[] = []
    const idx: number[] = []
    for (let i = 0; i <= N; i++) {
      const p = pts[i]
      const a = pts[(i - 1 + N) % N]
      const b = pts[(i + 1) % N]
      for (const sd of [-1, 1]) {
        pos.push(p.x, p.y, p.z)
        prev.push(a.x, a.y, a.z)
        next.push(b.x, b.y, b.z)
        side.push(sd)
        tt.push(i / N)
      }
      if (i < N) {
        const v = i * 2
        idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2)
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('aPrev', new THREE.Float32BufferAttribute(prev, 3))
    g.setAttribute('aNext', new THREE.Float32BufferAttribute(next, 3))
    g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1))
    g.setAttribute('aT', new THREE.Float32BufferAttribute(tt, 1))
    g.setIndex(idx)
    g.computeBoundingSphere()
    return g
  }, [points])
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: orbitVert,
        fragmentShader: orbitFrag,
        uniforms: {
          uRes: { value: new THREE.Vector2(1, 1) },
          uHalf: { value: 3 },
          uColor: { value: C(TOKENS.halo) },
          uMoonT: { value: 0 },
          uDots: { value: ORBIT_DOTS },
          uPx: { value: 1 },
          uOpacity: { value: 0.9 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        premultipliedAlpha: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      }),
    [],
  )
  useEffect(() => () => (geom.dispose(), mat.dispose()), [geom, mat])
  const dpr = viewport.dpr
  mat.uniforms.uRes.value.set(size.width * dpr * 0.5, size.height * dpr * 0.5)
  mat.uniforms.uPx.value = dpr
  mat.uniforms.uHalf.value = 3.2 * dpr
  mat.uniforms.uMoonT.value = moonT
  return <mesh geometry={geom} material={mat} raycast={() => null} frustumCulled={false} renderOrder={2} />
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
function LabelTracker({ items }: { items: { el: RefObject<HTMLElement | null>; pos: THREE.Vector3; surface?: boolean; below?: number }[] }) {
  const { camera, size } = useThree()
  const v = useMemo(() => new THREE.Vector3(), [])
  const ray = useMemo(() => new THREE.Ray(), [])
  const sphere = useMemo(() => new THREE.Sphere(new THREE.Vector3(), 1), [])
  const hit = useMemo(() => new THREE.Vector3(), [])
  const up = useMemo(() => new THREE.Vector3(), [])
  useFrame(() => {
    // 이번 프레임에 움직인 카메라의 역행렬로 (안 그러면 한 프레임 늦게 따라가 스크롤 중 글씨가 떨림)
    camera.updateMatrixWorld()
    for (const it of items) {
      const el = it.el.current
      if (!el) continue
      v.copy(it.pos)
      // 구체 바로 아래에 붙이기 (확대해도 원반과 안 겹치게): 화면 위쪽 방향으로 반지름만큼 내림
      if (it.below) v.addScaledVector(up.set(0, 1, 0).applyQuaternion(camera.quaternion), -it.below)
      v.project(camera)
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
        if (r[2] < 0 || r[0] > size.width - panelInset() || r[3] < 0 || r[1] > size.height || taken.some((t) => overlaps(t, r))) vis = 0
        else taken.push(r)
      }
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
      el.style.opacity = vis > 0.02 ? vis.toFixed(2) : '0'
      // 보이는 도시 이름만 누를 수 있게 (눌러서 그 도시 선택)
      if (p.kind === 'city') el.style.pointerEvents = vis > 0.4 ? 'auto' : 'none'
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
  homeId?: number
  target: THREE.Vector3
  /** 지구 자전 표시각 (지역 → 화면 좌표) */
  rot?: number
  /** 달 궤도면 법선 — 첫 구도에서 이 면을 비스듬히 위에서 보게 */
  orbitN?: THREE.Vector3
  reducedMotion?: boolean
  flight?: GlobeFlight | null
  onFlightDone?: (kind: GlobeFlight['kind']) => void
  /** 달 위치(화면 좌표) — 달 비행 목표 */
  moonPos: THREE.Vector3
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
  /** 달 비행: 직선 경로(지구를 비켜 감) + 바라보는 점(controls.target)도 함께 이동 */
  lookFrom?: THREE.Vector3
  lookTo?: THREE.Vector3
  /** 매 프레임 목표 갱신 (움직이는 달을 따라감) */
  track?: (a: Anim) => void
  /** 시선을 늦게 돌림 (달에서 나올 때) */
  lookLate?: boolean
  /** 끝에 지구 표면 가까이까지 내려가도 됨 (지구를 비켜 가는 최소 반지름을 끝에서 풂) */
  land?: boolean
}

/** 달 비행 끝에서 달 중심까지 거리 (달 반지름 배수) — 달이 화면을 거의 채움 */
const MOON_NEAR = 2.1
const easeInOutQuint = (t: number) => (t < 0.5 ? 16 * t ** 5 : 1 - (-2 * t + 2) ** 5 / 2)

const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
/** 처음엔 천천히 → 표면으로 빨려 들어가듯 가속 (지도 진입 애니메이션이 감속을 이어받음) */
const easeInQuart = (t: number) => t * t * (0.35 + 0.65 * t * t)
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3

function CameraRig({ homeId = 0, target: targetLocal, rot = 0, orbitN, reducedMotion, flight, onFlightDone, moonPos, onDive, onNear, onOut, onFar }: RigProps) {
  const moonRef = useRef(moonPos)
  moonRef.current = moonPos
  const controls = useRef<OrbitControlsImpl>(null)
  // 지구가 자전하므로 핀의 화면상 위치 = 지역 좌표를 자전각만큼 돌린 것 (리스너 클로저에서도 최신값을 쓰게 ref)
  const targetW = useRef(new THREE.Vector3())
  targetW.current.copy(targetLocal).applyAxisAngle(Y_AXIS, rot)
  const rotRef = useRef(rot)
  rotRef.current = rot
  const target = targetW.current
  const { camera, size, gl } = useThree()
  // 세로 화면에선 가로 시야가 좁으니 뒤로 물러나 지구본 전체가 보이게
  // 높이가 낮은 화면(노트북·가로 태블릿)에선 하단 타임라인·독(≈170px)이 차지하는 몫이 커서 궤도 아래쪽 달 라벨이 겹침 → 그만큼 뒤로
  // (ViewOffset이 중심을 7% 올림: 달 아래 끝 ≈ 0.43H + FIT_K·H/거리 + 라벨 45px ≤ H − 125px)
  const fitDist = FIT_K / Math.max(0.25, 0.57 - 170 / size.height)
  const startDist = Math.min(MAX_DIST * 0.95, Math.max(CAM_DIST * Math.max(1, 0.9 / ((size.width - panelInset()) / size.height)), fitDist))
  const anim = useRef<Anim | null>(null)
  const first = useRef(true)
  const diving = useRef(false)
  const doneRef = useRef(onFlightDone)
  doneRef.current = onFlightDone

  // 살짝 남쪽에서 비스듬히 → 북반구가 위로 보이며 입체감.
  // 그리고 달 궤도면을 최소 ORBIT_VIEW 이상 위(또는 아래)에서 보게 → 궤도가 납작하지 않은 타원, 달이 지구 뒤로 숨지 않음
  const tiltedDir = (v: THREE.Vector3, tilt = 0.18) => {
    const d = v.clone().normalize().add(new THREE.Vector3(0, -tilt, 0)).normalize()
    if (!orbitN) return d
    const s = d.dot(orbitN)
    const want = Math.sin(ORBIT_VIEW)
    if (Math.abs(s) >= want) return d
    const sign = s === 0 ? (v.dot(orbitN) >= 0 ? 1 : -1) : Math.sign(s)
    // 법선 쪽 성분만 키워 최소 각도로 맞춤
    const inPlane = d.clone().addScaledVector(orbitN, -s).normalize()
    return inPlane.multiplyScalar(Math.cos(ORBIT_VIEW)).addScaledVector(orbitN, sign * want).normalize()
  }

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

  // '지금': 내 자리 처음 구도로 부드럽게 (날아가는 중이면 무시)
  useEffect(() => {
    if (!homeId || diving.current || (anim.current && anim.current.lookTo)) return
    const to = tiltedDir(target).multiplyScalar(startDist)
    if (reducedMotion) {
      camera.position.copy(to)
      controls.current?.update()
      return
    }
    zoomGoal.current = null
    anim.current = { from: camera.position.clone(), to, t: 0, dur: 1.5, ease: easeInOutCubic }
  }, [homeId]) // eslint-disable-line react-hooks/exhaustive-deps

  // 위치 변경 효과 다음에 선언 → 같은 커밋이면 비행이 이긴다
  useEffect(() => {
    if (!flight) return
    const c = controls.current
    if (flight.kind === 'moon') {
      // 달로: 지금 자리에서 달 쪽으로 곧게, 시선은 지구 중심 → 달로 먼저 돌아감. 끝에서 달이 화면을 채우면 달 걷기로
      diving.current = true
      const done = () => doneRef.current?.('moon')
      const m = moonRef.current
      if (c) c.minDistance = 0.01
      if (flight.fromSurface && c) {
        // 지도에서 하늘로 빠져나온 그 자리(핀 위)에서 시작 — 축소하던 속도 그대로 달로
        camera.position.copy(target.clone().normalize().multiplyScalar(FLY_OUT_FROM))
        c.target.set(0, 0, 0)
        c.update()
      }
      const side = camera.position.clone().sub(m).normalize()
      const to = m.clone().addScaledVector(side, MOON_R * MOON_NEAR)
      if (reducedMotion) {
        camera.position.copy(to)
        c?.target.copy(m)
        c?.update()
        done()
        return
      }
      anim.current = {
        from: camera.position.clone(),
        to,
        t: 0,
        dur: flight.fromSurface ? 3.0 : THREE.MathUtils.clamp(1.6 + camera.position.distanceTo(m) * 0.12, 1.9, 2.8),
        // 이어지는 비행이면 빠르게 출발해 달 앞에서 감속 (정지 → 출발 멈칫 없음)
        ease: flight.fromSurface ? easeOutCubic : easeInOutQuint,
        done,
        lookFrom: (c?.target ?? new THREE.Vector3()).clone(),
        lookTo: m.clone(),
        track: (a) => {
          const mm = moonRef.current
          a.lookTo!.copy(mm)
          a.to.copy(mm).addScaledVector(side, MOON_R * MOON_NEAR)
        },
      }
      return
    }
    if (flight.kind === 'moonOut') {
      // 달에서: 달 바로 앞에서 시작해 물러나며 시선이 지구로 — 처음 구도로
      diving.current = false
      const m = moonRef.current
      const to = tiltedDir(target).multiplyScalar(startDist)
      const side = to.clone().sub(m).normalize()
      const from = m.clone().addScaledVector(side, MOON_R * MOON_NEAR)
      const done = () => doneRef.current?.(flight.toPin ? 'in' : 'moonOut')
      if (reducedMotion || !c) {
        camera.position.copy(to)
        c?.target.set(0, 0, 0)
        c?.update()
        done()
        return
      }
      c.minDistance = 0.01 // 달 바로 앞 — 지구 기준 최소 거리 제한을 잠시 풂
      camera.position.copy(from)
      c.target.copy(m)
      c.update()
      if (flight.toPin) {
        // 달에서 곧장 핀 위로: 천천히 떠나 점점 빨라지며 대기권으로 (끝 속도 그대로 지도·하강으로 이어짐)
        diving.current = true
        const pinTo = target.clone().normalize().multiplyScalar(FLY_IN_DIST)
        anim.current = { from, to: pinTo, t: 0, dur: 3.2, ease: (t) => t * t * (0.4 + 0.6 * t), lookFrom: m.clone(), lookTo: target.clone().normalize(), done, land: true }
        return
      }
      anim.current = { from, to, t: 0, dur: flight.fast ? 2.3 : 3.4, ease: easeInOutQuint, lookFrom: m.clone(), lookTo: new THREE.Vector3(), lookLate: true, done }
      return
    }
    if (flight.kind === 'in') {
      diving.current = true
      // 핀 바로 위로 (기울기 없이) 표면까지
      const to = target.clone().normalize().multiplyScalar(FLY_IN_DIST)
      const done = () => doneRef.current?.('in')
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
      const done = () => doneRef.current?.('out')
      if (handoff.byScroll) {
        // 지도에서 스크롤로 올라왔으면 그 높이 그대로 — 이후는 사용자 스크롤
        handoff.byScroll = false
        camera.position.copy(target.clone().normalize().multiplyScalar(MIN_DIST * 1.002))
        anim.current = null
        controls.current?.update()
        done()
        return
      }
      const from = target.clone().normalize().multiplyScalar(FLY_OUT_FROM)
      const to = tiltedDir(target).multiplyScalar(startDist)
      camera.position.copy(reducedMotion ? to : from)
      controls.current?.update()
      anim.current = reducedMotion ? null : { from, to, t: 0, dur: flight.fast ? 1.3 : 1.8, ease: easeOutCubic, done }
      if (reducedMotion) done()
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
      if (a.land) a.lookTo?.applyAxisAngle(Y_AXIS, dr) // 달에서 핀으로: 바라보는 핀도 같이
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
    if (a.lookTo) {
      a.track?.(a)
      // 직선 경로, 지구(반지름 1)를 뚫지 않게 바깥으로 밀어냄
      const p = a.from.clone().lerp(a.to, e)
      const minR = a.land ? THREE.MathUtils.lerp(1.25, a.to.length(), THREE.MathUtils.smoothstep(e, 0.75, 1)) : 1.25
      if (p.length() < minR) p.setLength(minR)
      camera.position.copy(p)
      // 시선: 달로 갈 땐 먼저 달로 돌아가고, 나올 땐 달을 잠시 보며 물러난 뒤 천천히 지구로
      const le = a.lookLate ? easeInOutCubic(THREE.MathUtils.clamp((a.t - 0.12) / 0.7, 0, 1)) : 1 - (1 - Math.min(1, a.t * 1.6)) ** 3
      c.target.copy(a.lookFrom!).lerp(a.lookTo, le)
      c.update()
      if (a.t >= 1) {
        anim.current = null
        // 지구로 돌아왔으면 원래 제한 복구
        if (a.lookTo.lengthSq() < 1e-9 || a.land) c.minDistance = MIN_DIST
        a.done?.()
      }
      return
    }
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
        // 지도 진입·달 비행 중엔 끊지 않음
        if (anim.current && !anim.current.done && !anim.current.lookTo) anim.current = null
      }}
    />
  )
}

/** 데스크톱에선 지구본을 보이는 영역(패널 왼쪽) 가운데에서 오른쪽으로 살짝 · 아래 타임라인 몫만큼 위로 */
function ViewOffset() {
  const { size } = useThree()
  const P = panelInset()
  const shift = size.width > 860 ? (size.width - P) * 0.07 : 0
  // 아래 타임라인 몫만큼 위로 — 궤도 고리 아래쪽(달)이 HUD에 가리지 않게
  return <PanelViewOffset shift={shift} up={size.height * 0.07} />
}

/** 준비 후 이만큼 프레임을 더 그린 뒤 알림 — 텍스처 GPU 업로드·셰이더 링크가 인트로 막 뒤에서 끝나게 */
const WARM_FRAMES = 20

function Ready({ onReady }: { onReady?: () => void }) {
  const frames = useRef(0)
  const { gl, scene, camera } = useThree()
  useFrame(() => {
    const n = ++frames.current
    // 화면 밖(카메라 뒤·지구 뒤)에 있는 것까지 셰이더를 미리 컴파일 → 둘러볼 때 첫 등장 끊김 없음
    if (n === 1) {
      try {
        gl.compile(scene, camera)
      } catch {
        /* 무시 */
      }
    }
    if (n === WARM_FRAMES) onReady?.()
  })
  return null
}

function World({ homeId, time, place, labels, onPick, onReady, reducedMotion, flight, onFlightDone, onMoon, onDive, onNear, places, onOut, onFar, space }: GlobeSceneProps) {
  const { sky, orbit, spin, skyTime } = useSky(time)
  // 화면 좌표 = 자전각 spin0 시점의 지구 고정 좌표.
  //  위성 시점: spin0 = 지금 자전각 → 화면 = 지구 고정 좌표(ECEF), fix = 0
  //  우주 시점: spin0 = 우주 시점으로 바꾼 순간의 자전각에 멈춤 → 하늘(해·달·궤도·별)은 멈추고 지구 그룹만 fix만큼 자전
  const spin0Ref = useRef(spin)
  if (!space) spin0Ref.current = spin
  const spin0 = spin0Ref.current
  const fix = spin0 - spin
  const fixV = (v: THREE.Vector3) => (fix ? v.applyAxisAngle(Y_AXIS, fix) : v)
  const [mask, setMask] = useState<THREE.Texture | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    loadLandMask().then((m) => live && setMask(m))
    return () => {
      live = false
    }
  }, [])
  // 실제 지도(낮·밤·구름) — 첫 단계가 끝나거나 EARTH_MAP_WAIT_MS 지나면 화면 시작, 실패한 레이어는 절차적
  const { gl } = useThree()
  const [maps, setEarthMaps] = useState<EarthMaps>(NO_MAPS)
  const [mapsSettled, setMapsSettled] = useState(false)
  // 화면 시작 전에 큰 지도(낮 4K·달 4K)까지 받아 GPU에 올려 둠 — 시작 뒤 텍스처 교체로 드드득 끊기지 않게 (늦으면 EARTH_MAP_WAIT_MS에서 포기)
  const [mapsFull, setMapsFull] = useState(false)
  const [moonFull, setMoonFull] = useState(false)
  const onMoonLoaded = useCallback(() => setMoonFull(true), [])
  useEffect(() => {
    const timer = setTimeout(() => {
      setMapsSettled(true)
      setMapsFull(true)
      setMoonFull(true)
    }, EARTH_MAP_WAIT_MS)
    const stop = loadEarthMaps(
      Math.min(8, gl.capabilities.getMaxAnisotropy()),
      setEarthMaps,
      () => setMapsSettled(true),
      {},
      () => setMapsFull(true),
    )
    return () => {
      clearTimeout(timer)
      stop()
    }
  }, [gl])

  const k = ORBIT_R / MEAN_MOON_R
  // 서울(내 위치) 상공 정지위성 시점 = 지구 고정 좌표(ECEF). 지구는 멈춰 있고 내 위치가 정면, 낮/밤 경계가 하루 한 바퀴 지나감.
  // 해·달·궤도선·별은 하루 한 바퀴 지구 둘레를 돎(지상에서 보는 뜨고 짐), 달은 그 궤도선 위에서 한 달에 한 바퀴 공전.
  // 해 방향 하나로 지구·달·태양을 모두 비춤 → 지구 낮 면과 달 밝은 면이 늘 같은 해를 향함
  // 우주 시점에선 같은 해를 지구 몸체 좌표(sunLocal, 지구 셰이더용)와 화면 좌표(sun, 달·태양용)로
  const sunLocal = useMemo(() => v3(globeToThree(sky.sun)), [sky])
  // 활동 중인 유성우의 가장 큰 ZHR — 시간 단위로만 다시 계산
  const hourKey = Math.floor(time / 3600e3)
  const showerZhrNow = useMemo(() => {
    const lam = solarLongitude(new Date(hourKey * 3600e3))
    return Math.max(0, ...SHOWERS.map((s) => showerZhr(s, lam)))
  }, [hourKey])
  const sun = useMemo(() => fixV(sunLocal.clone()), [sunLocal, fix]) // eslint-disable-line react-hooks/exhaustive-deps
  const moonPos = useMemo(() => fixV(v3(globeToThree(sky.moon), (sky.moonDistanceKm / EARTH_RADIUS_KM) * k)), [sky, k, fix]) // eslint-disable-line react-hooks/exhaustive-deps
  const orbitPts = useMemo(() => orbit.map((p) => v3(globeToThree(p), k)), [orbit, k])
  // 궤도면 법선(화면 좌표) — 첫 구도에서 궤도를 충분히 위/아래에서 보게 해 달이 지구 뒤로 숨지 않게
  const orbitN = useMemo(() => {
    const a = orbitPts[0]
    const b = orbitPts[Math.floor(orbitPts.length / 4)]
    return new THREE.Vector3().crossVectors(a, b).normalize().applyAxisAngle(Y_AXIS, spin0)
  }, [orbitPts, spin0])
  const pinN = useMemo(() => v3(latLonToThree(place.lat, place.lon)), [place.lat, place.lon])
  // 핀의 화면 좌표 (우주 시점에선 지구가 돈 만큼)
  const pinW = useMemo(() => pinN.clone().applyAxisAngle(Y_AXIS, fix), [pinN, fix])
  // 직하점: 지구 위에서 달·해 바로 아래
  // 직하점: 지구 위에서 해·달 바로 아래
  const subLunar = useMemo(() => v3(latLonToThree(sky.sublunar.lat, sky.sublunar.lon)), [sky])
  const subSolar = useMemo(() => v3(latLonToThree(sky.subsolar.lat, sky.subsolar.lon)), [sky])
  // 달 몸체 축 → 화면 좌표: 지역(X 앞면, P 북극, −Y) 기저. 구 지오메트리의 경도 0°가 +X, 동경 90°가 −Z
  const moonBasis = useMemo(() => {
    const ax = moonAxesEcef(new Date(skyTime))
    const f = (v: Vec3) => fixV(v3(globeToThree(v)))
    return new THREE.Matrix4().makeBasis(f(ax.X), f(ax.P), f(ax.Y).negate())
  }, [skyTime, fix]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      {/* 별·은하수·궤도선은 관성 좌표 → 화면 좌표로 spin0만큼 돌려 놓음 (위성 시점이면 하루 한 바퀴) */}
      <group rotation-y={spin0}>
        <SkyField reducedMotion={reducedMotion} />
      </group>
      <Meteors reducedMotion={reducedMotion} zhr={showerZhrNow} />
      {/* 지구 둘레 우주의 깊이: 새까만 바탕 대신 남색 빛이 지구에서 멀어질수록 옅어짐 (가산, 지구 원반 뒤는 깊이로 가려짐) */}
      <Glow position={ORIGIN} size={ORBIT_R * 4.4} color={TOKENS.ink2} intensity={1.05} falloff={1.6} />
      <Glow position={ORIGIN} size={ORBIT_R * 9} color={TOKENS.cool} intensity={0.05} falloff={2} />
      {/* 태양: 실제 방향, 아주 멀리 (지구에 가리면 가려짐) */}
      <Sun dir={sun} />
      {/* 지구: 위성 시점이면 고정(내 위치 정면, 해·달·별이 둘레를 돎), 우주 시점이면 이 그룹만 자전 (핀·직하점 포함) */}
      <group rotation-y={fix}>
        <Earth sun={sunLocal} time={time} mask={mask ?? null} maps={maps} onPick={onPick} rot={fix} />
        <Clouds sun={sunLocal} time={time} maps={maps} />
        <Atmosphere sun={sunLocal} />
        <SubpointMarker normal={subLunar} color={TOKENS.halo} dashed />
        <SubpointMarker normal={subSolar} color={TOKENS.dusk} />
        <Pin normal={pinN} reducedMotion={reducedMotion} />
      </group>
      <group rotation-y={spin0}>
        <Orbit points={orbitPts} moonT={time / SIDEREAL_MS - Math.floor(time / SIDEREAL_MS)} />
      </group>
      <Moon pos={moonPos} sun={sun} basis={moonBasis} onClick={onMoon} onLoaded={onMoonLoaded} />
      {places && <PlaceLabels els={places.els} sizeKey={places.key} pin={pinW} pinEl={labels.pin} rot={fix} />}
      <LabelTracker
        items={[
          { el: labels.pin, pos: pinW, surface: true },
          { el: labels.moon, pos: moonPos, below: MOON_R * 1.05 },
        ]}
      />
      <CameraRig homeId={homeId} target={pinN} rot={fix} orbitN={orbitN} reducedMotion={reducedMotion} flight={flight} onFlightDone={onFlightDone} moonPos={moonPos} onDive={onDive} onNear={onNear} spin={spin} onOut={onOut} onFar={onFar} />
      <ViewOffset />
      {mask !== undefined && mapsSettled && mapsFull && moonFull && <Ready onReady={onReady} />}
    </>
  )
}

export default function GlobeScene(props: GlobeSceneProps) {
  // 인트로(로딩) 동안엔 해상도 자동 조절을 쉼 — 준비 작업으로 떨어진 프레임을 보고 낮췄다가 시작 직후 다시 올리며 캔버스가 출렁이지 않게
  const settled = useApp((s) => s.stage !== 'intro')
  const [dpr, monitor] = useAdaptiveDpr(settled)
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
      {/* 블룸: 달·도시 불빛·바다 반사·밝은 별이 번지게 */}
      <EffectComposer multisampling={0} enableNormalPass={false}>
        <Bloom mipmapBlur luminanceThreshold={0.72} luminanceSmoothing={0.25} intensity={0.85} radius={0.75} />
      </EffectComposer>
    </Canvas>
  )
}
