import { chartZoom } from '../reports/charts/WrapTick'
import { isRtl, t as tr, tCount, tf, tNum } from '../lib/i18n'
// Module home pages, after ERPNext's "workspaces": shortcuts with live counts, number cards,
// one trend chart, and link cards for every screen, report and create action of the module.
import { backOrderRows } from '../lib/backorders'
import { crmSummary } from '../lib/crm'
import type { DashFilter } from '../lib/crmDash'
import { dealAgeRows, leadRows } from '../lib/crmReports'
import { CrmDashboard, useCrmDash } from './crm/Dashboard'
import { useMemo, type ReactNode } from 'react'
import { projectSummary, slaDue } from '../lib/projects'
import { woNeeds, produced } from '../lib/manufacturing'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowRight, BarChart3, ChevronDown, ChevronUp, FilePlus2, LayoutGrid, Wand2 } from 'lucide-react'
import { useApp, moduleById, type DrawerSpec } from '../lib/store'
import { costRestricted } from '../lib/costAccess'
import type { ModuleId } from '../lib/types'
import { Btn, PageHeader } from '../components/ui'
import { addDays, fmtAED, fmtAEDShort, fmtDate, monthLabel, round2, today } from '../lib/util'
import { useChartMotion } from '../lib/motion'
import { insideOf } from '../lib/oneHome'
import { invoiceBalance, key, lowStock, stockAsOf, stockLineValue, type Index } from '../lib/engine'
import { billBalance, cashPosition, journalFor, vatPeriods, vatSummary } from '../lib/accounting'
import { pdcMaturity } from '../lib/tax'
import { dunning } from '../lib/reminders'
import { LIBRARY, builderLink, openReport, homeKey, LIST_SOURCE, sourceById } from '../reports/reportBuilder'
import { RxPie } from '../reports/rx/RxPie'

export { WORKSPACE_MODULES } from './workspaceModules'
interface Card { label: string; value: string; sub?: string; tone?: 'warn' | 'good'; go?: [ModuleId, string] }
interface Short { page: string; count?: string; tone?: 'warn' }
interface WS { blurb: string; cards: Card[]; shorts: Short[]; chart: { title: string; aed: boolean; data: { name: string; value: number }[] }
  /** Parts of a whole beside the trend (11 Dec: a pie chart on every dashboard). */
  pie?: { title: string; sub: string; aed: boolean; data: { name: string; value: number }[]; empty?: string }; create: { label: string; spec: DrawerSpec; perm: ModuleId }[] }

const months = (n = 6) => { const out: string[] = []; const d = new Date(today() + 'T00:00:00Z'); for (let i = n - 1; i >= 0; i--) { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)); out.push(x.toISOString().slice(0, 7)) } return out }
// the month alone, in the reader's language (UX review 11 Dec, Arabic)
const mLabel = (ym: string) => monthLabel(ym).replace(/ \d+$/, '')
const byMonth = <T,>(list: T[], date: (x: T) => string | undefined, val: (x: T) => number) => months().map(m => ({ name: mLabel(m), value: round2(list.filter(x => date(x)?.startsWith(m)).reduce((s, x) => s + val(x), 0)) }))
const n = (x: number) => x.toLocaleString('en-US')
const plural = (x: number, one: string, many = one + 's') => `${n(x)} ${x === 1 ? one : many}`
/** Adds values up by a name, biggest first; RxPie groups the small ones as Others. */
const sumBy = <T,>(list: T[], name: (x: T) => string | undefined, val: (x: T) => number) => {
  const m = new Map<string, number>()
  for (const x of list) { const k = name(x) || '—'; m.set(k, (m.get(k) ?? 0) + val(x)) }
  return [...m].map(([k, v]) => ({ name: k, value: round2(v) })).filter(x => x.value > 0).sort((a, b) => b.value - a.value)
}

