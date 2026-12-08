import { useEffect, useRef, useState } from 'react'
import { Clock } from 'lucide-react'
import { useApp, type DrawerSpec } from '../lib/store'
import type { Index } from '../lib/engine'
import { ls } from '../lib/tenants'
import { t } from '../lib/i18n'

/** "Recent": the records this user opened (documents, items, customers, suppliers…), newest first, one click to open again. */
export interface RecentEntry { spec: DrawerSpec; title: string; type: string; at: string }
const MAX = 25
const key = (userId: string) => `qanat.recent.${userId}`
export const loadRecent = (userId: string): RecentEntry[] => { try { return JSON.parse(ls.get(key(userId)) ?? '[]') as RecentEntry[] } catch { return [] } }
const saveRecent = (userId: string, list: RecentEntry[]) => ls.set(key(userId), JSON.stringify(list))
const same = (a: DrawerSpec, b: DrawerSpec) => JSON.stringify({ ...a, keep: undefined }) === JSON.stringify({ ...b, keep: undefined })

/** What a drawer shows, as a name and a kind; null for "new" forms and other screens that are not a record. */
export function describe(idx: Index, s: DrawerSpec): { title: string; type: string } | null {
  const d = idx.data
  const by = <T extends { id: string; no?: string }>(list: T[] | undefined, id: string) => (list ?? []).find(x => x.id === id)
  const name = (id: string) => idx.customers.get(id)?.name ?? idx.suppliers.get(id)?.name ?? ''
  switch (s.kind) {
    case 'item': { const i = idx.items.get(s.sku); return i ? { title: `${i.sku} · ${i.name}`, type: 'Item' } : null }
    case 'party': { const p = (s.type === 'customers' ? idx.customers : idx.suppliers).get(s.id); return p ? { title: p.name, type: s.type === 'customers' ? 'Customer' : 'Supplier' } : null }
    case 'profile': {
      if (s.of.type === 'items') { const i = idx.items.get(s.of.id); return i ? { title: `${i.sku} · ${i.name}`, type: 'Item profile' } : null }
      const p = (s.of.type === 'customers' ? idx.customers : idx.suppliers).get(s.of.id); return p ? { title: p.name, type: s.of.type === 'customers' ? 'Customer profile' : 'Supplier profile' } : null
    }
    case 'invoice': { const x = by(d.invoices, s.id); return x ? { title: `${x.no} · ${name(x.customerId)}`, type: 'Sales invoice' } : null }
    case 'so': { const x = by(d.salesOrders, s.id); return x ? { title: `${x.no} · ${name(x.customerId)}`, type: 'Sales order' } : null }
    case 'quote': { const x = by(d.quotations, s.id); return x ? { title: `${x.no} · ${name(x.customerId)}`, type: 'Quotation' } : null }
    case 'po': { const x = by(d.pos, s.id); return x ? { title: `${x.no} · ${name(x.supplierId)}`, type: 'Purchase order' } : null }
    case 'bill': { const x = by(d.bills, s.id); return x ? { title: `${x.no} · ${name(x.supplierId)}`, type: 'Purchase bill' } : null }
    case 'payment': { const x = by(d.payments, s.id); return x ? { title: `${x.no} · ${name(x.partyId)}`, type: x.kind === 'receipt' ? 'Customer receipt' : x.kind === 'supplier' ? 'Supplier payment' : 'Payment' } : null }
    case 'transfer': { const x = by(d.transfers, s.id); return x ? { title: x.no, type: 'Stock transfer' } : null }
    case 'srn': { const x = by(d.salesReturns, s.id); return x ? { title: x.no, type: 'Sales return' } : null }
    case 'prn': { const x = by(d.purchaseReturns, s.id); return x ? { title: x.no, type: 'Purchase return' } : null }
    case 'journal': { const x = by(d.journals, s.id); return x ? { title: x.no, type: 'Journal entry' } : null }
    case 'account': { const a = d.accounts.find(x => x.code === s.code); return a ? { title: `${a.code} · ${a.name}`, type: 'Account' } : null }
    case 'employee': { const e = by(d.employees, s.id) as { name?: string } | undefined; return e?.name ? { title: e.name, type: 'Employee' } : null }
    default: return null
  }
}

/** Records each record drawer this user opens. */
export function useRecordRecent() {
  const { drawers, idx, user } = useApp()
  const top = drawers[drawers.length - 1]
  useEffect(() => {
    if (!top || !user?.id) return
    const desc = describe(idx, top)
    if (!desc) return
    const list = loadRecent(user.id).filter(e => !same(e.spec, top))
    saveRecent(user.id, [{ spec: top, ...desc, at: new Date().toISOString() }, ...list].slice(0, MAX))
  }, [top, user?.id]) // eslint-disable-line react-hooks/exhaustive-deps
}

const when = (iso: string) => {
  const d = new Date(iso)
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${t('at')} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
}

export function RecentButton() {
  const { user, idx, openDrawer, closeAllDrawers } = useApp()
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<RecentEntry[]>([])
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', off); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc) }
  }, [open])
  if (!user?.id) return null
  const toggle = () => { if (!open) setList(loadRecent(user.id).filter(e => describe(idx, e.spec))); setOpen(o => !o) }
  const clear = () => { saveRecent(user.id, []); setList([]) }
  return (
    <div className="recent" ref={box}>
      <button className={'btn btn-ghost recent-btn' + (open ? ' btn-on' : '')} onClick={toggle} title={t("Recent")} aria-label={t("Recent")} aria-expanded={open} aria-haspopup="menu" data-testid="recent-btn"><Clock size={16} aria-hidden /><span>{t('Recent')}</span></button>
      {open && <div className="recent-menu" role="menu" aria-label={t('Recently opened')} data-testid="recent-menu">
        <div className="recent-head"><b>{t('Recently opened')}</b>{list.length > 0 && <button className="link" onClick={clear} data-testid="recent-clear">{t('Clear')}</button>}</div>
        {list.length === 0 ? <p className="muted small recent-empty">{t('Records you open will show here.')}</p>
          : <ul>{list.map(e => <li key={e.at + e.title}><button role="menuitem" onClick={() => { setOpen(false); closeAllDrawers(); openDrawer(e.spec) }} data-testid="recent-row">
            <b>{e.title}</b><span>{t(e.type)} · {when(e.at)}</span></button></li>)}</ul>}
      </div>}
    </div>
  )
}
