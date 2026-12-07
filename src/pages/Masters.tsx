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
      <div className="toolbar slim"><label className="list-search tx-search"><Search size={15} aria-hidden /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a master: customer, item, account…" aria-label="Find a master" data-testid="ms-search" /></label>
        <span className="chips-count">{groups.reduce((n, g) => n + list.filter(m => m.group === g.id).length, 0)} lists</span></div>
      {groups.map(g => { const mine = list.filter(m => m.group === g.id); if (!mine.length) return null; return (
        <Section key={g.id} title={g.label}>
          <div className="ms-grid tx-grid" data-testid={`ms-group-${g.id}`}>
            {mine.map(m => {
              const nw = MASTER_NEW[m.id]
              return (
                <div key={m.id} className="ms-card card" data-testid={`ms-${m.id}`}>
                  <button className="ms-open" onClick={() => navigate({ module: m.module, page: m.page })} data-testid={`ms-open-${m.id}`}>
                    <b>{m.label}</b><span className="ws-count">{m.count(data)}</span><ArrowRight size={14} aria-hidden />
                  </button>
                  <p className="small muted">{m.blurb}</p>
                  {nw && can(nw.perm[0], nw.perm[1]) && <button className="link small" onClick={() => openDrawer(nw.spec)} data-testid={`ms-new-${m.id}`}><Plus size={13} /> New</button>}
                </div>)
            })}
          </div>
        </Section>) })}
      {s && !groups.some(g => list.some(m => m.group === g.id)) && <EmptyState title="No master matches">Try another word, such as customer, item or account.</EmptyState>}
    </div>
  )
}