const since6 = () => months()[0] + '-01'
function build(m: ModuleId, idx: Index, crm?: DashFilter): WS {
  const d = idx.data, t = today(), mtd = t.slice(0, 7)
  const soVal = (lines: { qty: number; price: number }[]) => lines.reduce((s, l) => s + l.qty * l.price, 0)
  switch (m) {
    case 'sales': {
      const ar = d.invoices.reduce((s, i) => s + invoiceBalance(i), 0)
      const overdue = d.invoices.filter(i => invoiceBalance(i) > 0 && i.dueDate < t)
      const openQ = d.quotations.filter(q => q.status === 'Sent' || q.status === 'Ready to send' || q.status === 'Awaiting approval')
      const toDeliver = d.salesOrders.filter(s => s.status === 'Confirmed' || s.status === 'Partly delivered')
      return {
        blurb: 'Enquiries, quotations, orders and invoices.',
        cards: [
          { label: 'Sales this month', value: fmtAEDShort(d.invoices.filter(i => i.date.startsWith(mtd)).reduce((s, i) => s + i.net, 0)), sub: 'Invoiced, before VAT', go: ['sales', 'invoices'] },
          { label: 'Open quotations', value: fmtAEDShort(openQ.reduce((s, q) => s + soVal(q.lines), 0)), sub: plural(openQ.length, 'quotation'), go: ['sales', 'quotations'] },
          { label: 'Orders to deliver', value: n(toDeliver.length), sub: fmtAEDShort(toDeliver.reduce((s, o) => s + soVal(o.lines), 0)), go: ['sales', 'orders'] },
          { label: 'Overdue invoices', value: fmtAEDShort(overdue.reduce((s, i) => s + invoiceBalance(i), 0)), sub: `${plural(overdue.length, 'invoice')} of ${fmtAEDShort(ar)} owed`, tone: overdue.length ? 'warn' : 'good', go: ['reports', 'receivables-aging'] },
        ],
        shorts: [
          { page: 'enquiries', count: `${d.enquiries.filter(e => e.status === 'Open').length} open` },
          { page: 'quotations', count: `${d.quotations.filter(q => q.status === 'Awaiting approval').length} awaiting approval`, tone: d.quotations.some(q => q.status === 'Awaiting approval') ? 'warn' : undefined },
          { page: 'orders', count: `${toDeliver.length} to deliver` },
          { page: 'invoices', count: `${overdue.length} overdue`, tone: overdue.length ? 'warn' : undefined },
          { page: 'returns', count: `${(d.salesReturns ?? []).length} credit notes` }, { page: 'price-lists', count: `${(d.priceLists ?? []).length} lists` },
        ],
        chart: { title: 'Invoiced sales by month', aed: true, data: byMonth(d.invoices, i => i.date, i => i.net) },
        pie: { title: 'Sales by customer', sub: 'Invoiced, before VAT, last 6 months', aed: true, data: sumBy(d.invoices.filter(i => i.date >= since6()), i => idx.customers.get(i.customerId)?.name, i => i.net) },
        create: [{ label: 'Enquiry', spec: { kind: 'enquiry-new' }, perm: 'sales' }, { label: 'Sales order', spec: { kind: 'so-new' }, perm: 'sales' }],
      }
    }
    case 'procurement': {
      const open = d.pos.filter(p => p.lines.some(l => l.received < l.qty) && p.status !== 'Awaiting approval')
      const late = open.filter(p => p.expected < t)
      const mrs = d.materialRequests.filter(x => x.status === 'Awaiting approval' || x.status === 'Approved' || x.status === 'Partly fulfilled')
      const rfqs = d.rfqs.filter(r => r.status !== 'Awarded' && r.status !== 'Cancelled')
      return {
        blurb: 'Material requests, supplier quotes, purchase orders, receipts and returns.',
        cards: [
          { label: 'To receive', value: fmtAEDShort(open.reduce((s, p) => s + p.lines.reduce((u, l) => u + (l.qty - l.received) * l.cost, 0), 0)), sub: plural(open.length, 'open order'), go: ['procurement', 'orders'] },
          { label: 'Late deliveries', value: n(late.length), sub: 'Past the expected date', tone: late.length ? 'warn' : 'good', go: ['reports', 'procurement-status'] },
          { label: 'Material requests open', value: n(mrs.length), sub: `${d.materialRequests.filter(x => x.status === 'Awaiting approval').length} awaiting approval`, go: ['procurement', 'requests'] },
          { label: 'Bills on hold', value: n(d.bills.filter(b => b.hold && !b.releasedBy).length), sub: 'Supplier total does not match', tone: d.bills.some(b => b.hold && !b.releasedBy) ? 'warn' : 'good', go: ['finance', 'bills'] },
        ],
        shorts: [
          { page: 'requests', count: `${mrs.length} open` }, { page: 'rfqs', count: `${rfqs.length} open` },
          { page: 'orders', count: `${late.length} late`, tone: late.length ? 'warn' : undefined }, { page: 'receipts' }, { page: 'returns', count: `${d.purchaseReturns.length} this year` }, { page: 'advances', count: `${(d.supplierAdvances ?? []).filter(a => a.recoveries.reduce((s, r) => s + r.amount, 0) < a.amount - 0.004).length} to recover` },
        ],
        chart: { title: 'Ordered by month', aed: true, data: byMonth(d.pos, p => p.date, p => p.lines.reduce((s, l) => s + l.qty * l.cost, 0)) },
        pie: { title: 'Ordered by supplier', sub: 'Purchase orders, last 6 months', aed: true, data: sumBy(d.pos.filter(p => p.date >= since6()), p => idx.suppliers.get(p.supplierId)?.name, p => p.lines.reduce((s, l) => s + l.qty * l.cost, 0)) },
        create: [{ label: 'Material request', spec: { kind: 'mr-new' }, perm: 'procurement' }, { label: 'Supplier quote request', spec: { kind: 'rfq-new' }, perm: 'procurement' }, { label: 'Purchase order', spec: { kind: 'po-new' }, perm: 'procurement' }],
      }
    }
    case 'inventory': {
      const st = stockAsOf(idx, t)
      let value = 0; const byWh: { name: string; value: number }[] = []
      for (const w of d.warehouses) { let v = 0; for (const it of d.items) v += stockLineValue(idx, it.sku, st.get(key(it.sku, w.id)) ?? 0, t); value += v; byWh.push({ name: w.name, value: round2(v) }) }
      const low = lowStock(idx, new Set(d.warehouses.map(w => w.id)))
      const transit = d.transfers.filter(x => x.status === 'In Transit' || x.status === 'Partially Received')
      const bo = backOrderRows(d)
      return {
        blurb: 'Items, stock by location and transfers between warehouses.',
        cards: [
          { label: 'Stock value', value: costRestricted(d) ? tr('Restricted') : fmtAEDShort(value), sub: `${d.items.length} items in ${d.warehouses.length} warehouses`, go: ['reports', 'stock-valuation'] },
          { label: 'Below reorder level', value: n(new Set(low.map(r => r.sku)).size), sub: tCount(low.length, 'location', 'locations'), tone: low.length ? 'warn' : 'good', go: ['reports', 'low-stock'] },
          { label: 'In transit', value: n(transit.length), sub: 'Transfers dispatched, not yet received', go: ['reports', 'in-transit'] },
          { label: 'Draft transfers', value: n(d.transfers.filter(x => x.status === 'Draft').length), sub: 'Waiting to be dispatched', go: ['inventory', 'transfers'] },
        ],
        shorts: [{ page: 'items', count: `${d.items.length} items` }, { page: 'stock', count: `${low.length} low`, tone: low.length ? 'warn' : undefined }, { page: 'transfers', count: `${transit.length} in transit` }, { page: 'pick-lists', count: `${(d.pickLists ?? []).filter(p => p.status === 'Open' || p.status === 'Picked').length} open` }, { page: 'back-orders', count: `${bo.length} waiting`, tone: bo.length ? 'warn' : undefined }, { page: 'entries' }, { page: 'count' }, { page: 'batches' }, { page: 'serials' }],
        chart: { title: costRestricted(d) ? 'Goods received by month (value restricted)' : 'Goods received by month', aed: true, data: costRestricted(d) ? [] : months().map(mm => ({ name: mLabel(mm), value: round2(idx.sorted.filter(x => x.kind === 'RECEIPT' && x.date.startsWith(mm)).reduce((s, x) => s + x.qty * (idx.movCost.get(x.id) ?? 0), 0)) })) },
        pie: costRestricted(d) ? undefined : { title: 'Stock value by warehouse', sub: 'At average cost, today', aed: true, data: byWh.filter(x => x.value > 0).sort((a, b) => b.value - a.value) },
        create: [{ label: 'Item', spec: { kind: 'item-new' }, perm: 'inventory' }, { label: 'Stock transfer', spec: { kind: 'transfer-new' }, perm: 'inventory' }],
      }
    }
    case 'finance': {
      const entries = journalFor(idx)
      const ar = d.invoices.reduce((s, i) => s + invoiceBalance(i), 0), ap = d.bills.reduce((s, b) => s + billBalance(b), 0)
      const dueSoon = d.bills.filter(b => billBalance(b) > 0 && b.dueDate <= addDays(t, 7))
      const pdc = pdcMaturity(d, t), q = vatPeriods(t, 1)[0], vat = vatSummary(idx, q.from, q.to)
      return {
        blurb: 'Books, receivables, payables, cheques, bank, VAT and corporate tax.',
        cards: [
          { label: 'Cash and bank', value: fmtAEDShort(cashPosition(idx, entries, t)), sub: 'All bank and cash accounts', go: ['finance', 'bank'] },
          { label: 'Receivables', value: fmtAEDShort(ar), sub: 'Owed by customers', go: ['finance', 'balances'] },
          { label: 'Payables', value: fmtAEDShort(ap), sub: dueSoon.length ? `${plural(dueSoon.length, 'bill')} overdue or due within 7 days` : 'Owed to suppliers', tone: dueSoon.length ? 'warn' : undefined, go: ['finance', 'bills'] },
          { label: 'Cheques in hand', value: fmtAEDShort(pdc.inTotal), sub: pdc.readyToDeposit ? `${plural(pdc.readyToDeposit, 'cheque')} ready to deposit` : 'None due today', tone: pdc.readyToDeposit ? 'warn' : 'good', go: ['finance', 'cheques'] },
        ],
        shorts: [{ page: 'financial-statements' }, { page: 'bills', count: `${d.bills.filter(b => billBalance(b) > 0).length} unpaid` }, { page: 'receipts' }, { page: 'cheques', count: `${(d.pdcs ?? []).filter(c => c.status === 'In hand' || c.status === 'Deposited').length} in hand` }, { page: 'statements' }, { page: 'reminders', count: `${dunning(d, t).filter(r => r.due).length} due today`, tone: dunning(d, t).some(r => r.due) ? 'warn' : undefined }, { page: 'payment-terms' }, { page: 'supplier-payments' }, { page: 'bank' }, { page: 'vat', count: `${fmtAEDShort(vat.payable)} this quarter, due ${fmtDate(addDays(q.to, 28))}` }, { page: 'corporate-tax' }, { page: 'opening' }, { page: 'journal' }, { page: 'cost-centres' }, { page: 'budgets' }, { page: 'assets', count: `${(d.assets ?? []).filter(a => !a.disposed).length} in use` }, { page: 'currencies' }, { page: 'fx-revaluation' }, { page: 'period-close', count: d.company.lockDate ? `Closed to ${fmtDate(d.company.lockDate)}` : 'Open' }],
        chart: { title: 'Sales less purchases by month', aed: true, data: months().map(mm => ({ name: mLabel(mm), value: round2(d.invoices.filter(i => i.date.startsWith(mm)).reduce((s, i) => s + i.net, 0) - d.bills.filter(b => b.date.startsWith(mm)).reduce((s, b) => s + b.net, 0)) })) },
        pie: { title: 'Owed to you by customer', sub: 'Unpaid invoices, today', aed: true, empty: 'Every invoice is paid, so nobody owes you money right now.', data: sumBy(d.invoices.filter(i => invoiceBalance(i) > 0), i => idx.customers.get(i.customerId)?.name, i => invoiceBalance(i)) },
        create: [{ label: 'Purchase bill', spec: { kind: 'bill-new' }, perm: 'finance' }, { label: 'Supplier payment', spec: { kind: 'supplier-pay' }, perm: 'finance' }, { label: 'Post-dated cheque', spec: { kind: 'pdc-new', direction: 'in' }, perm: 'finance' }, { label: 'Journal entry', spec: { kind: 'journal-new' }, perm: 'finance' }],
      }
    }
    case 'crm': {
      const open = d.deals.filter(x => x.stage !== 'Won' && x.stage !== 'Lost')
      const cs = crmSummary(d, t)
      return {
        blurb: 'Leads, deals, follow-ups, customers and campaigns.',
        // its figures are the dashboard's (src/pages/crm/Dashboard.tsx)
        cards: [],
        shorts: [{ page: 'leads', count: tf('{n} open', { n: cs.openLeads }) }, { page: 'pipeline', count: tf('{n} open', { n: open.length }) }, { page: 'activities', count: tf('{n} overdue', { n: cs.overdue }), tone: cs.overdue ? 'warn' : undefined }, { page: 'reports' }, { page: 'customers' }, { page: 'contacts', count: tf('{n} people', { n: (d.contacts ?? []).length }) }, { page: 'campaigns', count: tf('{n} running', { n: (d.campaigns ?? []).filter(c => c.start <= t && c.end >= t).length }) }, { page: 'suppliers' }],
        chart: { title: 'New leads by month', aed: false, data: byMonth(leadRows(idx, { ...crm!, from: since6(), to: t }), l => l.created, () => 1) },
        pie: { title: 'Open deals by stage', sub: 'Value at selling price', aed: true, data: sumBy(dealAgeRows(idx, crm!), x => x.stage, x => x.value) },
        create: [{ label: 'Lead', spec: { kind: 'lead-new' }, perm: 'crm' }, { label: 'Deal', spec: { kind: 'deal-new' }, perm: 'crm' }, { label: 'Task, call or meeting', spec: { kind: 'activity-new' }, perm: 'crm' }, { label: 'Customer', spec: { kind: 'party-new', type: 'customers' }, perm: 'crm' }],
      }
    }
    case 'manufacturing': {
      const wos = d.workOrders ?? []
      const live = wos.filter(w => w.status === 'Not started' || w.status === 'In process')
      const short = live.filter(w => woNeeds(d, w).some(x => x.short > 0))
      const runs = wos.flatMap(w => w.entries.map(e => ({ date: e.date, v: e.qty * e.unitCost })))
      return {
        blurb: 'Bills of materials, work orders and the production plan: assemble kits and boards from stock components.',
        cards: [
          { label: 'Open work orders', value: n(live.length), sub: `${live.reduce((s, w) => s + w.qty - produced(w), 0)} units to make`, go: ['manufacturing', 'work-orders'] },
          { label: 'Waiting for materials', value: n(short.length), sub: short.length ? 'Request the shortages' : 'All materials in stock', tone: short.length ? 'warn' : 'good', go: ['manufacturing', 'plan'] },
          { label: 'Bills of materials', value: n((d.boms ?? []).filter(b => b.active).length), sub: 'Active recipes', go: ['manufacturing', 'boms'] },
          { label: 'Made, last 30 days', value: fmtAEDShort(runs.filter(r => r.date >= addDays(t, -30)).reduce((s, r) => s + r.v, 0)), sub: 'At cost', go: ['manufacturing', 'work-orders'] },
        ],
        shorts: [{ page: 'work-orders', count: `${live.length} open` }, { page: 'boms' }, { page: 'plan', count: short.length ? `${short.length} short` : undefined, tone: short.length ? 'warn' : undefined }, { page: 'subcontracting', count: `${(d.subcontractOrders ?? []).filter(o => o.status !== 'Received' && o.status !== 'Cancelled').length} open` }],
        chart: { title: 'Production value by month', aed: true, data: byMonth(runs, r => r.date, r => r.v) },
        pie: { title: 'Made by item', sub: 'At cost, last 6 months', aed: true, data: sumBy(wos.flatMap(w => w.entries.filter(e => e.date >= since6()).map(e => ({ sku: w.sku, v: e.qty * e.unitCost }))), x => idx.items.get(x.sku)?.name ?? x.sku, x => x.v) },
        create: [{ label: 'Work order', spec: { kind: 'wo-new' }, perm: 'manufacturing' }, { label: 'Bill of materials', spec: { kind: 'bom-new' }, perm: 'manufacturing' }],
      }
    }
    case 'projects': {
      const open = (d.projects ?? []).filter(p => p.status === 'Open')
      const sums = open.map(p => projectSummary(idx, p.id))
      const calls = (d.serviceCalls ?? []).filter(c => c.status === 'Open' || c.status === 'Scheduled')
      const late = calls.filter(c => slaDue(c) < t)
      const week = (d.timesheets ?? []).filter(x => x.date >= addDays(t, -7)).reduce((s, x) => s + x.hours, 0)
      return {
        blurb: 'Customer projects with tasks and timesheets, billed by the hour or by stage, and service calls with warranty checks.',
        cards: [
          { label: 'Open projects', value: n(open.length), sub: `${sums.reduce((s, x) => s + x.tasks - x.done, 0)} tasks to do`, go: ['projects', 'list'] },
          { label: 'Ready to bill', value: fmtAEDShort(sums.reduce((s, x) => s + (x.pr.billing === 'time' ? x.toBill : 0), 0)), sub: 'Unbilled hours', go: ['projects', 'list'] },
          { label: 'Hours last 7 days', value: n(Math.round(week)), sub: 'Logged on timesheets', go: ['projects', 'timesheets'] },
          { label: 'Service calls open', value: n(calls.length), sub: late.length ? `${late.length} past response time` : 'All within response time', tone: late.length ? 'warn' : 'good', go: ['projects', 'service'] },
        ],
        shorts: [{ page: 'list', count: `${open.length} open` }, { page: 'tasks' }, { page: 'timesheets' }, { page: 'service', count: `${calls.length} open`, tone: late.length ? 'warn' : undefined }],
        chart: { title: 'Hours logged by month', aed: false, data: byMonth(d.timesheets ?? [], x => x.date, x => x.hours) },
        pie: { title: 'Hours by project', sub: 'Timesheets, last 6 months', aed: false, data: sumBy((d.timesheets ?? []).filter(x => x.date >= since6()), x => (d.projects ?? []).find(p => p.id === x.projectId)?.name, x => x.hours) },
        create: [{ label: 'Project', spec: { kind: 'project-new' }, perm: 'projects' }, { label: 'Log time', spec: { kind: 'time-new' }, perm: 'projects' }, { label: 'Service call', spec: { kind: 'service-new' }, perm: 'projects' }],
      }
    }
    default: {
      const active = d.employees.filter(e => e.status !== 'Left')
      const soon = addDays(t, 30)
      const exp = active.filter(e => e.visaExpiry <= soon || e.eidExpiry <= soon || e.passportExpiry <= soon)
      const last = [...d.payrolls].sort((a, b) => b.month.localeCompare(a.month))[0]
      return {
        blurb: 'Employees, documents, attendance, leave, payroll and gratuity.',
        cards: [
          { label: 'Headcount', value: n(active.length), sub: `${active.filter(e => e.status === 'On leave').length} on leave today`, go: ['hr', 'employees'] },
          { label: 'Last payroll, net', value: last ? fmtAEDShort(last.lines.reduce((s, l) => s + l.net, 0)) : '—', sub: last ? `${last.month} · ${last.status}` : 'No run yet', go: ['hr', 'payroll'] },
          { label: 'Documents expiring', value: n(exp.length), sub: 'Visa, Emirates ID or passport in 30 days', tone: exp.length ? 'warn' : 'good', go: ['hr', 'documents'] },
          { label: 'Leave requests', value: n(d.leaves.filter(l => l.status === 'Requested').length), sub: 'Waiting for a decision', go: ['hr', 'leave'] },
        ],
        shorts: [{ page: 'employees' }, { page: 'documents', count: `${exp.length} expiring`, tone: exp.length ? 'warn' : undefined }, { page: 'attendance' }, { page: 'checkins', count: `${(d.checkins ?? []).filter(c => c.date === t && !c.out).length} in now` }, { page: 'leave' }, { page: 'payroll' }, { page: 'shifts' }, { page: 'claims', count: `${(d.claims ?? []).filter(c => c.status === 'Submitted').length} to approve` }, { page: 'recruitment', count: `${(d.applicants ?? []).filter(a => a.stage !== 'Hired' && a.stage !== 'Rejected').length} in progress` }, { page: 'appraisals', count: `${(d.appraisals ?? []).filter(a => a.status !== 'Completed').length} open` }, { page: 'gratuity' }],
        chart: { title: 'Net payroll by month', aed: true, data: byMonth(d.payrolls, p => p.month + '-01', p => p.lines.reduce((s, l) => s + l.net, 0)) },
        pie: { title: 'People by department', sub: 'Employees on the payroll', aed: false, data: sumBy(d.employees.filter(e => e.status !== 'Left'), e => e.department, () => 1) },
        create: [{ label: 'Leave request', spec: { kind: 'leave-new' }, perm: 'hr' }],
      }
    }
  }
}

