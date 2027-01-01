/* 1 Jan, the user's choice: a report's filter bar is docked at the bottom of the window. The bar keeps its place in the page (an
   empty line), so it is as wide as the report it belongs to, also beside a list of reports. filterDock.css (read in App.tsx) places it from what
   is set here: where the report stands, and how much the page must leave free under its last row. */
import { useLayoutEffect, useRef } from 'react'

const px = (v: number) => `${Math.round(v)}px`

/** Put on the empty line around the bar: it docks its first child. */
export function useDock() {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const at = ref.current, bar = at?.firstElementChild as HTMLElement | null, root = document.documentElement
    // a report opened inside a popup keeps its filters above its rows
    if (!at || !bar || at.closest('.modal, .drawer, .drawer-wrap')) return
    at.classList.add('is-docked')
    let frame = 0
    const place = () => {
      frame = 0
      if (!at.offsetParent) return // another screen is shown; this one is kept behind it
      const r = at.getBoundingClientRect(), tabs = document.querySelector<HTMLElement>('.mob-bar'), under = tabs && getComputedStyle(tabs).display !== 'none' ? tabs.offsetHeight : 0
      bar.style.setProperty('--dock-x', px(r.left)); bar.style.setProperty('--dock-w', px(r.width))
      root.style.setProperty('--dock-under', px(under)); root.style.setProperty('--dock-h', px(getComputedStyle(bar).position === 'fixed' ? bar.offsetHeight : 0))
      root.classList.add('has-dock')
    }
    const soon = () => { frame ||= requestAnimationFrame(place) }
    place()
    const sizes = new ResizeObserver(soon); sizes.observe(at); sizes.observe(bar); sizes.observe(document.body)
    const full = new MutationObserver(soon); full.observe(root, { attributes: true, attributeFilter: ['class'] })
    addEventListener('resize', soon)
    return () => {
      cancelAnimationFrame(frame); sizes.disconnect(); full.disconnect(); removeEventListener('resize', soon)
      at.classList.remove('is-docked'); root.classList.remove('has-dock')
      for (const k of ['--dock-h', '--dock-under']) root.style.removeProperty(k)
    }
  }, [])
  return ref
}
