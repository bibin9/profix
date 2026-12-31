/* Full screen for a list or a report (20 Dec, from the ServiceDesk screens the user shared): the menus, the top bar and
   the phone's quick tabs fold away so the table gets the whole window. Where the browser allows it the page also goes
   browser full screen (Escape leaves both); where it does not (an iPhone), the menus still fold and the Exit button that
   stays on screen brings them back. Nothing is saved: a reload always opens with the menus shown. */
import { useSyncExternalStore } from 'react'
import { Maximize2, Menu, Minimize2 } from 'lucide-react'
import { t } from '../lib/i18n'
import { useOnReportBar } from '../lib/exportActions'

let on = false
/** 31 Dec: on because a report opened, not because someone pressed Full screen. It ends when the report is left. */
let auto = false
let browserFs = false
const subs = new Set<() => void>()
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
const emit = () => subs.forEach(f => f())
export const isFullView = () => on

/** The scripts that check the older flows open a report with its menus, filters and lists in view, as after one click on each. */
export const reportsStartOpen = () => { try { return localStorage.getItem('profix.e2e.reportsOpen') === '1' } catch { return false } }

/** 31 Dec, the clients' ask: a report opens on the whole window. Only the menus fold (a browser goes full screen by itself
 *  for a click alone), and Show the menus, always in the corner, brings them back for as long as the report is open. */
export function openFull() {
  if (on || typeof document === 'undefined' || reportsStartOpen()) return
  on = auto = true
  document.documentElement.classList.add('full-view')
  emit()
}
/** The report was left: the menus come back, unless Full screen was pressed by hand. */
export function leaveFull() { if (auto) setFullView(false) }

export function setFullView(v: boolean) {
  if ((on === v && !(v && auto)) || typeof document === 'undefined') return
  on = v; auto = false
  document.documentElement.classList.toggle('full-view', v)
  const el = document.documentElement
  try {
    if (v && typeof el.requestFullscreen === 'function' && !document.fullscreenElement) {
      el.requestFullscreen().then(() => { browserFs = true }, () => { browserFs = false })
    } else if (!v && document.fullscreenElement && browserFs) {
      browserFs = false
      void document.exitFullscreen().catch(() => {})
    }
  } catch { browserFs = false }
  emit()
}

if (typeof document !== 'undefined') {
  // Escape (or the browser's own control) left browser full screen: the menus come back too
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && browserFs) { browserFs = false; setFullView(false) } })
}

/** Full screen that a report opened by itself: the Full screen button still offers the whole display. */
const isAuto = () => auto
export function useFullView() { return useSyncExternalStore(subscribe, isFullView, () => false) }
/** Full screen was pressed, not only a report opened. */
export function useFullByHand() { return useSyncExternalStore(subscribe, () => on && !auto, () => false) }

/** The button on a list's or a report's toolbar. */
export function FullViewButton({ testid = 'full-view', said }: { testid?: string; /** a report's button, with its name beside the picture; in the bar above a report it looks like the bar's other buttons */ said?: boolean | 'bar' }) {
  const full = useFullView(), byItself = useSyncExternalStore(subscribe, isAuto, () => false), v = full && !byItself, onBar = useOnReportBar()
  // on a report page the bar above the page has the one Full screen button
  if (!said && onBar) return null
  // in full screen the Exit button in the corner is the way back, always in view however far the report is scrolled
  if (said && v) return null
  // an icon, like Refresh beside it, so the toolbar keeps to one line; its name is said and shown on hover
  return <button type="button" className={said === 'bar' ? 'fv-bar' : said ? 'btn btn-default fv-said' : 'btn btn-ghost btn-sm fv-btn'} aria-pressed={v} aria-label={t(v ? 'Exit full screen' : 'Full screen')}
    title={`${t(v ? 'Exit full screen' : 'Full screen')}: ${t(v ? 'Show the menus again' : 'Give this screen the whole window')}`} onClick={() => setFullView(!v)} data-testid={testid}>
    {v ? <Minimize2 size={15} aria-hidden /> : <Maximize2 size={15} aria-hidden />}{said && <span>{t(v ? 'Exit full screen' : 'Full screen')}</span>}</button>
}

/** While full screen is on, one button stays in the corner, so the menus can always be brought back (phones have no Escape). */
export function FullViewExit() {
  const v = useFullView(), byItself = useSyncExternalStore(subscribe, isAuto, () => false)
  if (!v) return null
  // a report folded the menus by itself: this brings them back (its Full screen button still offers the whole display)
  return <button type="button" className="fv-exit" onClick={() => setFullView(false)} data-testid="full-view-exit">{byItself ? <Menu size={15} aria-hidden /> : <Minimize2 size={15} aria-hidden />} {t(byItself ? 'Show the menus' : 'Exit full screen')}</button>
}
