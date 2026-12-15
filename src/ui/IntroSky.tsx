/**
 * 인트로 배경 하늘 — 검은 막 대신 새벽 전 밤하늘: 깊은 남색 그라데이션 + 은하수 띠 + 별 + 지평선의 옅은 박명.
 * 별·은하수는 마운트할 때 한 번만 2D 캔버스에 그리고(시드 고정, 수 ms), 움직임은 전부 CSS transform/opacity
 * (천천히 도는 일주운동, 밝은 별 반짝임) → 로딩으로 메인 스레드가 바빠도 컴포지터에서 부드럽게.
 */
import { useEffect, useMemo, useRef } from 'react'
import { TOKENS } from '../styles/tokens'

/** 결정적 난수 (매번 같은 하늘) */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function rgba(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

/** 은하수 띠 방향 (화면을 비스듬히 가로지름) */
const BAND_ANGLE = -0.52

function paint(cv: HTMLCanvasElement, size: number, dpr: number) {
  cv.width = Math.round(size * dpr)
  cv.height = Math.round(size * dpr)
  const g = cv.getContext('2d')
  if (!g) return
  g.scale(dpr, dpr)
  const r = rng(20261215)
  const tints = [TOKENS.moon, TOKENS.moon, TOKENS.moon, TOKENS.halo, TOKENS.cool]

  // 은하수 구름: 띠를 따라 옅은 빛 덩어리 (가운데가 진하고, 군데군데 암흑대처럼 비게)
  g.globalCompositeOperation = 'lighter'
  for (let i = 0; i < 70; i++) {
    const along = (r() - 0.5) * 1.3
    const across = (r() + r() + r() - 1.5) * 0.06
    const x = 0.5 + along * Math.cos(BAND_ANGLE) - across * Math.sin(BAND_ANGLE)
    const y = 0.46 + along * Math.sin(BAND_ANGLE) + across * Math.cos(BAND_ANGLE)
    const rad = (0.04 + r() * 0.09) * size
    const core = Math.max(0, 1 - Math.abs(along) * 1.2)
    const a = (0.016 + r() * 0.04) * (0.35 + core)
    const grd = g.createRadialGradient(x * size, y * size, 0, x * size, y * size, rad)
    const col = r() < 0.3 ? TOKENS.halo : r() < 0.5 ? TOKENS.cool : TOKENS.moon
    grd.addColorStop(0, rgba(col, a))
    grd.addColorStop(1, rgba(col, 0))
    g.fillStyle = grd
    g.fillRect(x * size - rad, y * size - rad, rad * 2, rad * 2)
  }
  // 암흑대: 띠 한가운데를 따라 살짝 어둡게
  g.globalCompositeOperation = 'source-over'
  for (let i = 0; i < 26; i++) {
    const along = (r() - 0.5) * 1.1
    const across = (r() - 0.5) * 0.025
    const x = 0.5 + along * Math.cos(BAND_ANGLE) - across * Math.sin(BAND_ANGLE)
    const y = 0.46 + along * Math.sin(BAND_ANGLE) + across * Math.cos(BAND_ANGLE)
    const rad = (0.015 + r() * 0.035) * size
    const grd = g.createRadialGradient(x * size, y * size, 0, x * size, y * size, rad)
    grd.addColorStop(0, rgba(TOKENS.ink0, 0.22))
    grd.addColorStop(1, rgba(TOKENS.ink0, 0))
    g.fillStyle = grd
    g.fillRect(x * size - rad, y * size - rad, rad * 2, rad * 2)
  }

  // 별: 대부분 아주 작고 어둡게, 은하수 쪽에 몰리게
  g.globalCompositeOperation = 'lighter'
  const count = Math.round(1400 * (size / 1500) ** 2) + 500
  for (let i = 0; i < count; i++) {
    let x = r()
    let y = r()
    // 절반은 띠 근처로 당김
    if (r() < 0.45) {
      const along = (r() - 0.5) * 1.3
      const across = (r() + r() - 1) * 0.08
      x = 0.5 + along * Math.cos(BAND_ANGLE) - across * Math.sin(BAND_ANGLE)
      y = 0.46 + along * Math.sin(BAND_ANGLE) + across * Math.cos(BAND_ANGLE)
    }
    const m = r() ** 3.2 // 밝기 분포: 어두운 별이 훨씬 많게
    const rad = 0.35 + m * 0.9
    const a = 0.18 + m * 0.7
    g.fillStyle = rgba(tints[Math.floor(r() * tints.length)], a)
    g.beginPath()
    g.arc(x * size, y * size, rad, 0, Math.PI * 2)
    g.fill()
  }
}

interface Bright {
  x: number
  y: number
  s: number
  d: number
  c: string
}

export default function IntroSky() {
  const ref = useRef<HTMLCanvasElement>(null)
  // 회전해도 모서리가 비지 않게 화면 대각선 크기의 정사각 층
  const size = useMemo(() => (typeof window === 'undefined' ? 1500 : Math.ceil(Math.hypot(window.innerWidth, window.innerHeight))), [])
  useEffect(() => {
    const cv = ref.current
    if (!cv) return
    // 텍스처 메모리: 데스크톱 대각선 1500px × 1.5 ≈ 2250² 정도까지만
    paint(cv, size, Math.min(1.5, window.devicePixelRatio || 1))
  }, [size])
  // 반짝이는 밝은 별 몇 개 — DOM 점(투명도만 애니메이션)
  const bright = useMemo<Bright[]>(() => {
    const r = rng(7)
    const out: Bright[] = []
    for (let i = 0; i < 22; i++) {
      out.push({
        x: r() * 100,
        y: r() * 100,
        s: 1.4 + r() * 1.8,
        d: r() * 6,
        c: r() < 0.25 ? 'var(--halo)' : r() < 0.4 ? 'var(--cool)' : 'var(--moon)',
      })
    }
    return out
  }, [])

  return (
    <div className="intro-sky" aria-hidden>
      <div className="intro-sky-turn" style={{ width: size, height: size, marginLeft: -size / 2, marginTop: -size / 2 }}>
        <canvas ref={ref} style={{ width: size, height: size }} />
        {bright.map((b, i) => (
          <i key={i} style={{ left: `${b.x}%`, top: `${b.y}%`, width: b.s, height: b.s, background: b.c, color: b.c, animationDelay: `${-b.d}s` }} />
        ))}
      </div>
      <div className="intro-sky-horizon" />
    </div>
  )
}
