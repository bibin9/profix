import { useContext } from 'react'
import { pendingBilling, posToBill } from '../lib/shownStatus'
import { DashEmbed, HomeAttention } from '../lib/dashEmbed'
import { AiHighlights } from '../pages/AiTools'
import { t as tr, isRtl, getLang } from '../lib/i18n'
import { useSteadyChart } from '../lib/chartData'
import { chart } from '../lib/theme'
import { useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, PackageSearch, Truck, ClipboardList, Wallet, Boxes, Clock, PackageCheck, CalendarClock, ReceiptText } from 'lucide-react'
import { Kpi } from '../components/Kpi'
import { HRDash, FinanceDash, SalesDash, Greeting, PeriodSelect } from './RoleDash'
import { useApp, defaultFilters, type DrawerSpec, type Route } from '../lib/store'
import { reportById } from './defs'
import { Btn, PageHeader, ScopeBadge } from '../components/ui'
import { billBalance } from '../lib/accounting'
import { apDueDetail, apDueTitle, attTitle, overdueDetail } from './home/attentionText'
import { addDays, daysBetween, fmtAED, fmtAEDShort, fmtQty, shortDate, today, fmtAxis } from '../lib/util'
import { whInScope } from '../lib/engine'
import type { Filters, ModuleId, PermAction } from '../lib/types'

export function Overview() {
  const { role } = useApp()
  if (role.id === 'finance') return <FinanceDash />
  if (role.id === 'sales') return <SalesDash />
  if (role.id === 'hr') return <HRDash />
  return <OperationsDash warehouse={role.id === 'warehouse'} />
}

