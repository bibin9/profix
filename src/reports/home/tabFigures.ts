/* The figures behind the Home tabs (dashboard ideas, 23 Dec): daily sales against working-day targets, money collected
 * against money due, cheques by date, quotations won and lost, slow stock and suppliers' delivery dates.
 *
 * As in data.ts, no figure has a second definition here: sales per salesperson are salesFacts (Sales Performance), what is
 * owed is invoiceBalance, slow stock is the Executive MIS rule (no issue in 90 days). Each result says whether the
 * selection made on another chart applied to it. */
import { avgCostAsOf, key, stockAsOf, whInScope } from '../../lib/engine'
import { addMonths, daysInMonth, salesFacts, targetOf } from '../../lib/salesperf'
import { salesmenOf } from '../../lib/trade'
import { addDays, daysBetween, monthLabel, round2 } from '../../lib/util'
import { AGE_BUCKETS, SEL_LABEL, openInvoices, type Applied, type OpenInvoice, type Range, type Scope, type SelDim, type Selection } from './data'
import type { Bill, PDC, PurchaseOrder, Quotation } from '../../lib/types'
import { billBalance } from '../../lib/accounting'
import { ageBand } from '../charts/ageing'

const own = (s: Scope) => (b: string | undefined) => (s.branch === 'all' || b === s.branch) && (s.branches === 'all' || (!!b && s.branches.includes(b)))
/** Which selections a figure can follow; for the others the widget says why it still shows everything. */
function follows(sel: Selection | null, dims: SelDim[], what: string): Applied {
  if (!sel) return { applied: false }
  return dims.includes(sel.dim) ? { applied: true } : { applied: false, reason: `${what} are not split by ${SEL_LABEL[sel.dim].toLowerCase()}.` }
}
const picked = (sel: Selection | null, dim: SelDim) => (sel?.dim === dim ? sel.value : null)

/* ---------- the tabs ---------- */
export type TabId = 'overview' | 'sales' | 'cash' | 'stock'

/* ---------- working days ---------- */
export interface WorkingDays { /** the company has set its working hours */ set: boolean; /** Sunday first */ days: boolean[]; branches: { branchId: string; days: boolean[] }[]; holidays: { name: string; from: string; to: string; branchId: string | null }[] }
/** Until the company sets its own: Monday to Friday, no holidays (the usual hours of Workflow Studio). */
export const USUAL_DAYS: WorkingDays = { set: false, days: [false, true, true, true, true, true, false], branches: [], holidays: [] }
export type DayKind = 'work' | 'off' | 'holiday'
export function dayKind(w: WorkingDays, day: string, branchId?: string): { kind: DayKind; name?: string } {
  const h = w.holidays.find(x => day >= x.from && day <= x.to && (!x.branchId || x.branchId === branchId))
  if (h) return { kind: 'holiday', name: h.name }
  const days = w.branches.find(b => b.branchId === branchId)?.days ?? w.days
  return { kind: days[new Date(`${day}T00:00:00Z`).getUTCDay()] ? 'work' : 'off' }
}

/* ---------- daily sales per salesperson against target ---------- */
/** met: the day's target reached; near: within 10% of it; below: under that; open: today, not there yet; none: no target. */
export type DayState = 'met' | 'near' | 'below' | 'open' | 'none' | 'off' | 'holiday' | 'future'
export interface DayCell { date: string; state: DayState; net: number; target: number; holiday?: string; invoices: { id: string; no: string; customer: string; net: number }[] }
export interface DayRow { id: string; name: string; target: number; workDays: number; doneDays: number; toDate: number; sold: number; pct: number | null; cells: DayCell[] }
export interface DailyGrid { month: string; days: string[]; rows: DayRow[]; total: { target: number; toDate: number; sold: number; /** sold by those who have a target: what the percentage compares */ counted: number; pct: number | null; byDay: number[] }; applied: Applied }
/**
 * One month, one row per salesperson, one cell per day. A day's target is the month's target ÷ the working days in the
 * month; the target to date counts the working days up to and including today. A holiday or day off has no target, and
 * what is sold on it still counts towards the month. Sales with no salesperson have their own row, so the total is the
 * month's net sales on Sales Performance.
 */
