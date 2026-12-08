/**
 * 지구본 육지 마스크 텍스처 — Natural Earth 50m land (world-atlas, public domain)
 * → public/assets/globe/land-mask.png (등장방형 0.1°, 3600×1800)
 *
 * R = 육지(255) / 바다(0), G = 바다까지 거리(0.1° 칸, ×20, 최대 12칸) — 셰이더가 도트 크기(해안 근접도)로 사용.
 * 지구본 도트는 이 마스크를 절차적으로 샘플링 → 확대할수록 도트 간격이 0.8°→0.1°로 촘촘해진다.
 * 실행: node scripts/build-land-mask.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { feature } from 'topojson-client'

const RES = 0.1
const W = Math.round(360 / RES)
const H = Math.round(180 / RES)
const MAXD = 12

const topo = JSON.parse(readFileSync(new URL('../node_modules/world-atlas/land-50m.json', import.meta.url)))
const land = feature(topo, topo.objects.land)

/** 날짜변경선을 건너는 링은 경도를 펴서 닫힌 링으로 (남극처럼 극을 감싸는 링은 그대로 두고 건너뛰는 변만 뺌) */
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
const rings = []
for (const f of land.features) {
  const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates
  for (const poly of polys) for (const ring of poly) rings.push(unwrap(ring))
}

// 1) 스캔라인 even-odd 채우기 (링마다 XOR)
const mask = new Uint8Array(W * H)
const t0 = Date.now()
for (let y = 0; y < H; y++) {
  const lat = 90 - (y + 0.5) * RES
  for (const ring of rings) {
    const xs = []
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x1, y1] = ring[j]
      const [x2, y2] = ring[i]
      if ((y1 > lat) === (y2 > lat)) continue
      if (Math.abs(x2 - x1) > 180) continue
      xs.push(x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1))
    }
    if (xs.length < 2) continue
    xs.sort((a, b) => a - b)
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const a = Math.ceil((xs[k] + 180) / RES - 0.5)
      const b = Math.floor((xs[k + 1] + 180) / RES - 0.5)
      for (let x = a; x <= b; x++) mask[y * W + (((x % W) + W) % W)] ^= 1
    }
  }
}
console.log('fill', ((Date.now() - t0) / 1000).toFixed(1) + 's')

// 2) 바다까지 거리 — 2패스 챔퍼 (경도 방향은 cos(lat) 가중, 경도는 순환)
const dist = new Float32Array(W * H)
for (let i = 0; i < W * H; i++) dist[i] = mask[i] ? MAXD : 0
const cosY = new Float32Array(H)
for (let y = 0; y < H; y++) cosY[y] = Math.max(0.05, Math.cos(((90 - (y + 0.5) * RES) * Math.PI) / 180))
const at = (x, y) => y * W + (((x % W) + W) % W)
for (let pass = 0; pass < 2; pass++) {
  for (let y = 0; y < H; y++) {
    const wx = cosY[y]
    const wd = Math.hypot(1, wx)
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      if (!dist[i]) continue
      let d = Math.min(dist[i], dist[at(x - 1, y)] + wx)
      if (y > 0) d = Math.min(d, dist[at(x, y - 1)] + 1, dist[at(x - 1, y - 1)] + wd, dist[at(x + 1, y - 1)] + wd)
      dist[i] = d
    }
  }
  for (let y = H - 1; y >= 0; y--) {
    const wx = cosY[y]
    const wd = Math.hypot(1, wx)
    for (let x = W - 1; x >= 0; x--) {
      const i = y * W + x
      if (!dist[i]) continue
      let d = Math.min(dist[i], dist[at(x + 1, y)] + wx)
      if (y < H - 1) d = Math.min(d, dist[at(x, y + 1)] + 1, dist[at(x + 1, y + 1)] + wd, dist[at(x - 1, y + 1)] + wd)
      dist[i] = d
    }
  }
}

// 3) PNG (RGB, 필터 없음 → deflate)
const raw = Buffer.alloc(H * (1 + W * 3))
for (let y = 0; y < H; y++) {
  const o = y * (1 + W * 3)
  raw[o] = 0
  for (let x = 0; x < W; x++) {
    const i = y * W + x
    raw[o + 1 + x * 3] = mask[i] ? 255 : 0
    raw[o + 2 + x * 3] = Math.min(255, Math.round(Math.min(dist[i], MAXD) * 20))
  }
}
const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc = (b) => {
  let c = 0xffffffff
  for (const v of b) c = crcTable[(c ^ v) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type), data])
  const c = Buffer.alloc(4)
  c.writeUInt32BE(crc(td))
  return Buffer.concat([len, td, c])
}
const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(W, 0)
ihdr.writeUInt32BE(H, 4)
ihdr[8] = 8 // bit depth
ihdr[9] = 2 // RGB
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
])
mkdirSync(new URL('../public/assets/globe/', import.meta.url), { recursive: true })
writeFileSync(new URL('../public/assets/globe/land-mask.png', import.meta.url), png)
console.log('mask', W, 'x', H, 'bytes', png.length, ((Date.now() - t0) / 1000).toFixed(1) + 's')
