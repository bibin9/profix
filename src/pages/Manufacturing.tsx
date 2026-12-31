import { useMemo } from 'react'
import { Plus, Factory, ClipboardList, AlertTriangle, PackageCheck } from 'lucide-react'
import { useApp } from '../lib/store'
import { bomCost, opsMinutes, produced, planAsk, woLive, woNeeds, requestShortages } from '../lib/manufacturing'
import { planRequest } from '../lib/mfgServer'
import { useRun } from '../lib/useRun'
import { DataTable, type Row } from '../components/DataTable'
import { Btn, PageHeader, StatusBadge, EmptyState } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { DemoScope } from './Finance'
import { fmtAEDShort, today } from '../lib/util'

export function BOMsPage() {
  const { idx, openDrawer } = useApp()
  const boms = idx.data.boms ?? [], cost = !boms.some(b => b.noCost)
  const rows: Row[] = boms.map(b => { const c = bomCost(idx, b); const it = idx.items.get(b.sku)
    return { _id: b.id, no: b.no, sku: b.sku, name: it?.name, comps: b.lines.length, minutes: opsMinutes(b), materials: c.materials, ops: c.ops, unit: c.unit, price: it?.price ?? 0, margin: it?.price ? (it.price - c.unit) / it.price : null, status: b.active ? (b.isDefault ? 'Default' : 'Active') : 'Inactive' } })
  return (
    <div>
      <PageHeader title="Bills of Materials (BOM)" subtitle={<span className="muted">The recipe for each item you make or assemble: components, the work it takes, and what one unit costs at today's stock prices.</span>}
        actions={<Btn perm={['manufacturing', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'bom-new' })} data-testid="bom-new">New BOM</Btn>} />
      <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'bom', id: String(r._id) })} empty={<EmptyState title="No bills of materials yet">Create one for an item you assemble.</EmptyState>}
        cols={[{ key: 'no', label: 'BOM' }, { key: 'sku', label: 'Makes' }, { key: 'name', label: 'Item' }, { key: 'comps', label: 'Components', type: 'num' }, { key: 'minutes', label: 'Minutes', type: 'num' },
          ...(cost ? [{ key: 'materials', label: 'Materials / unit', type: 'aed' as const }, { key: 'ops', label: 'Operations / unit', type: 'aed' as const }, { key: 'unit', label: 'Cost / unit', type: 'aed' as const }] : []), { key: 'price', label: 'Selling price', type: 'aed' }, ...(cost ? [{ key: 'margin', label: 'Margin', type: 'pct' as const }] : []),
          { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]} /></div>
      <DemoScope>Components and operations are costed at the current average cost. Multi-level BOMs and scrap items are next.</DemoScope>
    </div>
  )
}

export function WorkOrdersPage() {
  const { idx, openDrawer } = useApp()
  const wos = idx.data.workOrders ?? []
  const t = today()
  const live = wos.filter(woLive)
  const short = live.filter(w => woNeeds(idx.data, w).some(n => n.short > 0))
  const runs30 = wos.flatMap(w => w.entries.filter(e => e.date >= new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)))
  // a role that does not see what stock costs is shown how many were made
  const units = runs30.some(e => e.noCost), made30 = runs30.reduce((s, e) => s + e.qty * (units ? 1 : e.unitCost), 0)
  const rows: Row[] = wos.slice().reverse().map(w => { const n = woNeeds(idx.data, w); const sh = n.filter(x => x.short > 0)
    return { _id: w.id, no: w.no, sku: w.sku, name: idx.items.get(w.sku)?.name, qty: w.qty, made: produced(w), planned: w.planned, wh: idx.whs.get(w.wh)?.name, materials: w.status === 'Completed' || w.status === 'Cancelled' ? '' : sh.length ? `Short: ${sh.map(s => `${s.short} × ${s.sku}`).join(', ')}` : 'All in stock', _short: sh.length > 0, status: w.status } })
  return (
    <div>
      <PageHeader title="Work Orders" subtitle={<span className="muted">Orders to make or assemble items: check the materials, request what is short, then book what was made.</span>}
        actions={<Btn perm={['manufacturing', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'wo-new' })} data-testid="wo-new">New work order</Btn>} />
      <div className="kpis kpis-4">
        <Kpi testid="wo-open" label="Open work orders" value={String(live.length)} sub={`${live.reduce((s, w) => s + w.qty - produced(w), 0)} units still to make`} icon={<ClipboardList size={18} />} />
        <Kpi testid="wo-short" label="Waiting for materials" value={String(short.length)} sub={short.map(w => w.no).join(', ') || 'None'} tone={short.length ? 'red' : 'green'} icon={<AlertTriangle size={18} />} />
        <Kpi label="Made in the last 30 days" value={units ? String(made30) : fmtAEDShort(made30)} sub={units ? 'Units' : 'At cost'} tone="green" icon={<PackageCheck size={18} />} />
        <Kpi label="Due this week" value={String(live.filter(w => w.planned <= new Date(Date.parse(t) + 7 * 86400000).toISOString().slice(0, 10)).length)} sub="By planned date" tone="navy" icon={<Factory size={18} />} />
      </div>
      <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'wo', id: String(r._id) })} highlight={r => !!r._short} empty={<EmptyState title="No work orders yet" />}
        cols={[{ key: 'no', label: 'Work order' }, { key: 'sku', label: 'Item' }, { key: 'name', label: 'Name' }, { key: 'qty', label: 'Qty', type: 'num' }, { key: 'made', label: 'Made', type: 'num' }, { key: 'planned', label: 'Planned', type: 'date' }, { key: 'wh', label: 'Warehouse' },
          { key: 'materials', label: 'Materials', render: r => <span className={r._short ? 'neg' : 'muted'}>{String(r.materials)}</span> }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]} /></div>
    </div>
  )
}

