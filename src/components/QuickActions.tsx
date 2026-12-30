import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useBackLayer } from '../lib/backLayer'
import { Zap, X, Search, Star, Plus, ChevronRight } from 'lucide-react'
import { useApp, MODULES, moduleById, type DrawerSpec, type Route } from '../lib/store'
import { TRANSACTIONS, TX_GROUPS, REPORT_GROUPS, REPORT_GROUP_MODULES, isReportGroup } from '../lib/transactions'
import { REPORT_PAGE_GROUP } from '../reports/reportBuilder'
import { MASTERS, MASTER_GROUPS } from '../lib/masters'
import type { ModuleId } from '../lib/types'
import { cx } from '../lib/util'
import { t } from '../lib/i18n'

/** One screen in the Quick Actions panel: click the name to open it, or New to start a record straight away. */
interface QaEntry { key: string; label: string; group: string; sub?: string; route: Route; newLabel?: string; onNew?: () => void; /** Sub-heading inside the group (Masters and Reports are split by area, like Transactions). */ part?: string }

/** Master lists that can be added to straight from the panel. */
const MASTER_NEW: Record<string, DrawerSpec> = {
  items: { kind: 'item-new' }, customers: { kind: 'party-new', type: 'customers' }, suppliers: { kind: 'party-new', type: 'suppliers' }, locations: { kind: 'warehouse-new' },
}
const SETUP: ModuleId[] = ['settings', 'branches']
// the Sales and Purchase registers (BR-111) are starred too (21 Dec, the user's ask: "put it in quick screen")
const QA_DEFAULT_FAV = ['tx:delivery-invoice', 'tx:quotation', 'tx:receipt', 'tx:purchase-order', 'master:items', 'page:sales:register', 'page:procurement:register']

/** Every screen the signed-in user can open, grouped like the Transactions and Masters menus, then reports and setup. */
// oxlint-disable-next-line react/only-export-components -- shared with Find a process
export function useQuickEntries(close: () => void): { entries: QaEntry[]; groups: string[] } {
  const app = useApp()
  const { pagesOf, shown, can, navigate, openDrawer } = app
  return useMemo(() => {
    const out: QaEntry[] = []
    const opens = (m: ModuleId, p: string) => shown(m) && pagesOf(m).some(x => x.id === p)
    for (const x of TRANSACTIONS) {
      if (!opens(x.module, x.page)) continue
      const g = TX_GROUPS.find(y => y.id === x.group)!.label
      const e: QaEntry = { key: `tx:${x.id}`, label: x.label, group: g, sub: x.blurb, route: { module: x.module, page: x.page } }
      if (x.create && can(x.create.perm[0], x.create.perm[1])) { const spec = x.create.spec; e.newLabel = x.create.label ?? 'New'; e.onNew = () => { close(); openDrawer(spec) } }
      else if (x.start && can(x.start.perm[0], x.start.perm[1])) { e.newLabel = x.start.label; e.onNew = () => { close(); navigate({ module: x.module, page: x.page }) } }
      out.push(e)
    }
    for (const x of MASTERS) {
      if (!opens(x.module, x.page)) continue
      const e: QaEntry = { key: `master:${x.id}`, label: x.label, group: 'Masters', part: MASTER_GROUPS.find(g => g.id === x.group)?.label, sub: x.blurb, route: { module: x.module, page: x.page } }
      const spec = MASTER_NEW[x.id]
      if (spec && can(x.module, 'create')) { e.newLabel = 'New'; e.onNew = () => { close(); openDrawer(spec) } }
      out.push(e)
    }
    // everything else: dashboards, reports, compliance and setup screens, so the panel reaches every screen
    const seen = new Set(out.map(e => `${e.route.module}:${e.route.page}`))
    for (const m of MODULES) {
      if (m.id === 'transactions' || m.id === 'masters' || !shown(m.id)) continue
      for (const p of pagesOf(m.id)) {
        const k = `${m.id}:${p.id}`; if (seen.has(k)) continue; seen.add(k)
        if (m.id === 'reports' && isReportGroup(p.id)) continue
        const rg = m.id === 'reports' ? REPORT_GROUPS.find(g => g.id === REPORT_PAGE_GROUP[p.id])?.label ?? 'General' : SETUP.includes(m.id) ? undefined : REPORT_GROUPS.find(g => g.id !== 'dashboards' && REPORT_GROUP_MODULES[g.id]?.includes(m.id))?.label ?? moduleById(m.id).label
        // 26 Dec (UAT: two entries with one name): Finance's register is named here as the Report Library names it
        out.push({ key: `page:${k}`, label: k === 'finance:purchase-register' && out.some(e => e.label === p.label) ? 'Purchase Register with Discounts and Returns' : p.label, group: SETUP.includes(m.id) ? 'Setup' : 'Reports & Dashboards', part: rg, sub: m.id === 'reports' || SETUP.includes(m.id) ? undefined : moduleById(m.id).label, route: { module: m.id, page: p.id } })
      }
    }
    const order = [...TX_GROUPS.map(g => g.label as string), 'Masters', 'Reports & Dashboards', 'Setup']
    // within Masters and Reports, keep each area together in the Transactions order
    const parts = ['General', ...REPORT_GROUPS.map(g => g.label as string), ...MODULES.map(m => m.label)]
    const rank = (e: QaEntry) => (e.part ? parts.indexOf(e.part) : -1)
    const sorted = out.map((e, i) => ({ e, i })).sort((a, b) => a.e.group === b.e.group ? rank(a.e) - rank(b.e) || a.i - b.i : 0).map(x => x.e)
    return { entries: sorted, groups: order.filter(g => out.some(e => e.group === g)) }
  }, [pagesOf, shown, can, navigate, openDrawer, close])
}

