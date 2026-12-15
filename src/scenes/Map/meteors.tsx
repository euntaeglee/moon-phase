/**
 * 1인칭 하늘의 유성 — 실제 유성우 달력(src/astro/meteors)대로.
 * - 빈도: (산발 + 활동 중인 유성우의 보이는 시간당 개수) × 보기 배율. 해가 지고 맑을 때만 (별 밝기·운량을 따름)
 * - 유성우 유성은 복사점에서 사방으로 퍼지는 방향, 복사점 가까운 것은 짧게. 속도(km/s)에 따라 빠르기·색
 * - 밝기는 집단 지수로 뽑음 → 대부분 희미, 가끔 밝은 것(머리 번쩍 + 흔적)
 * - 실제 하늘 전체가 아니라 지금 보는 시야 안에 생기게 (안 보이는 곳에 떨어지는 건 의미 없어서)
 */
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { MeteorSky } from '../../astro/meteors'
import { meteorSkyFrag, meteorSkyVert } from '../../shaders/ground'
import { TOKENS } from '../../styles/tokens'
import type { StarUniforms } from './ground'

/**
 * 화면 빈도 = (BASE_HR + 실제 시간당 개수 × BOOST) / 3600 per 초.
 * 산발만 있는 밤 ~20초에 하나, 쌍둥이자리 극대 ~3초에 하나 — '가끔' 보이게 하는 연출 (실제 수는 패널에)
 */
export const METEOR_BASE_HR = 120
export const METEOR_BOOST = 10
const MAX_PER_S = 0.5
/** 생성이 실패하면(시야에 하늘이 없음 등) 이만큼 동안 다음 프레임에 다시 시도 */
const RETRY_S = 2
const POOL = 4
const SEG = 12
const DEG = Math.PI / 180

interface Live {
  t: number
  dur: number
  train: number
  /** 시작 방향(꼬리 끝)·진행 축(대원 회전축)·총 길이(rad) */
  p0: THREE.Vector3
  axis: THREE.Vector3
  len: number
  trail: number
  width: number
  head: number
  bright: number
}

const v = () => new THREE.Vector3()

