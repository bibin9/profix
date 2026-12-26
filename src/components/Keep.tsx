/** Something that stays open while it is out of sight: a screen Back returns to, or a panel under another one (26 Dec).
 *  Hidden, it is taken off the page altogether, so nothing on it is found, printed or announced, and its timers and
 *  listeners stop; what was typed, picked and scrolled on it stays. */
import { Activity, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

type Spot = { el: Element; top: number; left: number }
export function Keep({ shown, className, page, children }: { shown: boolean; className?: string
  /** a whole screen: how far the page itself was scrolled comes back too */ page?: boolean; children: ReactNode }) {
  const [box] = useState(() => { const el = document.createElement('div'); if (className) el.className = className; else el.style.display = 'contents'; return el })
  return <><Place box={box} shown={shown} page={page} /><Activity mode={shown ? 'visible' : 'hidden'}>{createPortal(children, box)}</Activity></>
}

/** Comes before what it places, so the box is on the page by the time the screen in it measures itself or takes the cursor. */
function Place({ box, shown, page }: { box: HTMLElement; shown: boolean; page?: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const left = useRef<{ spots: Spot[]; y: number } | null>(null)
  useLayoutEffect(() => {
    if (!shown) return
    host.current!.appendChild(box)
    const was = left.current
    let stop: (() => void) | undefined
    if (was) stop = putBack(box, was.spots, page ? was.y : null)
    return () => {
      stop?.()
      const spots: Spot[] = []
      for (const el of box.querySelectorAll('*')) if (el.scrollTop || el.scrollLeft) spots.push({ el, top: el.scrollTop, left: el.scrollLeft })
      left.current = { spots, y: window.scrollY }
      box.remove()
    }
  }, [box, shown, page])
  return <div ref={host} style={{ display: 'contents' }} />
}

/** Scrolls back to where the user was. The lists read their records again, so the place may only be there a moment later:
 *  tried until it is, for up to three seconds, and never once the user scrolls or touches the screen. */
function putBack(box: HTMLElement, spots: Spot[], y: number | null): () => void {
  const until = Date.now() + 3000
  let frame = 0
  const go = () => {
    let done = true
    for (const s of spots) {
      if (!s.el.isConnected) continue
      s.el.scrollTop = s.top; s.el.scrollLeft = s.left
      if (Math.abs(s.el.scrollTop - s.top) > 2) done = false
    }
    if (y !== null) { window.scrollTo({ top: y, behavior: 'instant' }); if (Math.abs(window.scrollY - y) > 2) done = false }
    return done
  }
  const stop = () => { cancelAnimationFrame(frame); for (const e of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.removeEventListener(e, stop, true) }
  let steady = 0
  const step = () => { steady = go() ? steady + 1 : 0; if (steady < 20 && Date.now() < until && box.isConnected) frame = requestAnimationFrame(step); else stop() }
  go(); frame = requestAnimationFrame(step)
  for (const e of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.addEventListener(e, stop, { capture: true, passive: true })
  return stop
}
