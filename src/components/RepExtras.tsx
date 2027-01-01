/* 1 Jan, the user: "for all the reports all the cards and graphs should go down after the grid, also make it hide; if they want then click and
   show". A report opens with its rows alone. One button under the rows shows its cards and charts, and hides them again. Every report that is
   left starts shut the next time. A page with no rows (a chart or a form is the report itself) shows what it has. On paper nothing changes. */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { t } from '../lib/i18n'
import { reportsStartOpen } from './FullView'

export const EXTRAS = '.kpis, .rv-kpi-wrap, .rx-viz, .mis-metrics, .gl-summary, .soa-head, .aging-strip, .report-top, .mis-grid, .mis-obs, .mis-defs, .sp-grid, .chart-card, .fc, .cashvat-bar'
const CHARTS = '.rx-charts, .rx-viz-bar, .report-top, .mis-grid, .sp-grid, .chart-card, .fc, svg.recharts-surface'

export function RepExtras({ lean, page }: { lean: boolean; page: string }) {
  const [open, setOpen] = useState(reportsStartOpen)
  const [at, setAt] = useState<{ grid: boolean; host: HTMLElement | null; charts: boolean }>({ grid: false, host: null, charts: false })
  /** the page had its time to draw its rows and has none */
  const [late, setLate] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    setOpen(reportsStartOpen()); setLate(false)
    const main = document.getElementById('main')
    if (!lean || !main) return
    let frame = 0
    const host = document.createElement('div'); host.className = 'rep-extras no-print'
    const look = () => {
      frame = 0
      const root = [...main.querySelectorAll<HTMLElement>('.page-anim')].find(e => !e.hidden && e.getClientRects().length)
      const extras = root ? [...root.querySelectorAll<HTMLElement>(EXTRAS)].filter(e => !e.parentElement!.closest(EXTRAS)) : []
      const grid = !!root && [...root.querySelectorAll('table, .rx-empty, .empty')].some(e => !e.closest(EXTRAS))
      if (grid && extras.length) { const box = extras[0]!.parentElement!; if (host.parentElement !== box) box.appendChild(host) } else host.remove()
      const next = { grid, host: host.parentElement ? host : null, charts: extras.some(e => e.matches(CHARTS) || !!e.querySelector(CHARTS)) }
      setAt(a => a.grid === next.grid && a.host === next.host && a.charts === next.charts ? a : next)
    }
    const soon = () => { frame ||= requestAnimationFrame(look) }
    look()
    const seen = new MutationObserver(soon); seen.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] })
    const wait = setTimeout(() => setLate(true), 900)
    return () => { cancelAnimationFrame(frame); clearTimeout(wait); seen.disconnect(); host.remove(); setAt({ grid: false, host: null, charts: false }) }
  }, [lean, page])
  const shut = lean && !open && (at.grid || !late)
  useEffect(() => { document.documentElement.classList.toggle('rep-extras-shut', shut); return () => document.documentElement.classList.remove('rep-extras-shut') }, [shut])
  if (!at.host) return null
  const flip = () => { setOpen(!open); if (!open) requestAnimationFrame(() => requestAnimationFrame(() => btn.current?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }))) }
  return createPortal(<button ref={btn} type="button" className="btn btn-default btn-sm" aria-expanded={open} onClick={flip} data-testid="rep-extras">
    {open ? <ChevronUp size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />} {t(at.charts ? (open ? 'Hide cards and charts' : 'Show cards and charts') : (open ? 'Hide cards' : 'Show cards'))}</button>, at.host)
}
