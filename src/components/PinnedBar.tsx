/* 1 Jan, the user: the bar above a report (Back, Preview, Print, Export, WhatsApp, Email, Full screen, Refresh, Help) stays in
   view while the report is scrolled. It rests under the app's own header, whatever its height is: the menu bar and the top bar
   on a desktop, nothing in full screen, and nothing on a phone while its top bar is slid away. Rows pass under it, and what else
   sticks to the top of a report (the lists beside it) stands below it: pinnedBar.css reads the two heights set here. */
import { useLayoutEffect, useRef } from 'react'

const px = (v: number) => `${Math.round(v)}px`
/** The bottom edge of the app's header while the page is scrolled. */
const headHeight = () => [...document.querySelectorAll<HTMLElement>('.topnav, .topbar')].reduce((h, e) => {
  const s = getComputedStyle(e)
  return s.display === 'none' || s.position !== 'sticky' || e.classList.contains('tb-slid') ? h : Math.max(h, (parseFloat(s.top) || 0) + e.offsetHeight)
}, 0)

/** Put inside the bar that stays: it pins its parent. */
export function PinnedBar() {
  const at = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const bar = at.current?.parentElement, root = document.documentElement
    if (!bar) return
    let frame = 0, head = -1, tall = -1
    const place = () => {
      frame = 0
      if (!bar.offsetParent) return // another screen is shown; this one is kept behind it
      const h = headHeight(), b = bar.offsetHeight
      // as wide as the page: over the page's own margin on each side
      bar.style.setProperty('--pin-side', bar.parentElement?.id === 'main' ? getComputedStyle(bar.parentElement).paddingInlineStart : '6px')
      if (h !== head) root.style.setProperty('--pin-top', px(head = h))
      if (b !== tall) root.style.setProperty('--pin-bar', px(tall = b))
      bar.classList.toggle('is-stuck', scrollY > 0 && bar.getBoundingClientRect().top <= h + 1)
    }
    const soon = () => { frame ||= requestAnimationFrame(place) }
    bar.classList.add('pinned-bar'); root.classList.add('has-pinned-bar')
    place()
    const sizes = new ResizeObserver(soon); sizes.observe(bar)
    const slid = new MutationObserver(soon)
    for (const e of document.querySelectorAll('.topnav, .topbar')) { sizes.observe(e); slid.observe(e, { attributes: true, attributeFilter: ['class'] }) }
    slid.observe(root, { attributes: true, attributeFilter: ['class'] })
    addEventListener('scroll', soon, { passive: true }); addEventListener('resize', soon)
    return () => {
      cancelAnimationFrame(frame); sizes.disconnect(); slid.disconnect(); removeEventListener('scroll', soon); removeEventListener('resize', soon)
      bar.classList.remove('pinned-bar', 'is-stuck'); bar.style.removeProperty('--pin-side'); root.classList.remove('has-pinned-bar'); root.style.removeProperty('--pin-top'); root.style.removeProperty('--pin-bar')
    }
  }, [])
  return <span ref={at} hidden />
}
