import { DashEmbed } from '../lib/dashEmbed'
import { lazy, Suspense } from 'react'
// the dashboard's charts load after the rest of Home (redesign 9 Dec)
const Overview = lazy(() => import('./Overview').then(m => ({ default: m.Overview })))
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  AlertTriangle, ArrowLeftRight, Banknote, BarChart3, Boxes, CalendarClock, CalendarDays, CheckSquare, ClipboardList, Database, FileText, HandCoins,
  IdCard, Landmark, LayoutDashboard, LineChart, PackageCheck, PackageSearch, ReceiptText, ScrollText, ShoppingCart, Target, Truck, UserRound, Users, Wallet, Warehouse,
} from 'lucide-react'
import { useApp, defaultFilters } from '../lib/store'
import { PageHeader, ScopeBadge } from '../components/ui'
import { Kpi, type Tone } from '../components/Kpi'
import { Greeting, useGoReport } from './dashBits'
import { reportById } from './defs'
import { addDays, daysBetween, fmtAEDShort, fmtQty, today } from '../lib/util'
import { billBalance, cashPosition, journalFor } from '../lib/accounting'
import { inventory, pipeline, receivables, salesBetween } from '../lib/metrics'
import { whInScope } from '../lib/engine'
import { docAlerts, onLeave } from '../lib/hr'
import { editionHidesPage } from '../lib/industry'
import { t as tr } from '../lib/i18n'
import type { Filters, ModuleId } from '../lib/types'
import { SERVER, employeesOnServer, type SEmployeeRow } from '../lib/server'

/**
 * Home: the page every user lands on after signing in (8 Dec request, "like Superfix"). A greeting, the one search
 * box, a KPI board with the numbers this user's role may see for the branches they may see, and big buttons to the
 * screens they use most. Company Insights, the role dashboards and every report stay in the Reports menu, and the
 * buttons here link to them too.
 */
