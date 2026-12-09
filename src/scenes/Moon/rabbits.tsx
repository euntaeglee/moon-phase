/**
 * 달토끼 — 몇 마리가 저중력으로 둥실둥실 뛰어다니고(착지하면 먼지가 포물선으로 흩어짐), 쉬고, 걷는다.
 * 착지점 앞엔 떡이 담긴 절구 곁에 앉아 있는 토끼 한 마리 (옛이야기).
 * 모델: "Hare (animated)" by bluekiwi.dog, CC BY 4.0 (Sketchfab) — public/assets/CREDITS.md.
 *   대기·걷기·달리기 애니메이션 포함. 달빛 토끼처럼 은빛 아이보리로 색을 바꾸고, 털 느낌은 sheen으로.
 * 좌표: x = 동, y = 위, z = 남 (m). 방향 h: 진행 = (sin h, 0, −cos h) — 플레이어와 같은 규약.
 */
import { useFrame } from '@react-three/fiber'
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { type GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { TOKENS } from '../../styles/tokens'
import type { Terrain } from './terrain'

const G = 1.62
const N_WANDER = 5
const FLEE_R = 6
const FAR_R = 140
/** 토끼 키(귀 끝까지, m) */
const HEIGHT = 0.62
const DUST_MAX = 400

interface Ref2 {
  x: number
  z: number
}
interface Player extends Ref2 {
  yaw: number
}

type Clip = 'idle' | 'walk' | 'run'
type Mode = 'rest' | 'walk' | 'hop'
interface Bunny {
  x: number
  z: number
  /** 땅 위 높이 (곡률 기준이 바뀌어도 튀지 않게 지면 기준) */
  hy: number
  vy: number
  h: number
  /** 몸이 실제로 향하는 방향 (부드럽게 h를 따라감) */
  face: number
  speed: number
  mode: Mode
  /** 이 모드에서 남은 시간 / 뜀 횟수 */
  timer: number
  hops: number
  flee: boolean
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a)
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

let hareP: Promise<GLTF | null> | null = null
function loadHare() {
  hareP ??= new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}assets/moon/hare.glb`).catch(() => null)
  return hareP
}

/** 원본은 털 색을 emissive 텍스처로 칠해 둠 → 조명 받는 재질로 바꾸고 은빛 아이보리로 */
function moonFur(src: THREE.MeshStandardMaterial) {
  const map = src.emissiveMap ?? src.map
  const m = new THREE.MeshPhysicalMaterial({
    map,
    color: new THREE.Color(TOKENS.moon),
    roughness: 0.82,
    sheen: 1,
    sheenRoughness: 0.45,
    sheenColor: new THREE.Color(TOKENS.halo),
    side: THREE.DoubleSide,
  })
  m.onBeforeCompile = (sh) => {
    // 갈색 털 → 무늬는 살리고 채도를 빼서 밝게 (달빛 토끼)
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
       float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
       diffuseColor.rgb = mix(diffuseColor.rgb, vec3(pow(lum, 0.7) * 1.08), 0.72);`,
    )
  }
  return m
}

interface Inst {
  root: THREE.Group
  mixer: THREE.AnimationMixer
  act: Record<Clip, THREE.AnimationAction | null>
  cur: Clip | null
}

function makeInst(g: GLTF, mats: Map<THREE.Material, THREE.Material>, scale: number, lift: number): Inst {
  const model = cloneSkinned(g.scene) as THREE.Object3D
  model.traverse((o) => {
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    m.castShadow = true
    m.receiveShadow = true
    m.frustumCulled = false
    const old = m.material as THREE.MeshStandardMaterial
    let nm = mats.get(old)
    if (!nm) {
      nm = old.emissiveMap ? moonFur(old) : old
      mats.set(old, nm)
    }
    m.material = nm
  })
  const inner = new THREE.Group()
  inner.rotation.y = Math.PI // 모델은 +z를 봄 → −z가 앞
  inner.scale.setScalar(scale)
  inner.position.y = lift
  inner.add(model)
  const root = new THREE.Group()
  root.add(inner)
  const mixer = new THREE.AnimationMixer(model)
  const find = (k: string) => {
    const c = g.animations.find((a) => a.name.toLowerCase().includes(k))
    return c ? mixer.clipAction(c) : null
  }
  return { root, mixer, act: { idle: find('idle'), walk: find('walk'), run: find('run') }, cur: null }
}

