/**
 * The faint light that follows the pointer, and the rim it brightens on
 * nearby `.surface` cards (styles in assets/css/main.css).
 *
 * Kept deliberately cheap: one rAF-throttled write per frame, CSS does the
 * drawing. Off entirely on touch devices and with reduced motion — there the
 * page simply has no moving light, which is the designed fallback, not a
 * degraded one. Decided 2026-12-18: keep it, but very faint.
 */
export function usePointerLight() {
  // Registered during setup: lifecycle hooks cannot be added from inside onMounted.
  let cleanup = () => {}
  onBeforeUnmount(() => cleanup())

  onMounted(() => {
    const fine = matchMedia('(pointer: fine)').matches
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!fine || reduce) return

    const root = document.documentElement
    /** How far outside a card the pointer still lights its rim, in px. */
    const REACH = 120
    let frame = 0
    let x = -9999
    let y = -9999
    let lit: HTMLElement[] = []

    const paint = () => {
      frame = 0
      root.style.setProperty('--mx', `${x}px`)
      root.style.setProperty('--my', `${y}px`)
      const next: HTMLElement[] = []
      for (const el of document.querySelectorAll<HTMLElement>('.surface')) {
        const r = el.getBoundingClientRect()
        const px = x - r.left
        const py = y - r.top
        if (px > -REACH && py > -REACH && px < r.width + REACH && py < r.height + REACH) {
          el.style.setProperty('--px', `${px}px`)
          el.style.setProperty('--py', `${py}px`)
          next.push(el)
        }
      }
      // Park the light off-card on surfaces the pointer has left.
      for (const el of lit) {
        if (!next.includes(el)) {
          el.style.removeProperty('--px')
          el.style.removeProperty('--py')
        }
      }
      lit = next
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(paint) }
    const onMove = (e: PointerEvent) => { x = e.clientX; y = e.clientY; schedule() }
    const onLeave = () => { x = -9999; y = -9999; schedule() }

    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('scroll', schedule, { passive: true })
    document.documentElement.addEventListener('pointerleave', onLeave)

    cleanup = () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('scroll', schedule)
      document.documentElement.removeEventListener('pointerleave', onLeave)
    }
  })
}
