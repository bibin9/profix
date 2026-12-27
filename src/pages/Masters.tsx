import { tCount, tAttr } from '../lib/i18n'
import { useState } from 'react'
import { ArrowRight, FileUp, Plus, Search } from 'lucide-react'
import { openImport } from './DataImport'
import { useApp, type DrawerSpec } from '../lib/store'
import { MASTER_GROUPS, masterById } from '../lib/masters'
import type { ModuleId, PermAction } from '../lib/types'
import { EmptyState, PageHeader, Section } from '../components/ui'

/** What "+ New" opens for each master, and the permission it needs. */
export const MASTER_NEW: Record<string, { spec: DrawerSpec; perm: [ModuleId, PermAction] }> = {
  items: { spec: { kind: 'item-new' }, perm: ['inventory', 'create'] },
  customers: { spec: { kind: 'party-new', type: 'customers' }, perm: ['crm', 'create'] },
  suppliers: { spec: { kind: 'party-new', type: 'suppliers' }, perm: ['crm', 'create'] },
  accounts: { spec: { kind: 'account-new' }, perm: ['finance', 'create'] },
  boms: { spec: { kind: 'bom-new' }, perm: ['manufacturing', 'create'] },
  locations: { spec: { kind: 'warehouse-new' }, perm: ['branches', 'create'] },
  // menu review 9 Dec: "+ New" on every master card the role may add to; these open their popup over this page
  units: { spec: { kind: 'unit-new' }, perm: ['inventory', 'create'] },
  'bank-accounts': { spec: { kind: 'bank-new' }, perm: ['finance', 'create'] },
}
/** Masters whose New form lives on their own screen: "+ New" opens that screen with its New form already open.
 *  testid: the screen's own New button (or, with option, the list whose "+ New …" opens the popup). Every perm must hold,
 *  the same rule the screen itself uses, so the card never offers a New the screen would not. */
const MASTER_GO: Record<string, { testid: string; perm: [ModuleId, PermAction][]; option?: string }> = {
  'payment-terms': { testid: 'pt-new', perm: [['finance', 'post']] },
  'bank-rules': { testid: 'br-new', perm: [['finance', 'post']] },
  currencies: { testid: 'fx-cur', option: '__new__', perm: [['finance', 'create'], ['finance', 'post']] },
  'cost-centre-master': { testid: 'lm-cost_centre-new', perm: [['finance', 'create']] },
  variants: { testid: 'var-new', perm: [['inventory', 'create']] },
  // the category tree's own New (round 15: the old list's New sits in a folded section, so its popup was out of sight)
  categories: { testid: 'cat-new-top', perm: [['inventory', 'create']] },
  'price-lists': { testid: 'pl-new', perm: [['sales', 'create']] },
  'item-lists': { testid: 'lm-brand-new', perm: [['inventory', 'create']] },
  employees: { testid: 'emp-new', perm: [['hr', 'create']] },
  salesmen: { testid: 'sm-new', perm: [['sales', 'create'], ['sales', 'post']] },
  contacts: { testid: 'con-new', perm: [['crm', 'create']] },
  places: { testid: 'lm-country-new', perm: [['crm', 'create']] },
  'customer-types': { testid: 'lm-customer_type-new', perm: [['crm', 'create']] },
  titles: { testid: 'lm-title-new', perm: [['crm', 'create']] },
  'landed-charge-types': { testid: 'lct-new', perm: [['procurement', 'create']] },
  'own-lists': { testid: 'ol-new', perm: [['settings', 'create']] },
}
/** Wait for the screen to draw, then press its New button (or pick "+ New …" in its list). Gives up quietly after 6 s. */
function pressNewOn(go: { testid: string; option?: string }) {
  const t0 = Date.now()
  const tick = () => {
    const el = document.querySelector<HTMLElement>(`main [data-testid="${go.testid}"]`)
    if (el && go.option && el instanceof HTMLSelectElement) {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, go.option)
      el.dispatchEvent(new Event('change', { bubbles: true })); return
    }
    if (el && !go.option) { el.click(); return }
    if (Date.now() - t0 < 6000) setTimeout(tick, 120)
  }
  setTimeout(tick, 60)
}

