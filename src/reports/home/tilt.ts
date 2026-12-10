/* Pointer tilt for the Home 3D (10 Dec): one listener each, updates batched to one per frame, CSS variables only (no re-render).
 * With reduced motion, or on touch screens, nothing moves. */
import { useEffect, type RefObject } from 'react'

const still = () => typeof window === 'undefined' || !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !window.matchMedia?.('(hover: hover) and (pointer: fine)').matches

/** Follows the pointer over `host`, writing --tx and --ty (−0.5 … 0.5) on it. */
export function useHostTilt(host: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = host.current
    if (!el || still()) return
    let raf = 0
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect()
      const px = (e.clientX - r.left) / r.width - 0.5, py = (e.clientY - r.top) / r.height - 0.5
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => { el.style.setProperty('--tx', px.toFixed(3)); el.style.setProperty('--ty', py.toFixed(3)) })
    }
    const leave = () => { cancelAnimationFrame(raf); el.style.setProperty('--tx', '0'); el.style.setProperty('--ty', '0') }
    el.addEventListener('pointermove', move); el.addEventListener('pointerleave', leave)
    return () => { cancelAnimationFrame(raf); el.removeEventListener('pointermove', move); el.removeEventListener('pointerleave', leave) }
  }, [host])
}

/** The headline cards inside `box` lean toward the pointer (at most 7°) and catch a light where it is. */
export function useCardTilt(box: RefObject<HTMLElement | null>, shown = true) {
  useEffect(() => {
    const el = box.current
    if (!el || still()) return
    let raf = 0, on: HTMLElement | null = null
    const reset = (c: HTMLElement | null) => { if (c) { c.classList.remove('hk-tilting'); for (const v of ['--rx', '--ry', '--gx', '--gy']) c.style.removeProperty(v) } }
    const move = (e: PointerEvent) => {
      const card = (e.target as HTMLElement).closest?.('.hk') as HTMLElement | null
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        if (card !== on) { reset(on); on = card }
        if (!card || card.classList.contains('hk-static')) return
        const r = card.getBoundingClientRect()
        const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height
        card.classList.add('hk-tilting')
        card.style.setProperty('--ry', `${((px - 0.5) * 14).toFixed(2)}deg`)
        card.style.setProperty('--rx', `${((0.5 - py) * 10).toFixed(2)}deg`)
        card.style.setProperty('--gx', `${(px * 100).toFixed(1)}%`)
        card.style.setProperty('--gy', `${(py * 100).toFixed(1)}%`)
      })
    }
    const leave = () => { cancelAnimationFrame(raf); reset(on); on = null }
    el.addEventListener('pointermove', move); el.addEventListener('pointerleave', leave)
    return () => { cancelAnimationFrame(raf); reset(on); el.removeEventListener('pointermove', move); el.removeEventListener('pointerleave', leave) }
  }, [box, shown])
}