export function dailyGrid(s: Scope, w: WorkingDays, month: string, sel: Selection | null): DailyGrid {
  const d = s.idx.data, n = daysInMonth(month), days = Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
  const applied = follows(sel, ['customer', 'branch'], 'Daily sales')
  const br = picked(sel, 'branch') ?? s.branch, cust = picked(sel, 'customer')
  const inScope = new Map(d.invoices.filter(i => own(s)(i.branchId)).map(i => [i.id, i]))
  const facts = salesFacts(s.idx, days[0], days[n - 1], br).filter(f => inScope.has(f.invoiceId) && (!cust || f.customerId === cust))
  const mine = (b?: string) => !b || ((br === 'all' || b === br) && (s.branches === 'all' || s.branches.includes(b)))
  const people = salesmenOf(d).filter(x => (x.active && mine(x.branchId)) || facts.some(f => f.salesmanId === x.id)).map(x => ({ id: x.id, name: x.name, branchId: x.branchId, target: targetOf(d, x.id, month) }))
  const loose = facts.filter(f => !people.some(p => p.id === f.salesmanId))
  if (loose.length) people.push({ id: loose[0].salesmanId, name: loose[0].salesman, branchId: undefined, target: 0 })
  const rows = people.map((p, k): DayRow => {
    const ks = days.map(x => dayKind(w, x, p.branchId ?? (br === 'all' ? undefined : br)))
    const work = ks.filter(x => x.kind === 'work').length, perDay = work ? p.target / work : 0
    const byDay = new Map<string, typeof facts>()
    for (const f of facts) if (f.salesmanId === p.id || (loose.length && k === people.length - 1 && loose.includes(f))) { const a = byDay.get(f.date); if (a) a.push(f); else byDay.set(f.date, [f]) }
    const cells = days.map((date, i): DayCell => {
      const fs = byDay.get(date) ?? [], net = round2(fs.reduce((a, f) => a + f.net, 0)), target = ks[i].kind === 'work' ? round2(perDay) : 0
      const state: DayState = ks[i].kind !== 'work' ? ks[i].kind as 'off' | 'holiday' : date > s.today ? 'future' : !target ? 'none' : net >= target ? 'met' : date === s.today ? 'open' : net >= target * 0.9 ? 'near' : 'below'
      return { date, state, net, target, ...(ks[i].name ? { holiday: ks[i].name } : {}), invoices: fs.map(f => ({ id: f.invoiceId, no: f.no, customer: f.customer, net: f.net })) }
    })
    const done = ks.filter((x, i) => x.kind === 'work' && days[i] <= s.today).length
    const toDate = round2(perDay * done), sold = round2(cells.reduce((a, c) => a + c.net, 0))
    return { id: p.id, name: p.name, target: round2(p.target), workDays: work, doneDays: done, toDate, sold, pct: toDate > 0 ? sold / toDate : null, cells }
  }).sort((a, b) => Number(b.target > 0) - Number(a.target > 0) || (b.pct ?? 0) - (a.pct ?? 0) || b.sold - a.sold || a.name.localeCompare(b.name))
  const sum = (f: (r: DayRow) => number) => round2(rows.reduce((a, r) => a + f(r), 0))
  const toDate = sum(r => r.toDate), sold = sum(r => r.sold)
  const counted = sum(r => (r.target > 0 ? r.sold : 0))
  return { month, days, rows, applied, total: { target: sum(r => r.target), toDate, sold, counted, pct: toDate > 0 ? counted / toDate : null, byDay: days.map((_, i) => sum(r => r.cells[i].net)) } }
}

/* ---------- collected against due ---------- */
export interface CollectRow { month: string; name: string; due: number; collected: number; receipts: number; cheques: number; unpaid: number; invoices: OpenInvoice[] }
/**
 * Month by month: the invoices that fell due (with VAT, less credit notes) and the money that came in. A receipt counts on
 * its date and a post-dated cheque on the day the bank cleared it, so a cheque in hand or one that bounced is not money
 * collected. A reversed receipt is left out, and so is a counter (POS) sale, which is paid as it is made.
 */
