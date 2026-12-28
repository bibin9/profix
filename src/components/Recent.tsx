import { useEffect, useReducer, useRef, useState } from 'react'
import { Clock } from 'lucide-react'
import { useApp, type DrawerSpec } from '../lib/store'
import type { Index } from '../lib/engine'
import { ls } from '../lib/tenants'
import { t } from '../lib/i18n'
import { onePage } from '../lib/recordPage'
import { LOADS_ITSELF, NOTED, noted, notedKey as key2 } from '../lib/recentNoted'

/** "Recent": the records this user opened (documents, items, customers, suppliers…), newest first, one click to open again. */
export interface RecentEntry { spec: DrawerSpec; title: string; type: string; at: string }
const MAX = 25
const key = (userId: string) => `qanat.recent.${userId}`
export const loadRecent = (userId: string): RecentEntry[] => { try { return oneEach(JSON.parse(ls.get(key(userId)) ?? '[]') as RecentEntry[]) } catch { return [] } }
const saveRecent = (userId: string, list: RecentEntry[]) => ls.set(key(userId), JSON.stringify(list))
const same = (a: DrawerSpec, b: DrawerSpec) => JSON.stringify({ ...a, keep: undefined }) === JSON.stringify({ ...b, keep: undefined })

/** Entries kept from when a customer, supplier or item had a profile page beside its panel: the same record is listed once. */
const WAS_PROFILE: Record<string, string> = { 'Customer profile': 'Customer', 'Supplier profile': 'Supplier', 'Item profile': 'Item' }
const oneEach = (list: RecentEntry[]): RecentEntry[] => list.map(e => ({ ...e, spec: onePage(e.spec), type: WAS_PROFILE[e.type] ?? e.type })).filter((e, i, all) => all.findIndex(x => same(x.spec, e.spec)) === i)

/** What a drawer shows, as a name and a kind; null for "new" forms and other screens that are not a record. */
export function describe(idx: Index, s: DrawerSpec): { title: string; type: string } | null {
  const d = idx.data
  s = onePage(s)
  const by = <T extends { id: string; no?: string }>(list: T[] | undefined, id: string) => (list ?? []).find(x => x.id === id)
  const name = (id: string) => idx.customers.get(id)?.name ?? idx.suppliers.get(id)?.name ?? ''
  switch (s.kind) {
    case 'item': { const i = idx.items.get(s.sku); return i ? { title: `${i.sku} · ${i.name}`, type: 'Item' } : null }
    case 'party': { const p = (s.type === 'customers' ? idx.customers : idx.suppliers).get(s.id); return p ? { title: p.name, type: s.type === 'customers' ? 'Customer' : 'Supplier' } : null }
    case 'invoice': { const x = by(d.invoices, s.id); return x ? { title: `${x.no} · ${name(x.customerId)}`, type: 'Sales invoice' } : null }
    case 'so': { const x = by(d.salesOrders, s.id); return x ? { title: `${x.no} · ${name(x.customerId)}`, type: 'Sales order' } : null }
    case 'quote': { const x = by(d.quotations, s.id); return x ? { title: `${x.no} · ${name(x.customerId)}`, type: 'Quotation' } : null }
    case 'po': { const x = by(d.pos, s.id); return x ? { title: `${x.no} · ${name(x.supplierId)}`, type: 'Purchase order' } : null }
    case 'bill': { const x = by(d.bills, s.id); return x ? { title: `${x.no} · ${name(x.supplierId)}`, type: 'Purchase bill' } : null }
    case 'payment': { const x = by(d.payments, s.id); return x ? { title: `${x.no} · ${name(x.partyId)}`, type: x.kind === 'receipt' ? 'Customer receipt' : x.kind === 'supplier' ? 'Supplier payment' : 'Payment' } : null }
    case 'deposit': {
      if (s.side === 'customer') { const x = by(d.customerAdvances, s.id); return x ? { title: `${x.no} · ${name(x.customerId)}`, type: 'Customer advance' } : null }
      const x = by(d.supplierAdvances, s.id); return x ? { title: `${x.no} · ${name(x.supplierId)}`, type: 'Supplier advance' } : null
    }
    case 'transfer': { const x = by(d.transfers, s.id); return x ? { title: x.no, type: 'Stock transfer' } : null }
    case 'srn': { const x = by(d.salesReturns, s.id); return x ? { title: x.no, type: 'Sales return' } : null }
    case 'prn': { const x = by(d.purchaseReturns, s.id); return x ? { title: x.no, type: 'Purchase return' } : null }
    case 'journal': { const x = by(d.journals, s.id); return x ? { title: x.no, type: 'Journal entry' } : null }
    case 'account': { const a = d.accounts.find(x => x.code === s.code); return a ? { title: `${a.code} · ${a.name}`, type: 'Account' } : null }
    case 'employee': { const e = by(d.employees, s.id) as { name?: string } | undefined; return e?.name ? { title: e.name, type: 'Employee' } : null }
    // 21 Dec ("Recent open, recheck all"): every other record panel is listed too, not only the documents above
    case 'enquiry': { const x = by(d.enquiries, s.id); return x ? { title: `${x.no} · ${name(x.customerId)}`, type: 'Enquiry' } : null }
    case 'deal': { const x = by(d.deals, s.id); return x ? { title: `${x.no} · ${x.title}`, type: 'Deal' } : null }
    case 'deposit': { const x = s.side === 'customer' ? by(d.customerAdvances, s.id) : by(d.supplierAdvances, s.id); return x ? { title: `${x.no} · ${name('customerId' in x ? x.customerId : x.supplierId)}`, type: s.side === 'customer' ? 'Customer deposit' : 'Supplier advance' } : null }
    case 'grn': { const x = by(d.grns, s.id); return x ? { title: `${x.no} · ${name(x.supplierId)}`, type: 'Goods receipt' } : null }
    case 'mr': { const x = by(d.materialRequests, s.id); return x ? { title: x.no, type: 'Material request' } : null }
    case 'rfq': { const x = by(d.rfqs, s.id); return x ? { title: x.no, type: 'Request for quotation' } : null }
    case 'ste': { const x = by(d.stockEntries, s.id); return x ? { title: x.no, type: x.purpose } : null }
    case 'lcv': { const x = by(d.landedCosts, s.id); return x ? { title: `${x.no} · ${name(x.supplierId)}`, type: 'Landed cost' } : null }
    case 'pdc': { const x = by(d.pdcs, s.id); return x ? { title: `${x.no} · ${name(x.partyId)}`, type: 'Post-dated cheque' } : null }
    case 'opening': { const x = by(d.openings, s.id); return x ? { title: x.no, type: 'Opening stock' } : null }
    case 'wo': { const x = by(d.workOrders, s.id); return x ? { title: `${x.no} · ${idx.items.get(x.sku)?.name ?? x.sku}`, type: 'Work order' } : null }
    case 'bom': { const x = by(d.boms, s.id); return x ? { title: `${x.no} · ${idx.items.get(x.sku)?.name ?? x.sku}`, type: 'Bill of materials' } : null }
    case 'asset': { const x = by(d.assets, s.id); return x ? { title: `${x.no} · ${x.name}`, type: 'Asset' } : null }
    case 'claim': { const x = by(d.claims, s.id); const e = x && by(d.employees, x.empId) as { name?: string } | undefined; return x ? { title: e?.name ? `${x.no} · ${e.name}` : x.no, type: 'Expense claim' } : null }
    case 'payroll': { const x = by(d.payrolls, s.id); return x ? { title: `${x.no} · ${x.month}`, type: 'Payroll run' } : null }
    case 'payslip': { const x = by(d.payrolls, s.runId); const e = by(d.employees, s.empId) as { name?: string } | undefined; return x && e?.name ? { title: `${x.no} · ${e.name}`, type: 'Payslip' } : null }
    case 'lead': { const x = by(d.leads, s.id); return x ? { title: `${x.no} · ${x.name}`, type: 'Lead' } : null }
    // project and service call: in the demo they are in the books; on the server their panel loads them itself and names them
    case 'project': { const x = by(d.projects, s.id); return x ? { title: `${x.no} · ${x.name}`, type: 'Project' } : noted.get(key2(s)) ?? null }
    case 'service': { const x = by(d.serviceCalls, s.id); return x ? { title: `${x.no} · ${name(x.customerId)}`, type: 'Service call' } : noted.get(key2(s)) ?? null }
    case 'retreq': return noted.get(key2(s)) ?? null
    default: return null
  }
}

