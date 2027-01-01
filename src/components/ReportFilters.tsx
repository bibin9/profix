/* 31 Dec, the clients' ask: a report opens with only its dates at the top, and a Filters button beside them. The button
   opens everything else the report can be narrowed by, on the line below, and closes it again; what was set stays set, and
   the button says how many are in use. One piece for every report, on a desktop and a phone.
   1 Jan, the user: one slim row at the top, right above the rows, each name beside its box. The date slider opens with the
   filters. On a phone the row is one Filters button, with the dates on it.

   Clear stands beside Filters while anything is narrowed, and puts the report back as it opened: its own dates, and nothing behind
   Filters set. The way it is grouped stays (1 Jan, the user: "clear filter option required").

   <ReportFilters testid="reg-bar" clear={{ to: [first, last], go: () => … }}><div className="toolbar slim">…dates… <FiltersBtn /> …everything else…</div></ReportFilters> */
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Menu, SlidersHorizontal, X } from 'lucide-react'
import { t, tf } from '../lib/i18n'
import { cx } from '../lib/util'
import { useApp } from '../lib/store'
import { reportsStartOpen, useFullView } from './FullView'
import { useSlide, type Slide } from './Slide'
import { useExplorerHost } from '../reports/explorer/host'
import { fmtDate } from '../lib/util'

interface Bar { open: boolean; toggle: () => void; n: number; any: boolean; /** the dates of the report, said on a phone's button */ when: string; testid: string; /** puts the report back as it opened; not there when nothing is narrowed */ clear?: () => void }
/** How a report goes back to how it opened. `to`: the dates it opens with, in the order of its date boxes. `on`: something
 *  else is set; with no `to`, it alone says whether there is anything to clear, as the page knows better than its boxes show. */
export interface ClearTo { to?: (string | undefined)[]; on?: boolean; go: () => void }
const BarCtx = createContext<Bar | null>(null)

/** True inside a report's row of filters, which has its own Clear. */
export const useInReportBar = () => useContext(BarCtx) !== null

/** How many of these controls are set to something else than they start with. A list starts on its first choice, or on the
 *  one its `data-dflt` names; a box starts empty. `data-rf` on an element says its own number (0: it narrows nothing). */
export function countSet(els: Element[]) {
  let n = 0
  const look = (el: Element) => {
    const own = el.getAttribute('data-rf')
    if (own !== null) { n += Number(own) || 0; return }
    if (el instanceof HTMLSelectElement) { if (el.options.length && el.value !== (el.dataset.dflt ?? el.options[0]!.value)) n++; return }
    if (el instanceof HTMLInputElement) { if (!['checkbox', 'radio', 'date'].includes(el.type) && el.value.trim() !== (el.dataset.dflt ?? '')) n++; return }
    if (el.classList.contains('seg')) { const at = [...el.children].findIndex(b => b.getAttribute('aria-selected') === 'true' || b.getAttribute('aria-pressed') === 'true'); if (at > -1 && at !== Number((el as HTMLElement).dataset.dflt ?? 0)) n++; return }
    for (const c of el.children) look(c)
  }
  els.forEach(look)
  return n
}

export function ReportFilters({ testid, clear, count, side, sideLabel = 'Reports', sideTestid, children }: { testid: string; clear: ClearTo
  /** how many filters are in use, where the page knows better than its boxes show */ count?: number
  /** the list beside the report: while it is away, this bar has the button that brings it back */ side?: Slide; sideLabel?: string; sideTestid?: string; children: ReactNode }) {
  const [open, setOpen] = useState(reportsStartOpen)
  const [seen, setSeen] = useState({ n: 0, any: true, when: '', days: '', own: false })
  const box = useRef<HTMLDivElement>(null), { setPrefs, branchesAllowed, idx } = useApp()
  const read = () => {
    const btn = box.current?.querySelector('.rf-btn')
    if (!btn) return
    const rest: Element[] = []
    for (let e = btn.nextElementSibling; e; e = e.nextElementSibling) if (!e.matches('.rf-break, .rf-clear, .toolbar-spacer')) rest.push(e)
    const dates = [...box.current!.querySelectorAll<HTMLInputElement>('input[type=date]')].filter(e => !rest.some(r => r.contains(e))).slice(0, 2).map(e => e.value), days = dates.filter(Boolean).map(v => fmtDate(v))
    const next = { n: countSet(rest), any: rest.length > 0 || !!box.current!.querySelector('.date-slicer'), when: days.join(' – '), days: dates.join(), own: !!box.current!.querySelector('.rf-branch') }
    setSeen(s => s.n === next.n && s.any === next.any && s.when === next.when && s.days === next.days && s.own === next.own ? s : next)
  }
  // the boxes are read after every change of the page, and after a change inside the bar the page does not redraw for
  useLayoutEffect(read)
  useEffect(() => {
    const el = box.current; if (!el) return
    const seen = new MutationObserver(read); seen.observe(el, { childList: true, subtree: true })
    return () => seen.disconnect()
  }, [])
  const dated = !!clear.to && seen.days.split(',').some((d, i) => d !== (clear.to![i] ?? ''))
  const wipe = () => {
    // the branch box that full screen adds belongs to this row, not to the page
    if (seen.own) setPrefs(p => ({ ...p, branch: branchesAllowed === 'all' ? 'all' : idx.data.branches.find(b => branchesAllowed.includes(b.id))?.id ?? p.branch, warehouse: 'all' }))
    clear.go()
  }
  return <BarCtx.Provider value={{ clear: (clear.to || clear.on === undefined ? seen.n > 0 || dated || clear.on : clear.on) ? wipe : undefined, open, toggle: () => setOpen(o => !o), n: count ?? seen.n, any: seen.any, when: seen.when, testid }}><div className="rf-line">
    {side?.off && <button type="button" className="btn btn-default btn-sm rf-side" aria-expanded={false} onClick={() => side.slide(false)} title={t('Show the list')} data-testid={`${sideTestid}-open`}><Menu size={16} aria-hidden /> {t(sideLabel)}</button>}
    <div className={cx('rf', open && 'rf-open')} ref={box} data-testid={testid}>{children}</div></div>
  </BarCtx.Provider>
}

/** Goes after the dates: what stands before it always shows, what comes after it opens and closes with it. */
export function FiltersBtn() {
  const b = useContext(BarCtx)
  if (!b) return null
  const name = b.n ? tf('Filters ({n})', { n: b.n }) : t('Filters')
  return <>
    <button type="button" className={cx('btn btn-default rf-btn', b.n > 0 && 'rf-on')} hidden={!b.any} data-when={b.when || undefined} aria-expanded={b.open} title={t(b.open ? 'Close the filters' : 'Open the filters')} onClick={b.toggle} data-testid={`${b.testid}-filters`}><SlidersHorizontal size={16} aria-hidden /> {name}</button>
    {b.clear && <button type="button" className="btn btn-default rf-clear" aria-label={t('Clear filters')} title={t('Clear every filter and go back to the first dates')} onClick={e => { const at = e.currentTarget.parentElement?.querySelector<HTMLElement>('.rf-btn:not([hidden])'); b.clear!(); at?.focus() }} data-testid={`${b.testid}-clear`}><X size={15} aria-hidden /><span>{t('Clear')}</span></button>}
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
