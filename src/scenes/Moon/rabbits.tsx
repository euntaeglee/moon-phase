/**
 * 달토끼 — 몇 마리가 저중력으로 둥실둥실 뛰어다니고, 한 마리는 절구에 떡을 찧는다 (옛이야기).
 * 모델은 타원체 몇 개로 만든 절차적 로우폴리 (외부 에셋 없음). 가까이 가면 도망간다.
 * 좌표: x = 동, y = 위, z = 남 (m). 방향 h: 진행 = (sin h, 0, −cos h) — 플레이어와 같은 규약.
 */
import { useFrame } from '@react-three/fiber'
import { type RefObject, useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { TOKENS } from '../../styles/tokens'
import type { Terrain } from './terrain'

const G = 1.62
const N_WANDER = 4
const FLEE_R = 6
const FAR_R = 140

interface Ref2 {
  x: number
  z: number
}
interface Player extends Ref2 {
  yaw: number
}

interface Bunny {
  x: number
  z: number
  /** 땅 위 높이 (곡률 기준이 바뀌어도 튀지 않게 지면 기준으로 저장) */
  hy: number
  vy: number
  h: number
  speed: number
  /** 남은 뜀 횟수 · 쉬는 시간 */
  hops: number
  rest: number
  phase: number
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a)

function bunnyMesh(fur: THREE.Material, dark: THREE.Material, nose: THREE.Material, geo: THREE.SphereGeometry) {
  const g = new THREE.Group()
  const part = (m: THREE.Material, s: [number, number, number], p: [number, number, number], r: [number, number, number] = [0, 0, 0], parent: THREE.Object3D = g) => {
    const o = new THREE.Mesh(geo, m)
    o.scale.set(...s)
    o.position.set(...p)
    o.rotation.set(...r)
    o.castShadow = true
    o.receiveShadow = true
    parent.add(o)
    return o
  }
  const body = new THREE.Group()
  g.add(body)
  body.name = 'body'
  part(fur, [0.2, 0.19, 0.27], [0, 0.22, 0.02], [0, 0, 0], body)
  part(fur, [0.19, 0.18, 0.19], [0, 0.2, 0.14], [0, 0, 0], body)
  part(fur, [0.07, 0.07, 0.07], [0, 0.27, 0.31], [0, 0, 0], body) // 꼬리
  const head = new THREE.Group()
  head.name = 'head'
  head.position.set(0, 0.36, -0.2)
  body.add(head)
  part(fur, [0.12, 0.11, 0.14], [0, 0, -0.02], [0, 0, 0], head)
  part(fur, [0.075, 0.065, 0.08], [0, -0.035, -0.12], [0, 0, 0], head) // 주둥이
  part(dark, [0.018, 0.022, 0.018], [0.07, 0.025, -0.1], [0, 0, 0], head)
  part(dark, [0.018, 0.022, 0.018], [-0.07, 0.025, -0.1], [0, 0, 0], head)
  part(nose, [0.016, 0.012, 0.012], [0, -0.02, -0.195], [0, 0, 0], head)
  for (const sx of [1, -1]) {
    const ear = new THREE.Group()
    ear.name = sx > 0 ? 'earR' : 'earL'
    ear.position.set(0.045 * sx, 0.08, 0.02)
    ear.rotation.set(0.25, 0, -0.12 * sx)
    head.add(ear)
    part(fur, [0.035, 0.17, 0.06], [0, 0.15, 0], [0, 0, 0], ear)
    part(nose, [0.018, 0.13, 0.03], [0, 0.15, -0.035], [0, 0, 0], ear)
  }
  const hind = new THREE.Group()
  hind.name = 'hind'
  hind.position.set(0, 0.06, 0.16)
  body.add(hind)
  part(fur, [0.05, 0.035, 0.13], [0.1, -0.03, -0.02], [0, 0, 0], hind)
  part(fur, [0.05, 0.035, 0.13], [-0.1, -0.03, -0.02], [0, 0, 0], hind)
  part(fur, [0.04, 0.06, 0.045], [0.07, 0.05, -0.13], [0, 0, 0], body)
  part(fur, [0.04, 0.06, 0.045], [-0.07, 0.05, -0.13], [0, 0, 0], body)
  return g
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
  const res = useMemo(() => {
    const geo = new THREE.SphereGeometry(1, 14, 10)
    const fur = new THREE.MeshStandardMaterial({ color: TOKENS.moon, roughness: 0.92 })
    const dark = new THREE.MeshStandardMaterial({ color: TOKENS.ink0, roughness: 0.3 })
    const nose = new THREE.MeshStandardMaterial({ color: TOKENS.dusk, roughness: 0.8 })
    const stone = new THREE.MeshStandardMaterial({ color: TOKENS.paving, roughness: 0.85, side: THREE.DoubleSide })
    const wood = new THREE.MeshStandardMaterial({ color: TOKENS.facadeSand, roughness: 0.8 })
    // 절구: 돌린 단면 (속이 팬 그릇)
    const prof = [
      [0.0, 0.18], [0.2, 0.18], [0.24, 0.42], [0.3, 0.44], [0.3, 0.38], [0.25, 0.12], [0.27, 0.0], [0.0, 0.0],
    ].map(([x, y]) => new THREE.Vector2(x, y))
    const mortarGeo = new THREE.LatheGeometry(prof.reverse(), 28)
    mortarGeo.computeVertexNormals()
    const pestleGeo = new THREE.CylinderGeometry(0.035, 0.05, 0.85, 12)
    pestleGeo.translate(0, 0.425, 0)
    return { geo, fur, dark, nose, stone, wood, mortarGeo, pestleGeo }
  }, [])
  useEffect(
    () => () => {
      Object.values(res).forEach((r) => (r as { dispose?: () => void }).dispose?.())
    },
    [res],
  )

  const root = useRef<THREE.Group>(null)
  const S = useRef<{
    bunnies: Bunny[]
    meshes: THREE.Group[]
    mortar: { x: number; z: number; h: number } | null
    pounder: THREE.Group | null
    mortarMesh: THREE.Mesh | null
    pestle: THREE.Mesh | null
    t: number
  }>({ bunnies: [], meshes: [], mortar: null, pounder: null, mortarMesh: null, pestle: null, t: 0 })

  // 메시 만들기
  useEffect(() => {
    const r = root.current
    if (!r) return
    const st = S.current
    for (let i = 0; i < N_WANDER; i++) {
      const m = bunnyMesh(res.fur, res.dark, res.nose, res.geo)
      m.visible = false
      r.add(m)
      st.meshes.push(m)
    }
    st.pounder = bunnyMesh(res.fur, res.dark, res.nose, res.geo)
    st.pounder.visible = false
    r.add(st.pounder)
    st.mortarMesh = new THREE.Mesh(res.mortarGeo, res.stone)
    st.pestle = new THREE.Mesh(res.pestleGeo, res.wood)
    for (const o of [st.mortarMesh, st.pestle]) {
      o.castShadow = o.receiveShadow = true
      o.visible = false
      r.add(o)
    }
    return () => {
      st.meshes.forEach((m) => r.remove(m))
      if (st.pounder) r.remove(st.pounder)
      if (st.mortarMesh) r.remove(st.mortarMesh)
      if (st.pestle) r.remove(st.pestle)
      st.meshes = []
      st.bunnies = []
      st.mortar = null
    }
  }, [res])

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const st = S.current
    const c = center.current
    const p = player.current
    if (!c?.ready || !p || !st.meshes.length) return
    st.t += dt
    const ground = (x: number, z: number) => terrain.height(x, z, 0, c.x, c.z)

    // 처음: 시선 앞쪽에 절구 토끼와 두 마리, 나머지는 흩어 놓기
    if (!st.mortar) {
      const a = p.yaw + 0.45
      const mx = p.x + Math.sin(a) * 9, mz = p.z - Math.cos(a) * 9
      st.mortar = { x: mx, z: mz, h: p.yaw + Math.PI * 0.85 }
      st.bunnies = Array.from({ length: N_WANDER }, (_, i) => {
        const near = i < 2
        const ang = near ? p.yaw + (i ? -0.5 : 0.25) : rnd(0, Math.PI * 2)
        const d = near ? (i ? 14 : 6) : rnd(25, 70)
        return { x: p.x + Math.sin(ang) * d, z: p.z - Math.cos(ang) * d, hy: 0, vy: 0, h: rnd(0, 6.28), speed: 0, hops: 0, rest: rnd(0.3, 2.5), phase: rnd(0, 6.28) }
      })
    }

    // 절구 + 떡 찧는 토끼
    const M = st.mortar
    const mg = ground(M.x, M.z)
    st.mortarMesh!.visible = st.pestle!.visible = st.pounder!.visible = true
    st.mortarMesh!.position.set(M.x, mg - 0.02, M.z)
    const beat = (st.t * 0.55) % 1 // 저중력이라 느긋하게
    const lift = beat < 0.7 ? Math.sin((beat / 0.7) * Math.PI * 0.5) : 1 - ((beat - 0.7) / 0.3) ** 2
    const fx = Math.sin(M.h), fz = -Math.cos(M.h)
    const bx = M.x - fx * 0.48, bz = M.z - fz * 0.48
    const pd = st.pounder!
    pd.position.set(bx, ground(bx, bz), bz)
    pd.rotation.set(0, -M.h, 0)
    const pb = pd.getObjectByName('body')!
    pb.rotation.x = 0.95 + lift * 0.15 // 뒷발로 서서
    pb.position.set(0, 0.04, 0.1)
    pd.getObjectByName('head')!.rotation.x = -0.75 - lift * 0.1
    st.pestle!.position.set(M.x - fx * 0.12, mg + 0.22 + lift * 0.55, M.z - fz * 0.12)
    st.pestle!.rotation.set(-0.25 * fz, 0, 0.25 * fx)
    for (const n of ['earL', 'earR']) pd.getObjectByName(n)!.rotation.x = 0.25 + Math.sin(st.t * 3.4) * 0.06 + lift * 0.2

    // 돌아다니는 토끼들
    st.bunnies.forEach((b, i) => {
      const m = st.meshes[i]
      const dx = b.x - p.x, dz = b.z - p.z
      const dist = Math.hypot(dx, dz)
      if (dist > FAR_R) {
        // 멀어지면 가끔 다른 곳에 나타남
        const ang = rnd(0, Math.PI * 2), d = rnd(35, 80)
        Object.assign(b, { x: p.x + Math.sin(ang) * d, z: p.z - Math.cos(ang) * d, hy: 0, vy: 0, hops: 0, rest: rnd(1, 4) })
      }
      const flee = dist < FLEE_R
      const onGround = b.hy <= 0
      if (onGround) {
        b.hy = 0
        b.vy = 0
        if (flee && b.hops < 3) {
          b.h = Math.atan2(dx, -dz) + rnd(-0.4, 0.4)
          b.hops = Math.floor(rnd(4, 7))
          b.rest = 0
        }
        if (b.rest > 0) {
          b.rest -= dt
          b.speed = 0
        } else if (b.hops > 0) {
          // 한 번 뜀: 위로 1.2~1.6 m/s → 1.5~2초 둥실
          b.hops--
          b.vy = flee ? 1.7 : rnd(1.1, 1.5)
          b.speed = flee ? 2.6 : rnd(0.9, 1.4)
          b.h += rnd(-0.5, 0.5)
          b.hy = 0.001
          if (!b.hops) b.rest = rnd(1.5, 5)
        } else {
          b.hops = Math.floor(rnd(1, 6))
          b.h += rnd(-1.4, 1.4)
        }
      }
      if (b.hy > 0) {
        b.vy -= G * dt
        b.hy += b.vy * dt
        b.x += Math.sin(b.h) * b.speed * dt
        b.z += -Math.cos(b.h) * b.speed * dt
        if (b.hy <= 0) b.hy = 0
      }
      const air = b.hy > 0
      m.visible = true
      m.position.set(b.x, ground(b.x, b.z) + b.hy, b.z)
      m.rotation.set(0, -b.h, 0)
      const body = m.getObjectByName('body')!
      body.rotation.x = air ? THREE.MathUtils.clamp(b.vy * 0.22, -0.35, 0.35) : 0
      body.scale.set(1, air ? 0.94 : 1 + Math.sin(st.t * 2 + b.phase) * 0.015, air ? 1.08 : 1)
      const head = m.getObjectByName('head')!
      head.rotation.x = air ? 0 : -0.15 + Math.max(0, Math.sin(st.t * 0.7 + b.phase)) * 0.35 // 가끔 고개 숙여 냄새 맡기
      head.rotation.y = air ? 0 : Math.sin(st.t * 0.4 + b.phase * 2) * 0.4
      m.getObjectByName('hind')!.rotation.x = air ? -0.6 * Math.max(0, -b.vy + 1) * 0.5 : 0
      const earBack = air ? 0.55 : 0.25 + (flee ? 0.3 : 0)
      const tw = Math.sin(st.t * 5 + b.phase) > 0.96 ? 0.25 : 0
      m.getObjectByName('earL')!.rotation.x = earBack + tw
      m.getObjectByName('earR')!.rotation.x = earBack
    })
  })

  return <group ref={root} />
}