/** BRD BR-01: what "Create" does for a master in the menu: its New popup, or its screen with the New form open. Null when the role may not add one. */
export function masterCreate(id: string, x: { can: (m: ModuleId, a: PermAction) => boolean; openDrawer: (s: DrawerSpec) => void; navigate: (r: { module: ModuleId; page: string }) => void }, m: { module: ModuleId; page: string }): (() => void) | null {
  const nw = MASTER_NEW[id], go = MASTER_GO[id]
  if (nw) return x.can(nw.perm[0], nw.perm[1]) ? () => x.openDrawer(nw.spec) : null
  if (go && go.perm.every(([mm, a]) => x.can(mm, a))) return () => { x.navigate(m); pressNewOn(go) }
  return null
}

/** Masters › All Masters, or one group (Sales, Purchase, Inventory…): every master list grouped like Transactions, with how many records each holds. */
export function MastersHome({ group }: { group?: string }) {
  const { data, pagesOf, navigate, openDrawer, can } = useApp()
  const [q, setQ] = useState('')
  const s = q.trim().toLowerCase()
  const list = pagesOf('masters').map(p => masterById(p.id)).filter(x => !!x).filter(m => !s || m.label.toLowerCase().includes(s) || m.blurb.toLowerCase().includes(s))
  const one = MASTER_GROUPS.find(g => g.id === group)
  const groups = MASTER_GROUPS.filter(g => !one || g.id === one.id)
  return (
    <div className="ws-page" data-testid="masters-home">
      <PageHeader title={one ? `${one.label} masters` : 'All Masters'} subtitle={<span className="muted">Master data is the lists every document picks from: items, customers, suppliers, employees, accounts and warehouses. Set them up here once, grouped as Accounts, Inventory, HR &amp; Payroll and CRM. You can also add a new one straight from a document: pick "+ New …" at the bottom of its list. Moving from Tally or spreadsheets? Import them in bulk.</span>}
        actions={can('settings', 'view') ? <button className="btn btn-default" onClick={() => openImport(navigate, 'items')} data-testid="ms-import"><FileUp size={16} /> Import from Excel or Tally</button> : undefined} />
      <div className="toolbar slim"><label className="list-search tx-search"><Search size={15} aria-hidden /><input value={q} onChange={e => setQ(e.target.value)} placeholder={tAttr('Find a master: customer, item, account…')} aria-label={tAttr('Find a master')} data-testid="ms-search" /></label>
        <span className="chips-count">{tCount(groups.reduce((n, g) => n + list.filter(m => m.group === g.id).length, 0), 'list', 'lists')}</span></div>
      {groups.map(g => { const mine = list.filter(m => m.group === g.id); if (!mine.length) return null; return (
        <Section key={g.id} title={g.label}>
          <div className="ms-grid tx-grid" data-testid={`ms-group-${g.id}`}>
            {mine.map(m => {
              const nw = MASTER_NEW[m.id], go = MASTER_GO[m.id]
              const canGo = !nw && go && go.perm.every(([mm, a]) => can(mm, a))
              return (
                <div key={m.id} className="ms-card card" data-testid={`ms-${m.id}`}>
                  <button className="ms-open" onClick={() => navigate({ module: m.module, page: m.page })} data-testid={`ms-open-${m.id}`}>
                    <b>{m.label}</b>{m.count(data) !== undefined && <span className="ws-count">{m.count(data)}</span>}<ArrowRight size={14} aria-hidden />
                  </button>
                  <p className="small muted">{m.blurb}</p>
                  {nw && can(nw.perm[0], nw.perm[1]) && <button className="link small" onClick={() => openDrawer(nw.spec)} data-testid={`ms-new-${m.id}`}><Plus size={13} /> New</button>}
                  {canGo && <button className="link small" onClick={() => { navigate({ module: m.module, page: m.page }); pressNewOn(go) }} data-testid={`ms-new-${m.id}`}><Plus size={13} /> New</button>}
                </div>)
            })}
          </div>
        </Section>) })}
      {s && !groups.some(g => list.some(m => m.group === g.id)) && <EmptyState title="No master matches">Try another word, such as customer, item or account.</EmptyState>}
    </div>
  )
}