type Shortcut = { id: string; module: ModuleId; page: string; label: string; sub: string; icon: ReactNode; tone: Tone }
const SHORTCUTS: Shortcut[] = [
  { id: 'invoices', module: 'sales', page: 'invoices', label: 'Sales Invoices', sub: 'Bill customers and see what is unpaid', icon: <FileText size={22} />, tone: 'teal' },
  { id: 'quotations', module: 'sales', page: 'quotations', label: 'Quotations', sub: 'Price a customer request and send it', icon: <ScrollText size={22} />, tone: 'blue' },
  { id: 'sales-orders', module: 'sales', page: 'orders', label: 'Sales Orders', sub: 'Confirmed orders to deliver', icon: <PackageCheck size={22} />, tone: 'amber' },
  { id: 'receipts', module: 'finance', page: 'receipts', label: 'Customer Receipts', sub: 'Record money received', icon: <HandCoins size={22} />, tone: 'green' },
  { id: 'customers', module: 'crm', page: 'customers', label: 'Customers', sub: 'Contacts, balances and history', icon: <UserRound size={22} />, tone: 'navy' },
  { id: 'pipeline', module: 'crm', page: 'pipeline', label: 'Sales Pipeline', sub: 'Deals by stage', icon: <Target size={22} />, tone: 'blue' },
  { id: 'po', module: 'procurement', page: 'orders', label: 'Purchase Orders', sub: 'Order from suppliers', icon: <ShoppingCart size={22} />, tone: 'navy' },
  { id: 'grn', module: 'procurement', page: 'receipts', label: 'Goods Receipts', sub: 'Receive what suppliers deliver', icon: <Truck size={22} />, tone: 'teal' },
  { id: 'bills', module: 'finance', page: 'bills', label: 'Purchase Bills', sub: 'Supplier bills to pay', icon: <ReceiptText size={22} />, tone: 'amber' },
  { id: 'supplier-payments', module: 'finance', page: 'supplier-payments', label: 'Supplier Payments', sub: 'Pay suppliers', icon: <Banknote size={22} />, tone: 'green' },
  { id: 'items', module: 'inventory', page: 'items', label: 'Items', sub: 'Products, prices and stock', icon: <Boxes size={22} />, tone: 'teal' },
  { id: 'stock', module: 'inventory', page: 'stock', label: 'Stock by Location', sub: 'What is where, by warehouse', icon: <Warehouse size={22} />, tone: 'blue' },
  { id: 'transfers', module: 'inventory', page: 'transfers', label: 'Transfers', sub: 'Move stock between warehouses', icon: <ArrowLeftRight size={22} />, tone: 'navy' },
  { id: 'bank', module: 'finance', page: 'bank', label: 'Bank & Cash', sub: 'Balances and reconciliation', icon: <Landmark size={22} />, tone: 'green' },
  { id: 'pnl', module: 'finance', page: 'pnl', label: 'Profit & Loss', sub: 'Income and expenses', icon: <LineChart size={22} />, tone: 'teal' },
  { id: 'employees', module: 'hr', page: 'employees', label: 'Employees', sub: 'Staff records and contracts', icon: <Users size={22} />, tone: 'navy' },
  { id: 'documents', module: 'hr', page: 'documents', label: 'Visas & Documents', sub: 'Expiring visas and IDs', icon: <IdCard size={22} />, tone: 'amber' },
  { id: 'leave', module: 'hr', page: 'leave', label: 'Leave', sub: 'Requests and who is away', icon: <CalendarDays size={22} />, tone: 'blue' },
  { id: 'payroll', module: 'hr', page: 'payroll', label: 'Payroll', sub: 'Monthly salaries', icon: <Banknote size={22} />, tone: 'green' },
  { id: 'approvals', module: 'reports', page: 'approvals', label: 'Approvals', sub: 'Documents waiting for a decision', icon: <CheckSquare size={22} />, tone: 'red' },
]
/** Which buttons come first for each kind of user; any other buttons the user may open follow. */
const ORDER: Record<string, string[]> = {
  owner: ['invoices', 'quotations', 'sales-orders', 'receipts', 'po', 'bills', 'items', 'stock', 'customers', 'bank', 'pnl', 'approvals'],
  finance: ['invoices', 'receipts', 'bills', 'supplier-payments', 'bank', 'pnl', 'po', 'customers', 'approvals', 'stock', 'payroll', 'items'],
  warehouse: ['stock', 'transfers', 'grn', 'items', 'sales-orders', 'po', 'approvals'],
  sales: ['quotations', 'sales-orders', 'invoices', 'customers', 'pipeline', 'items', 'stock', 'receipts'],
  hr: ['employees', 'documents', 'leave', 'payroll', 'approvals'],
}
const MAX_BUTTONS = 12
const longDate = () => new Date().toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric' })

