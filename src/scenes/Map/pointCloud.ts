/**
 * 포인트 클라우드 하늘 화면 — 실제 건물 면·지붕·길·녹지·물·나무·산 능선을 점으로 흩뿌린다 (라이다 스캔 같은 결).
 * 가까울수록 촘촘하게, 멀수록 성기게 (화면에서 고른 밀도). 점마다 [종류, 난수]와 면 법선을 담아 셰이더가 빛·색을 정함.
 * 데이터는 이미 받은 타일 지오메트리·지평선 프로파일 그대로 → 실제 위치·높이와 맞음.
 */
import type { TileGeoms } from './useTiles'
import { BANDS, AZ_STEPS, type HorizonProfile } from '../../data/terrain'

export const PK = { wall: 0, roof: 1, ground: 2, road: 3, green: 4, water: 5, leaf: 6, trunk: 7, ridge: 8 } as const

export interface PointCloudData {
  position: Float32Array
  normal: Float32Array
  /** [종류, 난수 0~1] */
  info: Float32Array
  count: number
}

const MAX = 900_000

export function buildPointCloud(tiles: TileGeoms[], eye: { x: number; z: number; y: number }, profile: HorizonProfile | null, seed = 1): PointCloudData {
  let s = seed >>> 0 || 1
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296)
  const pos = new Float32Array(MAX * 3)
  const nrm = new Float32Array(MAX * 3)
  const inf = new Float32Array(MAX * 2)
  let n = 0
  const add = (x: number, y: number, z: number, nx: number, ny: number, nz: number, kind: number) => {
    if (n >= MAX) return
    pos[n * 3] = x
    pos[n * 3 + 1] = y
    pos[n * 3 + 2] = z
    nrm[n * 3] = nx
    nrm[n * 3 + 1] = ny
    nrm[n * 3 + 2] = nz
    inf[n * 2] = kind
    inf[n * 2 + 1] = rnd()
    n++
  }
  // 면 밀도(점/m²): 가까이 촘촘 → 거리 제곱으로 성기게 (화면 밀도가 비슷하게)
  const dens = (d: number, base: number) => base * Math.min(1, Math.max(0.007, (60 / Math.max(d, 1)) ** 2))
  const dist = (x: number, z: number) => Math.hypot(x - eye.x, z - eye.z)
  const count = (area: number, d: number, base: number) => {
    const f = area * dens(d, base)
    return Math.floor(f) + (rnd() < f - Math.floor(f) ? 1 : 0)
  }

  for (const t of tiles) {
    if (t.detail !== 'high') continue
    // ── 건물: 벽·지붕 삼각형 위에 무작위 점
    const b = t.buildings
    if (b) {
      const p = b.attributes.position.array as Float32Array
      const hg = b.attributes.aHeight.array as Float32Array
      const nr = b.attributes.normal.array as Float32Array
      for (let v = 0; v + 2 < p.length / 3; v += 3) {
        const cx = (p[v * 3] + p[v * 3 + 3] + p[v * 3 + 6]) / 3
        const cz = (p[v * 3 + 2] + p[v * 3 + 5] + p[v * 3 + 8]) / 3
        const d = dist(cx, cz)
        if (d > 2600) continue
        const Y = (k: number) => hg[k * 2] + (hg[k * 2 + 1] - hg[k * 2]) * p[k * 3 + 1]
        const ax = p[v * 3], ay = Y(v), az = p[v * 3 + 2]
        const bx = p[v * 3 + 3], by = Y(v + 1), bz = p[v * 3 + 5]
        const qx = p[v * 3 + 6], qy = Y(v + 2), qz = p[v * 3 + 8]
        const ux = bx - ax, uy = by - ay, uz = bz - az
        const wx = qx - ax, wy = qy - ay, wz = qz - az
        const area = 0.5 * Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx)
        const roof = nr[v * 3 + 1] > 0.5
        const k = count(area, d, roof ? 0.5 : 1.1)
        for (let i = 0; i < k; i++) {
          let r1 = rnd(), r2 = rnd()
          if (r1 + r2 > 1) (r1 = 1 - r1), (r2 = 1 - r2)
          add(ax + ux * r1 + wx * r2, ay + uy * r1 + wy * r2, az + uz * r1 + wz * r2, nr[v * 3], nr[v * 3 + 1], nr[v * 3 + 2], roof ? PK.roof : PK.wall)
        }
      }
    }
    // ── 길·녹지·물 (평면 삼각형)
    const flatLayer = (g: typeof t.roads, kind: number, base: number) => {
      if (!g) return
      const p = g.attributes.position.array as Float32Array
      for (let v = 0; v + 2 < p.length / 2; v += 3) {
        const ax = p[v * 2], az = p[v * 2 + 1]
        const bx = p[v * 2 + 2], bz = p[v * 2 + 3]
        const qx = p[v * 2 + 4], qz = p[v * 2 + 5]
        const d = dist((ax + bx + qx) / 3, (az + bz + qz) / 3)
        if (d > 1800) continue
        const area = Math.abs((bx - ax) * (qz - az) - (qx - ax) * (bz - az)) / 2
        const k = count(area, d, base)
        for (let i = 0; i < k; i++) {
          let r1 = rnd(), r2 = rnd()
          if (r1 + r2 > 1) (r1 = 1 - r1), (r2 = 1 - r2)
          add(ax + (bx - ax) * r1 + (qx - ax) * r2, 0.05, az + (bz - az) * r1 + (qz - az) * r2, 0, 1, 0, kind)
        }
      }
    }
    flatLayer(t.roads, PK.road, 0.35)
    flatLayer(t.green, PK.green, 0.25)
    flatLayer(t.water, PK.water, 0.2)
    // ── 나무: 수관 껍질 쪽에 몰린 점 + 줄기
    const tr = t.trees?.attributes.aTree?.array as Float32Array | undefined
    if (tr) {
      for (let i = 0; i < tr.length; i += 4) {
        const x = tr[i], z = tr[i + 1], sc = tr[i + 2], sd = tr[i + 3]
        const d = dist(x, z)
        if (d > 1500) continue
        const m = Math.round(Math.max(5, Math.min(160, 160 * (40 / Math.max(d, 40)) ** 2)) * (0.8 + 0.4 * sd))
        const wide = 0.8 + 0.45 * ((sd * 7.13) % 1), tall = 0.85 + 0.35 * ((sd * 3.71) % 1)
        const cy = (2.4 + (5.7 - 2.4) * tall) * sc
        for (let j = 0; j < m; j++) {
          // 껍질 쪽 + 위가 둥근 수관
          const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, rr = Math.pow(rnd(), 0.35)
          const q = Math.sqrt(1 - u * u)
          const nx = q * Math.cos(th), ny = u, nz = q * Math.sin(th)
          add(x + nx * rr * 2.7 * sc * wide, cy + ny * rr * (ny < 0 ? 1.4 : 2.1) * sc * tall, z + nz * rr * 2.7 * sc * wide, nx, ny, nz, PK.leaf)
        }
        const tk = d < 300 ? 14 : 4
        for (let j = 0; j < tk; j++) add(x + (rnd() - 0.5) * 0.3 * sc, rnd() * 3.4 * sc, z + (rnd() - 0.5) * 0.3 * sc, 0, 0, 0, PK.trunk)
      }
    }
  }

  // ── 바탕 땅: 눈 둘레 고리 (가까울수록 촘촘)
  for (let i = 0; i < 25_000; i++) {
    const r = 3 * Math.pow(600, rnd())
    const a = rnd() * Math.PI * 2
    add(eye.x + Math.sin(a) * r, 0.02, eye.z - Math.cos(a) * r, 0, 1, 0, PK.ground)
  }

  // ── 산 능선: 프로파일 각 방위·겹마다 능선 아래로 점 기둥 (위쪽에 몰리게 → 능선이 또렷)
  if (profile) {
    profile.layers.forEach((layer, k) => {
      const d0 = BANDS[k], d1 = BANDS[k + 1]
      const per = [14, 11, 9, 7][k] ?? 6
      for (let i = 0; i < AZ_STEPS; i++) {
        const ang = layer[i]
        if (ang < -0.02) continue
        for (let j = 0; j < per; j++) {
          const az = ((i + rnd() - 0.5) / AZ_STEPS) * Math.PI * 2
          const D = d0 * Math.pow(d1 / d0, 0.3 + 0.7 * rnd())
          const top = Math.tan(ang) * D
          const h = top - Math.pow(rnd(), 2.2) * (top + D * 0.03)
          add(eye.x + Math.sin(az) * D, eye.y + h, eye.z - Math.cos(az) * D, 0, 1, 0, PK.ridge)
        }
      }
    })
  }

  return { position: pos.subarray(0, n * 3), normal: nrm.subarray(0, n * 3), info: inf.subarray(0, n * 2), count: n }
}
