/**
 * MAP + DESCENT (PLAN §2.4–2.5) — 로컬 미터 좌표 (x=동, y=위, z=남), 원점 = 지도를 연 위치.
 *
 * MAP: 위에서 내려다본 스타일라이즈드 지도 (OpenFreeMap). 내 위치 핀, 달·해 방위선, 나침반 링.
 *      드래그 이동 · 휠 확대 · 우클릭/두 손가락 회전. 아주 멀리 축소하면 onExit → 지구본.
 * DESCENT: 상공 → 베지어 곡선 하강 → 눈높이 1.7m, 시선은 아래 → 달(지평선 아래면 월출 방위).
 *      건물이 안쪽부터 솟아오르고, 안개·별·FOV가 함께 바뀐다. 약 3.6초, 스킵 가능.
 */
import { PanelViewOffset } from '../common/panelInset'
import { MapControls } from '@react-three/drei'
import { Bloom, BrightnessContrast, EffectComposer, HueSaturation, SMAA, Vignette } from '@react-three/postprocessing'
import { Canvas, type ThreeEvent, useFrame, useThree } from '@react-three/fiber'
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { type Origin, fromLocal, toLocal } from '../../data/tileMath'
import {
  beamFrag,
  beamVert,
  buildingFrag,
  shadowBuildingFrag,
  shadowTreeFrag,
  treeFrag,
  treeVert,
  pointCloudFrag,
  pointCloudVert,
  aoBuildingFrag,
  aoTreeFrag,
  buildingVert,
  flatVert,
  greenFrag,
  groundFrag,
  roadFrag,
  skyFrag,
  skyVert,
  cloudFrag,
  precipFrag,
  precipVert,
  waterFrag,
} from '../../shaders/map'
import { TOKENS } from '../../styles/tokens'
import { useAdaptiveDpr } from '../common/perf'
import { gyro, stopGyro } from '../common/gyro'
import type { Mat3 } from '../../astro/sky'
import { type HeightSampler, type HorizonProfile, loadTerrain } from '../../data/terrain'
import { type HorizonCand, type HorizonLabel, pickHorizonLabels } from '../../data/horizonLabels'
import { LANDMARKS } from '../../data/landmarks'
import { buildPointCloud } from './pointCloud'
import { useApp } from '../../store/app'
import type { Inset } from '../common/indicator'
import { type ScreenLabel, ScreenLabels } from '../common/ScreenLabels'
import type { MeteorSky } from '../../astro/meteors'
import { CLEAR, type Weather } from '../../data/weather'
import Meteors from './meteors'
import { HZ_LABELS, BscStars, HorizonRing, type IndicatorEls, MoonIndicator, MoonSphere, RING_LABELS, type RidgeColors, Ridges, type StarUniforms, ringLabelPos } from './ground'
import { silColor, dayFactor, skyColors } from './sky'
import { handoff } from '../../store/handoff'
import { FEATHER, NEAR_R, type Level, type TileGeoms, levelRect, useTiles } from './useTiles'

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
  /** J2000 적도 → 로컬 회전 (별) */
  eqj: Mat3
  /** 달 몸체 → 로컬 회전 (칭동·자전축) */
  moonBody: Mat3
  /** 달 실제 각지름(°) */
  moonDiamDeg: number
  /** 유성 — 산발·활동 중인 유성우(복사점·시간당 개수) */
  meteors: MeteorSky
}

export type MapMode = 'map' | 'descent' | 'ground' | 'hidden'

export interface GroundLabels extends IndicatorEls {
  /** RING_LABELS 순서의 방위 라벨 */
  ring: RefObject<HTMLElement | null>[]
  /** 지평선 이름표(산·명소) 자리 — HZ_LABELS개 */
  hz: RefObject<HTMLElement | null>[]
}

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
  ground: GroundLabels
  /** 시야각 표시 요소 (GROUND) */
  fovRef: RefObject<HTMLElement | null>
  /** 달 강조 배율 (2.5 = 강조, 1 = 실제 크기) */
  moonScale: number
  /** 바뀌면 달(또는 월출 방위) 쪽으로 부드럽게 고개를 돌림 */
  lookId: number
  /** GROUND에서 시점 조작이 처음 일어났을 때 */
  onInteract?: () => void
  onPick: (lat: number, lon: number) => void
  /** 지도 최소 거리에서 계속 스크롤 → 그 자리(화면 중심)로 하강 요청 */
  onDescendHere?: (lat: number, lon: number) => void
  /** 최소 거리 근처 여부·누적(0~1) — HUD 안내 */
  onPush?: (near: boolean, push: number) => void
  /** 하늘에서 계속 축소 → 거슬러 올라감 */
  onAscend?: () => void
  onExit: () => void
  /** GROUND에서 더 넓게 축소 → 지도로 */
  onUp: () => void
  onLanded: () => void
  onProgress?: (loaded: number, total: number) => void
  /** 그 시각의 날씨 (없으면 맑음) */
  weather?: Weather | null
  /** 상단 전환으로 날아가는 중: up = 지구본 쪽으로 상승·축소, down = 지표면으로 하강 */
  journey?: 'up' | 'down' | null
  /** 타일·눈 위치·지형·점 구름·셰이더가 모두 준비되면 (원점별로 한 번) — 지구본이 이걸 기다렸다 내려옴 */
  onReady?: () => void
}

const C = (hex: string) => new THREE.Color(hex)
const escapeHtml = (t: string) => t.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)
const EYE = 1.7
const TOP_H = 2300
const EXIT_DIST = 15000
/** 지도 최소 거리(m) — 여기서 더 스크롤하면 하강 */
const MAP_MIN = 120
/** 지도 휠 줌: 스크롤 1px당 거리 비율(로그) — 지구본과 같은 느낌으로 스크롤한 만큼 다가감 (고정 5%/이벤트였던 기본 줌 대체) */
const MAP_ZOOM_K = 0.0026
/** 버튼으로 하강할 때 걸리는 시간 (스크롤 하강은 사용자 속도) */
const DESCENT_S = 2.6
/** 지도 최소 거리에서 이만큼 더 스크롤하면 하강 시작 */
const DESCEND_WHEEL = 140
/** 하강 중 휠 델타 → 진행률 */
const DESCENT_PER_PX = 1 / 1400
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
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

/* ───────── 공유 uniform (한 번 만들고 매 프레임 값만 갱신) ───────── */
function useShared() {
  return useMemo(
    () => ({
      uFogColor: { value: new THREE.Color() },
      /** 겹 실루엣 가장 가까운 겹 색 (태양 고도별, SIL_KEYS) */
      uSilNear: { value: new THREE.Color() },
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
      /** 날씨에 따른 안개 배율 */
      uFogMul: { value: 1 },
      uInk0: { value: C(TOKENS.ink0) },
      uInk1: { value: C(TOKENS.ink1) },
      uInk2: { value: C(TOKENS.ink2) },
      uCool: { value: C(TOKENS.cool) },
      uMoon: { value: C(TOKENS.moon) },
      uHalo: { value: C(TOKENS.halo) },
      uDusk: { value: C(TOKENS.dusk) },
      uGrass: { value: C(TOKENS.grass) },
      uForest: { value: C(TOKENS.forest) },
      uField: { value: C(TOKENS.field) },
      uAsphalt: { value: C(TOKENS.asphalt) },
      uPaving: { value: C(TOKENS.paving) },
      uFacade0: { value: C(TOKENS.facadeConcrete) },
      uFacade1: { value: C(TOKENS.facadeSand) },
      uFacade2: { value: C(TOKENS.facadeBrick) },
      uFacade3: { value: C(TOKENS.facadeGlass) },
      uFacade4: { value: C(TOKENS.facadeWhite) },
      uFeather: { value: FEATHER },
      uEyePos: { value: new THREE.Vector3() },
      /** 해 그림자 맵 (ShadowPass가 채움) */
      uShadowMap: { value: null as THREE.Texture | null },
      uShadowMat: { value: new THREE.Matrix4() },
      uShadowDir: { value: new THREE.Vector3(0, 1, 0) },
      uShadowOn: { value: 0 },
      /** 지면 차폐 맵 (AoPass가 채움) */
      uAoMap: { value: null as THREE.Texture | null },
      uAoMat: { value: new THREE.Matrix4() },
      uAoOn: { value: 0 },
    }),
    [],
  )
}
type Shared = ReturnType<typeof useShared>

function flatMaterial(frag: string, shared: Shared, y: number, extra: Record<string, THREE.IUniform> = {}, transparent = true) {
  return new THREE.ShaderMaterial({
    vertexShader: flatVert,
    fragmentShader: frag,
    uniforms: { ...shared, uY: { value: y }, uInner: { value: new THREE.Vector4(1, 1, -1, -1) }, uOwn: { value: new THREE.Vector4(1, 1, -1, -1) }, ...extra },
    transparent,
    depthWrite: false,
    depthTest: false,
    // [x,z]→(x,0,z)로 옮기면 와인딩이 뒤집힌다 + 도로 띠는 방향이 제각각 → 양면
    side: THREE.DoubleSide,
  })
}

/* ───────── 타일 레이어 ───────── */
export type LevelRects = Record<Level, THREE.Vector4>
const OFF = new THREE.Vector4(1, 1, -1, -1)

