/**
 * 실제 지도를 입힌 구 — 달의 과학 다이어그램용 (canvas 2D, 정사영).
 * 달: NASA LRO LROC 색 지도 + Lommel–Seeliger 반사(보름이 가장자리까지 고르게), 부드러운 명암 경계, 어두운 면의 지구조.
 * 지구: NASA Blue Marble 12월 + 대기 테두리. 지도를 못 받으면 단색 구(토큰 색)로 그린다.
 * 계산은 하지 않음 — 해 방향(시점 좌표: x 오른쪽, y 위, z 보는 사람 쪽)은 호출하는 쪽이 넘긴다.
 */
import { useEffect, useMemo, useState } from 'react'
import { TOKENS } from '../../styles/tokens'

type Tex = { w: number; h: number; d: Uint8ClampedArray } | null
const cache = new Map<string, Promise<Tex>>()
const MOON_TEX = 'assets/moon/lroc-1k.webp'
const EARTH_TEX = 'assets/globe/earth-day-2k.webp'

function loadTex(url: string): Promise<Tex> {
  let p = cache.get(url)
  if (!p) {
    p = new Promise<Tex>((res) => {
      const img = new Image()
      img.onload = () => {
        try {
          const c = document.createElement('canvas')
          c.width = img.naturalWidth
          c.height = img.naturalHeight
          const ctx = c.getContext('2d', { willReadFrequently: true })!
          ctx.drawImage(img, 0, 0)
          res({ w: c.width, h: c.height, d: ctx.getImageData(0, 0, c.width, c.height).data })
        } catch {
          res(null)
        }
      }
      img.onerror = () => res(null)
      img.src = `${import.meta.env.BASE_URL}${url}`
    })
    cache.set(url, p)
  }
  return p
}

const hex = (h: string) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255]
const toLin = (c: number) => Math.pow(c, 2.2)
const toSrgb = (c: number) => Math.round(255 * Math.pow(Math.min(1, Math.max(0, c)), 1 / 2.2))

export interface SphereOpts {
  kind: 'moon' | 'earth'
  /** 지름(CSS px) */
  size: number
  /** 해 방향 (시점 좌표, 단위벡터) */
  sun: [number, number, number]
  /** 가운데 경도(°) — 달은 0(앞면), 지구는 보여 줄 지역 */
  lon0?: number
  /** 어두운 면 밝기 (달: 지구조) */
  shine?: number
}

function render(t: Tex, o: SphereOpts, dpr: number): string {
  const N = Math.max(8, Math.round(o.size * dpr))
  const c = document.createElement('canvas')
  c.width = c.height = N
  const ctx = c.getContext('2d')!
  const img = ctx.createImageData(N, N)
  const px = img.data
  const [sx, sy, sz] = o.sun
  const lon0 = ((o.lon0 ?? 0) * Math.PI) / 180
  const fallback = hex(o.kind === 'moon' ? TOKENS.moon : TOKENS.earthOcean).map(toLin)
  const es = hex(TOKENS.earthshine).map(toLin)
  const atmo = hex(TOKENS.earthAtmo).map(toLin)
  const shine = o.shine ?? 0
  for (let j = 0; j < N; j++) {
    const ny = 1 - ((j + 0.5) / N) * 2
    for (let i = 0; i < N; i++) {
      const nx = ((i + 0.5) / N) * 2 - 1
      const r2 = nx * nx + ny * ny
      const k = (j * N + i) * 4
      // 가장자리 1px 부드럽게
      const edge = Math.min(1, Math.max(0, (1 - Math.sqrt(r2)) * N * 0.5))
      if (edge <= 0) continue
      const nz = Math.sqrt(Math.max(0, 1 - r2))
      // 표면 좌표 → 지도
      const lat = Math.asin(Math.max(-1, Math.min(1, ny)))
      const lon = lon0 + Math.atan2(nx, nz)
      let alb = fallback
      if (t) {
        const u = ((((lon / (2 * Math.PI) + 0.5) % 1) + 1) % 1) * (t.w - 1)
        const v = (0.5 - lat / Math.PI) * (t.h - 1)
        const q = (Math.round(v) * t.w + Math.round(u)) * 4
        alb = [toLin(t.d[q] / 255), toLin(t.d[q + 1] / 255), toLin(t.d[q + 2] / 255)]
      }
      const mu0 = nx * sx + ny * sy + nz * sz
      const mu = Math.max(nz, 0.04)
      let r = 0, g = 0, b = 0
      if (o.kind === 'moon') {
        // Lommel–Seeliger + 약간의 램버트, 명암 경계는 부드럽게
        const ls = mu0 > 0 ? (2 * mu0) / (mu0 + mu) : 0
        let lit = (0.7 * ls + 0.3 * Math.max(mu0, 0) * 1.15) * 1.25
        lit *= Math.min(1, Math.max(0, (mu0 + 0.03) / 0.06))
        const gain = 2.0
        const dark = Math.min(1, Math.max(0, (0.05 - mu0) / 0.1)) * shine
        r = alb[0] * gain * lit + es[0] * alb[0] * gain * dark
        g = alb[1] * gain * lit + es[1] * alb[1] * gain * dark
        b = alb[2] * gain * lit + es[2] * alb[2] * gain * dark
      } else {
        // 지구: 램버트 + 대기 테두리(낮 쪽은 푸르게) + 밤 쪽 아주 어둡게
        const lit = Math.max(0, mu0 * 1.05 + 0.03)
        const fres = Math.pow(1 - nz, 2.2)
        const dayK = Math.min(1, Math.max(0, (mu0 + 0.1) / 0.25))
        r = alb[0] * lit * 1.3 * (1 - fres * 0.5) + atmo[0] * fres * 0.6 * dayK
        g = alb[1] * lit * 1.3 * (1 - fres * 0.5) + atmo[1] * fres * 0.6 * dayK
        b = alb[2] * lit * 1.3 * (1 - fres * 0.5) + atmo[2] * fres * 0.6 * dayK
        r += alb[0] * 0.02; g += alb[1] * 0.02; b += alb[2] * 0.03
      }
      px[k] = toSrgb(r)
      px[k + 1] = toSrgb(g)
      px[k + 2] = toSrgb(b)
      px[k + 3] = Math.round(255 * edge)
    }
  }
  ctx.putImageData(img, 0, 0)
  return c.toDataURL()
}