function OperationsDash({ warehouse }: { warehouse: boolean }) {
  const emb = useContext(DashEmbed)
  const homeAtt = useContext(HomeAttention)
  const [weeks, setWeeks] = useState(12)
  const { idx, prefs, openDrawer, navigate, setReportState, setPrefs, can, shown, pagesOf, branchesAllowed } = useApp()
  const seeAR = can('finance', 'view'), seePO = can('procurement', 'view')
  const t = today()
  const f: Filters = { ...defaultFilters(), branch: prefs.branch, warehouse: prefs.warehouse, asOf: t }
  const run = (id: string, patch: Partial<Filters> = {}) => reportById(id)!.build({ idx, f: { ...f, ...patch }, open: openDrawer }).rows
  const k = useMemo(() => {
    const val = run('stock-valuation')
    const low = run('low-stock')
    const transit = run('in-transit').filter(r => r.outstanding > 0)
    const po = run('procurement-status').filter(r => r.outstanding > 0)
    const ar = run('receivables-aging')
    const overdue = ar.filter(r => r.late > 0)
    const whs = new Set(whInScope(idx, prefs.branch, prefs.warehouse).map(w => w.id))
    const bills = idx.data.bills.filter(b => { const left = daysBetween(t, b.dueDate); return b.date <= t && (prefs.branch === 'all' || b.branchId === prefs.branch) && billBalance(b) > 0 && left >= 0 && left <= 14 })
    return {
      toDeliver: idx.data.salesOrders.filter(o => (o.status === 'Confirmed' || o.status === 'Partly delivered') && whs.has(o.wh)).length,
      onHold: idx.data.salesOrders.filter(o => o.status === 'On credit hold' && whs.has(o.wh)).length,
      billsDue: bills.length, billsDueValue: bills.reduce((s, b) => s + billBalance(b), 0),
      value: val.reduce((s, r) => s + r.value, 0), skus: new Set(val.map(r => r.sku)).size,
      low, lowSkus: new Set(low.map(r => r.sku)).size,
      transit, transitValue: transit.reduce((s, r) => s + r.value, 0), transitDocs: new Set(transit.map(r => r.transfer)).size,
      po, poCount: new Set(po.map(r => r.po)).size, poValue: po.reduce((s, r) => s + r.outValue, 0), poToBill: posToBill(idx.data, whs), poOverdue: new Set(po.filter(r => r.overdue > 0).map(r => r.po)).size,
      pending: idx.data.salesOrders.filter(so => so.status === 'Confirmed' && whInScope(idx, prefs.branch, prefs.warehouse).some(w => w.id === so.wh)),
      overdue, overdueValue: overdue.reduce((s, r) => s + r.balance, 0), arTotal: ar.reduce((s, r) => s + r.balance, 0),
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, prefs.branch, prefs.warehouse])

  const lang = getLang() // round 9: week names follow the reader's language
  const trend = useMemo(() => {
    const whs = new Set(whInScope(idx, prefs.branch, prefs.warehouse).map(w => w.id))
    const start = addDays(t, -(weeks * 7 - 1))
    const wk = Array.from({ length: weeks }, (_, i) => ({ from: addDays(start, i * 7), to: addDays(start, i * 7 + 6), name: shortDate(addDays(start, i * 7)), receipts: 0, tin: 0, issues: 0, tout: 0 }))
    for (const m of idx.sorted) {
      if (m.date < start || m.date > t || !whs.has(m.wh) || m.kind === 'OPENING') continue
      const w = wk[Math.min(weeks - 1, Math.floor((Date.parse(m.date) - Date.parse(start)) / (7 * 86400000)))]
      const v = Math.abs(m.qty) * (idx.movCost.get(m.id) ?? 0)
      if (m.kind === 'RECEIPT') w.receipts += v; else if (m.kind === 'RETURN_OUT') w.receipts -= v; else if (m.kind === 'TRANSFER_IN') w.tin += v; else if (m.kind === 'ISSUE') w.issues += v; else w.tout += v
    }
    return wk.map(w => ({ ...w, receipts: Math.round(w.receipts), tin: Math.round(w.tin), issues: Math.round(w.issues), tout: Math.round(w.tout) }))
    // round 9: week names follow the reader's language ("22 Sep" stayed English after switching to Arabic)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, prefs.branch, prefs.warehouse, t, weeks, lang])

  const branches = useMemo(() => idx.data.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id)).map(b => {
    const rows = reportById('stock-valuation')!.build({ idx, f: { ...f, branch: b.id, warehouse: 'all' }, open: openDrawer }).rows
    const low = reportById('low-stock')!.build({ idx, f: { ...f, branch: b.id, warehouse: 'all' }, open: openDrawer }).rows
    return { id: b.id, name: b.name, value: Math.round(rows.reduce((s, r) => s + r.value, 0)), low: low.length }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [idx, branchesAllowed])

  const goReport = (page: string, patch: Partial<Filters> = {}) => {
    setReportState(page, s => ({ ...s, filters: { ...s.filters, segment: null, ...patch }, viewId: null }))
    navigate({ module: 'reports', page } as Route)
  }
  const attention: { id: string; tone: 'red' | 'amber' | 'blue'; icon: React.ReactNode; title: React.ReactNode; detail: string; actions: { label: string; primary?: boolean; perm?: [ModuleId, PermAction]; run: () => void }[] }[] = []
  for (const r of k.low.slice().sort((a, b) => b.shortfall / b.reorder - a.shortfall / a.reorder)) attention.push({
    id: 'low' + r._id, tone: 'red', icon: <PackageSearch size={18} />,
    title: <><b>{r.sku}</b> {r.name} is below reorder level at {r.warehouse}</>,
    detail: `${r.available} ${r.uom} available, reorder level ${r.reorder}.${r._others[0] ? ` ${idx.whs.get(r._others[0].wh)!.name} has ${r._others[0].qty} free.` : r._held[0] ? ` ${idx.whs.get(r._held[0].wh)!.name} has 0 free, ${r._held[0].reserved} reserved for orders.` : ' No other location has stock.'}`,
    actions: [
      ...(r._bestFrom ? [{ label: `Transfer ${r.suggested}`, primary: true, perm: ['inventory', 'create'] as [ModuleId, PermAction], run: () => openDrawer({ kind: 'transfer-new', preset: { sku: r.sku, toWh: r._wh, fromWh: r._bestFrom, qty: r.suggested, reason: 'From the attention list' } } as DrawerSpec) }] : []),
      { label: 'View item', run: () => openDrawer({ kind: 'item', sku: r.sku }) }],
  })
  for (const r of k.transit) if (r.days >= 1) attention.push({
    id: 'tr' + r._id, tone: 'blue', icon: <Truck size={18} />, title: <><b>{r.transfer}</b> {r.status === 'Partially Received' ? 'partly received' : 'in transit'}: {r.outstanding} {r.uom} {r.sku} still outstanding</>,
    detail: `${r.from} → ${r.to}, dispatched ${r.days} day${r.days === 1 ? '' : 's'} ago.`, actions: [{ label: 'Open transfer', run: () => openDrawer({ kind: 'transfer', id: r._tid }) }],
  })
  const poSeen = new Set<string>()
  if (seePO) for (const r of k.po) if (r.overdue > 0 && !poSeen.has(r.po)) { poSeen.add(r.po); attention.push({
    id: 'po' + r._po, tone: 'amber', icon: <Clock size={18} />, title: <><b>{r.po}</b> from {r.supplier} is {r.overdue} days overdue</>,
    detail: `Expected at ${r.warehouse}. Outstanding lines remain to be received.`, actions: [{ label: 'Open PO', run: () => openDrawer({ kind: 'po', id: r._po }) }],
  }) }
  // UAT 24 Dec: this list said 0 while Home's own list showed an order to deliver and a bill due. The same matters are named
  // here too, one line each, with the same words and the same screen to open.
  const opens = (m: ModuleId, pg: string) => shown(m) && pagesOf(m).some(x => x.id === pg)
  if (shown('sales')) {
    const orders = opens('sales', 'orders') ? [{ label: tr('Orders'), run: () => navigate({ module: 'sales', page: 'orders' } as Route) }] : []
    if (k.toDeliver) attention.push({ id: 'so', tone: 'blue', icon: <CalendarClock size={18} />, title: attTitle(k.toDeliver, 'sales order to deliver', 'sales orders to deliver'), detail: tr('Confirmed and not yet delivered in full.'), actions: orders })
    if (k.onHold) attention.push({ id: 'hold', tone: 'amber', icon: <AlertTriangle size={18} />, title: attTitle(k.onHold, 'order on credit hold', 'orders on credit hold'), detail: tr('Waiting for a credit decision.'), actions: orders })
  }
  if (seeAR) {
    if (k.overdue.length) { const old = k.overdue.reduce((a, r) => (r.late > a.late ? r : a)); attention.push({ id: 'overdue', tone: 'amber', icon: <Wallet size={18} />, title: attTitle(k.overdue.length, 'overdue invoice', 'overdue invoices'),
      detail: overdueDetail(fmtAED(k.overdueValue), String(old.invoice), Number(old.late)), actions: [{ label: tr('Receivables'), run: () => goReport('receivables-aging') }] }) }
    if (k.billsDue) attention.push({ id: 'ap-due', tone: 'blue', icon: <ReceiptText size={18} />, title: apDueTitle(k.billsDue), detail: apDueDetail(fmtAED(k.billsDueValue)),
      actions: opens('finance', 'bills') ? [{ label: tr('Bills'), run: () => navigate({ module: 'finance', page: 'bills' } as Route) }] : [] })
  }
  const byCust = new Map<string, { v: number; id: string }>()
  for (const r of k.overdue) if (r.late > 60) byCust.set(r.customer, { v: (byCust.get(r.customer)?.v ?? 0) + r.balance, id: r._cid })
  if (seeAR) for (const [c, { v, id }] of [...byCust].sort((a, b) => b[1].v - a[1].v).slice(0, 3)) attention.push({
    id: 'ar' + id, tone: 'amber', icon: <Wallet size={18} />, title: <><b>{c}</b> has {fmtAED(v)} over 60 days past due</>,
    detail: 'Follow up on collection before extending more credit.', actions: [{ label: 'View receivables', run: () => goReport('receivables-aging', { customer: id }) }],
  })

  // round 6: the draw-in always ends with the chart drawn (hard stop), and starts again only when a figure changes
  const anim = useSteadyChart([trend, branches]).anim
  return (
    <div className="overview">
      {!emb && <Greeting />}
      {!emb && <PageHeader title={warehouse ? 'Warehouse Dashboard' : 'Operations Overview'} subtitle={<><ScopeBadge /> <span className="muted">Live position as of today, {new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}. Click any figure to see the numbers behind it.</span></>}
        actions={<span className="muted small">Change branch or warehouse in the top bar</span>} />}
      {!emb && <div className="kpis">
        <Kpi rich="violet" testid="kpi-value" label="Inventory value" value={fmtAEDShort(k.value)} sub={`${k.skus} SKUs on hand · Stock Valuation`} icon={<Boxes size={18} />} onClick={() => goReport('stock-valuation')} />
        <Kpi testid="kpi-low" label="Items low on stock" value={String(k.lowSkus)} sub={`${k.low.length} ${tr(k.low.length === 1 ? 'location below reorder' : 'locations below reorder')} · ${tr('Low Stock')}`} tone={k.low.length ? 'red' : 'green'} icon={<AlertTriangle size={18} />} onClick={() => goReport('low-stock')} />
        <Kpi testid="kpi-transit" label="Stock in transit" value={fmtAEDShort(k.transitValue)} sub={`${k.transitDocs} transfer${k.transitDocs === 1 ? '' : 's'} · ${fmtQty(k.transit.reduce((s, r) => s + r.outstanding, 0))} units`} tone="blue" icon={<Truck size={18} />} onClick={() => goReport('in-transit')} />
        {seePO && <Kpi testid="kpi-po" label={warehouse ? 'POs to receive' : 'Open purchase orders'} value={String(k.poCount)} sub={`${fmtAEDShort(k.poValue)} outstanding${k.poOverdue ? ` · ${k.poOverdue} overdue` : ''}${warehouse ? '' : pendingBilling(k.poToBill)}`} tone="navy" icon={<ClipboardList size={18} />} onClick={() => goReport('procurement-status')} />}
        {seeAR && !warehouse
          ? <Kpi testid="kpi-ar" label="Overdue receivables" value={fmtAEDShort(k.overdueValue)} sub={`of ${fmtAEDShort(k.arTotal)} unpaid · Ageing`} tone={k.overdueValue ? 'amber' : 'green'} icon={<Wallet size={18} />} onClick={() => goReport('receivables-aging')} />
          : <Kpi testid="kpi-deliver" label="Orders to deliver" value={String(k.pending.length)} sub={`${fmtAEDShort(k.pending.reduce((s, so) => s + so.lines.reduce((a, l) => a + l.qty * l.price, 0), 0))} at selling price · Sales Orders`} tone="amber" icon={<PackageCheck size={18} />} onClick={() => navigate({ module: 'sales', page: 'orders' })} />}
      </div>}
      {/* the numbers first, the AI tools after them (usability audit UX-024) */}
      {!warehouse && !emb && <AiHighlights />}
      <div className="ov-grid">
        <div className="card">
          <div className="card-head"><h3>{tr('Stock movement trend')}</h3><span className="card-actions"><span className="muted small">{tr('Weekly value at cost · click a week to open the ledger')}</span><PeriodSelect value={weeks} onChange={setWeeks} options={[{ v: 8, label: 'Last 8 weeks' }, { v: 12, label: 'Last 12 weeks' }, { v: 26, label: 'Last 26 weeks' }]} testid="period-weeks" /></span></div>
          <ResponsiveContainer width="100%" height={250}>
            <BarChart data={trend} margin={{ top: 6, right: 8, left: 4, bottom: 0 }} onClick={(s: { activeIndex?: number | string | null }) => { const w = s?.activeIndex != null ? trend[Number(s.activeIndex)] : undefined; if (w) goReport('ledger', { from: w.from, to: w.to }) }}>
              <CartesianGrid vertical={false} stroke="#e6eaf0" />
              <XAxis reversed={isRtl()} dataKey="name" tick={{ fontSize: 12, fill: '#4a5568' }} />
              <YAxis orientation={isRtl() ? 'right' : 'left'} tick={{ fontSize: 12, fill: '#4a5568' }} tickFormatter={fmtAxis} width={74} />
              <Tooltip formatter={(v, n) => [fmtAED(Number(v)), n]} cursor={{ fill: '#eef3f7' }} />
              <Legend wrapperStyle={{ fontSize: 13 }} />
              <Bar dataKey="receipts" name={tr('Purchase receipts')} stackId="in" fill={chart.accent} cursor="pointer" {...anim} />
              <Bar dataKey="tin" name={tr('Transfers in')} stackId="in" fill={chart.light} cursor="pointer" {...anim} />
              <Bar dataKey="issues" name={tr('Sales deliveries')} stackId="out" fill={chart.dark} cursor="pointer" {...anim} />
              <Bar dataKey="tout" name={tr('Transfers out')} stackId="out" fill={chart.muted} cursor="pointer" {...anim} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="card">
          <div className="card-head"><h3>{tr('Branch comparison')}</h3><span className="muted small">{tr('Inventory value · click to drill in')}</span></div>
          <ResponsiveContainer width="100%" height={250}>
            <BarChart data={branches} layout="vertical" margin={{ top: 6, right: 16, left: 8, bottom: 0 }}>
              <CartesianGrid horizontal={false} stroke="#e6eaf0" />
              <XAxis reversed={isRtl()} type="number" tick={{ fontSize: 12, fill: '#4a5568' }} tickFormatter={fmtAxis} />
              <YAxis orientation={isRtl() ? 'right' : 'left'} type="category" dataKey="name" tick={{ fontSize: 13, fill: '#1a202c' }} width={78} />
              <Tooltip formatter={(v) => [fmtAED(Number(v)), tr('Inventory value')]} labelFormatter={(l, p) => `${l} · ${p?.[0]?.payload?.low ?? 0} ${tr('low-stock locations')}`} cursor={{ fill: '#eef3f7' }} />
              <Bar dataKey="value" fill={chart.accent} radius={[0, 4, 4, 0]} cursor="pointer" maxBarSize={34} {...anim}
                onClick={(d: { payload?: { id: string } }) => { if (d.payload) { setPrefs(p => ({ ...p, branch: d.payload!.id, warehouse: 'all' })); goReport('stock-valuation') } }} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      {!homeAtt && <div className="card attention">
        <div className="card-head"><h3>{tr('Needs attention')} <span className="count">{attention.length}</span></h3><span className="muted small">Issues the team can act on now</span></div>
        {attention.length === 0 ? <div className="empty"><div className="empty-title">All clear</div><div className="empty-text">No stock, transfer, sales, purchasing or collection issues for this branch.</div></div> : (
          <ul className="att-list">
            {attention.slice(0, 8).map(a => (
              <li key={a.id} className={`att att-${a.tone}`}>
                <span className="att-icon" aria-hidden>{a.icon}</span>
                <span className="att-text"><span className="att-title">{a.title}</span><span className="att-detail">{a.detail}</span></span>
                <span className="att-actions">{a.actions.map(x => <Btn key={x.label} size="sm" variant={x.primary ? 'primary' : 'default'} perm={x.perm} onClick={x.run}>{x.label}</Btn>)}</span>
              </li>
            ))}
          </ul>
        )}
        {attention.length > 8 && <div className="muted small pad-s">Showing 8 of {attention.length}. Open the Low Stock or Purchase Status reports for the full list.</div>}
      </div>}
    </div>
  )
}