export default function Meteors({ sky, starU, cover, active, reducedMotion }: { sky: MeteorSky; starU: StarUniforms; cover: number; active: boolean; reducedMotion?: boolean }) {
  const pool = useMemo(
    () =>
      Array.from({ length: POOL }, () => {
        const g = new THREE.BufferGeometry()
        const pos = new Float32Array((SEG + 1) * 2 * 3)
        const uv = new Float32Array((SEG + 1) * 2 * 2)
        const idx: number[] = []
        for (let i = 0; i <= SEG; i++) {
          uv.set([i / SEG, -1, i / SEG, 1], i * 4)
          if (i < SEG) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)
        }
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
        g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
        g.setIndex(idx)
        g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2)
        const mat = new THREE.ShaderMaterial({
          vertexShader: meteorSkyVert,
          fragmentShader: meteorSkyFrag,
          uniforms: { uColor: { value: new THREE.Color() }, uAlpha: { value: 0 }, uHead: { value: 1 }, uTrain: { value: 0 } },
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          toneMapped: false,
        })
        return { g, mat, live: null as Live | null }
      }),
    [],
  )
  useEffect(
    () => () => {
      for (const p of pool) {
        p.g.dispose()
        p.mat.dispose()
      }
    },
    [pool],
  )
  const meshes = useRef<(THREE.Mesh | null)[]>([])
  const tmp = useMemo(() => ({ a: v(), b: v(), c: v(), d: v(), q: new THREE.Quaternion(), warm: new THREE.Color(TOKENS.dusk).lerp(new THREE.Color(TOKENS.halo), 0.45), white: new THREE.Color(TOKENS.moon), cool: new THREE.Color(TOKENS.cool) }), [])
  const skyRef = useRef(sky)
  const pending = useRef(0)
  skyRef.current = sky

  useFrame(({ camera }, dtRaw) => {
    const dt = Math.min(dtRaw, 0.1)
    const S = skyRef.current
    // 밤(별이 보이는 정도)·맑음 → 밝기와 빈도
    const night = active && !reducedMotion ? starU.uOpacity.value : 0
    const clear = Math.pow(1 - Math.min(1, cover), 1.5)
    const vis = Math.min(1, night * 1.6) * (0.4 + 0.6 * clear)
    // 생성
    const showers = S.showers.filter((s) => s.hr > 0.05)
    const total = S.sporadicHr + showers.reduce((n, s) => n + s.hr, 0)
    const rate = Math.min(MAX_PER_S, (METEOR_BASE_HR + total * METEOR_BOOST) / 3600) * THREE.MathUtils.smoothstep(night, 0.15, 0.5) * clear
    // 프레임이 느려도 빈도는 그대로 (dt를 자르지 않은 값으로)
    if (rate > 0 && Math.random() < 1 - Math.exp(-rate * Math.min(dtRaw, 1))) pending.current = RETRY_S
    if (pending.current > 0) {
      pending.current -= dt
      const slot = pool.find((p) => !p.live)
      if (slot) {
        let pick = Math.random() * total
        const sh = showers.find((s) => (pick -= s.hr) < 0) ?? null
        if (spawn(slot, sh ? { radiant: sh.radiant, r: sh.shower.r, v: sh.shower.v } : { radiant: null, r: 3, v: S.sporadicV }, camera as THREE.PerspectiveCamera)) pending.current = 0
      }
    }
    // 갱신
    for (let k = 0; k < POOL; k++) {
      const p = pool[k]
      const m = meshes.current[k]
      if (!m) continue
      m.position.copy(camera.position)
      const L = p.live
      if (!L) {
        m.visible = false
        continue
      }
      L.t += dt
      const end = L.dur + L.train
      if (L.t >= end || vis <= 0.01) {
        p.live = null
        m.visible = false
        continue
      }
      m.visible = true
      const u = p.mat.uniforms
      const zoom = Math.max(1, starU.uZoom.value)
      let a0: number, a1: number, alpha: number
      if (L.t < L.dur) {
        const s = L.t / L.dur
        a1 = L.len * s
        a0 = Math.max(0, a1 - L.trail * Math.min(1, s * 2.5))
        // 밝기 곡선: 빨리 밝아지고 끝에서 사그라듦, 밝은 것은 끝에서 한 번 번쩍
        alpha = Math.pow(Math.sin(Math.PI * Math.pow(s, 0.75)), 0.7) * L.bright
        u.uHead.value = L.head * (1 + (L.head > 1.2 ? 1.6 * Math.exp(-Math.pow((s - 0.8) * 9, 2)) : 0))
        u.uTrain.value = 0
      } else {
        const s = (L.t - L.dur) / L.train
        a1 = L.len * 0.92
        a0 = L.len * 0.25
        alpha = (1 - s) * (1 - s) * 0.6 * L.bright
        u.uTrain.value = 1
      }
      u.uAlpha.value = alpha * vis
      // 꼭짓점: p0를 axis로 각도만큼 돌린 방향 ± 폭
      const pos = p.g.attributes.position.array as Float32Array
      const w = (L.width * (L.t < L.dur ? 1 : 1.8)) / zoom
      for (let i = 0; i <= SEG; i++) {
        const ang = a0 + ((a1 - a0) * i) / SEG
        const d = tmp.a.copy(L.p0).applyQuaternion(tmp.q.setFromAxisAngle(L.axis, ang))
        // 폭 방향 = 진행축 (호에 수직이면서 하늘 구 접평면 위)
        const side = tmp.b.copy(L.axis).multiplyScalar(w)
        pos[i * 6] = d.x - side.x
        pos[i * 6 + 1] = d.y - side.y
        pos[i * 6 + 2] = d.z - side.z
        pos[i * 6 + 3] = d.x + side.x
        pos[i * 6 + 4] = d.y + side.y
        pos[i * 6 + 5] = d.z + side.z
      }
      p.g.attributes.position.needsUpdate = true
    }
  })

  function spawn(slot: (typeof pool)[number], src: { radiant: [number, number, number] | null; r: number; v: number }, cam: THREE.PerspectiveCamera): boolean {
    // 시야 안, 지평선 위 7° 이상 — 가로는 가운데 쪽(시선 방향은 '시야 비우기'로 건물이 낮아 하늘이 트여 있음), 세로는 위쪽
    const P = tmp.c
    let ok = false
    for (let i = 0; i < 12 && !ok; i++) {
      P.set((Math.random() * 2 - 1) * 0.6, 0.05 + Math.random() * 0.85, 0.5).unproject(cam).sub(cam.position).normalize()
      ok = P.y > Math.sin(7 * DEG)
    }
    if (!ok) return false
    let dir: THREE.Vector3
    let lenScale = 1
    if (src.radiant) {
      const R = tmp.d.set(src.radiant[0], src.radiant[1], src.radiant[2]).normalize()
      const cosD = R.dot(P)
      const sinD = Math.sqrt(Math.max(0, 1 - cosD * cosD))
      if (sinD < 0.05) return false
      // 복사점에서 멀어지는 방향 (P에서의 접선)
      dir = v().copy(P).multiplyScalar(cosD).sub(R).normalize()
      lenScale = 0.35 + 0.65 * sinD
    } else {
      // 산발: 아무 방향이나, 대체로 아래쪽으로 기울게
      const t = Math.random() * Math.PI * 2
      const e = tmp.d.set(1, 0, 0).cross(P).normalize()
      const n = v().crossVectors(P, e)
      dir = e.multiplyScalar(Math.cos(t)).addScaledVector(n, Math.sin(t)).clone()
      if (dir.y > 0.2) dir.y *= -1
      dir.addScaledVector(P, -dir.dot(P)).normalize()
    }
    const axis = v().crossVectors(P, dir).normalize()
    // 밝기(등급): 집단 지수 r로 뽑음 — 한계등급 근처가 대부분, 가끔 밝은 것
    // rel = 한계등급보다 몇 등급 밝은가 → 화면 밝기 (희미한 것도 옅게는 보이게)
    const rel = 0.3 + -Math.log(Math.random() + 1e-6) / Math.log(src.r)
    const b = Math.min(4, 0.25 * Math.pow(10, 0.32 * rel))
    const fast = THREE.MathUtils.smoothstep(src.v, 30, 70)
    const len = (6 + Math.random() * 16) * DEG * lenScale * (0.8 + 0.4 * Math.sqrt(Math.min(b, 2)))
    const speed = (8 + 26 * fast) * DEG * lenScale // rad/s
    const col = slot.mat.uniforms.uColor.value as THREE.Color
    col.copy(tmp.warm).lerp(tmp.white, 0.4 + 0.6 * fast)
    if (fast > 0.7) col.lerp(tmp.cool, 0.15)
    slot.live = {
      t: 0,
      dur: THREE.MathUtils.clamp(len / speed, 0.18, 1.4),
      train: b > 1.5 && fast > 0.5 ? 0.9 + Math.random() * 0.8 : 0,
      p0: P.clone(),
      axis,
      len,
      trail: len * (0.3 + 0.25 * fast),
      width: 0.0013 + 0.0012 * Math.sqrt(b),
      head: 0.7 + 0.5 * Math.sqrt(b),
      bright: Math.min(1.6, 0.55 + 0.5 * Math.sqrt(b)),
    }
    return true
  }

  if (reducedMotion) return null
  return (
    <>
      {pool.map((p, k) => (
        <mesh
          key={k}
          ref={(m) => {
            meshes.current[k] = m
          }}
          geometry={p.g}
          material={p.mat}
          renderOrder={-8}
          frustumCulled={false}
          visible={false}
          raycast={() => null}
        />
      ))}
    </>
  )
}