function TileLayers({ tiles, shared, rects, hidden = false, hideSolid = false }: { tiles: TileGeoms[]; shared: Shared; rects: LevelRects; hidden?: boolean; hideSolid?: boolean }) {
  const mats = useMemo(() => {
    // 층마다: 자기 사각형 밖으로 사라지고(uOwn), 더 상세한 층 안쪽에선 사라짐(uInner)
    const masks: Record<Level, [THREE.Vector4, THREE.Vector4]> = {
      high: [rects.high, OFF],
      mid: [rects.mid, rects.high],
      low: [OFF, rects.mid],
    }
    const mk = (frag: string, lv: Level) => {
      const m = flatMaterial(frag, shared, 0)
      m.uniforms.uOwn = { value: masks[lv][0] }
      m.uniforms.uInner = { value: masks[lv][1] }
      return m
    }
    const set = (lv: Level) => ({ water: mk(waterFrag, lv), green: mk(greenFrag, lv), roads: mk(roadFrag, lv) })
    // transparent 큐에 넣어 평면 레이어(깊이 검사 없음) 다음에 그려지게 — 불투명하게 보임
    const building = new THREE.ShaderMaterial({ vertexShader: buildingVert, fragmentShader: buildingFrag, uniforms: { ...shared, uOwn: { value: rects.high } }, transparent: true, depthWrite: true, side: THREE.DoubleSide })
    const tree = new THREE.ShaderMaterial({ vertexShader: treeVert, fragmentShader: treeFrag, uniforms: { ...shared, uOwn: { value: rects.high } }, transparent: true, depthWrite: true })
    const buildingShadow = new THREE.ShaderMaterial({ vertexShader: buildingVert, fragmentShader: shadowBuildingFrag, uniforms: building.uniforms, side: THREE.DoubleSide })
    const treeShadow = new THREE.ShaderMaterial({ vertexShader: treeVert, fragmentShader: shadowTreeFrag, uniforms: tree.uniforms })
    const buildingAo = new THREE.ShaderMaterial({ vertexShader: buildingVert, fragmentShader: aoBuildingFrag, uniforms: building.uniforms, side: THREE.DoubleSide })
    const treeAo = new THREE.ShaderMaterial({ vertexShader: treeVert, fragmentShader: aoTreeFrag, uniforms: tree.uniforms, side: THREE.DoubleSide })
    return { high: set('high'), mid: set('mid'), low: set('low'), building, tree, buildingShadow, treeShadow, buildingAo, treeAo }
  }, [shared, rects])
  useEffect(() => () => {
    for (const set of [mats.high, mats.mid, mats.low]) for (const m of Object.values(set)) m.dispose()
    mats.building.dispose()
    mats.tree.dispose()
    mats.buildingShadow.dispose()
    mats.treeShadow.dispose()
    mats.buildingAo.dispose()
    mats.treeAo.dispose()
  }, [mats])

  // 그리는 순서: 개략 → 상세, 물 → 녹지 → 도로 → 건물
  const order = { water: 1, green: 2, roads: 3 } as const
  return (
    <group visible={!hidden}>
      {tiles.map((t) =>
        (['water', 'green', 'roads'] as const).map((k) =>
          t[k] ? (
            <mesh
              key={`${t.key}-${k}`}
              geometry={t[k]!}
              material={mats[t.detail][k]}
              frustumCulled={false}
              renderOrder={order[k] + (t.detail === 'high' ? 10 : t.detail === 'mid' ? 5 : 0)}
              raycast={() => null}
            />
          ) : null,
        ),
      )}
      {tiles.map((t) =>
        t.buildings ? <mesh key={`${t.key}-b`} visible={!hideSolid} geometry={t.buildings} material={mats.building} renderOrder={30} raycast={() => null} userData={{ shadowMat: mats.buildingShadow, aoMat: mats.buildingAo }} /> : null,
      )}
      {tiles.map((t) =>
        t.trees ? <mesh key={`${t.key}-t`} visible={!hideSolid} geometry={t.trees} material={mats.tree} renderOrder={31} frustumCulled={false} raycast={() => null} userData={{ shadowMat: mats.treeShadow, aoMat: mats.treeAo }} /> : null,
      )}
    </group>
  )
}

/* ───────── 해 그림자 패스 ───────── */
const SHADOW_R = 520
const SHADOW_SIZE = 2048
/** 눈 주변 ±SHADOW_R m를 해 방향 직교 카메라로 찍어 건물·나무가 해를 가리는 거리를 기록 (낮·눈높이일 때만, 몇 프레임마다) */
function ShadowPass({ shared }: { shared: Shared }) {
  const { gl, scene, camera } = useThree()
  const res = useMemo(() => {
    const ok = gl.capabilities.isWebGL2 && gl.extensions.has('EXT_color_buffer_float')
    if (!ok) return null
    const rt = new THREE.WebGLRenderTarget(SHADOW_SIZE, SHADOW_SIZE, { type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true, generateMipmaps: false })
    const cam = new THREE.OrthographicCamera(-SHADOW_R, SHADOW_R, SHADOW_R, -SHADOW_R, 10, 8000)
    return { rt, cam }
  }, [gl])
  useEffect(() => {
    if (!res) return
    shared.uShadowMap.value = res.rt.texture
    return () => {
      shared.uShadowOn.value = 0
      shared.uShadowMap.value = null
      res.rt.dispose()
    }
  }, [res, shared])
  const frame = useRef(0)
  const last = useMemo(() => ({ eye: new THREE.Vector3(1e9, 0, 0), sun: new THREE.Vector3() }), [])
  const center = useMemo(() => new THREE.Vector3(), [])
  const swapped = useMemo(() => [] as [THREE.Mesh, THREE.Material | THREE.Material[]][], [])
  useFrame(() => {
    shared.uEyePos.value.copy(camera.position)
    if (!res) return
    const sun = shared.uSunDir.value
    const want = camera.position.y < 260 && sun.y > 0.02 && shared.uDay.value > 0.05 ? 1 : 0
    shared.uShadowOn.value = THREE.MathUtils.lerp(shared.uShadowOn.value, want, 0.08)
    if (shared.uShadowOn.value < 0.01) return
    // 눈이 움직였거나 해가 움직였을 때, 그리고 타일·건물 솟아오름 중엔 6프레임마다
    frame.current++
    const moved = last.eye.distanceTo(camera.position) > 25 || last.sun.angleTo(sun) > 0.003
    if (!moved && frame.current % 6 !== 0) return
    last.eye.copy(camera.position)
    last.sun.copy(sun)
    const { rt, cam } = res
    // 텍셀 격자에 맞춰 이동 (그림자 가장자리가 지글거리지 않게)
    const texel = (SHADOW_R * 2) / SHADOW_SIZE
    center.set(Math.round(camera.position.x / texel) * texel, 0, Math.round(camera.position.z / texel) * texel)
    cam.position.copy(center).addScaledVector(sun, 4000)
    cam.up.set(0, 1, 0)
    if (Math.abs(sun.y) > 0.999) cam.up.set(0, 0, -1)
    cam.lookAt(center)
    cam.updateMatrixWorld()
    cam.updateProjectionMatrix()
    shared.uShadowMat.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
    shared.uShadowDir.value.copy(sun)
    // 그림자 재질이 있는 메시만 그 재질로 그린다
    swapped.length = 0
    const hidden: THREE.Object3D[] = []
    scene.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh && !(o as THREE.Points).isPoints && !(o as THREE.Line).isLine && !(o as THREE.Sprite).isSprite) return
      const sm = o.userData.shadowMat as THREE.Material | undefined
      if (sm) {
        swapped.push([m, m.material])
        m.material = sm
      } else if (o.visible) {
        o.visible = false
        hidden.push(o)
      }
    })
    const prevTarget = gl.getRenderTarget()
    const prevClear = gl.getClearColor(new THREE.Color())
    const prevAlpha = gl.getClearAlpha()
    const prevBg = scene.background
    const prevFog = scene.fog
    scene.background = null
    scene.fog = null
    gl.setRenderTarget(rt)
    gl.setClearColor(0x000000, 0)
    gl.clear(true, true, false)
    gl.render(scene, cam)
    gl.setRenderTarget(prevTarget)
    gl.setClearColor(prevClear, prevAlpha)
    scene.background = prevBg
    scene.fog = prevFog
    for (const [m, mat] of swapped) m.material = mat
    for (const o of hidden) o.visible = true
  }, -1)
  return null
}

/** userData[key] 재질이 있는 메시만 그 재질로 rt에 그린다 (나머지는 잠깐 숨김) */
function renderSubset(gl: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.Camera, rt: THREE.WebGLRenderTarget, key: 'shadowMat' | 'aoMat') {
  const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = []
  const hidden: THREE.Object3D[] = []
  scene.traverse((o) => {
    const m = o as THREE.Mesh
    if (!m.isMesh && !(o as THREE.Points).isPoints && !(o as THREE.Line).isLine && !(o as THREE.Sprite).isSprite) return
    const sm = o.userData[key] as THREE.Material | undefined
    if (sm) {
      swapped.push([m, m.material])
      m.material = sm
    } else if (o.visible) {
      o.visible = false
      hidden.push(o)
    }
  })
  const prevTarget = gl.getRenderTarget()
  const prevClear = gl.getClearColor(new THREE.Color())
  const prevAlpha = gl.getClearAlpha()
  const prevBg = scene.background
  scene.background = null
  gl.setRenderTarget(rt)
  gl.setClearColor(0x000000, 0)
  gl.clear(true, true, false)
  gl.render(scene, cam)
  gl.setRenderTarget(prevTarget)
  gl.setClearColor(prevClear, prevAlpha)
  scene.background = prevBg
  for (const [m, mat] of swapped) m.material = mat
  for (const o of hidden) o.visible = true
}

const AO_R = 180
const AO_SIZE = 512
/** 눈 주변 ±AO_R m를 위에서 내려다본 점유 맵 — 지면 차폐(벽 밑·나무 밑 그늘). 눈높이일 때만, 눈이 움직이면 갱신 */
function AoPass({ shared }: { shared: Shared }) {
  const { gl, scene, camera } = useThree()
  const res = useMemo(() => {
    const rt = new THREE.WebGLRenderTarget(AO_SIZE, AO_SIZE, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true, generateMipmaps: false })
    const cam = new THREE.OrthographicCamera(-AO_R, AO_R, AO_R, -AO_R, 10, 6000)
    return { rt, cam }
  }, [])
  useEffect(() => {
    shared.uAoMap.value = res.rt.texture
    return () => {
      shared.uAoOn.value = 0
      shared.uAoMap.value = null
      res.rt.dispose()
    }
  }, [res, shared])
  const last = useMemo(() => new THREE.Vector3(1e9, 0, 0), [])
  const frame = useRef(0)
  useFrame(() => {
    const want = camera.position.y < 200 ? 1 : 0
    shared.uAoOn.value = THREE.MathUtils.lerp(shared.uAoOn.value, want, 0.08)
    if (shared.uAoOn.value < 0.01) return
    frame.current++
    // 눈이 움직였을 때, 그리고 건물·나무가 솟는 동안 10프레임마다
    if (last.distanceTo(camera.position) < 20 && frame.current % 10 !== 0) return
    last.copy(camera.position)
    const texel = (AO_R * 2) / AO_SIZE
    const { rt, cam } = res
    cam.position.set(Math.round(camera.position.x / texel) * texel, 3000, Math.round(camera.position.z / texel) * texel)
    cam.up.set(0, 0, -1)
    cam.lookAt(cam.position.x, 0, cam.position.z)
    cam.updateMatrixWorld()
    cam.updateProjectionMatrix()
    shared.uAoMat.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
    renderSubset(gl, scene, cam, rt, 'aoMat')
  }, -1)
  return null
}

/** 하늘 화면 = 포인트 클라우드 (기본, 사용자 결정 2026-12-10). ?style=sil 이면 이전 겹 실루엣 */
const POINTS = typeof location === 'undefined' || new URLSearchParams(location.search).get('style') !== 'sil'

