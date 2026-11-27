import { useEffect, useRef } from 'react'
import { frame } from '../lib/fx'

export function FxCanvas() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')!
    let w = 0
    let h = 0
    const dpr = Math.min(2, devicePixelRatio || 1)
    const ro = new ResizeObserver(([entry]) => {
      w = entry.contentRect.width
      h = entry.contentRect.height
      canvas.width = Math.floor(w * dpr)
      canvas.height = Math.floor(h * dpr)
    })
    ro.observe(canvas)
    let raf = 0
    const loop = () => {
      if (w && h) frame(ctx, w, h, dpr)
      raf = requestAnimationFrame(loop)
    }
    loop()
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [])

  return <canvas ref={ref} className="fx-canvas" aria-hidden />
}