export function collectedDue(s: Scope, months: number, sel: Selection | null): { data: CollectRow[]; applied: Applied } {
  const d = s.idx.data, this_ = s.today.slice(0, 7), ok = own(s)
  const applied: Applied = sel?.dim === 'month' ? { applied: false, reason: 'The selected month is highlighted.' } : follows(sel, ['customer', 'branch'], 'Collections')
  const cust = picked(sel, 'customer'), br = picked(sel, 'branch')
  const fits = (b: string | undefined, c: string) => ok(b) && (!br || b === br) && (!cust || c === cust)
  const m = new Map(Array.from({ length: months }, (_, i) => addMonths(this_, i - months + 1)).map(x => [x, { month: x, name: monthLabel(x), due: 0, collected: 0, receipts: 0, cheques: 0, unpaid: 0, invoices: [] as OpenInvoice[] }]))
  const branchOf = new Map<string, string>()
  for (const i of d.invoices) {
    branchOf.set(i.id, i.branchId)
    const r = m.get(i.dueDate.slice(0, 7))
    if (r && !i.posShiftId && i.date <= s.today && fits(i.branchId, i.customerId)) r.due += Math.max(0, i.total - (i.credits ?? 0))
  }
  for (const i of openInvoices(s)) { const r = m.get(i.dueDate.slice(0, 7)); if (r && fits(i.branchId, i.customerId)) { r.unpaid += i.balance; r.invoices.push(i) } }
  const branch = (x: { branchId?: string; allocations: { docId: string }[] }) => x.branchId ?? branchOf.get(x.allocations[0]?.docId ?? '') ?? (s.branches === 'all' && s.branch === 'all' && !br ? 'all' : undefined)
  const all = s.branch === 'all' && s.branches === 'all' && !br
  const pay = (b: string | undefined, c: string) => (all ? !cust || c === cust : fits(b, c))
  for (const p of d.payments) { const r = p.kind === 'receipt' && !p.reversed ? m.get(p.date.slice(0, 7)) : undefined; if (r && p.date <= s.today && pay(branch(p), p.partyId)) r.receipts += p.amount }
  for (const c of d.pdcs ?? []) { const r = c.direction === 'in' && c.status === 'Cleared' && c.clearedOn ? m.get(c.clearedOn.slice(0, 7)) : undefined; if (r && pay(branch(c), c.partyId)) r.cheques += c.amount }
  return { applied, data: [...m.values()].map(r => ({ ...r, due: round2(r.due), receipts: round2(r.receipts), cheques: round2(r.cheques), collected: round2(r.receipts + r.cheques), unpaid: round2(r.unpaid), invoices: r.invoices.sort((a, b) => b.balance - a.balance) })) }
}

/* ---------- post-dated cheques ---------- */
export const CHEQUE_BANDS = ['Date reached', 'Next 7 days', '8–30 days', 'After 30 days', 'With the bank', 'Bounced'] as const
export interface ChequeRow { name: typeof CHEQUE_BANDS[number]; received: number; issued: number; receivedList: PDC[]; issuedList: PDC[] }
/** Cheques waiting for their date, by when it comes; those deposited and not yet cleared; and those that bounced in the period. */
export function chequesBy(s: Scope, r: Range, sel: Selection | null): { rows: ChequeRow[]; applied: Applied } {
  const applied = follows(sel, ['customer', 'branch'], 'Cheques'), cust = picked(sel, 'customer'), br = picked(sel, 'branch')
  const all = s.branch === 'all' && s.branches === 'all' && !br, ok = own(s)
  const invBranch = new Map([...s.idx.data.invoices, ...s.idx.data.bills].map(i => [i.id, i.branchId]))
  const rows = CHEQUE_BANDS.map((name): ChequeRow => ({ name, received: 0, issued: 0, receivedList: [], issuedList: [] }))
  for (const c of s.idx.data.pdcs ?? []) {
    const b = c.branchId ?? invBranch.get(c.allocations[0]?.docId ?? '')
    if (!all && (!ok(b) || (br && b !== br))) continue
    if (cust && c.partyId !== cust) continue
    const wait = c.status === 'In hand' || c.status === 'Issued', left = daysBetween(s.today, c.chequeDate)
    const k = wait ? (left <= 0 ? 0 : left <= 7 ? 1 : left <= 30 ? 2 : 3) : c.status === 'Deposited' ? 4 : c.status === 'Bounced' && (c.bouncedOn ?? '') >= r.from && (c.bouncedOn ?? '') <= r.to ? 5 : -1
    if (k < 0) continue
    const row = rows[k]
    if (c.direction === 'in') { row.received = round2(row.received + c.amount); row.receivedList.push(c) } else { row.issued = round2(row.issued + c.amount); row.issuedList.push(c) }
  }
  for (const x of rows) for (const l of [x.receivedList, x.issuedList]) l.sort((a, b) => a.chequeDate.localeCompare(b.chequeDate) || a.no.localeCompare(b.no))
  return { rows, applied }
}