export function ProductionPlanPage() {
  const { idx, user, busy, openDrawer } = useApp()
  const run = useRun()
  const live = (idx.data.workOrders ?? []).filter(woLive).sort((a, b) => a.planned.localeCompare(b.planned))
  const agg = useMemo(() => {
    // each store on its own: what one branch has free does not cover what another is short of
    const m = new Map<string, { sku: string; wh: string; need: number; free: number; net: number; orders: string[] }>()
    for (const w of live) for (const n of woNeeds(idx.data, w)) { const k = `${w.wh}|${n.sku}`, x = m.get(k) ?? { sku: n.sku, wh: w.wh, need: 0, free: n.free, net: n.net, orders: [] }; x.need += n.need; x.orders.push(w.no); m.set(k, x) }
    return [...m.values()].map(x => ({ ...x, short: Math.max(0, x.need - x.net) }))
  }, [idx.data, live])
  const rows: Row[] = agg.map(a => ({ _id: `${a.wh}|${a.sku}`, sku: a.sku, name: idx.items.get(a.sku)?.name, wh: idx.whs.get(a.wh)?.name, need: a.need, free: a.free, short: a.short, orders: a.orders.join(', ') }))
  const ask = planAsk(idx.data)
  return (
    <div>
      <PageHeader title="Production Plan" subtitle={<span className="muted">Everything the open work orders need, added up against free stock, so purchasing sees the whole picture.</span>}
        actions={ask.length > 0 && <Btn perm={['manufacturing', 'create']} variant="primary" disabled={busy} onClick={() => void run(d => { for (const x of ask) requestShortages(d, x.wo.id, user.id, x.ask) }, planRequest, 'Material requests raised for the shortages.')} data-testid="plan-request">Request all shortages</Btn>} />
      <div className="card table-card"><DataTable tools rows={rows} highlight={r => Number(r.short) > 0} empty={<EmptyState title="No open work orders" />}
        cols={[{ key: 'sku', label: 'Component' }, { key: 'name', label: 'Name' }, { key: 'wh', label: 'Warehouse' }, { key: 'need', label: 'Needed', type: 'num', total: true }, { key: 'free', label: 'Free in stock', type: 'num' }, { key: 'short', label: 'Short', type: 'num', render: r => Number(r.short) ? <b className="neg">{String(r.short)}</b> : '0' }, { key: 'orders', label: 'For' }]} /></div>
      <h3 className="mt">Schedule</h3>
      <div className="card table-card"><DataTable tools rows={live.map(w => ({ _id: w.id, no: w.no, sku: w.sku, left: w.qty - produced(w), planned: w.planned, status: w.status }))} onRowClick={r => openDrawer({ kind: 'wo', id: String(r._id) })}
        cols={[{ key: 'planned', label: 'Planned', type: 'date' }, { key: 'no', label: 'Work order' }, { key: 'sku', label: 'Item' }, { key: 'left', label: 'To make', type: 'num' }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]} /></div>
      <DemoScope>Material needs are summed across work orders. Planning from sales orders and capacity by workstation are next.</DemoScope>
    </div>
  )
}