const listed = (idx: Index, e: RecentEntry) => !!describe(idx, e.spec) || LOADS_ITSELF.has(e.spec.kind)

/** Records each record drawer this user opens.
 *  21 Dec: a panel is recorded when it is opened, not again when the panel over it closes (that moved the record
 *  underneath, a quotation or a customer, above the order just opened from it). A record not in the books yet (a
 *  document just saved, or a panel that loads its record itself) is recorded as soon as it is there. */
export function useRecordRecent() {
  const { drawers, idx, user } = useApp()
  const top = drawers[drawers.length - 1]
  const seen = useRef<DrawerSpec[]>([])
  const waiting = useRef<DrawerSpec | null>(null)
  const [named, bump] = useReducer((n: number) => n + 1, 0)
  useEffect(() => { window.addEventListener(NOTED, bump); return () => window.removeEventListener(NOTED, bump) }, [])
  useEffect(() => {
    const before = seen.current
    seen.current = drawers
    if (!top || !user?.id) { waiting.current = null; return }
    if (!before.includes(top)) waiting.current = top
    if (waiting.current !== top) return
    const desc = describe(idx, top)
    if (!desc) return
    waiting.current = null
    const list = loadRecent(user.id).filter(e => !same(e.spec, top))
    saveRecent(user.id, [{ spec: top, ...desc, at: new Date().toISOString() }, ...list].slice(0, MAX))
  }, [drawers, top, idx, named, user?.id])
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
  const toggle = () => { if (!open) setList(loadRecent(user.id).filter(e => listed(idx, e))); setOpen(o => !o) }
  const clear = () => { saveRecent(user.id, []); setList([]) }
  return (
    <div className="recent" ref={box}>
      <button className={'btn btn-ghost recent-btn' + (open ? ' btn-on' : '')} onClick={toggle} title={t("Recent")} aria-label={t("Recent")} aria-expanded={open} data-testid="recent-btn"><Clock size={16} aria-hidden /><span>{t('Recent')}</span></button>
      {open && <div className="recent-menu" role="group" aria-label={t('Recently opened')} data-testid="recent-menu">
        <div className="recent-head"><b>{t('Recently opened')}</b>{list.length > 0 && <button className="link" onClick={clear} data-testid="recent-clear">{t('Clear')}</button>}</div>
        {list.length === 0 ? <p className="muted small recent-empty">{t('Records you open will show here.')}</p>
          : <ul>{list.map(e => <li key={e.at + e.title}><button onClick={() => { setOpen(false); closeAllDrawers(); openDrawer(e.spec) }} data-testid="recent-row">
            <b>{e.title}</b><span>{t(e.type)} · {when(e.at)}</span></button></li>)}</ul>}
      </div>}
    </div>
  )
}
