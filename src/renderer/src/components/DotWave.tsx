import { useEffect, useRef } from 'react'

/**
 * The dotted-wave art (OD §4.7): the app's own canvas drawing. 16 dotted lines, blue with every fifth one red, rising
 * from bottom left to top right and moving slowly. About 30 frames a second, nothing while the window is hidden, one
 * still frame when Windows asks for less motion or `animate` is false.
 */
export function DotWave({ height = 220, animate = true }: { height?: number; animate?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const still = !animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let raf = 0
    let last = -1000

    const draw = (ms: number): void => {
      const dpr = window.devicePixelRatio || 1
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const t = ms / 1000
      const rows = 16
      for (let r = 0; r < rows; r++) {
        const d = r / (rows - 1)                           // 0 = back line, 1 = front line
        const red = r % 5 === 2                            // lines 2, 7 and 12 are red
        ctx.fillStyle = red ? '#ff1a1a' : '#0055ff'
        const step = 3 + d * 3                             // dots sit closer on the back lines
        const size = 1.1 + d * 0.9
        for (let x = (r * 1.7) % step; x < w; x += step) {
          const u = x / w                                  // 0 = left edge, 1 = right edge
          const centre = h * (0.84 - 0.6 * u) + Math.sin(u * 5 + t * 0.5) * h * 0.1   // the ribbon climbs to the right
          const fan = (d - 0.5) * h * (0.12 + 0.4 * u)    // the lines spread apart to the right
          const ripple = Math.sin(u * 9 - t * 0.7 + d * 3) * 8 * d
          const y = centre + fan + ripple
          if (y < 0 || y > h) continue
          const alpha = Math.min(1, u * 2.5) * (0.35 + 0.65 * d) * (red ? 1 : 0.9)   // fades out to the left and to the back
          if (alpha < 0.03) continue
          ctx.globalAlpha = alpha
          ctx.fillRect(x, y, size, size)
        }
      }
      ctx.globalAlpha = 1
    }

    const loop = (ms: number): void => {
      raf = requestAnimationFrame(loop)
      if (document.hidden || ms - last < 33) return
      last = ms
      draw(ms)
    }

    if (still) draw(0)
    else raf = requestAnimationFrame(loop)
    const onResize = (): void => {
      if (still) draw(0)
    }
    window.addEventListener('resize', onResize)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', onResize)
    }
  }, [animate])

  return <canvas ref={ref} data-testid="dot-wave" aria-hidden="true" className="block w-full" style={{ height }} />
}
