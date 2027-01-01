/* 31 Dec, the clients' ask: a report opens with only its dates at the top, and a Filters button beside them. The button
   opens everything else the report can be narrowed by, on the line below, and closes it again; what was set stays set, and
   the button says how many are in use. One piece for every report, on a desktop and a phone.
   1 Jan, the user (as in NetSuite): this bar is docked at the bottom of the window, so it stays in reach while the rows scroll,
   and its filters open upwards. On a phone it is one Filters button, with the dates on it, above the quick tabs (FilterDock.tsx).

   <ReportFilters testid="reg-bar"><div className="toolbar slim">…dates… <FiltersBtn /> …everything else…</div></ReportFilters> */
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Menu, SlidersHorizontal } from 'lucide-react'
import { t, tf } from '../lib/i18n'
import { cx } from '../lib/util'
import { useApp } from '../lib/store'
import { reportsStartOpen, useFullView } from './FullView'
import { useSlide, type Slide } from './Slide'
import { useExplorerHost } from '../reports/explorer/host'
import { useDock } from './FilterDock'
import { fmtDate } from '../lib/util'

interface Bar { open: boolean; toggle: () => void; n: number; any: boolean; /** the dates of the report, said on a phone's button */ when: string; testid: string }
const BarCtx = createContext<Bar | null>(null)

/** How many of these controls are set to something else than they start with. A list starts on its first choice, or on the
 *  one its `data-dflt` names; a box starts empty. `data-rf` on an element says its own number (0: it narrows nothing). */
export function countSet(els: Element[]) {
  let n = 0
  const look = (el: Element) => {
    const own = el.getAttribute('data-rf')
    if (own !== null) { n += Number(own) || 0; return }
    if (el instanceof HTMLSelectElement) { if (el.options.length && el.value !== (el.dataset.dflt ?? el.options[0]!.value)) n++; return }
    if (el instanceof HTMLInputElement) { if (!['checkbox', 'radio', 'date'].includes(el.type) && el.value.trim() !== (el.dataset.dflt ?? '')) n++; return }
    if (el.classList.contains('seg')) { const at = [...el.children].findIndex(b => b.getAttribute('aria-selected') === 'true' || b.getAttribute('aria-pressed') === 'true'); if (at > 0) n++; return }
    for (const c of el.children) look(c)
  }
  els.forEach(look)
  return n
}

export function ReportFilters({ testid, count, side, sideLabel = 'Reports', sideTestid, children }: { testid: string
  /** how many filters are in use, where the page knows better than its boxes show */ count?: number
  /** the list beside the report: while it is away, this bar has the button that brings it back */ side?: Slide; sideLabel?: string; sideTestid?: string; children: ReactNode }) {
  const [open, setOpen] = useState(reportsStartOpen)
  const [seen, setSeen] = useState({ n: 0, any: true, when: '' })
  const box = useRef<HTMLDivElement>(null)
  const read = () => {
    const btn = box.current?.querySelector('.rf-btn')
    if (!btn) return
    const rest: Element[] = []
    for (let e = btn.nextElementSibling; e; e = e.nextElementSibling) if (!e.matches('.rf-break, .toolbar-spacer')) rest.push(e)
    const days = [...box.current!.querySelectorAll<HTMLInputElement>('input[type=date]')].filter(e => !rest.some(r => r.contains(e))).slice(0, 2).map(e => e.value).filter(Boolean).map(v => fmtDate(v))
    const next = { n: countSet(rest), any: rest.length > 0, when: days.join(' – ') }
    setSeen(s => s.n === next.n && s.any === next.any && s.when === next.when ? s : next)
  }
  const at = useDock()
  // the boxes are read after every change of the page, and after a change inside the bar the page does not redraw for
  useLayoutEffect(read)
  useEffect(() => {
    const el = box.current; if (!el) return
    const seen = new MutationObserver(read); seen.observe(el, { childList: true, subtree: true })
    return () => seen.disconnect()
  }, [])
  return <BarCtx.Provider value={{ open, toggle: () => setOpen(o => !o), n: count ?? seen.n, any: seen.any, when: seen.when, testid }}><div className="rf-dock-at" ref={at}><div className="rf-line rf-dock">
    {side?.off && <button type="button" className="btn btn-default btn-sm rf-side" aria-expanded={false} onClick={() => side.slide(false)} title={t('Show the list')} data-testid={`${sideTestid}-open`}><Menu size={16} aria-hidden /> {t(sideLabel)}</button>}
    <div className={cx('rf', open && 'rf-open')} ref={box} data-testid={testid}>{children}</div></div></div>
  </BarCtx.Provider>
}

/** Goes after the dates: what stands before it always shows, what comes after it opens and closes with it. */
export function FiltersBtn() {
  const b = useContext(BarCtx)
  if (!b) return null
  const name = b.n ? tf('Filters ({n})', { n: b.n }) : t('Filters')
  return <>
    <button type="button" className={cx('btn btn-default rf-btn', b.n > 0 && 'rf-on')} hidden={!b.any} data-when={b.when || undefined} aria-expanded={b.open} title={t(b.open ? 'Close the filters' : 'Open the filters')} onClick={b.toggle} data-testid={`${b.testid}-filters`}><SlidersHorizontal size={16} aria-hidden /> {name}</button>
    <span className="rf-break" aria-hidden />
  </>
}

/** The top bar's Branch, for a report that follows it, while the full screen has folded the top bar away. */
export function BranchFilter() {
  const { idx, prefs, setPrefs, branchesAllowed } = useApp(), full = useFullView()
  const mine = idx.data.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  if (!full || mine.length < 2) return null
  return <label className="tf mis-f rf-branch"><span>{t('Branch')}</span><select value={prefs.branch} data-dflt={branchesAllowed === 'all' ? 'all' : undefined} onChange={e => setPrefs(p => ({ ...p, branch: e.target.value, warehouse: 'all' }))} data-testid="rf-branch">
    {branchesAllowed === 'all' && <option value="all">{t('All branches')}</option>}{mine.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
}

/** The arrow keys go through the list one report at a time, so it waits for a click, a tap or its own arrow button. */
let arrowAt = 0
if (typeof document !== 'undefined') document.addEventListener('keydown', e => { if (e.key.startsWith('Arrow')) arrowAt = Date.now() }, true)

/** The list of reports beside a report: away while a report is read, and away again once another is picked from it.
 *  Inside the Report Explorer the folders do that work, so a screen of several reports keeps them in a row above. */
export function useReportList(): Slide & { picked: () => void } {
  const stays = !!useExplorerHost() || reportsStartOpen()
  const s = useSlide(undefined, !stays)
  return { ...s, picked: () => { if (!stays && Date.now() - arrowAt > 150) s.put(true) } }
}