/** 포인트 클라우드 — 실제 건물·길·나무·능선을 점으로 (눈높이에서만 보임) */
function PointCloud({ tiles, tilesKey, eye, exactRef, profile, shared, show }: { tiles: TileGeoms[]; tilesKey: string; eye: [number, number] | null; exactRef: RefObject<[number, number] | null>; profile: HorizonProfile | null; shared: Shared; show: boolean }) {
  const { size, viewport, camera } = useThree()
  const geom = useMemo(() => {
    if (!eye) return null
    // 밀도 중심 = 정확한 눈(착지) 위치 (eye 상태는 150 m 단위로 반올림된 값)
    const [cx, cz] = exactRef.current ?? eye
    const d = buildPointCloud(tiles, { x: cx, z: cz, y: EYE }, profile, 7)
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(d.position, 3))
    g.setAttribute('normal', new THREE.BufferAttribute(d.normal, 3))
    g.setAttribute('aInfo', new THREE.BufferAttribute(d.info, 2))
    g.userData.nearest = d.nearest
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(eye[0], 0, eye[1]), 60000)
    return g
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tilesKey, eye, profile])
  useEffect(() => () => geom?.dispose(), [geom])
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: pointCloudVert,
        fragmentShader: pointCloudFrag,
        uniforms: { ...shared, uPx: { value: 800 }, uDpr: { value: 1 }, uNearD: { value: 20 } },
        transparent: true,
        depthWrite: false,
        // 더하기 합성: 점이 겹친 곳(가까운 벽·수관)이 은은히 빛남
        blending: THREE.AdditiveBlending,
      }),
    [shared],
  )
  useEffect(() => () => mat.dispose(), [mat])
  const ref = useRef<THREE.Points>(null)
  useFrame(() => {
    const cam = camera as THREE.PerspectiveCamera
    mat.uniforms.uDpr.value = viewport.dpr
    if (geom) mat.uniforms.uNearD.value = geom.userData.nearest ?? 20
    mat.uniforms.uPx.value = (size.height * viewport.dpr) / (2 * Math.tan((cam.fov * Math.PI) / 360))
  })
  if (!geom) return null
  // 하강이 시작되는 순간부터 점으로 (면 지오메트리는 숨김) — 위에서 먼지 같던 도시가 내려갈수록 또렷해짐
  return <points ref={ref} geometry={geom} material={mat} frustumCulled={false} renderOrder={29} raycast={() => null} visible={show} />
}

/* ───────── 바닥 (클릭 = 위치 선택) ───────── */
function Ground({ shared, onPick, hidden = false }: { shared: Shared; onPick: (x: number, z: number) => void; hidden?: boolean }) {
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
      <mesh geometry={geom} material={mat} frustumCulled={false} renderOrder={0} raycast={() => null} visible={!hidden} />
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

/* ───────── 비·눈 ───────── */
const PRECIP_N = 5000
function Precip({ wx, shared, active }: { wx: Weather; shared: Shared; active: boolean }) {
  const geom = useMemo(() => {
    const g = new THREE.BufferGeometry()
    const a = new Float32Array(PRECIP_N * 3)
    for (let i = 0; i < a.length; i++) a[i] = Math.random()
    g.setAttribute('position', new THREE.BufferAttribute(a, 3))
    return g
  }, [])
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: precipVert,
        fragmentShader: precipFrag,
        uniforms: { uTime: shared.uTime, uSnow: { value: 0 }, uBox: { value: 36 }, uPx: { value: 800 }, uColor: { value: new THREE.Color() }, uAmount: { value: 0 } },
        transparent: true,
        depthWrite: false,
      }),
    [shared],
  )
  useEffect(() => () => (geom.dispose(), mat.dispose()), [geom, mat])
  const ref = useRef<THREE.Points>(null)
  const { size, camera, gl } = useThree()
  useFrame(() => {
    const amt = Math.max(wx.rain, wx.snow)
    const u = mat.uniforms
    u.uSnow.value = wx.snow > wx.rain ? 1 : 0
    u.uAmount.value = amt > 0 ? 0.5 + 0.5 * amt : 0
    const fov = ((camera as THREE.PerspectiveCamera).fov * Math.PI) / 180
    u.uPx.value = (size.height * gl.getPixelRatio()) / (2 * Math.tan(fov / 2))
    // 밤엔 달빛·도시 불빛을 받은 회색, 낮엔 지평선색에 가깝게
    u.uColor.value.copy(shared.uFogColor.value).lerp(shared.uHalo.value, 0.2 + 0.2 * (1 - shared.uDay.value))
    geom.setDrawRange(0, Math.round(PRECIP_N * Math.min(1, 0.25 + amt)))
    if (ref.current) ref.current.visible = active && amt > 0.01 && camera.position.y < 400
  })
  return <points ref={ref} geometry={geom} material={mat} renderOrder={60} frustumCulled={false} raycast={() => null} />
}

/* ───────── 하늘 + 별 ───────── */
function Sky({ shared, sky, starU, wx }: { shared: Shared; sky: MapSky; starU: StarUniforms; wx: Weather }) {
  const domeMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: skyVert,
        fragmentShader: skyFrag,
        uniforms: { uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uDusk: shared.uDusk, uSunDir: shared.uSunDir, uSunAlt: { value: 0 }, uCover: { value: 0 } },
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: false,
      }),
    [shared],
  )
  useEffect(() => () => domeMat.dispose(), [domeMat])
  const uniforms = domeMat.uniforms
  const cols = useMemo(() => skyColors(sky.sunAlt), [sky.sunAlt])
  // 포인트 클라우드: 점 세계는 늘 밤 톤(은빛 점) → 하늘은 시간대 색조는 두되 낮일수록 어둡게 눌러 점이 또렷하게
  // 지평선 밝기(선형)를 밤 수준(≈0.05) 이하로 → 낮은 깊은 남색, 해질녘은 어두운 주홍, 밤은 그대로
  const hLum = cols[1].r * 0.2126 + cols[1].g * 0.7152 + cols[1].b * 0.0722
  const dim = POINTS ? Math.min(1, 0.05 / Math.max(hLum, 1e-4)) : 1
  uniforms.uZenith.value.copy(cols[0]).multiplyScalar(dim)
  uniforms.uHorizon.value.copy(cols[1]).multiplyScalar(dim)
  uniforms.uSunAlt.value = (sky.sunAlt * Math.PI) / 180
  // 구름이 덮으면 해 원반·번짐도 사라짐
  uniforms.uCover.value = wx.cover
  shared.uFogColor.value.copy(cols[1]).multiplyScalar(dim)
  silColor(sky.sunAlt, shared.uSilNear.value)

  const cloudMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: skyVert,
        fragmentShader: cloudFrag,
        uniforms: {
          ...shared,
          uCover: { value: 0 },
          uLow: { value: 0 },
          uFlash: { value: 0 },
        },
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        depthTest: false,
      }),
    [shared],
  )
  useEffect(() => () => cloudMat.dispose(), [cloudMat])

  const { camera } = useThree()
  const dome = useRef<THREE.Mesh>(null)
  const clouds = useRef<THREE.Mesh>(null)
  const flash = useRef({ v: 0, next: 4 })
  useFrame((_, dt) => {
    dome.current?.position.copy(camera.position)
    clouds.current?.position.copy(camera.position)
    const u = cloudMat.uniforms
    // 운량은 시간 이동 때 갑자기 바뀌지 않게 부드럽게
    const g = 1 - Math.exp(-Math.min(dt, 0.1) * 2)
    u.uCover.value += (wx.cover - u.uCover.value) * g
    u.uLow.value += (wx.low - u.uLow.value) * g
    // 뇌우: 가끔 번쩍
    const F = flash.current
    F.v = Math.max(0, F.v - dt * 5)
    if (wx.storm) {
      F.next -= dt
      if (F.next <= 0) {
        F.v = 0.6 + Math.random() * 0.6
        F.next = 2 + Math.random() * 7
      }
    }
    u.uFlash.value = F.v * (Math.random() > 0.3 ? 1 : 0.4)
    if (clouds.current) clouds.current.visible = u.uCover.value > 0.01
  })

  return (
    <>
      <mesh ref={dome} material={domeMat} renderOrder={-10} frustumCulled={false} raycast={() => null}>
        <sphereGeometry args={[55000, 48, 24]} />
      </mesh>
      <BscStars eqj={sky.eqj} uniforms={starU} />
      {/* 구름은 별·달(renderOrder -9~-7) 위, 능선·건물 아래 */}
      <mesh ref={clouds} material={cloudMat} renderOrder={-6} frustumCulled={false} raycast={() => null}>
        <sphereGeometry args={[54000, 64, 32]} />
      </mesh>
    </>
  )
}

/* ───────── 방위선·핀·나침반 (카메라 높이에 맞춰 크기 조절) ───────── */
function Beam({ az, color, opacity, dashed, pin, scaleRef, hidden = false }: { az: number; color: string; opacity: number; dashed: boolean; pin: THREE.Vector3; scaleRef: RefObject<number>; hidden?: boolean }) {
  const ref = useRef<THREE.Mesh>(null)
  const geom = useMemo(() => new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0), [])
  // 머티리얼을 직접 만들어 uniform 객체를 확실히 공유 (JSX uniforms prop은 매 프레임 갱신이 반영되지 않을 수 있음)
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: beamVert,
        fragmentShader: beamFrag,
        uniforms: { uColor: { value: C(color) }, uOpacity: { value: opacity }, uDashed: { value: dashed ? 1 : 0 }, uLength: { value: 1 }, uFlow: { value: 0 }, uDash: { value: 60 }, uFogColor: { value: new THREE.Color() }, uFogDensity: { value: 0 } },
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
    // 눈높이에선 발밑 선 대신 EyeBeam이 그림 (지도 높이에서만)
    uniforms.uOpacity.value = hidden ? 0 : opacity * THREE.MathUtils.smoothstep(k, 15, 90)
  })
  return (
    <mesh ref={ref} geometry={geom} material={mat} renderOrder={40} frustumCulled={false} raycast={() => null} />
  )
}

/**
 * 눈높이(GROUND)의 달 방향 길 — 발밑에서 달 방위로 땅 위에 뻗은 빛의 길.
 * 원근으로 지평선의 달 방위 한 점으로 모이고, 빛 알갱이가 달 쪽으로 흘러감. 달이 지평선 아래면 점선.
 */