/* Report step 5 (21 Dec): the panel groups screens as Sell, Buy, Stock, Money and Reports, with the most used first in
   each; the rest follow in their usual areas. Only the panel's grouping changes: every screen, its star and its New
   button are as before, and Find a process keeps its own wording. */
const QA_GROUP_NAME: Record<string, string> = { Sales: 'Sell', Purchase: 'Buy', Inventory: 'Stock', Finance: 'Money', Masters: 'Lists', 'Reports & Dashboards': 'Reports' }
/** A few screens sit with the work they belong to: the customer's receipt with selling, the supplier's payment with buying. */
const QA_MOVE: Record<string, string> = { 'tx:receipt': 'Sell', 'tx:payment': 'Buy', 'master:items': 'Stock', 'tx:claim': 'Money' }
const QA_ORDER = ['Sell', 'Buy', 'Stock', 'Money', 'Reports', 'HR & Payroll', 'Production & Projects', 'CRM', 'Lists', 'Setup']
/** The most used screens of each group, first and in this order. */
const QA_FIRST: Record<string, string[]> = {
  Sell: ['tx:delivery-invoice', 'tx:sales-order', 'tx:quotation', 'tx:receipt'],
  Buy: ['tx:purchase-order', 'tx:goods-receipt', 'tx:purchase-bill', 'tx:payment'],
  Stock: ['tx:transfer', 'tx:stock-count', 'master:items'],
  Money: ['tx:journal', 'tx:claim'],
}
// oxlint-disable-next-line react/only-export-components -- tested on its own
export function quickGroups(entries: QaEntry[]): { entries: QaEntry[]; groups: string[] } {
  const named = entries.map(e => {
    const g = QA_MOVE[e.key] ?? QA_GROUP_NAME[e.group] ?? e.group
    return QA_MOVE[e.key] ? { ...e, group: g, part: undefined } : { ...e, group: g }
  })
  const rank = (e: QaEntry) => { const i = (QA_FIRST[e.group] ?? []).indexOf(e.key); return i < 0 ? 99 : i }
  const sorted = named.map((e, i) => ({ e, i })).sort((a, b) => {
    const ga = QA_ORDER.indexOf(a.e.group), gb = QA_ORDER.indexOf(b.e.group)
    return (ga < 0 ? 99 : ga) - (gb < 0 ? 99 : gb) || rank(a.e) - rank(b.e) || a.i - b.i
  }).map(x => x.e)
  const groups = [...QA_ORDER.filter(g => sorted.some(e => e.group === g)), ...[...new Set(sorted.map(e => e.group))].filter(g => !QA_ORDER.includes(g))]
  return { entries: sorted, groups }
}

/** Top-bar Quick Actions: a lightning button that slides in a panel from the right with every main screen, searchable, with favourites. */
export function QuickActions() {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyQ') { e.preventDefault(); setOpen(o => !o) } }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  }, [])
  return <>
    <button className={cx('btn btn-ghost layout-toggle qa-btn', open && 'btn-on')} onClick={() => setOpen(o => !o)} aria-expanded={open} aria-haspopup="dialog"
      title={t('Quick Actions: every screen in one place (Alt+Q)')} aria-label={t('Quick Actions')} data-testid="quick-actions"><Zap size={18} /><span className="hide-sm">{t('Quick actions')}</span></button>
    {open && createPortal(<QuickPanel close={close} />, document.body)}
  </>
}