export function HomePage({ search }: { search?: ReactNode }) {
  const app = useApp()
  const { idx, prefs, can, shown, pagesOf, navigate, data, role, openDrawer } = app
  const goReport = useGoReport()
  const opens = (m: ModuleId, p: string) => (m === 'reports' || shown(m)) && pagesOf(m).some(x => x.id === p) && !editionHidesPage(data.company, m, p)
  // the kind of user, from what the role may do (roles can be renamed or made up, so not from the role's name)
  const focus = role.id === 'owner' || can('settings', 'view') ? 'owner' : can('finance', 'post') ? 'finance' : can('inventory', 'post') ? 'warehouse'
    : can('sales', 'create') ? 'sales' : can('hr', 'create') ? 'hr' : 'owner'
  const t = today(), from = addDays(t, -29)
  const seeFin = shown('finance'), seeInv = shown('inventory'), seePO = shown('procurement'), seeSales = shown('sales'), seeCrm = shown('crm'), seeHr = shown('hr')

  const k = useMemo(() => {
    const f: Filters = { ...defaultFilters(), branch: prefs.branch, warehouse: 'all', asOf: t }
    const rows = (id: string) => reportById(id)?.build({ idx, f, open: openDrawer }).rows ?? []
    const whs = new Set(whInScope(idx, prefs.branch, 'all').map(w => w.id))
    const inv = seeInv ? inventory(idx, t, prefs.branch) : null
    const po = seePO ? rows('procurement-status').filter(r => r.outstanding > 0) : []
    let apTotal = 0, apSoon = 0, apLate = 0
    if (seeFin) for (const b of idx.data.bills) {
      if (b.date > t || (prefs.branch !== 'all' && b.branchId !== prefs.branch)) continue
      const bal = billBalance(b); if (bal <= 0) continue
      apTotal += bal; const d = daysBetween(t, b.dueDate); if (d < 0) apLate += bal; else if (d <= 14) apSoon += bal
    }
    const emps = seeHr ? idx.data.employees.filter(e => e.status !== 'Left') : []
    return {
      sales: seeFin || seeSales ? salesBetween(idx, from, t, prefs.branch) : null,
      ar: seeFin ? receivables(idx, t, prefs.branch) : null,
      apTotal, apSoon, apLate,
      cash: seeFin ? cashPosition(idx, journalFor(idx), t) : 0,
      inv,
      poCount: new Set(po.map(r => r.po)).size, poValue: po.reduce((s, r) => s + r.outValue, 0),
      openSo: seeSales ? idx.data.salesOrders.filter(so => (so.status === 'Confirmed' || so.status === 'Partly delivered' || so.status === 'On credit hold') && whs.has(so.wh)) : [],
      pipe: seeCrm ? pipeline(idx, from, t) : null,
      emps: emps.length, docs: seeHr ? docAlerts(idx.data, t, 60) : [], away: seeHr ? emps.filter(e => onLeave(idx.data, e.id, t)).length : 0,
      leaveReq: seeHr ? idx.data.leaves.filter(l => l.status === 'Requested').length : 0,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, prefs.branch, t, seeFin, seeInv, seePO, seeSales, seeCrm, seeHr])

  // on the server the people records come from the HR service, not the books loaded at sign-in
  const [hr, setHr] = useState<{ rows: SEmployeeRow[]; leaveWaiting: number } | null>(null)
  useEffect(() => { if (SERVER && seeHr) employeesOnServer('Active', 60).then(r => setHr({ rows: r.rows, leaveWaiting: r.leaveWaiting }), () => setHr({ rows: [], leaveWaiting: 0 })) }, [seeHr, idx.data])
  const people = SERVER ? (() => {
    const rows = (hr?.rows ?? []).filter(e => prefs.branch === 'all' || e.branchId === prefs.branch)
    return { emps: rows.length, docs: rows.flatMap(e => e.docs), away: rows.filter(e => e.onLeave).length, leaveReq: hr?.leaveWaiting ?? 0 }
  })() : { emps: k.emps, docs: k.docs, away: k.away, leaveReq: k.leaveReq }

  // the KPI board: each tile only when the role may open what it counts, and it opens that screen
  const tiles: { key: string; at: Record<string, number>; node: ReactNode }[] = []
  const add = (key: string, at: Record<string, number>, node: ReactNode) => tiles.push({ key, at, node })
  // sales value: for finance and for people who sell; a warehouse role that may view sales documents does not get it
  if (k.sales && (seeFin || can('sales', 'create'))) add('sales', { owner: 1, finance: 1, sales: 2 }, <Kpi testid="home-kpi-sales" label="Sales, last 30 days" value={fmtAEDShort(k.sales.revenue)} sub={`${k.sales.orders} deliveries`} icon={<Banknote size={18} />}
    onClick={opens('reports', 'sales-margin') ? () => goReport('sales-margin', { from, to: t }) : undefined} />)
  if (k.ar) add('ar', { owner: 2, finance: 2 }, <Kpi testid="home-kpi-ar" label="Overdue receivables" value={fmtAEDShort(k.ar.overdue)} sub={`of ${fmtAEDShort(k.ar.total)} unpaid`} tone={k.ar.over60 ? 'red' : k.ar.overdue ? 'amber' : 'green'} icon={<Wallet size={18} />} onClick={() => goReport('receivables-aging')} />)
  if (seeFin) add('ap', { owner: 5, finance: 3 }, <Kpi testid="home-kpi-ap" label="Payables due in 14 days" value={fmtAEDShort(k.apSoon)} sub={`of ${fmtAEDShort(k.apTotal)} open${k.apLate ? ` · ${fmtAEDShort(k.apLate)} overdue` : ''}`} tone="navy" icon={<ReceiptText size={18} />} onClick={opens('finance', 'bills') ? () => navigate({ module: 'finance', page: 'bills' }) : undefined} />)
  if (seeFin) add('cash', { owner: 3, finance: 4 }, <Kpi testid="home-kpi-cash" label="Cash and bank" value={fmtAEDShort(k.cash)} sub="Book balance" tone="green" icon={<Landmark size={18} />} onClick={opens('finance', 'bank') ? () => navigate({ module: 'finance', page: 'bank' }) : undefined} />)
  if (k.inv && (seeFin || can('inventory', 'post'))) add('value', { owner: 6, finance: 5, warehouse: 4 }, <Kpi testid="home-kpi-value" label="Inventory value" value={fmtAEDShort(k.inv.value)} sub="At average cost" tone="blue" icon={<Boxes size={18} />} onClick={() => goReport('stock-valuation')} />)
  if (k.inv) add('low', { owner: 4, finance: 7, warehouse: 1, sales: 5 }, <Kpi testid="home-kpi-low" label="Items low on stock" value={String(k.inv.lowSkus)} sub={`${k.inv.low} location${k.inv.low === 1 ? '' : 's'} below reorder`} tone={k.inv.low ? 'red' : 'green'} icon={<AlertTriangle size={18} />} onClick={() => goReport('low-stock')} />)
  if (k.inv) add('transit', { owner: 8, warehouse: 2 }, <Kpi testid="home-kpi-transit" label="Stock in transit" value={fmtAEDShort(k.inv.transitValue)} sub={`${fmtQty(k.inv.transitUnits)} units dispatched, not yet received`} tone="navy" icon={<PackageSearch size={18} />} onClick={() => goReport('in-transit')} />)
  if (seePO) add('po', { owner: 7, finance: 6, warehouse: 3 }, <Kpi testid="home-kpi-po" label={focus === 'warehouse' ? 'POs to receive' : 'Open purchase orders'} value={String(k.poCount)}
    sub={seeFin || can('procurement', 'create') ? `${fmtAEDShort(k.poValue)} outstanding` : 'Still to arrive'} tone="amber" icon={<ClipboardList size={18} />} onClick={() => goReport('procurement-status')} />)
  if (seeSales) add('so', { owner: 9, warehouse: 5, sales: 1 }, <Kpi testid="home-kpi-so" label={focus === 'warehouse' ? 'Orders to deliver' : 'Open sales orders'} value={String(k.openSo.length)}
    sub={`${fmtAEDShort(k.openSo.reduce((s, so) => s + so.lines.reduce((a, l) => a + l.qty * l.price, 0), 0))} awaiting delivery`} tone="amber" icon={<CalendarClock size={18} />} onClick={opens('sales', 'orders') ? () => navigate({ module: 'sales', page: 'orders' }) : undefined} />)
  if (k.pipe) add('pipe', { owner: 10, sales: 3 }, <Kpi testid="home-kpi-pipe" label="Open pipeline" value={fmtAEDShort(k.pipe.open)} sub={`${k.pipe.openCount} open deals`} tone="blue" icon={<Target size={18} />} onClick={opens('crm', 'pipeline') ? () => navigate({ module: 'crm', page: 'pipeline' }) : undefined} />)
  if (seeHr) {
    add('headcount', { owner: 11, hr: 1 }, <Kpi testid="home-kpi-headcount" label="Headcount" value={hr || !SERVER ? String(people.emps) : '…'} sub="Active employees" icon={<Users size={18} />} onClick={opens('hr', 'employees') ? () => navigate({ module: 'hr', page: 'employees' }) : undefined} />)
    add('docs', { owner: 12, hr: 2 }, <Kpi testid="home-kpi-docs" label="Documents expiring" value={hr || !SERVER ? String(people.docs.length) : '…'} sub="Within 60 days" tone={people.docs.some(d => d.days < 15) ? 'red' : 'amber'} icon={<IdCard size={18} />} onClick={opens('hr', 'documents') ? () => navigate({ module: 'hr', page: 'documents' }) : undefined} />)
    add('away', { hr: 3 }, <Kpi testid="home-kpi-away" label="On leave today" value={hr || !SERVER ? String(people.away) : '…'} sub={`${people.leaveReq} request${people.leaveReq === 1 ? '' : 's'} to review`} tone="navy" icon={<CalendarDays size={18} />} onClick={opens('hr', 'leave') ? () => navigate({ module: 'hr', page: 'leave' }) : undefined} />)
  }
  const board = tiles.sort((a, b) => (a.at[focus] ?? 50) - (b.at[focus] ?? 50)).slice(0, 8)

  const order = ORDER[focus] ?? ORDER.owner
  const buttons = SHORTCUTS.filter(s => opens(s.module, s.page))
    .sort((a, b) => (order.includes(a.id) ? order.indexOf(a.id) : 99) - (order.includes(b.id) ? order.indexOf(b.id) : 99)).slice(0, MAX_BUTTONS)
  // the wider views, each only when the user may open it: Company Insights and the role dashboard keep their place
  const more: { id: string; label: string; icon: ReactNode; go: () => void }[] = [
    ...(opens('reports', 'insights') ? [{ id: 'insights', label: 'Company Insights', icon: <BarChart3 size={16} />, go: () => navigate({ module: 'reports', page: 'insights' }) }] : []),
    ...(!SERVER && opens('reports', 'overview') ? [{ id: 'overview', label: 'My Dashboard', icon: <LayoutDashboard size={16} />, go: () => navigate({ module: 'reports', page: 'overview' }) }] : []),
    ...(opens('reports', 'report-hub') ? [{ id: 'library', label: 'Report Library', icon: <BarChart3 size={16} />, go: () => navigate({ module: 'reports', page: 'report-hub' }) }] : []),
    ...(shown('transactions') ? [{ id: 'transactions', label: 'All Transactions', icon: <ReceiptText size={16} />, go: () => navigate({ module: 'transactions', page: 'home' }) }] : []),
    ...(shown('masters') ? [{ id: 'masters', label: 'All Masters', icon: <Database size={16} />, go: () => navigate({ module: 'masters', page: 'home' }) }] : []),
  ]
  const kpiCols = board.length >= 4 ? 'kpis-4' : `kpis-${Math.max(1, board.length)}`
  return (
    <div className="overview home-page" data-testid="home-page">
      <Greeting />
      <PageHeader title={tr('Home')} subtitle={<><ScopeBadge /> <span className="muted">{longDate()} · {tr('What needs you today, and your daily screens')}</span></>} />
      {search && <div className="home-search-wrap">{search}</div>}
      {board.length > 0 && <section aria-labelledby="home-kpi-h" className="home-sec">
        <h2 id="home-kpi-h" className="home-h">{tr('At a glance')}</h2>
        <div className={`kpis home-kpis ${kpiCols}`} data-testid="home-kpis">{board.map(x => <Fragment key={x.key}>{x.node}</Fragment>)}</div>
      </section>}
      {buttons.length > 0 && <section aria-labelledby="home-go-h" className="home-sec">
        <h2 id="home-go-h" className="home-h">{tr('Go to')}</h2>
        <div className="home-tiles" data-testid="home-tiles">
          {buttons.map(s => <button key={s.id} className={`home-tile tone-${s.tone}`} onClick={() => navigate({ module: s.module, page: s.page })} data-testid={`home-go-${s.id}`}>
            <span className="home-tile-icon" aria-hidden>{s.icon}</span><b>{tr(s.label)}</b><span className="home-tile-sub">{tr(s.sub)}</span>
          </button>)}
        </div>
      </section>}
      {/* the role's own dashboard lives here now, under the day's KPIs and buttons (usability audit UX-015) */}
      {SERVER && can('reports', 'view') && <section aria-labelledby="home-dash-h" className="home-sec home-dash" data-testid="home-dash">
        <h2 id="home-dash-h" className="home-h">{tr('Your figures')}</h2>
        <DashEmbed.Provider value={true}><Suspense fallback={<div className="chart-loading" aria-busy="true" />}><Overview /></Suspense></DashEmbed.Provider>
      </section>}
      {more.length > 0 && <nav className="home-more" aria-label="More" data-testid="home-more">
        {more.map(m => <button key={m.id} className="btn btn-ghost" onClick={m.go} data-testid={`home-more-${m.id}`}>{m.icon} {tr(m.label)}</button>)}
      </nav>}
    </div>
  )
}