function EyeBeam({ az, below, show }: { az: number; below: boolean; show: boolean }) {
  const ref = useRef<THREE.Mesh>(null)
  const geom = useMemo(() => new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0), [])
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: beamVert,
        fragmentShader: beamFrag,
        uniforms: { uColor: { value: C(TOKENS.halo) }, uOpacity: { value: 0 }, uDashed: { value: 0 }, uLength: { value: 1 }, uFlow: { value: 0 }, uDash: { value: 6 }, uFogColor: { value: new THREE.Color() }, uFogDensity: { value: 0 } },
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    [],
  )
  useEffect(() => () => mat.dispose(), [mat])
  const { camera } = useThree()
  const k = useRef(0)
  useFrame((st, dt) => {
    const m = ref.current
    if (!m) return
    k.current += ((show ? 1 : 0) - k.current) * (1 - Math.exp(-dt * 2.5))
    m.visible = k.current > 0.01
    if (!m.visible) return
    const len = 900
    // 발 바로 앞(1.2 m)에서 시작 — 발밑 한가운데가 하얗게 뭉치지 않게
    const a = Math.PI / 2 - (az * Math.PI) / 180
    m.position.set(camera.position.x + Math.cos(a) * 1.2, camera.position.y - EYE + 0.02, camera.position.z - Math.sin(a) * 1.2)
    m.rotation.set(0, a, 0)
    m.scale.set(len, 1, 0.35)
    const u = mat.uniforms
    u.uLength.value = len
    u.uDashed.value = below ? 1 : 0
    u.uFlow.value = st.clock.elapsedTime
    u.uOpacity.value = (below ? 0.5 : 0.75) * k.current
  })
  return <mesh ref={ref} geometry={geom} material={mat} renderOrder={41} frustumCulled={false} raycast={() => null} />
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
/**
 * 눈 위치 — 핀 근처(반경 EYE_SEARCH) 길 위에서 하늘이 가장 트인 곳.
 * 점수 = 주변 건물이 가리는 정도(높이/거리, 가까울수록 크게) + 핀에서 먼 정도 − 큰길 가산. 건물 벽에 붙은 골목보다 넓은 길·광장을 고름
 */