/* ---------- the invoices and bills behind an ageing bar ---------- */
export function ageingInvoices(s: Scope, sel: Selection | null, band: number): OpenInvoice[] {
  const cust = picked(sel, 'customer'), br = picked(sel, 'branch')
  return openInvoices(s).filter(i => ageBand(i.late) === band && (!cust || i.customerId === cust) && (!br || i.branchId === br)).sort((a, b) => b.balance - a.balance)
}
export interface OpenBill { id: string; no: string; supplier: string; dueDate: string; late: number; balance: number }
export function ageingBills(s: Scope, branch: string | null, band: number): OpenBill[] {
  const ok = own(s), out: OpenBill[] = []
  for (const b of s.idx.data.bills as Bill[]) {
    if (b.date > s.today || !ok(b.branchId) || (branch && b.branchId !== branch)) continue
    const balance = billBalance(b), late = daysBetween(b.dueDate, s.today)
    if (balance > 0.005 && ageBand(late) === band) out.push({ id: b.id, no: b.no, supplier: s.idx.suppliers.get(b.supplierId)?.name ?? b.supplierId, dueDate: b.dueDate, late, balance })
  }
  return out.sort((a, b) => b.balance - a.balance)
}
export const bucketIndex = (name: string) => (AGE_BUCKETS as readonly string[]).indexOf(name)

/* ---------- quotations ---------- */
export const QUOTE_STAGES = ['Ordered', 'With the customer', 'Not sent yet', 'Declined', 'Expired'] as const
export interface QuoteRow { name: typeof QUOTE_STAGES[number]; count: number; value: number; list: { id: string; no: string; date: string; customer: string; value: number }[] }
/** The quotations dated in the period, by what became of them, and the share that became an order. A draft is not counted. */
export function quotesBy(s: Scope, r: Range, sel: Selection | null): { rows: QuoteRow[]; count: number; won: number; rate: number | null; applied: Applied } {
  const applied = follows(sel, ['customer', 'branch'], 'Quotations'), cust = picked(sel, 'customer'), br = picked(sel, 'branch'), ok = own(s)
  const rows = QUOTE_STAGES.map((name): QuoteRow => ({ name, count: 0, value: 0, list: [] }))
  for (const q of s.idx.data.quotations as Quotation[]) {
    const b = s.idx.whs.get(q.wh)?.branchId
    // a revised one is counted once, as its latest version
    if (q.status === 'Draft' || q.status === 'Revised' || q.date < r.from || q.date > r.to || !ok(b) || (br && b !== br) || (cust && q.customerId !== cust)) continue
    const k = q.soId || q.status === 'Accepted' ? 0 : q.status === 'Declined' ? 3 : q.status === 'Expired' || (q.status === 'Sent' && !!q.validUntil && q.validUntil < s.today) ? 4 : q.status === 'Sent' ? 1 : 2
    const value = round2(q.lines.reduce((a, l) => a + (l.lineNet ?? l.qty * l.price), 0))
    rows[k].count++; rows[k].value = round2(rows[k].value + value)
    rows[k].list.push({ id: q.id, no: q.no, date: q.date, customer: s.idx.customers.get(q.customerId)?.name ?? q.customerId, value })
  }
  const count = rows.reduce((a, x) => a + x.count, 0)
  for (const x of rows) x.list.sort((a, b) => b.value - a.value)
  return { rows, count, won: rows[0].count, rate: count ? rows[0].count / count : null, applied }
}