function QuickPanel({ close }: { close: () => void }) {
  const { prefs, setPrefs, navigate, route } = useApp()
  const all = useQuickEntries(close)
  const { entries, groups } = useMemo(() => quickGroups(all.entries), [all.entries])
  useBackLayer(close)
  const [q, setQ] = useState('')
  const [tab, setTab] = useState<string>('All')
  const input = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
    window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true)
  }, [close])
  const fav = prefs.quickFav ?? QA_DEFAULT_FAV
  const toggleFav = (k: string) => setPrefs(p => { const f = p.quickFav ?? QA_DEFAULT_FAV; return { ...p, quickFav: f.includes(k) ? f.filter(x => x !== k) : [...f, k] } })
  const favs = fav.map(k => entries.find(e => e.key === k)).filter(Boolean) as QaEntry[]
  const s = q.trim().toLowerCase()
  const match = (e: QaEntry) => !s || e.label.toLowerCase().includes(s) || t(e.label).toLowerCase().includes(s) || (e.sub ?? '').toLowerCase().includes(s) || e.group.toLowerCase().includes(s)
  const sections: [string, QaEntry[]][] = s
    ? groups.map(g => [g, entries.filter(e => e.group === g && match(e))] as [string, QaEntry[]]).filter(([, l]) => l.length > 0)
    : tab === 'Favourites' ? [['Favourites', favs]]
    : tab === 'All' ? [...(favs.length ? [['Favourites', favs] as [string, QaEntry[]]] : []), ...groups.map(g => [g, entries.filter(e => e.group === g)] as [string, QaEntry[]])]
    : [[tab, entries.filter(e => e.group === tab)]]
  const first = sections[0]?.[1][0]
  const go = (e: QaEntry) => { close(); navigate(e.route) }
  const here = (e: QaEntry) => route.module === e.route.module && route.page === e.route.page
  return (
    <div className="qa-wrap" data-testid="quick-panel">
      <div className="qa-backdrop" onClick={close} />
      <div className="qa-panel" role="dialog" aria-modal="true" aria-label={t('Quick Actions')} ref={panel}>
        <div className="qa-head">
          <h2><Zap size={18} aria-hidden /> {t('Quick Actions')}</h2>
          <button className="icon-btn" onClick={close} aria-label={t('Close')} data-testid="quick-close"><X size={18} /></button>
        </div>
        <div className="qa-search"><Search size={16} aria-hidden />
          <input ref={input} value={q} onChange={e => setQ(e.target.value)} placeholder={t('Find a screen: invoice, VAT, payroll…')} aria-label={t('Find a screen')} data-testid="quick-search"
            onKeyDown={e => { if (e.key === 'Enter' && first) { e.preventDefault(); go(first) } }} />
          {q && <button className="icon-btn" onClick={() => { setQ(''); input.current?.focus() }} aria-label={t('Clear')}><X size={14} /></button>}
        </div>
        {!s && <div className="qa-tabs" role="tablist" aria-label={t('Areas')}>
          {['All', 'Favourites', ...groups].map(g => <button key={g} role="tab" aria-selected={tab === g} className={cx('qa-tab', tab === g && 'on')} onClick={() => { setTab(g); panel.current?.querySelector('.qa-body')?.scrollTo({ top: 0 }) }} data-testid={`quick-tab-${g}`}>
            {g === 'Favourites' && <Star size={12} aria-hidden />}{t(g)}</button>)}
        </div>}
        <div className="qa-body">
          {sections.length === 0 && <div className="qa-empty">{t('No screen matches')} “{q}”.</div>}
          {sections.map(([g, list]) => (
            <section key={g} className="qa-sec" aria-label={t(g)}>
              <h3>{g === 'Favourites' && <Star size={12} aria-hidden />}{t(g)}<span className="qa-count">{list.length}</span></h3>
              {list.length === 0 && g === 'Favourites' && <p className="qa-empty small">{t('Tap the star next to any screen to keep it here.')}</p>}
              <ul>
                {list.map((e, i) => {
                  const starred = fav.includes(e.key)
                  const head = g !== 'Favourites' && e.part && e.part !== list[i - 1]?.part ? <li key={`h-${e.part}`} className="qa-part" aria-hidden>{t(e.part)}</li> : null
                  return <Fragment key={e.key}>{head}<li className={cx('qa-row', here(e) && 'here')}>
                    <button className="qa-open" onClick={() => go(e)} data-testid={`quick-open-${e.key}`} title={e.sub}>
                      <span className="qa-label">{t(e.label)}</span>{e.sub && g !== 'Favourites' && e.group === 'Reports' && <span className="qa-sub">{t(e.sub)}</span>}
                      <ChevronRight size={14} className="qa-chev" aria-hidden />
                    </button>
                    {e.onNew && <button className="qa-new" onClick={e.onNew} title={t(e.newLabel ?? 'New')} data-testid={`quick-new-${e.key}`}><Plus size={13} aria-hidden /><span>{t(e.newLabel === 'New' || !e.newLabel ? 'New' : e.newLabel)}</span></button>}
                    <button className={cx('qa-star', starred && 'on')} onClick={() => toggleFav(e.key)} aria-pressed={starred} aria-label={`${starred ? t('Remove from favourites') : t('Add to favourites')}: ${t(e.label)}`} data-testid={`quick-star-${e.key}`}>
                      <Star size={14} fill={starred ? 'currentColor' : 'none'} /></button>
                  </li></Fragment>
                })}
              </ul>
            </section>
          ))}
        </div>
        <div className="qa-foot small muted">{t('Alt+Q opens and closes this panel. Esc closes it.')}</div>
      </div>
    </div>
  )
}