function findEye(tiles: TileGeoms[], pin: THREE.Vector3): THREE.Vector3 {
  // 건물마다 [중심 x, z, 높이, 반경 근사]
  const bmap = new Map<string, [number, number, number, number]>()
  for (const t of tiles) {
    if (t.detail !== 'high' || !t.buildings) continue
    const c = t.buildings.attributes.aCenter?.array as Float32Array | undefined
    const h = t.buildings.attributes.aHeight?.array as Float32Array | undefined
    const p = t.buildings.attributes.position.array as Float32Array
    if (!c || !h) continue
    for (let v = 0; v < c.length / 2; v += 3) {
      const cx = c[v * 2], cz = c[v * 2 + 1]
      if (Math.abs(cx - pin.x) > EYE_SEARCH + 200 || Math.abs(cz - pin.z) > EYE_SEARCH + 200) continue
      const key = `${cx.toFixed(1)},${cz.toFixed(1)}`
      const r = Math.hypot(p[v * 3] - cx, p[v * 3 + 2] - cz)
      const b = bmap.get(key)
      if (!b) bmap.set(key, [cx, cz, h[v * 2 + 1], r])
      else {
        b[2] = Math.max(b[2], h[v * 2 + 1])
        b[3] = Math.max(b[3], r)
      }
    }
  }
  const bs = [...bmap.values()]
  let best = Infinity
  let bx = pin.x, bz = pin.z
  for (const t of tiles) {
    if (t.detail !== 'high' || !t.roads) continue
    const p = t.roads.attributes.position.array as Float32Array
    const r = t.roads.attributes.aRank.array as Float32Array
    const brg = t.roads.attributes.aBridge?.array as Float32Array | undefined
    for (let i = 0; i < r.length; i += 3 * 3) {
      if (r[i] < 0.3 || (brg && brg[i] > 0.5)) continue // 다리 위(상판 아래 땅)에는 세우지 않음
      const x = (p[i * 2] + p[i * 2 + 2] + p[i * 2 + 4]) / 3
      const z = (p[i * 2 + 1] + p[i * 2 + 3] + p[i * 2 + 5]) / 3
      const dPin = Math.hypot(x - pin.x, z - pin.z)
      if (dPin > EYE_SEARCH) continue
      // 막힘: 가까운 건물의 앙각(높이/벽까지 거리) — 벽에 붙을수록·높을수록 큼
      let block = 0
      for (const [cx, cz, h, rad] of bs) {
        const d = Math.max(Math.hypot(x - cx, z - cz) - rad * 0.7, 4)
        if (d > 160) continue
        block += Math.atan2(h, d) * (d < 25 ? 2 : 1)
      }
      const score = block + dPin / 90 - r[i] * 0.6
      if (score < best) {
        best = score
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
  starU: StarUniforms
  scaleRef: RefObject<number>
  /** GROUND HUD 보임 정도 0~1 (Rig가 씀) */
  groundK: RefObject<number>
  /** 지형 실루엣 보임 정도 0~1 (Rig가 씀) */
  ridgeK: RefObject<number>
  altitudeRef: RefObject<HTMLElement | null>
  fovRef: RefObject<HTMLElement | null>
  lookTarget: THREE.Vector3
  lookId: number
  eyeVersion: number
  onExit: () => void
  onUp: () => void
  onInteract?: () => void
  onLanded: () => void
  onEye: (x: number, z: number) => void
  eyeFor: () => THREE.Vector3
  onDescendAt?: (x: number, z: number) => void
  onPush?: (near: boolean, push: number) => void
  /** 하늘에서 계속 축소 → 하강 경로를 거슬러 지도로 */
  onAscend?: () => void
  journey?: 'up' | 'down' | null
}

/** GROUND 시야각 범위 (망원 줌, PLAN §2.6) */
const FOV_MIN = 2
const FOV_MAX = 70
const PITCH_MIN = -25 * (Math.PI / 180)
const PITCH_MAX = 88 * (Math.PI / 180)
/** 최대 시야에서 이만큼 더 축소(휠 델타 누적)하면 지도로 */
const UP_WHEEL = 520
const WALK_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'])

/** yaw(북=0, 시계방향)·pitch → 방향 */
function yawPitchDir(yaw: number, pitch: number, out: THREE.Vector3) {
  const c = Math.cos(pitch)
  return out.set(Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c)
}
function dirYawPitch(d: THREE.Vector3): [number, number] {
  const n = d.clone().normalize()
  return [Math.atan2(n.x, -n.z), Math.asin(THREE.MathUtils.clamp(n.y, -1, 1))]
}
const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

function Rig(props: RigProps) {
  const { pin, sky, mode, enterId, skipId, reducedMotion, shared, starU, scaleRef, groundK, ridgeK, altitudeRef, fovRef, lookTarget, lookId, eyeVersion, onExit, onUp, onInteract, onLanded, onEye, eyeFor, onDescendAt, onPush, onAscend, journey } = props
  const journeyRef = useRef(journey)
  journeyRef.current = journey
  /** 여정: 지도에서 자동 하강을 한 번만 */
  const journeyFired = useRef(false)
  const controls = useRef<OrbitControlsImpl>(null)
  const { camera, gl } = useThree()
  const cam = camera as THREE.PerspectiveCamera
  const enter = useRef<{ from: THREE.Vector3; fromT: THREE.Vector3; to: THREE.Vector3; t: number } | null>(null)
  /** 하강: t = 화면 진행(부드럽게 goal을 따라감), goal = 목표(버튼이면 자동 증가, 스크롤이면 사용자 입력) */
  const descent = useRef<{ s: THREE.Vector3; c1: THREE.Vector3; c2: THREE.Vector3; e: THREE.Vector3; look0: THREE.Vector3; look1: THREE.Vector3; t: number; goal: number; auto: boolean; input: number; fov0: number; fov1: number; dir: number; journey?: boolean } | null>(null)
  /** 스크롤로 하강을 시작했는지 (자동 재생 대신 사용자 스크롤을 따름) */
  const scrollStart = useRef(false)
  const push = useRef({ v: 0, t: 0, near: false })
  const zoomGoal = useRef<number | null>(null)
  const exited = useRef(false)
  const landed = useRef(false)

  const topPose = () => pin.clone().add(new THREE.Vector3(0, TOP_H, TOP_H * 0.32))

  // 진입: 높은 곳에서 지도 위로 내려옴 (지구본 줌인의 연장)
  useEffect(() => {
    if (mode !== 'map') return
    exited.current = false
    landed.current = false
    zoomGoal.current = null
    descent.current = null
    shared.uGrow.value = 0
    shared.uClear.value = 0
    shared.uPin.value.set(pin.x, pin.z)
    cam.fov = 45
    cam.updateProjectionMatrix()
    // 지구본에서 스크롤로 내려왔으면 이어지는 높이에서 멈춰 있고, 그다음은 사용자 스크롤대로
    if (handoff.byScroll) {
      handoff.byScroll = false
      camera.position.copy(pin).add(new THREE.Vector3(0, EXIT_DIST * 0.92, EXIT_DIST * 0.05))
      camera.up.set(0, 1, 0)
      controls.current?.target.copy(pin)
      controls.current?.update()
      enter.current = null
      return
    }
    const to = topPose()
    const from = reducedMotion ? to.clone() : pin.clone().add(new THREE.Vector3(0, 16000, 3000))
    camera.position.copy(from)
    camera.up.set(0, 1, 0)
    controls.current?.target.copy(pin)
    controls.current?.update()
    // 여정(지표면으로)이면 지도 진입 연출 없이 그 높이에서 곧장 하강으로 이어 감 (멈칫 없음)
    enter.current = reducedMotion || journeyRef.current === 'down' ? null : { from, fromT: pin.clone(), to, t: 0 }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enterId])

  // 하강 시작 (하늘에서 왔으면 같은 길을 거슬러 오르는 상승)
  const prevMode = useRef(mode)
  useEffect(() => {
    const from = prevMode.current
    prevMode.current = mode
    // 지도를 떠나면 지도용 상태를 비움 — 여러 번 오가도 '이미 빠져나감'·줌 목표가 남아 걸리지 않게
    if (mode !== 'map') {
      exited.current = false
      zoomGoal.current = null
      push.current.v = 0
    }
    if (mode === 'hidden') descent.current = null
    if (mode !== 'descent') return
    landed.current = false
    enter.current = null
    if (from === 'ground') {
      const e = camera.position.clone()
      const fwd = new THREE.Vector3()
      camera.getWorldDirection(fwd)
      const Fh = new THREE.Vector3(fwd.x, 0, fwd.z)
      if (Fh.lengthSq() < 1e-6) Fh.set(0, 0, -1)
      Fh.normalize()
      const top = new THREE.Vector3(e.x, 0, e.z).addScaledVector(Fh, -TOP_H * 0.3)
      top.y = TOP_H * 0.75
      const look0 = new THREE.Vector3(e.x, 0, e.z)
      const c1 = new THREE.Vector3(e.x, TOP_H * 0.32, e.z).addScaledVector(Fh, -TOP_H * 0.2)
      const c2 = new THREE.Vector3(e.x, 40, e.z).addScaledVector(Fh, -70)
      const look1 = e.clone().addScaledVector(fwd, 5000)
      controls.current?.target.copy(look0)
      // 여정(상단 전환)이면 끝까지 자동으로 거슬러 오름
      descent.current = { s: top, c1, c2, e, look0, look1, t: 1, goal: reducedMotion || journeyRef.current === 'up' ? 0 : 0.94, auto: false, input: performance.now(), fov0: 45, fov1: cam.fov, dir: -1, journey: journeyRef.current === 'up' }
      if (reducedMotion) descent.current.t = 0
      return
    }
    const s = camera.position.clone()
    const look0 = controls.current?.target.clone() ?? pin.clone()
    const D = new THREE.Vector3(...sky.lookDir).normalize()
    const Dh = new THREE.Vector3(D.x, 0, D.z)
    if (Dh.lengthSq() < 1e-6) Dh.set(0, 0, -1)
    Dh.normalize()
    const e = eyeFor()
    shared.uPin.value.set(e.x, e.z)
    onEye(e.x, e.z)
    const h = Math.max(s.y, 300)
    // 달 반대쪽 뒤에서 미끄러져 들어오며 고개를 듦
    const c1 = new THREE.Vector3(e.x, h * 0.42, e.z).addScaledVector(Dh, -h * 0.28)
    const c2 = new THREE.Vector3(e.x, 40, e.z).addScaledVector(Dh, -70)
    const look1 = e.clone().addScaledVector(D, 5000)
    const auto = reducedMotion || !scrollStart.current
    descent.current = { s, c1, c2, e, look0, look1, t: reducedMotion ? 1 : 0, goal: reducedMotion ? 1 : scrollStart.current ? 0.06 : 0, auto, input: performance.now(), fov0: cam.fov, fov1: END_FOV, dir: 1, journey: journeyRef.current === 'down' }
    scrollStart.current = false
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])

  useEffect(() => {
    if (descent.current) descent.current.t = descent.current.goal = 1
  }, [skipId])

  // 지도: 최소 거리에서 더 확대(휠·핀치) → 누적 → 화면 중심으로 하강.  하강 중: 스크롤 = 진행(뒤로 스크롤하면 다시 위로)
  useEffect(() => {
    if (mode !== 'map' && mode !== 'descent') return
    const el = gl.domElement
    const P = push.current
    P.v = 0
    const atMin = () => {
      const c = controls.current
      return !!c && !enter.current && camera.position.distanceTo(c.target) < MAP_MIN * 1.12
    }
    const add = (v: number) => {
      if (mode === 'descent') {
        const d = descent.current
        if (!d) return
        d.auto = false
        d.input = performance.now()
        if (v !== 0) d.dir = Math.sign(v)
        d.goal = THREE.MathUtils.clamp(d.goal + v * DESCENT_PER_PX, -0.02, 1)
        return
      }
      const c = controls.current
      if (v !== 0 && c && !enter.current) {
        const d0 = zoomGoal.current ?? camera.position.distanceTo(c.target)
        zoomGoal.current = THREE.MathUtils.clamp(d0 * Math.exp(-v * MAP_ZOOM_K), MAP_MIN, EXIT_DIST * 1.2)
      }
      if (v <= 0) {
        P.v = Math.max(0, P.v + v * 2)
        return
      }
      if (!atMin()) return
      P.v += v
      P.t = performance.now()
      if (P.v > DESCEND_WHEEL && onDescendAt && controls.current) {
        P.v = 0
        scrollStart.current = true
        onDescendAt(controls.current.target.x, controls.current.target.z)
      }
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
        const dd = Math.hypot(a.x - b.x, a.y - b.y)
        if (pinch) add((dd - pinch) * 2.2)
        pinch = dd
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
  }, [mode, gl])

  /* ── GROUND: 걷기 (WASD·방향키, Shift = 달리기) ── */
  const walk = useRef({ keys: new Set<string>(), moved: 0, bob: 0, speed: 0, y: 0, dir: [0, -1] as [number, number] })
  /* ── GROUND: 1인칭 둘러보기 ── */
  const look1 = useRef({ yaw: 0, pitch: 0, vy: 0, vp: 0, fov: END_FOV, anim: null as null | { y0: number; p0: number; y1: number; p1: number; t: number } })
  const upAcc = useRef({ v: 0, t: 0 })
  const interacted = useRef(false)
  const touch = () => {
    if (!interacted.current) {
      interacted.current = true
      onInteract?.()
    }
  }
  // 하강 없이 바로 GROUND(공유 URL 등) → 눈높이에 놓기. 하강 끝에서 넘어오면 지금 시선 이어받기.
  // effect는 첫 프레임보다 늦게 돌 수 있어(그 사이 시선이 0°로 덮임) 프레임 루프에서 한 번 실행한다
  const groundInit = useRef(false)
  const initGround = () => {
    groundInit.current = true
    enter.current = null
    const L = look1.current
    // 하강이 끝까지 안 갔거나(스크롤로 오르내리다 전환 등) 카메라가 공중이면 늘 눈 위치로 — 지표면에서 상공에 떠 있지 않게
    const e0 = eyeFor()
    if (!landed.current || Math.abs(camera.position.y - e0.y) > 3) {
      const e = e0
      camera.position.copy(e)
      shared.uPin.value.set(e.x, e.z)
      onEye(e.x, e.z)
      shared.uGrow.value = 1
      shared.uClear.value = 0 // 시야 비우기 끔 — 건물은 실제 높이 그대로 (달은 스카이라인 위에 그려 위치를 보여 줌)
      ;[L.yaw, L.pitch] = dirYawPitch(new THREE.Vector3(...sky.lookDir))
      // ?view=방위,고도(°) — 특정 방향으로 시작 (화면 확인·공유용)
      const view = new URLSearchParams(location.search).get('view')?.split(',').map(Number)
      if (view && view.length === 2 && view.every(Number.isFinite)) {
        L.yaw = THREE.MathUtils.degToRad(view[0])
        L.pitch = THREE.MathUtils.clamp(THREE.MathUtils.degToRad(view[1]), PITCH_MIN, PITCH_MAX)
      }
      L.fov = END_FOV
      landed.current = true
    } else {
      const d = new THREE.Vector3()
      camera.getWorldDirection(d)
      ;[L.yaw, L.pitch] = dirYawPitch(d)
      L.pitch = THREE.MathUtils.clamp(L.pitch, PITCH_MIN, PITCH_MAX)
      L.fov = THREE.MathUtils.clamp(cam.fov, FOV_MIN, FOV_MAX)
    }
    L.vy = L.vp = 0
    L.anim = null
    upAcc.current.v = 0
    walk.current.moved = 0
    walk.current.y = camera.position.y
  }

  // 타일이 다 오거나 위치가 바뀌면 눈 위치를 다시 (길 위로)
  useEffect(() => {
    if (mode !== 'ground') return
    if (walk.current.moved > 4) return // 걷는 중이면 눈 위치를 되돌리지 않음
    const e = eyeFor()
    camera.position.copy(e)
    walk.current.y = e.y
    shared.uPin.value.set(e.x, e.z)
    onEye(e.x, e.z)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eyeVersion])

  // 달 쪽으로 고개 돌리기
  useEffect(() => {
    if (mode !== 'ground' || !lookId) return
    const L = look1.current
    const [y1, p1] = dirYawPitch(lookTarget)
    L.anim = { y0: L.yaw, p0: L.pitch, y1: L.yaw + wrapPi(y1 - L.yaw), p1: THREE.MathUtils.clamp(p1, PITCH_MIN, PITCH_MAX), t: reducedMotion ? 1 : 0 }
    L.vy = L.vp = 0
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookId])

  // 포인터·휠·키보드
  useEffect(() => {
    if (mode !== 'ground') return
    const el = gl.domElement
    const L = look1.current
    const pts = new Map<number, { x: number; y: number }>()
    let pinch = 0
    let lastT = 0
    const radPerPx = () => ((cam.fov * Math.PI) / 180) / Math.max(el.clientHeight, 1)
    // FPS 시선: 마우스(데스크톱)로 화면을 누르면 포인터 잠금 → 마우스를 움직이기만 해도 시선이 돎. Esc로 해제
    const locked = () => document.pointerLockElement === el
    const lockMove = (e: MouseEvent) => {
      if (!locked()) return
      const k = (0.0024 * cam.fov) / END_FOV
      L.anim = null
      L.vy = L.vp = 0
      L.yaw += e.movementX * k
      L.pitch = THREE.MathUtils.clamp(L.pitch - e.movementY * k, PITCH_MIN, PITCH_MAX)
    }
    const lockChange = () => {
      el.style.cursor = locked() ? 'none' : 'grab'
      document.body.classList.toggle('fps-lock', locked())
    }
    // 잠금 해제: Esc(브라우저 기본) 외에 화면 다시 클릭·Tab·창 전환에도 — 마우스가 갇히지 않게
    const unlock = () => {
      if (locked()) document.exitPointerLock()
    }
    const unlockKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab') unlock()
    }
    document.addEventListener('mousemove', lockMove)
    document.addEventListener('pointerlockchange', lockChange)
    window.addEventListener('keydown', unlockKey)
    window.addEventListener('blur', unlock)
    const down = (e: PointerEvent) => {
      // 클릭 포인터 잠금은 쓰지 않음 — 드래그로만 둘러보기 (사용자 결정)
      unlock()
      try {
        el.setPointerCapture(e.pointerId)
      } catch {
        /* 잠금 직후엔 캡처 불가 — 무시 */
      }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
      L.anim = null
      L.vy = L.vp = 0
      // 화면을 끌면 자이로는 끔 (손 조작 우선)
      stopGyro()
      lastT = performance.now()
      if (pts.size === 2) {
        const [a, b] = [...pts.values()]
        pinch = Math.hypot(a.x - b.x, a.y - b.y)
      }
      el.style.cursor = 'grabbing'
      touch()
    }
    const move = (e: PointerEvent) => {
      if (locked()) return
      const p = pts.get(e.pointerId)
      if (!p) return
      const dx = e.clientX - p.x
      const dy = e.clientY - p.y
      p.x = e.clientX
      p.y = e.clientY
      if (pts.size >= 2) {
        const [a, b] = [...pts.values()]
        const d = Math.hypot(a.x - b.x, a.y - b.y)
        if (pinch > 0 && d > 0) L.fov = THREE.MathUtils.clamp(L.fov * (pinch / d), FOV_MIN, FOV_MAX)
        pinch = d
        return
      }
      const k = radPerPx()
      const now = performance.now()
      const dt = Math.max((now - lastT) / 1000, 1 / 120)
      lastT = now
      // 하늘을 잡아끄는 느낌: 오른쪽으로 끌면 시선은 왼쪽
      L.yaw -= dx * k
      L.pitch = THREE.MathUtils.clamp(L.pitch + dy * k, PITCH_MIN, PITCH_MAX)
      L.vy = THREE.MathUtils.lerp(L.vy, (-dx * k) / dt, 0.5)
      L.vp = THREE.MathUtils.lerp(L.vp, (dy * k) / dt, 0.5)
    }
    const up = (e: PointerEvent) => {
      pts.delete(e.pointerId)
      if (pts.size < 2) pinch = 0
      if (!pts.size) el.style.cursor = 'grab'
      // 잠깐 멈췄다 놓으면 관성 없음
      if (performance.now() - lastT > 90) L.vy = L.vp = 0
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      touch()
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY
      if (dy > 0 && L.fov >= FOV_MAX - 0.5) {
        const now = performance.now()
        if (now - upAcc.current.t > 700) upAcc.current.v = 0
        upAcc.current.t = now
        upAcc.current.v += dy
        if (upAcc.current.v > UP_WHEEL) {
          upAcc.current.v = 0
          // 같은 길로 거슬러 올라감 (스크롤로 되감기) — 없으면 바로 지도로
          if (onAscend) onAscend()
          else onUp()
        }
        return
      }
      upAcc.current.v = 0
      L.fov = THREE.MathUtils.clamp(L.fov * Math.exp(dy * 0.0015), FOV_MIN, FOV_MAX)
    }
    const key = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return
      let used = true
      if (WALK_KEYS.has(e.code)) walk.current.keys.add(e.code)
      else if (e.key === '+' || e.key === '=') L.fov = THREE.MathUtils.clamp(L.fov / 1.25, FOV_MIN, FOV_MAX)
      else if (e.key === '-' || e.key === '_') L.fov = THREE.MathUtils.clamp(L.fov * 1.25, FOV_MIN, FOV_MAX)
      else used = false
      if (used) {
        L.anim = null
        e.preventDefault()
        touch()
      }
    }
    el.style.cursor = 'grab'
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('wheel', wheel, { passive: false })
    window.addEventListener('keydown', key)
    const keyUp = (e: KeyboardEvent) => walk.current.keys.delete(e.code)
    const blur = () => walk.current.keys.clear()
    window.addEventListener('keyup', keyUp)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('mousemove', lockMove)
      document.removeEventListener('pointerlockchange', lockChange)
      window.removeEventListener('keydown', unlockKey)
      window.removeEventListener('blur', unlock)
      if (locked()) document.exitPointerLock()
      document.body.classList.remove('fps-lock')
      window.removeEventListener('keyup', keyUp)
      window.removeEventListener('blur', blur)
      walk.current.keys.clear()
      el.style.cursor = ''
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      el.removeEventListener('wheel', wheel)
      window.removeEventListener('keydown', key)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, gl])

  const lookV = useMemo(() => new THREE.Vector3(), [])
  const lastFov = useRef(-1)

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

  // 카메라를 움직이는 프레임은 라벨·표식 계산보다 먼저 (priority −1) — 스크롤·이동 중 글씨 떨림 방지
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
    if (mode === 'descent' && d && d.journey) {
      // 여정: 앞 구간의 속도를 이어받는 곡선 — 하강은 빠르게 들어와 땅 앞에서 감속, 상승은 천천히 떠나 빠르게 빠져나감
      const DUR = d.dir > 0 ? 3.4 : 1.5
      d.t = THREE.MathUtils.clamp(d.t + (d.dir * dt) / DUR, 0, 1)
      if (d.dir < 0 && d.t <= 0) {
        descent.current = null
        onUp()
        return
      }
      const u = d.t
      const e = d.dir > 0 ? 1 - (1 - u) ** 3 : 1 - (1 - u) * (1 - u)
      bez(d.s, d.c1, d.c2, d.e, e, camera.position)
      look.lerpVectors(d.look0, d.look1, THREE.MathUtils.smoothstep(e, 0.22, 0.97))
      camera.lookAt(look)
      cam.fov = THREE.MathUtils.lerp(d.fov0, d.fov1, THREE.MathUtils.smoothstep(e, 0.3, 1))
      cam.updateProjectionMatrix()
      shared.uGrow.value = THREE.MathUtils.clamp((u - 0.08) / 0.62, 0, 1)
      shared.uClear.value = 0
      if (d.t >= 1 && !landed.current) {
        landed.current = true
        onLanded()
      }
    } else if (mode === 'descent' && d) {
      if (d.auto) d.goal = Math.min(1, d.goal + dt / DESCENT_S)
      // 스크롤을 멈추면 아주 천천히 이어서 내려감 (공중에 멈춰 있지 않게)
      // (마지막으로 민 방향으로 — 내려가던 중이면 내려가고, 오르던 중이면 오름)
      else if (performance.now() - d.input > 900 && d.goal > 0.04) d.goal = THREE.MathUtils.clamp(d.goal + (d.dir * dt) / (DESCENT_S * 1.6), -0.02, 1)
      // 진행은 목표를 부드럽게 따라감 → 시작·끝 모두 관성 있게
      d.t += (d.goal - d.t) * (1 - Math.exp(-dt * (d.auto ? 6 : 2.8)))
      if (d.goal >= 1 && d.t > 0.996) d.t = 1
      // 끝까지 되감으면 다시 지도로
      if (!d.auto && d.goal <= 0 && d.t < 0.01) {
        d.t = 0
        descent.current = null
        onUp()
        return
      }
      const e = descentEase(Math.max(0, d.t))
      bez(d.s, d.c1, d.c2, d.e, e, camera.position)
      const lk = THREE.MathUtils.smoothstep(e, 0.22, 0.97)
      look.lerpVectors(d.look0, d.look1, lk)
      camera.lookAt(look)
      cam.fov = THREE.MathUtils.lerp(d.fov0, d.fov1, THREE.MathUtils.smoothstep(e, 0.3, 1))
      cam.updateProjectionMatrix()
      shared.uGrow.value = THREE.MathUtils.clamp((d.t - 0.08) / 0.62, 0, 1)
      shared.uClear.value = 0
      if (d.t >= 1 && !landed.current) {
        landed.current = true
        onLanded()
      }
    }

    if (mode !== 'ground') groundInit.current = false
    else if (!groundInit.current) initGround()
    if (mode === 'ground') {
      const L = look1.current
      if (gyro.on && gyro.has) {
        // 자이로: 기기 방향으로 부드럽게 (손떨림 완화)
        const g = 1 - Math.exp(-dt * 10)
        L.anim = null
        L.vy = L.vp = 0
        L.yaw += wrapPi(gyro.yaw - L.yaw) * g
        L.pitch += (THREE.MathUtils.clamp(gyro.pitch, PITCH_MIN, PITCH_MAX) - L.pitch) * g
      } else if (L.anim) {
        L.anim.t = Math.min(1, L.anim.t + dt / 1.1)
        const k = easeInOut(L.anim.t)
        L.yaw = THREE.MathUtils.lerp(L.anim.y0, L.anim.y1, k)
        L.pitch = THREE.MathUtils.lerp(L.anim.p0, L.anim.p1, k)
        if (L.anim.t >= 1) L.anim = null
      } else {
        L.yaw += L.vy * dt
        L.pitch = THREE.MathUtils.clamp(L.pitch + L.vp * dt, PITCH_MIN, PITCH_MAX)
        const damp = Math.exp(-dt * 4.5)
        L.vy *= damp
        L.vp *= damp
      }
      // 걷기: 앞뒤(W·S·↑·↓), 옆걸음(A·D), 회전(←·→). 원점에서 너무 멀어지면(상세 타일 밖) 멈춤
      const W = walk.current
      const K = W.keys
      const turn = (K.has('ArrowRight') ? 1 : 0) - (K.has('ArrowLeft') ? 1 : 0)
      if (turn) {
        L.anim = null
        L.yaw += turn * dt * 1.8
      }
      const fwdIn = (K.has('KeyW') || K.has('ArrowUp') ? 1 : 0) - (K.has('KeyS') || K.has('ArrowDown') ? 1 : 0)
      const sideIn = (K.has('KeyD') ? 1 : 0) - (K.has('KeyA') ? 1 : 0)
      const run = K.has('ShiftLeft') || K.has('ShiftRight')
      const target = fwdIn || sideIn ? (run ? 70 : 18) : 0
      W.speed += (target - W.speed) * (1 - Math.exp(-dt * 6))
      if (!W.y) W.y = camera.position.y
      if (W.speed > 0.05) {
        const fx = Math.sin(L.yaw), fz = -Math.cos(L.yaw)
        const len = Math.hypot(fwdIn, sideIn) || 1
        const mx = (fx * fwdIn - fz * sideIn) / len
        const mz = (fz * fwdIn + fx * sideIn) / len
        if (fwdIn || sideIn) {
          W.dir = [mx, mz]
        }
        const [dx, dz] = W.dir
        const nx = camera.position.x + dx * W.speed * dt
        const nz = camera.position.z + dz * W.speed * dt
        if (Math.hypot(nx, nz) < NEAR_R * 0.8) {
          camera.position.x = nx
          camera.position.z = nz
          W.moved += W.speed * dt
          W.bob += W.speed * dt * 1.15
        }
        onEye(camera.position.x, camera.position.z)
        touch()
      }
      // 걸음 흔들림 (아주 약하게)
      camera.position.y = W.y + (reducedMotion ? 0 : Math.sin(W.bob * 2) * 0.035 * Math.min(1, W.speed / 6))
      // 걷기 시작하면 달 보기용 '시야 비우기'를 풀어 실제 거리 그대로
      if (W.moved > 4) shared.uClear.value += (0 - shared.uClear.value) * (1 - Math.exp(-dt * 2))
      cam.fov += (L.fov - cam.fov) * (1 - Math.exp(-dt * 12))
      cam.updateProjectionMatrix()
      camera.up.set(0, 1, 0)
      camera.lookAt(lookV.copy(camera.position).add(yawPitchDir(L.yaw, L.pitch, tmp)))
      const f = Math.round(cam.fov * 10)
      if (fovRef.current && f !== lastFov.current) {
        lastFov.current = f
        const zoom = END_FOV / cam.fov
        fovRef.current.textContent = zoom >= 1.15 ? `×${zoom < 10 ? zoom.toFixed(1) : Math.round(zoom)}` : `${Math.round(cam.fov)}°`
      }
    }

    // 카메라 높이 → 표식 크기, 안개, 별
    const h = Math.max(camera.position.y, 1)
    scaleRef.current = h
    const eyeK = 1 - THREE.MathUtils.smoothstep(h, 30, 2500)
    shared.uFogDensity.value = THREE.MathUtils.lerp(FOG_MAP, FOG_EYE * shared.uFogMul.value, eyeK)
    starU.uOpacity.value = THREE.MathUtils.smoothstep(1 - h / 2500, 0.2, 1) * (1 - 0.92 * day)
    starU.uLimit.value = 6.0 - 3.6 * day - 1.1 * shared.uMoonLight.value
    starU.uZoom.value = END_FOV / cam.fov
    starU.uTime.value = shared.uTime.value
    const gTarget = mode === 'ground' ? 1 : 0
    groundK.current += (gTarget - groundK.current) * (1 - Math.exp(-dt * 3))
    ridgeK.current = Math.max(groundK.current, 1 - THREE.MathUtils.smoothstep(h, 80, 900))
    if (altitudeRef.current) altitudeRef.current.textContent = `${Math.round(h).toLocaleString()} m`

    // 여정: 지구본 쪽이면 하늘로 축소, 지표면이면 진입이 끝난 뒤 바로 하강
    if (mode !== 'map') journeyFired.current = false
    if (mode === 'map' && !en && c && journeyRef.current) {
      if (journeyRef.current === 'up' && !exited.current) zoomGoal.current = EXIT_DIST * 4
      if (journeyRef.current === 'down' && !journeyFired.current && onDescendAt) {
        journeyFired.current = true
        onDescendAt(c.target.x, c.target.z)
      }
    }
    // 아주 멀리 축소 → 지구본으로
    if (mode === 'map' && !en && c) {
      // 휠 줌 목표 거리로 부드럽게 (로그 공간 보간)
      const zg = zoomGoal.current
      if (zg !== null) {
        const d = camera.position.distanceTo(c.target)
        const ld = Math.log(d) + (Math.log(zg) - Math.log(d)) * (1 - Math.exp(-dt * (journeyRef.current === 'up' ? 2.4 : 9)))
        tmp.copy(camera.position).sub(c.target).setLength(Math.exp(ld))
        camera.position.copy(c.target).add(tmp)
        if (Math.abs(Math.log(zg / d)) < 1e-3) zoomGoal.current = null
      }
      const dist = camera.position.distanceTo(c.target)
      {
        const P = push.current
        if (performance.now() - P.t > 500) P.v = Math.max(0, P.v - dt * 600)
        const near = dist < MAP_MIN * 1.25
        if (near || near !== P.near) {
          P.near = near
          onPush?.(near, Math.min(1, P.v / DESCEND_WHEEL))
        }
      }
      // 지표면으로 가는 여정 중엔 높은 곳에서 시작해도 지구본으로 되돌아가지 않음
      if (dist > EXIT_DIST && !exited.current && journeyRef.current !== 'down') {
        exited.current = true
        // 여정이면 지구본이 처음 구도로 물러나는 비행을 이어서 (스크롤이면 그 높이 그대로)
        handoff.byScroll = !journeyRef.current
        zoomGoal.current = null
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
  }, -1)

  // GROUND에선 지도 컨트롤을 아예 뗀다 (꺼져 있어도 update()가 카메라를 target에서 minDistance로 밀어냄)
  if (mode === 'ground') return null
  return (
    <MapControls
      ref={controls}
      enabled={mode === 'map'}
      enableDamping
      dampingFactor={0.08}
      screenSpacePanning={false}
      minDistance={MAP_MIN}
      maxDistance={EXIT_DIST * 1.15}
      maxPolarAngle={1.05}
      enableZoom={false}
      onStart={() => {
        enter.current = null
        zoomGoal.current = null
      }}
    />
  )
}

function World(props: MapSceneProps) {
  const { origin, place, sky, mode, enterId, skipId, reducedMotion, labels, ground, altitudeRef, fovRef, moonScale, lookId, onInteract, onPick, onExit, onUp, onLanded, onProgress, onDescendHere, onPush, onAscend } = props
  const wx = props.weather ?? CLEAR
  const shared = useShared()
  const starU = useMemo<StarUniforms>(() => ({ uOpacity: { value: 0 }, uLimit: { value: 6 }, uZoom: { value: 1 }, uTime: { value: 0 } }), [])
  const scaleRef = useRef(TOP_H)
  const groundK = useRef(0)
  const ridgeK = useRef(0)
  const moonScaleRef = useRef(moonScale)
  const { size } = useThree()
  const { tiles, loaded, total } = useTiles(origin)
  useEffect(() => onProgress?.(loaded, total), [loaded, total, onProgress])
  // 타일이 다 오면 눈 위치를 다시 잡는다 (GROUND)
  const [eyeVersion, setEyeVersion] = useState(0)
  const allLoaded = total > 0 && loaded >= total
  useEffect(() => {
    if (allLoaded) setEyeVersion((n) => n + 1)
  }, [allLoaded, origin])

  // 달 크기: 강조 ↔ 실제 크기를 부드럽게
  useFrame((_, dt) => {
    moonScaleRef.current += (moonScale - moonScaleRef.current) * (1 - Math.exp(-dt * 5))
  })

  const rects = useMemo<LevelRects>(() => {
    const v = (lv: Level) => new THREE.Vector4(...levelRect(origin, lv))
    return { high: v('high'), mid: v('mid'), low: v('low') }
  }, [origin])

  const pin = useMemo(() => {
    const [x, z] = toLocal(place.lon, place.lat, origin)
    return new THREE.Vector3(x, 0, z)
  }, [place.lat, place.lon, origin])
  // 지도 단계(눈 위치 전): 핀 둘레로 점 구름
  const pinXZ = useMemo<[number, number]>(() => [pin.x, pin.z], [pin])
  const tilesRef = useRef(tiles)
  tilesRef.current = tiles
  const eyeFor = useCallback(() => findEye(tilesRef.current, pin), [pin])
  useEffect(() => setEyeVersion((n) => n + 1), [pin])

  // 지평선 산 실루엣: 눈 위치가 정해지면 (하강 시작·GROUND 진입) 지형 타일로 계산
  const [eye, setEye] = useState<[number, number] | null>(null)
  // 반올림 전 정확한 눈 위치 (포인트 클라우드 밀도 중심)
  const exactEye = useRef<[number, number] | null>(null)
  const onEye = useCallback((x: number, z: number) => {
    exactEye.current = [x, z]
    const q = (v: number) => Math.round(v / 150) * 150
    setEye((p) => (p && p[0] === q(x) && p[1] === q(z) ? p : [q(x), q(z)]))
  }, [])
  const [profile, setProfile] = useState<HorizonProfile | null>(null)
  const [terrainDone, setTerrainDone] = useState(false)
  const [sampler, setSampler] = useState<HeightSampler | null>(null)
  useEffect(() => {
    if (!eye) return
    const ac = new AbortController()
    setTerrainDone(false)
    loadTerrain(origin, eye[0], eye[1], ac.signal).then((t) => {
      setTerrainDone(true)
      if (ac.signal.aborted) return
      setProfile(t?.profile ?? null)
      setSampler(() => t?.sample ?? null)
    })
    return () => ac.abort()
  }, [eye, origin])

  // 숨김·지도 상태에서 타일이 다 오면 눈 위치를 미리 정함 → 지형·점 구름을 하강 전에 만들어 둠
  useEffect(() => {
    if (!allLoaded || (mode !== 'hidden' && mode !== 'map')) return
    const e = eyeFor()
    onEye(e.x, e.z)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allLoaded, pin])

  // 점 구름 입력: 타일은 12장 단위로만 다시 만들고(다 오면 한 번 더), 하강 중엔 얼림 — 무거운 재계산이 비행 중에 끼지 않게
  const cloudIn = useRef<{ key: string; eye: [number, number]; profile: HorizonProfile | null } | null>(null)
  const wantKey = allLoaded ? `all|${tiles.length}` : `p|${Math.floor(tiles.length / 12)}`
  const wantEye = eye ?? pinXZ
  if (!cloudIn.current || mode !== 'descent') cloudIn.current = { key: wantKey, eye: wantEye, profile }
  const cloud = cloudIn.current

  // 준비 완료 알림 + 셰이더 미리 컴파일 (첫 프레임 끊김 방지)
  const { gl, scene, camera } = useThree()
  const readyFor = useRef('')
  const readyKey = `${origin.lat},${origin.lon}`
  useEffect(() => {
    if (!allLoaded || !eye || !terrainDone || readyFor.current === readyKey) return
    const id = window.setTimeout(() => {
      try {
        gl.compile(scene, camera)
      } catch {
        /* 무시 */
      }
      readyFor.current = readyKey
      props.onReady?.()
    }, 50)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allLoaded, eye, terrainDone, readyKey])
  // 지평선 이름표: 타일의 봉우리·가까운 명소 + 멀리 보이는 이름난 구조물 → 지금 자리에서 실제로 보이는 것만
  const lang = useApp((st) => st.lang)
  const hzLabels = useMemo<HorizonLabel[]>(() => {
    if (!eye) return []
    const cands: HorizonCand[] = []
    const groundAt = (x: number, z: number) => (sampler ? sampler(x, z) : null)
    for (const t of tiles)
      for (const l of t.labels) {
        const g = l.kind === 'landmark' ? groundAt(l.x, l.z) : null
        const top = l.kind === 'peak' ? l.ele : g !== null ? g + (l.h ?? 40) : null
        if (top !== null && top !== undefined) cands.push({ x: l.x, z: l.z, name: l.name, nameEn: l.nameEn, kind: l.kind, top, rank: l.rank })
      }
    for (const m of LANDMARKS) {
      const [x, z] = toLocal(m.lon, m.lat, origin)
      if (Math.hypot(x - eye[0], z - eye[1]) > 60000) continue
      const g = groundAt(x, z)
      // 타일에도 같은 이름이 있으면 이쪽(높이를 아는 쪽)으로
      for (let i = cands.length - 1; i >= 0; i--) if (cands[i].kind === 'landmark' && Math.hypot(cands[i].x - x, cands[i].z - z) < 400) cands.splice(i, 1)
      cands.push({ x, z, name: m.ko, nameEn: m.en, kind: 'landmark', top: (g ?? 0) + m.h, rank: 0 })
    }
    const eyeH = (profile?.ground ?? 0) + EYE
    return pickHorizonLabels(cands, { x: eye[0], z: eye[1], h: eyeH }, profile, { max: HZ_LABELS })
  }, [tiles, eye, profile, sampler, origin])
  // 이름표 글자 (언어·목록이 바뀔 때만 DOM에 씀)
  useEffect(() => {
    ground.hz.forEach((r, i) => {
      const el = r.current
      if (!el) return
      const l = hzLabels[i]
      el.dataset.kind = l?.kind ?? ''
      el.innerHTML = l
        ? `<span class="hz-name">${escapeHtml(lang === 'en' ? (l.nameEn ?? l.name) : l.name)}</span>${l.kind === 'peak' ? `<span class="hz-ele">${Math.round(l.top)} m</span>` : ''}<i></i>`
        : ''
    })
  }, [hzLabels, lang, ground])
  const ridgeColors = useMemo<RidgeColors>(() => ({ near: new THREE.Color(), far: new THREE.Color(), line: C(TOKENS.cool) }), [])

  // 시야 비우기 방향은 하강을 시작할 때의 시선으로 고정 — 타임 스크러버로 달이 움직여도 건물이 들썩이지 않게
  const clearDir = useRef(sky.lookDir)
  if (mode === 'map' || mode === 'hidden') clearDir.current = sky.lookDir
  {
    const L = clearDir.current
    const h = Math.hypot(L[0], L[2]) || 1
    shared.uLookH.value.set(L[0] / h, L[2] / h)
    const alt = Math.atan2(L[1], h)
    shared.uSightTan.value = Math.tan(Math.max(alt - SIGHT_MARGIN, 0))
  }
  shared.uMoonDir.value.set(...sky.moonDir)
  shared.uSunDir.value.set(...sky.sunDir)
  shared.uDay.value = dayFactor(sky.sunAlt)
  // 구름이 두꺼우면 달빛이 건물·능선에 덜 닿음
  shared.uMoonLight.value = Math.sqrt(sky.illumination) * THREE.MathUtils.smoothstep(sky.moonAlt, -1, 4) * (1 - 0.65 * wx.cover * (0.4 + 0.6 * wx.low))
  shared.uFogMul.value = 1 + wx.fog * 7 + wx.rain * 1.5 + wx.snow * 2.5
  {
    // 가까운 능선은 잉크, 먼 능선은 지평선 하늘색으로 (대기 원근)
    const fogC = skyColors(sky.sunAlt)[1]
    const day = shared.uDay.value
    // 산 능선도 겹 실루엣 팔레트로: 가까운 능선은 실루엣 색에 가깝게, 먼 능선은 지평선 하늘빛 (그래도 하늘과 구분되게)
    void day
    const silN = silColor(sky.sunAlt)
    ridgeColors.near.copy(silN).lerp(fogC, 0.32)
    ridgeColors.far.copy(fogC).lerp(silN, 0.3)
  }
  const moonDir = useMemo(() => new THREE.Vector3(...sky.moonDir), [sky.moonDir])
  const sunDirV = useMemo(() => new THREE.Vector3(...sky.sunDir), [sky.sunDir])
  // 화살표가 가리킬 곳: 떠 있으면 달, 아니면 월출 방위의 지평선
  const target = useMemo(() => {
    if (!sky.below) return moonDir
    const d = new THREE.Vector3(sky.lookDir[0], 0, sky.lookDir[2])
    return d.lengthSq() > 1e-9 ? d.normalize() : new THREE.Vector3(0, 0, -1)
  }, [sky.below, sky.lookDir, moonDir])
  const insetRef = useRef<Inset>({ top: 64, right: 56, bottom: 120, left: 56 })
  // 모바일은 위쪽 HUD가 두 줄(이동 버튼 · 달 크기/날씨)이라 표식을 그 아래로
  // 달 표시가 커졌으니(달 56px + 화살표·라벨) 가장자리에서 더 안쪽에
  insetRef.current = size.width < 700 ? { top: 120, right: 92, bottom: 200, left: 92 } : { top: 100, right: 110, bottom: 200, left: 110 }

  const moonAz = useMemo(() => ((Math.atan2(sky.lookDir[0], -sky.lookDir[2]) * 180) / Math.PI + 360) % 360, [sky.lookDir])
  const sunAz = useMemo(() => ((Math.atan2(sky.sunDir[0], -sky.sunDir[2]) * 180) / Math.PI + 360) % 360, [sky.sunDir])

  const hzDir = useMemo(() => new THREE.Vector3(), [])
  const hzRef = useRef<HorizonLabel[]>([])
  hzRef.current = hzLabels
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
    const hz = ground.hz.map((el, i) => ({
      el,
      update: (out: THREE.Vector3, cam: THREE.Camera) => {
        const l = hzRef.current[i]
        if (!l) return 0
        const a = (l.az * Math.PI) / 180
        const c = Math.cos(l.alt)
        hzDir.set(Math.sin(a) * c, Math.sin(l.alt), -Math.cos(a) * c)
        out.copy(cam.position).addScaledVector(hzDir, 3000)
        // 달 표식(과 그 아래 방위·고도 글자) 근처면 숨김 — 글자끼리 겹치지 않게
        const near = hzDir.angleTo(target)
        return groundK.current * THREE.MathUtils.smoothstep(near, 0.1, 0.16)
      },
    }))
    const ring = ground.ring.map((el, i) => ({
      el,
      update: (out: THREE.Vector3, cam: THREE.Camera) => (ringLabelPos(RING_LABELS[i], cam.position, out), groundK.current),
    }))
    return [
      // 하강 끝: 달(또는 월출 방위 지평선)을 가리키는 표식 (GROUND에선 화살표/마커가 대신)
      { el: labels.look, update: (out, cam) => (out.copy(cam.position).addScaledVector(lookD, 3000), THREE.MathUtils.smoothstep(shared.uClear.value, 0.6, 1) * (1 - groundK.current)) },
      ...ring,
      ...hz,
      { el: labels.pin, update: (out) => (out.copy(pin), fadeLow()) },
      { el: labels.moon, update: (out) => (along(moonAz, 1.55, out), fadeLow()) },
      { el: labels.sun, update: (out) => (along(sunAz, 1.4, out), fadeLow() * 0.85) },
      ...compass,
    ]
  }, [labels, ground, pin, moonAz, sunAz, sky.lookDir, shared, target, hzDir])

  return (
    <>
      <Sky shared={shared} sky={sky} starU={starU} wx={wx} />
      <Precip wx={wx} shared={shared} active={mode === 'ground' || mode === 'descent'} />
      <Meteors sky={sky.meteors} starU={starU} cover={wx.cover} active={mode === 'ground' || mode === 'descent'} reducedMotion={reducedMotion} />
      <MoonSphere
        dir={moonDir}
        body={sky.moonBody}
        sunDir={sunDirV}
        diamDeg={sky.moonDiamDeg}
        scaleRef={moonScaleRef}
        illumination={sky.illumination}
        moonAlt={sky.moonAlt}
        day={shared.uDay.value}
      />
      {profile && !(POINTS && (mode === 'ground' || mode === 'descent')) && <Ridges profile={profile} colors={ridgeColors} moonAz={moonAz} moonLight={shared.uMoonLight.value} opacityRef={ridgeK} day={shared.uDay.value} />}
      <HorizonRing opacityRef={groundK} />
      <MoonIndicator target={target} els={ground} opacityRef={groundK} insetRef={insetRef} />
      <Ground
        hidden={POINTS && (mode === 'ground' || mode === 'descent')}
        shared={shared}
        onPick={(x, z) => {
          const ll = fromLocal(x, z, origin)
          onPick(ll.lat, ll.lon)
        }}
      />
      <TileLayers tiles={tiles} shared={shared} rects={rects} hidden={POINTS && (mode === 'ground' || mode === 'descent')} hideSolid={POINTS} />
      {POINTS && <PointCloud tiles={tiles} tilesKey={cloud.key} eye={cloud.eye} exactRef={exactEye} profile={cloud.profile} shared={shared} show={mode !== 'hidden'} />}
      <ShadowPass shared={shared} />
      <AoPass shared={shared} />
      <Beam az={sunAz} color={TOKENS.dusk} opacity={sky.sunAlt > 0 ? 0.45 : 0.22} dashed={sky.sunAlt <= 0} pin={pin} scaleRef={scaleRef} hidden={mode === 'ground'} />
      <Beam az={moonAz} color={TOKENS.halo} opacity={sky.below ? 0.8 : 1} dashed={sky.below} pin={pin} scaleRef={scaleRef} hidden={mode === 'ground'} />
      <EyeBeam az={moonAz} below={sky.below} show={mode === 'ground'} />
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
        starU={starU}
        scaleRef={scaleRef}
        groundK={groundK}
        ridgeK={ridgeK}
        altitudeRef={altitudeRef}
        fovRef={fovRef}
        lookTarget={target}
        lookId={lookId}
        eyeVersion={eyeVersion}
        onExit={onExit}
        onUp={onUp}
        onInteract={onInteract}
        onLanded={onLanded}
        onEye={onEye}
        eyeFor={eyeFor}
        onPush={onPush}
        onAscend={onAscend}
        journey={props.journey}
        onDescendAt={(x, z) => {
          const ll = fromLocal(x, z, origin)
          onDescendHere?.(ll.lat, ll.lon)
        }}
      />
      <ScreenLabels items={labelItems} />
    </>
  )
}

