/**
 * 포인트 클라우드 하늘 화면 — 실제 건물 면·지붕·길·녹지·물·나무·산 능선을 점으로 흩뿌린다 (라이다 스캔 같은 결).
 * 가까울수록 촘촘하게, 멀수록 성기게 (화면에서 고른 밀도). 점마다 [종류, 난수]와 면 법선을 담아 셰이더가 빛·색을 정함.
 * 데이터는 이미 받은 타일 지오메트리·지평선 프로파일 그대로 → 실제 위치·높이와 맞음.
 */
import type { TileGeoms } from './useTiles'
import { BANDS, AZ_STEPS, type HorizonProfile } from '../../data/terrain'

export const PK = { wall: 0, roof: 1, ground: 2, road: 3, green: 4, water: 5, leaf: 6, trunk: 7, ridge: 8, edge: 10 } as const

export interface PointCloudData {
  position: Float32Array
  normal: Float32Array
  /** [종류, 난수 0~1] */
  info: Float32Array
  count: number
  /** 눈에서 가장 가까운 건물·나무까지 거리(m) — 셰이더가 '가장 가까운 겹'을 키우는 기준 */
  nearest: number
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
  // 눈 둘레(약 350 m 안)는 더 촘촘히 — 가까운 곳이 비어 보이지 않게 (30 m 안 2.2배 → 350 m에서 1배)
  const nearMul = (d: number) => 1 + 1.2 * (1 - Math.min(1, Math.max(0, (d - 30) / 320)))
  const dens = (d: number, base: number) => base * nearMul(d) * Math.min(1, Math.max(0.007, (60 / Math.max(d, 1)) ** 2))
  const dist = (x: number, z: number) => Math.hypot(x - eye.x, z - eye.z)
  let nearest = Infinity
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
        nearest = Math.min(nearest, dist(ax, az), dist(bx, bz), dist(qx, qz))
        // 윤곽: 세로 모서리(같은 x,z 두 꼭짓점)와 옥상 테두리(높이가 같은 위쪽 두 꼭짓점)에 점을 촘촘히 → 형태가 또렷
        if (!roof) {
          const vx = [ax, bx, qx], vy = [ay, by, qy], vz = [az, bz, qz], vt = [p[v * 3 + 1], p[v * 3 + 4], p[v * 3 + 7]]
          for (let e0 = 0; e0 < 3; e0++) {
            const e1 = (e0 + 1) % 3
            const vertical = Math.abs(vx[e0] - vx[e1]) < 1e-3 && Math.abs(vz[e0] - vz[e1]) < 1e-3
            const top = vt[e0] > 0.5 && vt[e1] > 0.5
            if (!vertical && !top) continue
            const len = Math.hypot(vx[e1] - vx[e0], vy[e1] - vy[e0], vz[e1] - vz[e0])
            const per = 2.2 * nearMul(d) * Math.min(1, Math.max(0.05, 60 / Math.max(d, 1)))
            const m = Math.floor(len * per) + (rnd() < len * per - Math.floor(len * per) ? 1 : 0)
            for (let i = 0; i < m; i++) {
              const t = rnd()
              add(vx[e0] + (vx[e1] - vx[e0]) * t, vy[e0] + (vy[e1] - vy[e0]) * t, vz[e0] + (vz[e1] - vz[e0]) * t, nr[v * 3], nr[v * 3 + 1], nr[v * 3 + 2], PK.edge)
            }
          }
        }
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
        nearest = Math.min(nearest, d)
        const m = Math.round(Math.max(8, Math.min(520, 520 * (35 / Math.max(d, 35)) ** 2)) * nearMul(d) * (0.8 + 0.4 * sd))
        const wide = 0.8 + 0.45 * ((sd * 7.13) % 1), tall = 0.85 + 0.35 * ((sd * 3.71) % 1)
        const cy = (2.4 + (5.7 - 2.4) * tall) * sc
        const rot = sd * Math.PI * 2
        // 수관 = 덩어리(로브) 6개: 가운데 위 하나 + 둘레 다섯 — 둥근 공이 아니라 뭉게뭉게한 실루엣
        const lobe = (j: number): [number, number, number, number] => {
          if (j === 0) return [0, cy + 0.9 * sc * tall, 0, 1.5 * sc]
          const a = rot + (j / 5) * Math.PI * 2
          const rr = 1.45 * sc * wide
          return [Math.cos(a) * rr, cy + (((j * 0.37 + sd) % 1) - 0.4) * 1.3 * sc * tall, Math.sin(a) * rr, (1.2 + 0.4 * ((j * 0.61 + sd) % 1)) * sc]
        }
        for (let j = 0; j < m; j++) {
          const [lx, ly, lz, lr] = lobe(Math.floor(rnd() * 6))
          // 로브 껍질 쪽에 몰리게 (속이 빈 듯 · 윤곽이 또렷)
          const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, rr = Math.pow(rnd(), 0.25)
          const q = Math.sqrt(1 - u * u)
          const nx = q * Math.cos(th), ny = u, nz = q * Math.sin(th)
          const px = lx + nx * rr * lr, py = ly + ny * rr * lr * 0.85, pz = lz + nz * rr * lr
          const ox = px - 0, oy = py - cy, oz = pz - 0
          const ol = Math.hypot(ox, oy, oz) || 1
          add(x + px, py, z + pz, ox / ol, oy / ol, oz / ol, PK.leaf)
        }
        // 가지: 줄기 위에서 로브 쪽으로 뻗는 점선
        if (d < 400) {
          for (let j = 1; j < 6; j++) {
            const [lx, ly, lz] = lobe(j)
            const y0 = 2.6 * sc
            for (let i = 0; i < 10; i++) {
              const t = (i + rnd()) / 10
              add(x + lx * t * 0.85, y0 + (ly - y0) * t * 0.85, z + lz * t * 0.85, 0, 0, 0, PK.trunk)
            }
          }
        }
        const tk = d < 300 ? 30 : 5
        for (let j = 0; j < tk; j++) add(x + (rnd() - 0.5) * 0.35 * sc, rnd() * 3.0 * sc, z + (rnd() - 0.5) * 0.35 * sc, 0, 0, 0, PK.trunk)
      }
    }
  }

  // ── 바탕 땅: 눈 둘레 고리 (가까울수록 촘촘) + 가까운 땅(2~220 m)을 한 겹 더 — 발밑 근처가 비어 보이지 않게
  for (let i = 0; i < 25_000; i++) {
    const r = 3 * Math.pow(600, rnd())
    const a = rnd() * Math.PI * 2
    add(eye.x + Math.sin(a) * r, 0.02, eye.z - Math.cos(a) * r, 0, 1, 0, PK.ground)
  }
  for (let i = 0; i < 24_000; i++) {
    const r = 2 * Math.pow(110, rnd())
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
          // 지평선 위로만 (아래로 내려가면 첫 겹 거리 600 m에 점 고리가 땅에 깔려 보임)
          if (top < 1) continue
          const h = top * (1 - Math.pow(rnd(), 2.2))
          add(eye.x + Math.sin(az) * D, eye.y + h, eye.z - Math.cos(az) * D, 0, 1, 0, PK.ridge)
        }
      }
    })
  }

  return { position: pos.subarray(0, n * 3), normal: nrm.subarray(0, n * 3), info: inf.subarray(0, n * 2), count: n, nearest: Number.isFinite(nearest) ? nearest : 300 }
}