/** 구 그림 data URL (지도 도착 전엔 단색 구) */
export function useSphere(o: SphereOpts): string | null {
  const url = o.kind === 'moon' ? MOON_TEX : EARTH_TEX
  const [tex, setTex] = useState<Tex | undefined>(undefined)
  useEffect(() => {
    let live = true
    loadTex(url).then((t) => live && setTex(t))
    return () => {
      live = false
    }
  }, [url])
  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
  const key = `${o.kind}|${o.size}|${o.sun.map((v) => v.toFixed(3)).join(',')}|${o.lon0 ?? 0}|${(o.shine ?? 0).toFixed(3)}|${tex === undefined ? 'w' : tex ? 't' : 'f'}`
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (tex === undefined || typeof document === 'undefined' ? null : render(tex, o, dpr)), [key])
}

/**
 * 이각 e(°, 0 삭 → 180 망 → 360) → 지구에서 본 달의 해 방향(시점 좌표).
 * 밝은 쪽: limbAngle(°, 0 = 위, 90 = 오른쪽)이 있으면 그 방향, 없으면 차는 달 오른쪽·기우는 달 왼쪽
 */
export function phaseSun(e: number, limbAngle?: number, waxing?: boolean): [number, number, number] {
  const a = (e * Math.PI) / 180
  const s = Math.abs(Math.sin(a))
  const L = limbAngle !== undefined ? (limbAngle * Math.PI) / 180 : (waxing ?? e % 360 < 180) ? Math.PI / 2 : -Math.PI / 2
  return [Math.sin(L) * s, Math.cos(L) * s, -Math.cos(a)]
}

/** HTML 자리 (MoonGlyph 대신) — 조명률 k(0~1)로도 줄 수 있음 */
export function TexMoon({ size, e, k, waxing, limbAngle, shine = 0.08, className }: { size: number; e?: number; k?: number; waxing?: boolean; limbAngle?: number; shine?: number; className?: string }) {
  const el = e ?? (Math.acos(1 - 2 * Math.min(1, Math.max(0, k ?? 0.5))) * 180) / Math.PI
  const url = useSphere({ kind: 'moon', size, sun: phaseSun(el, limbAngle, waxing), shine })
  return (
    <span className={`tex-sphere tex-moon ${className ?? ''}`} style={{ width: size, height: size }}>
      {url ? <img src={url} width={size} height={size} alt="" draggable={false} /> : <i />}
    </span>
  )
}

/** HTML 자리 — 지구 (lon0: 보여 줄 경도) */
export function TexEarth({ size, sun, lon0 = 127, className }: { size: number; sun: [number, number, number]; lon0?: number; className?: string }) {
  const url = useSphere({ kind: 'earth', size, sun, lon0 })
  return (
    <span className={`tex-sphere tex-earth ${className ?? ''}`} style={{ width: size, height: size }}>
      {url ? <img src={url} width={size} height={size} alt="" draggable={false} /> : <i />}
    </span>
  )
}

/** SVG 안 (x, y 중심, r 반지름) */
export function SvgSphere({ x, y, r, kind, sun, lon0, shine, className }: { x: number; y: number; r: number; kind: 'moon' | 'earth'; sun: [number, number, number]; lon0?: number; shine?: number; className?: string }) {
  // SVG 좌표 1 = 대략 화면 2px (다이어그램 폭 기준) → 넉넉히 3배로 그림
  const url = useSphere({ kind, size: Math.round(r * 2 * 3), sun, lon0, shine })
  return url ? (
    <image href={url} x={x - r} y={y - r} width={r * 2} height={r * 2} className={className} preserveAspectRatio="none" />
  ) : (
    <circle cx={x} cy={y} r={r} className={kind === 'moon' ? 'sd-moon-solid' : 'sd-earth-solid'} />
  )
}