/** ?fx=off — 후처리(블룸·SMAA·색 보정)를 끔 (실기기 문제 진단용) */
const FX_ON = typeof location === 'undefined' || new URLSearchParams(location.search).get('fx') !== 'off'

const PORTRAIT = typeof window !== 'undefined' && window.innerHeight > window.innerWidth

export default function MapScene(props: MapSceneProps) {
  const [dpr, monitor] = useAdaptiveDpr()
  return (
    <Canvas
      className="map-canvas"
      frameloop={props.mode === 'hidden' ? 'never' : 'always'}
      dpr={dpr}
      camera={{ fov: 45, near: 1, far: 120000, position: [0, TOP_H, TOP_H * 0.32] }}
      gl={{ antialias: true, powerPreference: 'high-performance', reversedDepthBuffer: true }}
    >
      {monitor}
      <PanelViewOffset />
      <World {...props} />
      {/* 블룸(달 헤일로·밝은 별) — 하늘을 올려다볼 때만 (지도에선 비용 아낌) */}
      {(props.mode === 'ground' || props.mode === 'descent') && FX_ON && (
        // MSAA(multisampling)는 끔 — 역방향 깊이 버퍼·블룸 밉맵과 겹쳐 실기기에서 흰 사각형 깜빡임 의심 → 후처리 SMAA로 계단 제거
        <EffectComposer multisampling={0} enableNormalPass={false}>
          <SMAA />
          <Bloom mipmapBlur luminanceThreshold={0.62} luminanceSmoothing={0.2} intensity={0.55} radius={0.7} />
          {/* 색 보정: 살짝 대비·채도를 올려 물 빠진 느낌 없애고, 가장자리를 어둡게 모아 시선을 가운데로 */}
          <BrightnessContrast brightness={-0.01} contrast={0.12} />
          <HueSaturation saturation={0.1} />
          {/* 세로(모바일) 화면에선 비네트가 위아래를 검은 띠처럼 누름 → 가로 화면에서만 */}
          <Vignette offset={0.32} darkness={PORTRAIT ? 0 : 0.42} />
        </EffectComposer>
      )}
    </Canvas>
  )
}