export function Workspace({ module: m }: { module: ModuleId }) {
  const { idx, prefs, setPrefs, navigate, allPagesOf, openDrawer, can, available } = useApp()
  const crmDash = useCrmDash()
  // 24 Dec: CRM Home was too crowded. It starts with what matters most; Show more brings the rest and stays as chosen
  const lite = m === 'crm' && !prefs.crmMore
  const ws = useMemo(() => build(m, idx, crmDash.f), [m, idx, crmDash.f])
  const pages = allPagesOf(m).filter(p => p.id !== 'home')
  const ok = (mod: ModuleId, p: string) => available(mod) && can(mod, 'view') && allPagesOf(mod).some(x => x.id === p)
  const lib = LIBRARY.filter(a => a.module === m || (m === 'crm' && a.module === 'sales')).sort((a, b) => Number(b.module === m) - Number(a.module === m)).flatMap(a => a.reports).filter(r => !('later' in r.target) && !('page' in r.target && !ok(r.target.page[0], r.target.page[1])))
  // PF8-002: one list of destinations. The tiles come first; More screens holds only the screens without a tile, and Reports
  // only what neither of them opens. A statement lives inside Financial Statements, so it has no entry of its own here.
  const inside = (p: string) => { const h = insideOf(m, p); return !!h && ok(h.module, h.page) }
  const shorts = ws.shorts.filter(s => pages.some(p => p.id === s.page) && !inside(s.page))
  const more = pages.filter(p => !shorts.some(s => s.page === p.id) && !inside(p.id))
  const here = new Set(pages.filter(p => !inside(p.id)).map(p => `${m}/${p.id}`))
  const reports = lib.filter((r, i) => { const k = homeKey(r.target); return !here.has(k) && lib.findIndex(x => homeKey(x.target) === k) === i })
  const asReport = (p: { id: string; label: string }) => LIST_SOURCE[`${m}:${p.id}`] && <button className="icon-btn" title={tr('Open as report')} aria-label={`${tr(p.label)}: ${tr('Open as report')}`} onClick={() => { const s = sourceById(LIST_SOURCE[`${m}:${p.id}`])!; builderLink({ source: s.id, columns: s.defaults, conds: [], groupBy: '', chart: 'none' }) }} data-testid={`ws-report-${p.id}`}><BarChart3 size={13} aria-hidden /></button>
  const go = (c: Card) => { if (c.go && ok(c.go[0], c.go[1])) navigate({ module: c.go[0], page: c.go[1] }) }
  const fmt = (v: number) => ws.chart.aed ? fmtAEDShort(v) : String(v)
  // UAT 11 Dec: Finance's labels wrapped ("AED" above "-6,000") in a fixed 70px axis; size it to the longest label
  const yW = useMemo(() => {
    const vals = ws.chart.data.map(x => x.value), big = Math.max(0, ...vals.map(Math.abs)) * 1.25
    const longest = Math.max(fmt(big).length, Math.min(...vals, 0) < 0 ? fmt(-big).length : 0)
    return Math.max(56, Math.min(120, Math.ceil(12 + longest * 7)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws])
  // round 6: the draw-in always ends with the chart drawn (hard stop), and starts again only when a figure changes
  const anim = useChartMotion(ws.chart.data)
  // UAT 11 Dec: Finance home showed no pie because only one customer owed money; every home keeps its pie card,
  // a single part draws as a full ring and no parts say why the card is empty
  const pie = ws.pie && <section className="card chart-card ws-pie" data-testid={`ws-pie-${m}`}>
      <div className="card-head"><h3>{tr(ws.pie.title)}</h3><span className="small muted">{tr(ws.pie.sub)}</span></div>
      {ws.pie.data.some(x => x.value > 0)
        ? <RxPie data={ws.pie.data} fmt={v => ws.pie!.aed ? fmtAEDShort(v) : n(v)} fmtFull={v => ws.pie!.aed ? fmtAED(v) : n(v)} label={tr(ws.pie.title)} centre={tr(ws.pie.aed ? 'Total' : 'Count')} testid={`ws-pie-${m}-chart`} minSlices={1} />
        : <p className="ws-pie-empty muted" data-testid={`ws-pie-${m}-empty`}>{tr(ws.pie.empty ?? 'Nothing to show here yet. This fills in as you post.')}</p>}
    </section>
  return (
    <div className={m === 'crm' ? 'ws-page ws-crm' : 'ws-page'} data-testid={`ws-${m}`}>
      <PageHeader title={tf('{module} home', { module: tr(moduleById(m).label) })} subtitle={<span className="muted">{tr(ws.blurb)}</span>} />
      <div className="ws-shorts" role="group" aria-label={tr('Shortcuts')}>
        {shorts.map(s => { const p = pages.find(x => x.id === s.page)!; return (
          <span key={s.page} className="ws-short-pair"><button className="ws-short" onClick={() => navigate({ module: m, page: s.page })} data-testid={`ws-short-${s.page}`}>
            <b>{tr(p.label)}</b>{s.count && <span className={s.tone === 'warn' ? 'ws-count warn' : 'ws-count'}>{tNum(s.count)}</span>}<ArrowRight size={14} aria-hidden />
          </button>{!lite && asReport(p)}</span>) })}
      </div>
      {m === 'crm' ? <CrmDashboard dash={crmDash} more={!lite}>{pie}</CrmDashboard> : <div className="ws-cards">
        {ws.cards.map(c => {
          const link = c.go && ok(c.go[0], c.go[1])
          return (
            <button key={c.label} className={`ws-card${c.tone ? ' ' + c.tone : ''}`} disabled={!link} onClick={() => go(c)} data-testid={`ws-card-${c.label}`}>
              <span className="ws-card-label">{tr(c.label)}</span><span className="ws-card-value">{c.value}</span>{c.sub && <span className="small muted">{tNum(c.sub)}</span>}
            </button>)
        })}
      </div>}
      <div className={lite ? 'ws-body lite' : 'ws-body'}>
        {!lite && <div className="ws-left">
        <section className="card chart-card">
          <div className="card-head"><h3>{tr(ws.chart.title)}</h3><span className="small muted">{tr('Last 6 months')}</span></div>
          <div><ResponsiveContainer width="100%" height={220}>
            <BarChart data={ws.chart.data} margin={{ top: 8, right: 16, bottom: 0, left: 4 }}>
              <CartesianGrid vertical={false} stroke="#e6eaf0" /><XAxis reversed={isRtl()} dataKey="name" tick={{ fontSize: 12 }} /><YAxis allowDecimals={ws.chart.aed} orientation={isRtl() ? 'right' : 'left'} tickFormatter={fmt} width={yW * Math.max(1, chartZoom())} tick={{ fontSize: 12 }} />
              <Tooltip formatter={v => ws.chart.aed ? fmtAED(Number(v)) : String(v)} cursor={{ fill: '#f0f4f8' }} />
              <Bar dataKey="value" fill="var(--teal, #0f766e)" radius={[4, 4, 0, 0]} maxBarSize={48} {...anim} />
            </BarChart>
          </ResponsiveContainer></div>
        </section>
        {m !== 'crm' && pie}
        </div>}
        <div className="ws-links">
          {!lite && more.length > 0 && <LinkCard icon={<LayoutGrid size={15} />} title="More screens">
            {more.map(p => <li key={p.id}><button className="link" onClick={() => navigate({ module: m, page: p.id })}>{tr(p.label)}</button>{asReport(p)}</li>)}
          </LinkCard>}
          {ws.create.some(c => can(c.perm, 'create')) && <LinkCard icon={<FilePlus2 size={15} />} title="Create">
            {ws.create.filter(c => can(c.perm, 'create')).map(c => <li key={c.label}><button className="link" onClick={() => openDrawer(c.spec)} data-testid={`ws-new-${c.label}`}>{tr(`New ${c.label.toLowerCase()}`)}</button></li>)}
          </LinkCard>}
          {!lite && lib.length > 0 && can('reports', 'view') && <LinkCard icon={<Wand2 size={15} />} title="Reports">
            {reports.slice(0, 12).map(r => <li key={r.name}><button className="link" onClick={() => 'page' in r.target ? navigate({ module: r.target.page[0], page: r.target.page[1] }) : 'preset' in r.target && openReport({ ...r.target.preset, name: r.name })}>{tr(r.name)}</button></li>)}
            <li><button className="link small" onClick={() => navigate({ module: 'reports', page: 'report-hub' })}>{tr('Report library →')}</button></li>
          </LinkCard>}
        </div>
      </div>
      {m === 'crm' && <div className="ws-more"><Btn icon={lite ? <ChevronDown size={16} /> : <ChevronUp size={16} />} onClick={() => setPrefs(p => ({ ...p, crmMore: lite }))} aria-expanded={!lite} data-testid="ws-more">{tr(lite ? 'Show more figures, charts and reports' : 'Show less')}</Btn></div>}
    </div>
  )
}
function LinkCard({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return <section className="card ws-linkcard"><h3>{icon} {tr(title)}</h3><ul>{children}</ul></section>
}
