/**
 * 지구본 육지 도트 생성 — Natural Earth 50m land (world-atlas, public domain)
 * → public/assets/globe/land-dots.bin
 *
 * 등면적 도트 격자(위도 행마다 cos(lat)에 비례한 개수) 중 육지에 속한 점만 남기고,
 * 각 도트에 '해안까지 거리' 등급(0=해안 … 3=내륙)을 붙인다 → 셰이더에서 도트 크기로 사용.
 *
 * 포맷 (little-endian): uint32 count | int16 lat*100 [count] | int16 lon*100 [count] | uint8 inland [count]
 * 실행: node scripts/build-land-dots.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { feature } from 'topojson-client'

const STEP = Number(process.env.STEP ?? 0.8) // 도트 간격(°)
const RASTER = 0.2 // 해안 거리 계산용 래스터(°)

const topo = JSON.parse(readFileSync(new URL('../node_modules/world-atlas/land-50m.json', import.meta.url)))
const land = feature(topo, topo.objects.land)

// 1) 육지 래스터 (해안 거리용) — 위경도 평면 스캔라인 even-odd 채우기
//    (geoContains를 백만 번 부르면 너무 느림. Natural Earth 링은 날짜변경선에서 잘려 있어 평면 채우기로 충분)
const W = Math.round(360 / RASTER)
const H = Math.round(180 / RASTER)
const mask = new Uint8Array(W * H)
const rings = []
for (const f of land.features) {
  const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates
  for (const poly of polys) for (const ring of poly) rings.push(unwrap(ring))
}

/**
 * 날짜변경선을 건너는 링(러시아 동단, 브랑겔섬, 피지 등)은 경도를 연속으로 펴서(±360) 평면에서 닫힌 링으로 만든다.
 * 극을 감싸는 링(남극)은 펴면 닫히지 않으므로 그대로 두고, 건너뛰는 변은 교차 계산에서 뺀다.
 */
function unwrap(ring) {
  let off = 0
  const out = [[ring[0][0], ring[0][1]]]
  for (let i = 1; i < ring.length; i++) {
    const dx = ring[i][0] - ring[i - 1][0]
    if (dx > 180) off -= 360
    else if (dx < -180) off += 360
    out.push([ring[i][0] + off, ring[i][1]])
  }
  return off === 0 ? out : ring
}
const t0 = Date.now()
for (let y = 0; y < H; y++) {
  const lat = 90 - (y + 0.5) * RASTER
  const rowXs = []
  for (const ring of rings) {
    const xs = []
    rowXs.push(xs)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x1, y1] = ring[j]
      const [x2, y2] = ring[i]
      if ((y1 > lat) === (y2 > lat)) continue
      if (Math.abs(x2 - x1) > 180) continue // 극을 감싸는 링의 날짜변경선 변
      xs.push(x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1))
    }
  }
  // 링마다 따로 even-odd (펴진 링은 경도 범위가 [-180,180]을 벗어날 수 있어 섞으면 짝이 어긋남)
  for (const r of rowXs) {
    r.sort((a, b) => a - b)
    for (let k = 0; k + 1 < r.length; k += 2) {
      const a = Math.ceil((r[k] + 180) / RASTER - 0.5)
      const b = Math.floor((r[k + 1] + 180) / RASTER - 0.5)
      for (let x = a; x <= b; x++) mask[y * W + (((x % W) + W) % W)] ^= 1
    }
  }
}
console.log('raster', W, 'x', H, ((Date.now() - t0) / 1000).toFixed(1) + 's')

// 2) 바다까지 거리 (래스터 칸 단위, 경도 방향은 cos(lat) 보정) — 반경 R칸까지만
const R = 6
const inlandOf = (lat, lon) => {
  const y0 = Math.min(H - 1, Math.max(0, Math.floor((90 - lat) / RASTER)))
  const x0 = ((Math.floor((lon + 180) / RASTER) % W) + W) % W
  if (!mask[y0 * W + x0]) return -1
  const c = Math.max(0.15, Math.cos((lat * Math.PI) / 180))
  let best = R + 1
  for (let dy = -R; dy <= R; dy++) {
    const y = y0 + dy
    if (y < 0 || y >= H) continue
    const span = Math.min(W / 2, Math.ceil(R / c))
    for (let dx = -span; dx <= span; dx++) {
      const d = Math.hypot(dy, dx * c)
      if (d >= best) continue
      const x = (((x0 + dx) % W) + W) % W
      if (!mask[y * W + x]) best = d
    }
  }
  // 0: 해안(≤1칸=~20km) 1: ≤2.5칸 2: ≤4.5칸 3: 내륙
  return best <= 1 ? 0 : best <= 2.5 ? 1 : best <= 4.5 ? 2 : 3
}

// 3) 등면적 도트 격자
const lats = []
const lons = []
const inland = []
const rows = Math.round(180 / STEP)
for (let i = 0; i < rows; i++) {
  const lat = -90 + (i + 0.5) * (180 / rows)
  const n = Math.max(1, Math.round((360 * Math.cos((lat * Math.PI) / 180)) / STEP))
  // 행마다 반 칸씩 엇갈려 격자 무늬가 덜 보이게
  const off = (i % 2) * 0.5
  for (let j = 0; j < n; j++) {
    const lon = -180 + ((j + 0.5 + off) * 360) / n
    const lonW = lon > 180 ? lon - 360 : lon
    const k = inlandOf(lat, lonW)
    if (k < 0) continue
    lats.push(Math.round(lat * 100))
    lons.push(Math.round(lonW * 100))
    inland.push(k)
  }
}

const count = lats.length
const buf = Buffer.alloc(4 + count * 5)
buf.writeUInt32LE(count, 0)
for (let i = 0; i < count; i++) {
  buf.writeInt16LE(lats[i], 4 + i * 2)
  buf.writeInt16LE(lons[i], 4 + count * 2 + i * 2)
  buf.writeUInt8(inland[i], 4 + count * 4 + i)
}
mkdirSync(new URL('../public/assets/globe/', import.meta.url), { recursive: true })
writeFileSync(new URL('../public/assets/globe/land-dots.bin', import.meta.url), buf)
console.log('dots', count, 'bytes', buf.length, 'hist', [0, 1, 2, 3].map((k) => inland.filter((v) => v === k).length))
