/**
 * Yale Bright Star Catalog (BSC5) → public/assets/stars/bsc5.bin
 * 원본: https://github.com/brettonw/YaleBrightStarCatalog (bsc5-short.json, 퍼블릭 도메인 BSC5 변환본)
 *
 *   node scripts/build-stars.mjs [로컬 json 경로]   (없으면 GitHub raw에서 받음)
 *
 * 형식 (리틀 엔디언, 별당 6바이트, 밝은 순):
 *   u16 RA  (0..65535 → 0..360°, J2000)
 *   i16 Dec (−32767..32767 → −90..+90°)
 *   u8  등급 ((V + 2) × 25, 0..255 → −2..8.2)
 *   u8  색온도 (K / 100, 0 = 미상)
 */
import { readFileSync, writeFileSync } from 'node:fs'

const SRC = 'https://raw.githubusercontent.com/brettonw/YaleBrightStarCatalog/master/bsc5-short.json'
const MAX_MAG = 6.2

const arg = process.argv[2]
const data = arg ? JSON.parse(readFileSync(arg, 'utf8')) : await (await fetch(SRC)).json()

const num = (s) => parseFloat(String(s).replace(/[^\d.+-]/g, ''))
function ra(s) {
  const m = /(\d+)h\s*(\d+)m\s*([\d.]+)s/.exec(s)
  return m ? (num(m[1]) + num(m[2]) / 60 + num(m[3]) / 3600) * 15 : NaN
}
function dec(s) {
  const m = /([+-])(\d+)°\s*(\d+)′\s*([\d.]+)″/.exec(s)
  return m ? (m[1] === '-' ? -1 : 1) * (num(m[2]) + num(m[3]) / 60 + num(m[4]) / 3600) : NaN
}

const stars = []
for (const s of data) {
  const v = parseFloat(s.V)
  if (!(v <= MAX_MAG)) continue
  const r = ra(s.RA)
  const d = dec(s.Dec)
  if (!Number.isFinite(r) || !Number.isFinite(d)) continue
  stars.push({ r, d, v, k: parseFloat(s.K) || 0 })
}
stars.sort((a, b) => a.v - b.v)

const buf = Buffer.alloc(stars.length * 6)
stars.forEach((s, i) => {
  buf.writeUInt16LE(Math.round(((s.r % 360) / 360) * 65535), i * 6)
  buf.writeInt16LE(Math.round((s.d / 90) * 32767), i * 6 + 2)
  buf.writeUInt8(Math.max(0, Math.min(255, Math.round((s.v + 2) * 25))), i * 6 + 4)
  buf.writeUInt8(Math.max(0, Math.min(255, Math.round(s.k / 100))), i * 6 + 5)
})
writeFileSync(new URL('../public/assets/stars/bsc5.bin', import.meta.url), buf)
console.log(`${stars.length} stars (V ≤ ${MAX_MAG}) → ${buf.length} bytes`)