/* ---------- slow stock ---------- */
export const SLOW_DAYS = 90
export interface SlowRow { sku: string; name: string; qty: number; value: number; /** days since the last issue; null: never issued */ idle: number | null }
/** Stock on hand with no sale or issue out of its warehouse in 90 days, at average cost (as Executive MIS counts it). */
export function slowStock(s: Scope, sel: Selection | null): { rows: SlowRow[]; total: number; value: number; applied: Applied } {
  const applied = follows(sel, ['branch', 'category', 'item'], 'Stock balances'), br = picked(sel, 'branch'), cat = picked(sel, 'category'), item = picked(sel, 'item')
  const whs = whInScope(s.idx, s.branch, s.warehouse).filter(w => (s.branches === 'all' || s.branches.includes(w.branchId)) && (!br || w.branchId === br))
  const last = new Map<string, string>(), st = stockAsOf(s.idx, s.today), since = addDays(s.today, -SLOW_DAYS)
  for (const m of s.idx.sorted) if (m.date <= s.today && m.qty < 0) last.set(key(m.sku, m.wh), m.date)
  let value = 0, total = 0
  const rows: SlowRow[] = []
  for (const it of s.idx.data.items) {
    if ((cat && (it.category || 'Not set') !== cat) || (item && it.sku !== item)) continue
    let qty = 0, v = 0, idle = 0, never = false
    for (const w of whs) {
      const q = st.get(key(it.sku, w.id)) ?? 0; if (q <= 0) continue
      const x = round2(q * avgCostAsOf(s.idx, it.sku, s.today)), l = last.get(key(it.sku, w.id)); value += x
      if (l && l >= since) continue
      qty += q; v += x
      if (l) idle = Math.max(idle, daysBetween(l, s.today)); else never = true
    }
    if (qty > 0) { rows.push({ sku: it.sku, name: it.name, qty: round2(qty), value: round2(v), idle: never ? null : idle }); total += v }
  }
  return { rows: rows.sort((a, b) => b.value - a.value), total: round2(total), value: round2(value), applied }
}

/* ---------- suppliers' delivery dates ---------- */
export interface SupplierTime { id: string; name: string; orders: number; onTime: number; pct: number; late: { id: string; no: string; expected: string; /** days late; still open orders count to today */ days: number; open: boolean }[] }
/** Purchase orders expected in the last 90 days: received in full by the expected date, or late (including still to come). */
export function supplierTimes(s: Scope, sel: Selection | null): { rows: SupplierTime[]; orders: number; onTime: number; pct: number | null; applied: Applied } {
  const applied = follows(sel, ['branch'], 'Purchase orders'), br = picked(sel, 'branch'), ok = own(s), from = addDays(s.today, -90)
  const by = new Map<string, SupplierTime>()
  for (const o of s.idx.data.pos as PurchaseOrder[]) {
    const b = s.idx.whs.get(o.wh)?.branchId
    if (o.draft || o.cancelled || !o.expected || o.expected < from || o.expected > s.today || !ok(b) || (br && b !== br)) continue
    if (!['Open', 'Partially Received', 'Received'].includes(o.status)) continue
    const open = o.status !== 'Received', last = o.receipts.reduce((a, r) => (r.date > a ? r.date : a), '')
    if (open && o.expected === s.today) continue // still has the rest of today to come
    if (!open && !last) continue // closed without a receipt: nothing to judge the date by
    const days = Math.max(0, daysBetween(o.expected, open ? s.today : last))
    const g = by.get(o.supplierId) ?? { id: o.supplierId, name: s.idx.suppliers.get(o.supplierId)?.name ?? o.supplierId, orders: 0, onTime: 0, pct: 0, late: [] }
    g.orders++; if (days) g.late.push({ id: o.id, no: o.no, expected: o.expected, days, open }); else g.onTime++
    by.set(o.supplierId, g)
  }
  const rows = [...by.values()].map(g => ({ ...g, pct: g.onTime / g.orders, late: g.late.sort((a, b) => b.days - a.days) })).sort((a, b) => a.pct - b.pct || b.orders - a.orders || a.name.localeCompare(b.name))
  const orders = rows.reduce((a, g) => a + g.orders, 0), onTime = rows.reduce((a, g) => a + g.onTime, 0)
  return { rows, orders, onTime, pct: orders ? onTime / orders : null, applied }
}