function play(inst: Inst, clip: Clip, fade = 0.35, ts = 1) {
  const a = inst.act[clip]
  if (!a) return
  a.timeScale = ts
  if (inst.cur === clip) return
  const prev = inst.cur ? inst.act[inst.cur] : null
  a.reset().setEffectiveWeight(1).play()
  if (prev) a.crossFadeFrom(prev, fade, false)
  inst.cur = clip
}

function dustTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const x = c.getContext('2d')!
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  x.fillStyle = g
  x.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(c)
}

export default function Rabbits({
  terrain,
  center,
  player,
}: {
  terrain: Terrain
  center: RefObject<Ref2 & { ready: boolean }>
  player: RefObject<Player>
}) {
  const [gltf, setGltf] = useState<GLTF | null>(null)
  useEffect(() => {
    let live = true
    loadHare().then((g) => live && setGltf(g))
    return () => {
      live = false
    }
  }, [])

  const res = useMemo(() => {
    const stone = new THREE.MeshStandardMaterial({ color: TOKENS.paving, roughness: 0.85, side: THREE.DoubleSide })
    const wood = new THREE.MeshStandardMaterial({ color: TOKENS.facadeSand, roughness: 0.75 })
    const rice = new THREE.MeshPhysicalMaterial({ color: TOKENS.moon, roughness: 0.5, sheen: 0.6, sheenColor: new THREE.Color(TOKENS.halo) })
    // 절구: 돌린 단면 (속이 팬 그릇)
    const prof = [
      [0.0, 0.0], [0.27, 0.0], [0.25, 0.12], [0.3, 0.38], [0.3, 0.44], [0.24, 0.42], [0.2, 0.18], [0.0, 0.18],
    ].map(([x, y]) => new THREE.Vector2(x, y))
    const mortarGeo = new THREE.LatheGeometry(prof, 36)
    const pestleGeo = new THREE.CylinderGeometry(0.03, 0.045, 0.9, 14)
    pestleGeo.translate(0, 0.45, 0)
    const riceGeo = new THREE.SphereGeometry(0.2, 24, 12)
    riceGeo.scale(1, 0.45, 1)
    const dustGeo = new THREE.BufferGeometry()
    dustGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DUST_MAX * 3), 3))
    dustGeo.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(DUST_MAX), 1))
    const dustMat = new THREE.PointsMaterial({
      color: TOKENS.regolith,
      map: dustTexture(),
      size: 0.06,
      transparent: true,
      depthWrite: false,
      opacity: 0.9,
    })
    return { stone, wood, rice, mortarGeo, pestleGeo, riceGeo, dustGeo, dustMat }
  }, [])
  useEffect(
    () => () => {
      res.dustMat.map?.dispose()
      Object.values(res).forEach((r) => (r as { dispose?: () => void }).dispose?.())
    },
    [res],
  )

  const root = useRef<THREE.Group>(null)
  const dustRef = useRef<THREE.Points>(null)
  const S = useRef<{
    bunnies: Bunny[]
    insts: Inst[]
    sitter: Inst | null
    mortar: { x: number; z: number; h: number } | null
    props: THREE.Object3D | null
    dust: { p: Float32Array; v: Float32Array; life: Float32Array; n: number }
  }>({ bunnies: [], insts: [], sitter: null, mortar: null, props: null, dust: { p: new Float32Array(DUST_MAX * 3), v: new Float32Array(DUST_MAX * 3), life: new Float32Array(DUST_MAX), n: 0 } })

  // 인스턴스 만들기 (모델이 오면)
  useEffect(() => {
    const r = root.current
    if (!r || !gltf) return
    const st = S.current
    const box = new THREE.Box3().setFromObject(gltf.scene)
    const scale = HEIGHT / Math.max(1e-6, box.max.y - box.min.y)
    const lift = -box.min.y * scale
    const mats = new Map<THREE.Material, THREE.Material>()
    for (let i = 0; i < N_WANDER; i++) {
      const it = makeInst(gltf, mats, scale * rnd(0.85, 1.1), lift)
      it.root.visible = false
      r.add(it.root)
      st.insts.push(it)
      it.mixer.setTime(Math.random() * 2)
    }
    st.sitter = makeInst(gltf, mats, scale, lift)
    st.sitter.root.visible = false
    r.add(st.sitter.root)
    play(st.sitter, 'idle', 0)
    // 절구 + 떡 + 기대 놓은 공이
    const props = new THREE.Group()
    const mortar = new THREE.Mesh(res.mortarGeo, res.stone)
    const rice = new THREE.Mesh(res.riceGeo, res.rice)
    rice.position.y = 0.36
    const pestle = new THREE.Mesh(res.pestleGeo, res.wood)
    pestle.position.set(0.05, 0.3, 0)
    pestle.rotation.z = -0.42
    for (const o of [mortar, rice, pestle]) {
      o.castShadow = o.receiveShadow = true
      props.add(o)
    }
    props.visible = false
    r.add(props)
    st.props = props
    return () => {
      st.insts.forEach((it) => {
        it.mixer.stopAllAction()
        r.remove(it.root)
      })
      if (st.sitter) r.remove(st.sitter.root)
      r.remove(props)
      mats.forEach((m, k) => m !== k && m.dispose())
      st.insts = []
      st.sitter = null
      st.bunnies = []
      st.mortar = null
    }
  }, [gltf, res])

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const st = S.current
    const c = center.current
    const p = player.current
    if (!c?.ready || !p || !st.insts.length || !st.sitter || !st.props) return
    const ground = (x: number, z: number) => terrain.height(x, z, 0, c.x, c.z)
    const D = st.dust
    const puff = (x: number, y: number, z: number, n: number, strength: number) => {
      for (let k = 0; k < n; k++) {
        const i = D.n++ % DUST_MAX
        const a = Math.random() * Math.PI * 2, sp = rnd(0.15, 0.6) * strength
        D.p.set([x + Math.cos(a) * 0.08, y + 0.02, z + Math.sin(a) * 0.08], i * 3)
        D.v.set([Math.cos(a) * sp, rnd(0.25, 0.8) * strength, Math.sin(a) * sp], i * 3)
        D.life[i] = 1
      }
    }

    // 처음: 시선 앞쪽에 절구 토끼와 두 마리, 나머지는 흩어 놓기
    if (!st.mortar) {
      // 첫 장면: 바로 앞 4 m에 절구와 토끼 (지구 쪽 하늘 아래)
      const a = p.yaw + 0.16
      const mx = p.x + Math.sin(a) * 4.3, mz = p.z - Math.cos(a) * 4.3
      st.mortar = { x: mx, z: mz, h: p.yaw }
      st.bunnies = Array.from({ length: N_WANDER }, (_, i) => {
        const near = i < 2
        const ang = near ? p.yaw + (i ? -0.5 : -0.3) : rnd(0, Math.PI * 2)
        const d = near ? (i ? 12 : 5) : rnd(22, 70)
        const h = rnd(0, 6.28)
        return { x: p.x + Math.sin(ang) * d, z: p.z - Math.cos(ang) * d, hy: 0, vy: 0, h, face: h, speed: 0, mode: 'rest' as Mode, timer: rnd(0.5, 3), hops: 0, flee: false }
      })
    }

    // 절구 곁에 앉은 토끼
    const M = st.mortar
    const mg = ground(M.x, M.z)
    st.props.visible = true
    st.props.position.set(M.x, mg - 0.03, M.z)
    st.props.rotation.y = -M.h
    // 토끼는 절구 오른쪽(처음 시선 기준)에 앉아 절구를 보며 고개를 살짝 이쪽으로 — 얼굴이 보이게
    const fx = Math.sin(M.h), fz = -Math.cos(M.h)
    const rx = Math.cos(M.h), rz = Math.sin(M.h)
    const sx = M.x + rx * 0.62, sz = M.z + rz * 0.62
    const lx = -rx * 0.8 - fx * 0.6, lz = -rz * 0.8 - fz * 0.6
    const sit = st.sitter
    sit.root.visible = true
    sit.root.position.set(sx, ground(sx, sz), sz)
    sit.root.rotation.y = -Math.atan2(lx, -lz)
    sit.mixer.update(dt * 0.8)

    // 돌아다니는 토끼들
    st.bunnies.forEach((b, i) => {
      const it = st.insts[i]
      const dx = b.x - p.x, dz = b.z - p.z
      const dist = Math.hypot(dx, dz)
      if (dist > FAR_R) {
        // 멀어지면 가끔 다른 곳에 나타남
        const ang = rnd(0, Math.PI * 2), d = rnd(35, 80)
        Object.assign(b, { x: p.x + Math.sin(ang) * d, z: p.z - Math.cos(ang) * d, hy: 0, vy: 0, mode: 'rest', timer: rnd(1, 4), hops: 0 })
      }
      if (dist < FLEE_R && !b.flee) {
        b.flee = true
        b.mode = 'hop'
        b.hops = Math.floor(rnd(4, 7))
        b.h = Math.atan2(dx, -dz) + rnd(-0.4, 0.4)
        b.timer = 0
      }
      const airborne = b.hy > 0
      if (!airborne) {
        b.timer -= dt
        if (b.mode === 'rest') {
          b.speed = 0
          play(it, 'idle', 0.5, 0.8)
          if (b.timer <= 0) {
            const r = Math.random()
            b.h += rnd(-1.6, 1.6)
            if (r < 0.35) {
              b.mode = 'walk'
              b.timer = rnd(1.5, 4)
            } else {
              b.mode = 'hop'
              b.hops = Math.floor(rnd(2, 7))
            }
          }
        } else if (b.mode === 'walk') {
          b.speed = 0.32
          play(it, 'walk', 0.4, 0.8)
          b.h += Math.sin(performance.now() / 900 + i) * dt * 0.4
          b.x += Math.sin(b.h) * b.speed * dt
          b.z += -Math.cos(b.h) * b.speed * dt
          if (b.timer <= 0) {
            b.mode = 'rest'
            b.timer = rnd(2, 6)
          }
        } else if (b.hops > 0) {
          // 한 번 뜀: 위로 1.1~1.7 m/s → 1.4~2초 둥실
          b.hops--
          b.vy = b.flee ? 1.7 : rnd(1.05, 1.4)
          b.speed = b.flee ? 2.6 : rnd(0.9, 1.4)
          if (!b.flee) b.h += rnd(-0.45, 0.45)
          b.hy = 0.001
          puff(b.x, ground(b.x, b.z), b.z, 5, 0.6)
        } else {
          b.mode = 'rest'
          b.flee = false
          b.timer = rnd(2, 6)
        }
      }
      if (b.hy > 0) {
        // 체공 시간 동안 달리기 동작 한 번 (느긋하게)
        play(it, 'run', 0.25, b.flee ? 1.0 : 0.62)
        b.vy -= G * dt
        b.hy += b.vy * dt
        b.x += Math.sin(b.h) * b.speed * dt
        b.z += -Math.cos(b.h) * b.speed * dt
        if (b.hy <= 0) {
          b.hy = 0
          puff(b.x, ground(b.x, b.z), b.z, 14, b.flee ? 1.3 : 1)
        }
      }
      b.face += wrap(b.h - b.face) * (1 - Math.exp(-dt * 5))
      it.root.visible = true
      it.root.position.set(b.x, ground(b.x, b.z) + b.hy, b.z)
      // 뛸 땐 몸이 진행 방향으로 살짝 기울었다가 착지 전 고개를 듦
      it.root.rotation.set(b.hy > 0 ? THREE.MathUtils.clamp(-b.vy * 0.12, -0.18, 0.18) : 0, -b.face, 0, 'YXZ')
      it.mixer.update(dt)
    })

    // 먼지: 진공이라 공기 저항 없이 포물선으로 떨어지고 땅에 닿으면 사라짐
    const pos = res.dustGeo.getAttribute('position') as THREE.BufferAttribute
    const P = pos.array as Float32Array
    let alive = 0
    for (let i = 0; i < DUST_MAX; i++) {
      if (D.life[i] <= 0) {
        P[i * 3 + 1] = -1e5
        continue
      }
      alive++
      D.v[i * 3 + 1] -= G * dt
      D.p[i * 3] += D.v[i * 3] * dt
      D.p[i * 3 + 1] += D.v[i * 3 + 1] * dt
      D.p[i * 3 + 2] += D.v[i * 3 + 2] * dt
      if (D.v[i * 3 + 1] < 0 && D.p[i * 3 + 1] < ground(D.p[i * 3], D.p[i * 3 + 2])) D.life[i] = 0
      P[i * 3] = D.p[i * 3]
      P[i * 3 + 1] = D.p[i * 3 + 1]
      P[i * 3 + 2] = D.p[i * 3 + 2]
    }
    pos.needsUpdate = true
    if (dustRef.current) dustRef.current.visible = alive > 0
  })

  return (
    <group ref={root}>
      <points ref={dustRef} geometry={res.dustGeo} material={res.dustMat} frustumCulled={false} />
    </group>
  )
}
