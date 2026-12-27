import { memo, useEffect, useRef } from 'react'
import { drawSky } from './render'
import type { SkyState } from './model'

export const Sky = memo(function Sky({ state, seed, label, className }: { state: SkyState; seed: number; label: string; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const latest = useRef({ state, seed })
  latest.current = { state, seed }
  const frame = useRef(0)

  const paint = useRef(() => {
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      const el = ref.current
      if (!el || !el.clientWidth || !el.clientHeight) return
      const scale = Math.min(devicePixelRatio, 1.5)
      const w = Math.round(el.clientWidth * scale)
      const h = Math.round(el.clientHeight * scale)
      if (el.width !== w || el.height !== h) { el.width = w; el.height = h }
      drawSky(el, latest.current.state, latest.current.seed)
    })
  }).current

  useEffect(paint, [state, seed, paint])
  useEffect(() => {
    const el = ref.current!
    const ro = new ResizeObserver(() => paint())
    ro.observe(el)
    return () => { ro.disconnect(); cancelAnimationFrame(frame.current) }
  }, [paint])

  return (
    <canvas
      ref={ref}
      role={label ? 'img' : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
      className={className}
    />
  )
})
