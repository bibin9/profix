/* Trading controls and registers asked for by trading clients: salesmen, line and total discounts, bottom price, negative
   stock, credit limit and credit days, last sales and purchase rates, opening stock by location and batch, damage write-off,
   monthly ageing, prepaid amortization and cheque printing. */
import { NO } from './noName'
import type { Data, Invoice, Item, LineDisc } from './types'
import { PostingError, assertVatOpen, invoiceBalance, invoiceLines, nextNo, post, type Index } from './engine'
import { addJournal, billBalance } from './accounting'
import { audit } from './approvals'
import { createStockEntry } from './stock'
import { monthEnd } from './hr'
import { unitDef } from './units'
import { addDays, daysBetween, round2, round4, today, uid } from './util'
import { profitLines } from '../reports/mis/profit'

const fail = (msg: string): never => { throw new PostingError(msg) }

/* ---------------- country of origin ---------------- */
export const ORIGINS: [string, string][] = [['AE', 'United Arab Emirates'], ['CN', 'China'], ['IN', 'India'], ['TR', 'Turkey'], ['DE', 'Germany'], ['IT', 'Italy'], ['GB', 'United Kingdom'], ['US', 'United States'], ['JP', 'Japan'], ['KR', 'South Korea'], ['SA', 'Saudi Arabia'], ['OM', 'Oman'], ['VN', 'Vietnam'], ['MY', 'Malaysia'], ['TH', 'Thailand'], ['ES', 'Spain'], ['FR', 'France'], ['PL', 'Poland'], ['EG', 'Egypt'], ['PK', 'Pakistan']]
export const countryName = (code?: string) => (code ? ORIGINS.find(o => o[0] === code)?.[1] ?? code : '')

/* ---------------- controls ---------------- */
export interface TradeControls {
  /** Selling below an item's bottom price: refused, allowed with a warning, or not checked. */
  bottomPrice: 'block' | 'warn' | 'off'
  /** Issuing more than is on hand: refused, or allowed so stock goes below zero until the receipt is posted. */
  negativeStock: 'block' | 'allow'
  /** An order that takes the customer over their credit limit: held for Finance, refused, or allowed with a warning. */
  creditLimit: 'hold' | 'block' | 'warn' | 'off'
  /** An order for a customer with an invoice past its credit days (plus grace): held, refused, warned or not checked. */
  creditDays: 'hold' | 'block' | 'warn' | 'off'
  graceDays: number
  /** Highest line discount a salesperson may give on a sales order (%). */
  maxLineDiscount: number
  /** Selling to a customer rated C or D from their own history: off, warn the salesman, or refuse grade D unless Finance gives a reason. */
  customerRisk?: 'off' | 'warn' | 'block'
  /** Days past the due date after which a customer who has not paid is frozen: no new sale until they are unlocked; 0 = never. */
  freezeAfter?: number
  /** server: a credit hold goes through the approval flow of Process Setup */
  creditApproval?: boolean
  /** server: branches and departments with a rule of their own in Process Setup */
  own?: { creditLimit?: string[]; negativeStock?: string[] }
}
/** Before a company sets its controls: the behaviour the demo always had. */
export const DEFAULT_CONTROLS: TradeControls = { bottomPrice: 'off', negativeStock: 'block', creditLimit: 'hold', creditDays: 'off', graceDays: 0, maxLineDiscount: 100, customerRisk: 'warn' }
export const controlsOf = (d: Data): TradeControls => ({ ...DEFAULT_CONTROLS, ...d.company.controls })
export function setControls(d: Data, patch: Partial<TradeControls>, by: string) {
  const c = { ...controlsOf(d), ...patch }
  if (!(c.graceDays >= 0)) fail('Grace days must be zero or more.')
  if (!(c.maxLineDiscount >= 0 && c.maxLineDiscount <= 100)) fail('Maximum line discount must be between 0 and 100%.')
  if (c.freezeAfter !== undefined && !(Number.isInteger(c.freezeAfter) && c.freezeAfter >= 0 && c.freezeAfter <= 3650)) fail('Enter the days before a customer is frozen as a whole number, 0 for never.')
  d.company.controls = c
  audit(d, by, 'controls', 'Controls', 'Selling and stock controls changed', Object.entries(patch).map(([k, v]) => `${k}: ${v}`).join(', '))
}

/* ---------------- salesmen ---------------- */
export interface Salesman {
  id: string; code: string; name: string
  /** The employee record, when the salesman is on the payroll (commission is paid through payroll). Agents have none. */
  empId?: string
  phone: string; email: string; branchId?: string; area: string
  /** Monthly sales target, AED before VAT. */
  target: number; active: boolean
  /** On the server: where their sales are reported when nothing nearer says so (their employee record's cost centre, else their department's). */ costCentre?: string
  /** On the server: the employee record linked to them, or that HR still has to complete it. */ empName?: string; /** signs in: someone of the company, not an outside agent */ user?: boolean; waiting?: boolean
}
export const salesmenOf = (d: Data) => d.salesmen ?? []
export const salesmanName = (d: Data, id?: string) => (id ? salesmenOf(d).find(s => s.id === id)?.name ?? '' : '')
/** The salesman tagged by default on a customer's orders: their own, or the one linked to their commission salesperson. */
export function salesmanForCustomer(d: Data, customerId: string): string | undefined {
  const c = d.customers.find(x => x.id === customerId)
  if (!c) return undefined
  if (c.salesmanId && salesmenOf(d).some(s => s.id === c.salesmanId && s.active)) return c.salesmanId
  return c.salesRep ? salesmenOf(d).find(s => s.empId === c.salesRep && s.active)?.id : undefined
}
export function saveSalesman(d: Data, p: Omit<Salesman, 'id' | 'code'> & { id?: string }, by: string): Salesman {
  if (!p.name.trim()) fail('Enter the salesman\'s name.')
  if (!(p.target >= 0)) fail('Target must be zero or more.')
  if (p.empId && salesmenOf(d).some(s => s.empId === p.empId && s.id !== p.id)) fail('That employee is already set up as a salesman.')
  d.salesmen = salesmenOf(d)
  const ex = p.id ? d.salesmen.find(s => s.id === p.id) : undefined
  if (ex) { Object.assign(ex, { ...p, name: p.name.trim() }); audit(d, by, ex.id, ex.code, 'Salesman updated'); return ex }
  const n = d.salesmen.length + 1
  const s: Salesman = { ...p, name: p.name.trim(), id: uid('sm'), code: `SM-${String(n).padStart(3, '0')}` }
  d.salesmen.push(s)
  audit(d, by, s.id, s.code, 'Salesman created', s.name)
  return s
}
/** Change the salesman on an invoice (and its order), for example when a sale was booked under the wrong name. */
export function retagInvoice(d: Data, invoiceId: string, salesmanId: string | undefined, by: string) {
  const inv = d.invoices.find(i => i.id === invoiceId) ?? fail('Invoice not found.')
  if (salesmanId && !salesmenOf(d).some(s => s.id === salesmanId)) fail('Choose a salesman from the list.')
  const was = salesmanName(d, inv.salesmanId) || 'none'
  inv.salesmanId = salesmanId
  audit(d, by, inv.id, inv.no, 'Salesman changed', `${was} → ${salesmanName(d, salesmanId) || 'none'}`)
}

/* ---------------- discounts ---------------- */
/** Work out net unit prices from list prices, line discount % and a discount on the whole document (AED, before VAT).
 *  The document discount is spread over the lines in proportion to their value, so margins and the ledger stay exact. */
export function applyDiscounts<L extends { sku: string; qty: number; price: number } & LineDisc>(lines: L[], discount = 0, maxLine = 100): L[] {
  const pre = lines.map(l => {
    const list = l.list ?? l.price, disc = l.disc ?? 0
    if (!(disc >= 0 && disc < 100)) fail(`Discount on ${l.sku} must be between 0 and 99.99%.`)
    if (disc > maxLine + 1e-9) fail(`Discount on ${l.sku} is ${disc}%, above the ${maxLine}% a salesperson may give. Lower it, or ask Finance to raise the limit in Settings › Sales & Stock Controls.`)
    return { l, list, disc, net: list * (1 - disc / 100) }
  })
  const gross = pre.reduce((s, x) => s + x.l.qty * x.net, 0)
  if (!(discount >= 0)) fail('The total discount cannot be negative.')
  if (discount && discount >= gross - 0.005) fail(`The total discount (AED ${discount.toFixed(2)}) must be less than the order value (AED ${gross.toFixed(2)}).`)
  const factor = gross > 0 ? (gross - discount) / gross : 1
  return pre.map(x => ({ ...x.l, list: round4(x.list), ...(x.disc ? { disc: x.disc } : {}), price: round4(x.net * factor) }))
}
/** Gross (list) value, line discounts, document discount and net of a priced document. */
export function discountSummary(lines: ({ qty: number; price: number } & LineDisc)[], discount = 0) {
  const gross = round2(lines.reduce((s, l) => s + l.qty * (l.list ?? l.price), 0))
  const net = round2(lines.reduce((s, l) => s + l.qty * l.price, 0))
  const afterLine = round2(lines.reduce((s, l) => s + l.qty * (l.list ?? l.price) * (1 - (l.disc ?? 0) / 100), 0))
  return { gross, lineDisc: round2(gross - afterLine), docDisc: round2(discount || afterLine - net), net }
}

/* ---------------- bottom price ---------------- */
export const belowBottom = (it: Item | undefined, unitPrice: number) => !!it?.minPrice && unitPrice < it.minPrice - 0.005
export function checkBottomPrice(d: Data, lines: { sku: string; price: number }[]): string[] {
  const c = controlsOf(d)
  if (c.bottomPrice === 'off') return []
  const bad = lines.map(l => ({ l, it: d.items.find(i => i.sku === l.sku) })).filter(x => belowBottom(x.it, x.l.price))
    .map(x => `${x.l.sku} at AED ${x.l.price.toFixed(2)} is below its bottom price of AED ${x.it!.minPrice!.toFixed(2)}`)
  if (bad.length && c.bottomPrice === 'block') fail(`${bad.join('; ')}. Raise the price or reduce the discount.`)
  return bad
}

/* ---------------- credit days ---------------- */
/** Invoices more than graceDays past their due date that are still unpaid. */
export function overdueInvoices(d: Data, customerId: string, asOf = today(), grace = controlsOf(d).graceDays) {
  return d.invoices.filter(i => i.customerId === customerId && invoiceBalance(i) > 0.005 && daysBetween(i.dueDate, asOf) > grace)
    .map(i => ({ inv: i, late: daysBetween(i.dueDate, asOf), balance: invoiceBalance(i) })).sort((a, b) => b.late - a.late)
}

/* ---------------- last rates ---------------- */
export interface LastRate { date: string; price: number; qty: number; doc: string; docId: string; list?: number; disc?: number
  /** 21 Dec: a past sale imported from Tally (no PROfixs document to open) */
  tally?: boolean }
/** A past sale imported from Tally as a last rate: the net rate per unit, with its voucher number. */
const fromTally = (h: import('./types').SalesHistoryRow): LastRate => ({ date: h.date, price: h.qty ? Math.round(h.amount / h.qty * 10000) / 10000 : h.rate, qty: h.qty, doc: `Tally ${h.voucherNo}`, docId: '', ...(h.discount ? { list: h.rate, disc: h.discount } : {}), tally: true })
/** Every sale of an item to a customer, newest first. */
export function salesHistory(d: Data, customerId: string, sku: string): LastRate[] {
  const out: LastRate[] = []
  for (const inv of d.invoices) if (inv.customerId === customerId) for (const l of invoiceLines(d, inv) as ({ sku: string; qty: number; price: number } & LineDisc)[]) if (l.sku === sku) out.push({ date: inv.date, price: l.price, qty: l.qty, doc: inv.no, docId: inv.id, list: l.list, disc: l.disc })
  for (const h of d.salesHistory ?? []) if (h.customerId === customerId && h.sku === sku) out.push(fromTally(h))
  return out.sort((a, b) => b.date.localeCompare(a.date) || b.doc.localeCompare(a.doc))
}
export const lastSaleRate = (d: Data, customerId: string, sku: string) => salesHistory(d, customerId, sku)[0]
/** Every purchase of an item from a supplier, newest first. */
export function purchaseHistory(d: Data, supplierId: string, sku: string): LastRate[] {
  const out: LastRate[] = []
  for (const po of d.pos) if (po.supplierId === supplierId) for (const l of po.lines) if (l.sku === sku) out.push({ date: po.date, price: l.cost, qty: l.qty, doc: po.no, docId: po.id })
  return out.sort((a, b) => b.date.localeCompare(a.date) || b.doc.localeCompare(a.doc))
}
export const lastPurchaseRate = (d: Data, supplierId: string, sku: string) => purchaseHistory(d, supplierId, sku)[0]
/** One row per party and item: the last rate, the one before it, and how often it was traded. */
export function lastRateTable(d: Data, kind: 'customer' | 'supplier', from = '', to = '') {
  const map = new Map<string, LastRate[]>()
  const add = (party: string, sku: string, r: LastRate) => { if ((from && r.date < from) || (to && r.date > to)) return; const k = `${party}|${sku}`; const a = map.get(k) ?? []; a.push(r); map.set(k, a) }
  if (kind === 'customer') { for (const inv of d.invoices) for (const l of invoiceLines(d, inv) as ({ sku: string; qty: number; price: number } & LineDisc)[]) add(inv.customerId, l.sku, { date: inv.date, price: l.price, qty: l.qty, doc: inv.no, docId: inv.id, list: l.list, disc: l.disc }); for (const h of d.salesHistory ?? []) add(h.customerId, h.sku, fromTally(h)) }
  else for (const po of d.pos) for (const l of po.lines) add(po.supplierId, l.sku, { date: po.date, price: l.cost, qty: l.qty, doc: po.no, docId: po.id })
  return [...map].map(([k, rs]) => {
    rs.sort((a, b) => b.date.localeCompare(a.date) || b.doc.localeCompare(a.doc))
    const [partyId, sku] = k.split('|')
    const last = rs[0], prev = rs[1]
    return { partyId, sku, last, prev, times: rs.length, qty: rs.reduce((s, r) => s + r.qty, 0), change: prev && prev.price ? round2((last.price - prev.price) / prev.price * 100) : null }
  })
}

/* ---------------- opening stock by location and batch ---------------- */
export interface OpeningLine { sku: string; wh: string; qty: number; cost: number; batch?: string; expiry?: string }
export function postOpeningStock(d: Data, p: { date: string; lines: OpeningLine[]; note?: string }, by: string) {
  if (!p.date) fail('Enter the opening date.')
  assertVatOpen(d, p.date, 'The opening stock')
  const lines = p.lines.filter(l => l.sku && l.qty)
  if (!lines.length) fail('Add at least one line with a quantity.')
  const seen = new Set<string>()
  for (const l of lines) {
    const it = d.items.find(i => i.sku === l.sku) ?? fail(`Unknown item ${l.sku}.`)
    if (it.hasVariants) fail(`${l.sku} is a template. Enter stock against its variants.`)
    if (!d.warehouses.some(w => w.id === l.wh)) fail(`Choose a location for ${l.sku}.`)
    if (!(l.qty > 0) || (!Number.isInteger(l.qty) && unitDef(d, it.uom)?.whole !== false)) fail(`Quantity for ${l.sku} must be a whole number above zero.`)
    if (!(l.cost > 0)) fail(`Enter the unit cost (valuation rate) for ${l.sku}.`)
    if (it.batchTracked && !l.batch?.trim()) fail(`${l.sku} is tracked by batch. Enter the batch (lot) number.`)
    if (l.expiry && l.expiry < p.date && it.batchTracked) fail(`Batch ${l.batch} of ${l.sku} expired on ${l.expiry}. Write it off as damage instead of bringing it in.`)
    const k = `${l.sku}|${l.wh}|${(l.batch ?? '').trim().toUpperCase()}`
    if (seen.has(k)) fail(`${l.sku} appears twice for the same location${l.batch ? ' and batch' : ''}. Combine the lines.`)
    seen.add(k)
  }
  const no = nextNo(d, 'OPN'), id = uid('opn')
  d.openings.push({ id, no, date: p.date })
  for (const l of lines) {
    const it = d.items.find(i => i.sku === l.sku)!
    const batch = it.batchTracked ? l.batch!.trim().toUpperCase() : undefined
    const expiry = it.batchTracked ? (l.expiry || (it.shelfLifeDays ? addDays(p.date, it.shelfLifeDays) : undefined)) : undefined
    post(d, { date: p.date, sku: l.sku, wh: l.wh, qty: l.qty, kind: 'OPENING', docType: 'OPEN', docId: id, docNo: no, refNo: no, unitCost: round4(l.cost), ...(batch ? { batch } : {}), ...(expiry ? { expiry } : {}) })
  }
  const value = round2(lines.reduce((s, l) => s + l.qty * l.cost, 0))
  audit(d, by, id, no, 'Opening stock posted', `${lines.length} lines · ${new Set(lines.map(l => l.wh)).size} locations · AED ${value.toFixed(2)}${p.note ? ' · ' + p.note : ''}`)
  return { id, no, value }
}
/** Opening stock already posted, by location: items, quantity and value. */
export function openingByLocation(idx: Index) {
  const by = new Map<string, { wh: string; skus: Set<string>; qty: number; value: number; batches: Set<string> }>()
  for (const m of idx.sorted) if (m.kind === 'OPENING') {
    const x = by.get(m.wh) ?? { wh: m.wh, skus: new Set(), qty: 0, value: 0, batches: new Set() }
    x.skus.add(m.sku); x.qty += m.qty; x.value += m.qty * (m.unitCost ?? 0); if (m.batch) x.batches.add(m.batch)
    by.set(m.wh, x)
  }
  return [...by.values()].map(x => ({ wh: x.wh, items: x.skus.size, qty: x.qty, value: round2(x.value), batches: x.batches.size }))
}

/* ---------------- damage ---------------- */
export const DAMAGE_ACC = '5150'
export const DAMAGE_TYPES = ['Breakage', 'Water damage', 'Expired', 'Manufacturing defect', 'Missing / theft', 'Damaged in transit', 'Other'] as const

/* ---------------- monthly ageing ---------------- */
export const monthKey = (iso: string) => iso.slice(0, 7)
export const addMonths = (ym: string, n: number) => { const [y, m] = ym.split('-').map(Number); const t = y * 12 + (m - 1) + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}` }
/** What each party owes (or is owed), split by the month the invoice or bill was raised: this month, the months before, and older. */
export function monthlyAgeing(d: Data, kind: 'customer' | 'supplier', asOf = today(), months = 6, branch = 'all') {
  const cur = monthKey(asOf)
  const cols = Array.from({ length: months }, (_, i) => addMonths(cur, -i))
  const docs = kind === 'customer'
    ? d.invoices.filter(i => i.date <= asOf && (branch === 'all' || i.branchId === branch)).map(i => ({ party: i.customerId, date: i.date, due: i.dueDate, bal: invoiceBalance(i) }))
    : d.bills.filter(b => b.date <= asOf && (branch === 'all' || b.branchId === branch)).map(b => ({ party: b.supplierId, date: b.date, due: b.dueDate, bal: billBalance(b) }))
  const rows = new Map<string, { partyId: string; byMonth: number[]; older: number; total: number; overdue: number; docs: number }>()
  for (const x of docs) {
    if (Math.abs(x.bal) < 0.005) continue
    const r = rows.get(x.party) ?? { partyId: x.party, byMonth: cols.map(() => 0), older: 0, total: 0, overdue: 0, docs: 0 }
    const i = cols.indexOf(monthKey(x.date))
    if (i >= 0) r.byMonth[i] += x.bal; else r.older += x.bal
    r.total += x.bal; r.docs += 1
    if (x.due < asOf) r.overdue += x.bal
    rows.set(x.party, r)
  }
  const list = [...rows.values()].map(r => ({ ...r, byMonth: r.byMonth.map(round2), older: round2(r.older), total: round2(r.total), overdue: round2(r.overdue) })).sort((a, b) => b.total - a.total)
  const totals = { byMonth: cols.map((_, i) => round2(list.reduce((s, r) => s + r.byMonth[i], 0))), older: round2(list.reduce((s, r) => s + r.older, 0)), total: round2(list.reduce((s, r) => s + r.total, 0)), overdue: round2(list.reduce((s, r) => s + r.overdue, 0)) }
  return { cols, rows: list, totals }
}

/* ---------------- amortization (prepaid expenses) ---------------- */
export const PREPAID_ACC = '1450'
export interface Amortization {
  id: string; no: string; name: string; expenseAccount: string; prepaidAccount: string
  /** Total to spread, the first month (YYYY-MM) and how many months. */
  amount: number; start: string; months: number
  /** Cost centre (branch) the monthly charge goes to. */
  cc?: string
  /** Paid from this bank account when the schedule was set up (blank: already in the prepaid account from a bill). */
  paidFrom?: string; openJournalId?: string
  /** Server books: the branch it is booked in, the version Edit saves over, whether this user may edit it, and what is already posted. */
  branchId?: string; rev?: string; canEdit?: boolean; locks?: string[]
  posted: { month: string; amount: number; journalId: string }[]; by: string; createdOn: string
}
export const amortLeft = (a: Amortization) => round2(a.amount - a.posted.reduce((s, p) => s + p.amount, 0))
export const amortEnd = (a: Amortization) => addMonths(a.start, a.months - 1)
/** The charge for one month: equal parts, the last month takes the rounding. */
export function amortFor(a: Amortization, month: string) {
  if (month < a.start || month > amortEnd(a) || a.posted.some(p => p.month === month)) return 0
  const base = round2(a.amount / a.months)
  return month === amortEnd(a) ? amortLeft(a) : Math.min(base, amortLeft(a))
}
export function createAmortization(d: Data, p: { name: string; expenseAccount: string; prepaidAccount?: string; amount: number; start: string; months: number; cc?: string; paidFrom?: string; date?: string }, by: string): Amortization {
  if (!p.name.trim()) fail('Describe what was paid in advance, for example "Warehouse rent 2026".')
  if (!(p.amount > 0)) fail('Enter the amount paid in advance.')
  if (!(p.months >= 2 && p.months <= 120 && Number.isInteger(p.months))) fail('Spread it over 2 to 120 whole months.')
  if (!/^\d{4}-\d{2}$/.test(p.start)) fail('Choose the first month.')
  const exp = d.accounts.find(a => a.code === p.expenseAccount)
  if (!exp || exp.type !== 'Expense') fail('Choose the expense account the monthly charge goes to.')
  const prepaid = p.prepaidAccount || PREPAID_ACC
  if (!d.accounts.some(a => a.code === prepaid)) fail('The prepaid expenses account is missing from the chart of accounts.')
  const a: Amortization = { id: uid('amz'), no: nextNo(d, 'AMZ'), name: p.name.trim(), expenseAccount: p.expenseAccount, prepaidAccount: prepaid, amount: round2(p.amount), start: p.start, months: p.months, ...(p.cc ? { cc: p.cc } : {}), posted: [], by, createdOn: p.date ?? today() }
  if (p.paidFrom) {
    if (!d.accounts.some(x => x.code === p.paidFrom && x.bank)) fail('Choose the bank or cash account it was paid from.')
    const j = addJournal(d, { date: p.date ?? `${p.start}-01`, memo: `${a.no} paid in advance: ${a.name}`, lines: [{ account: prepaid, debit: a.amount, credit: 0 }, { account: p.paidFrom, debit: 0, credit: a.amount }] }, true)
    a.paidFrom = p.paidFrom; a.openJournalId = j.id
  }
  d.amortizations = [...(d.amortizations ?? []), a]
  audit(d, by, a.id, a.no, 'Amortization schedule created', `${a.name} · AED ${a.amount.toFixed(2)} over ${a.months} months from ${a.start}`)
  return a
}
/** Schedules with a charge due for the month. */
export const amortDue = (d: Data, month: string) => (d.amortizations ?? []).filter(a => amortFor(a, month) > 0)
/** Post the month's charge for every schedule: Dr expense (by cost centre), Cr prepaid, dated the last day of the month. */
export function postAmortization(d: Data, month: string, by: string) {
  const due = amortDue(d, month)
  if (!due.length) fail(`Nothing to amortize for ${month}.`)
  for (const a of due) {
    const amt = amortFor(a, month)
    const j = addJournal(d, { date: monthEnd(month), memo: `${a.no} amortization ${month}: ${a.name}`, costCentre: a.cc, lines: [{ account: a.expenseAccount, debit: amt, credit: 0 }, { account: a.prepaidAccount, debit: 0, credit: amt }] }, true)
    a.posted.push({ month, amount: amt, journalId: j.id })
    audit(d, by, a.id, a.no, 'Amortization posted', `${month} · AED ${amt.toFixed(2)}`)
  }
  return due.length
}

/* ---------------- cheque printing ---------------- */
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
function words999(n: number): string {
  const h = Math.floor(n / 100), r = n % 100
  const t = r < 20 ? ONES[r] : `${TENS[Math.floor(r / 10)]}${r % 10 ? '-' + ONES[r % 10] : ''}`
  return [h ? `${ONES[h]} Hundred` : '', t].filter(Boolean).join(' and ')
}
export function numberWords(n: number): string {
  if (n === 0) return 'Zero'
  const parts: string[] = []
  for (const [v, name] of [[1e9, 'Billion'], [1e6, 'Million'], [1e3, 'Thousand'], [1, '']] as const) {
    const q = Math.floor(n / v) % 1000
    if (q) parts.push(`${words999(q)}${name ? ' ' + name : ''}`)
  }
  return parts.join(' ')
}
/** "UAE Dirhams Twelve Thousand Five Hundred and Fils Fifty Only", as written on UAE cheques. */
export function amountInWords(amount: number, currency = 'UAE Dirhams') {
  const fils = Math.round(amount * 100) % 100, whole = Math.floor(Math.round(amount * 100) / 100)
  return `${currency} ${numberWords(whole)}${fils ? ` and Fils ${numberWords(fils)}` : ''} Only`
}
/** Where each field sits on the leaf, in mm from the top-left corner. Banks differ slightly; nudge the whole layout to fit a printer. */
export interface ChequeLayout { id: string; name: string; w: number; h: number; date: [number, number]; payee: [number, number]; words: [number, number, number]; figures: [number, number] }
export const CHEQUE_LAYOUTS: ChequeLayout[] = [
  { id: 'enbd', name: 'Emirates NBD', w: 178, h: 85, date: [134, 9], payee: [22, 27], words: [22, 37, 112], figures: [140, 41] },
  { id: 'adcb', name: 'ADCB', w: 178, h: 82, date: [132, 10], payee: [20, 28], words: [20, 38, 114], figures: [138, 43] },
  { id: 'fab', name: 'First Abu Dhabi Bank', w: 180, h: 85, date: [136, 8], payee: [24, 26], words: [24, 36, 110], figures: [142, 40] },
  { id: 'mashreq', name: 'Mashreq', w: 176, h: 84, date: [130, 9], payee: [21, 27], words: [21, 37, 110], figures: [137, 42] },
  { id: 'dib', name: 'Dubai Islamic Bank', w: 178, h: 85, date: [133, 10], payee: [22, 28], words: [22, 38, 112], figures: [139, 42] },
]
export interface ChequeSpec { payee: string; amount: number; date: string; layout: string; acPayee: boolean; nudgeX?: number; nudgeY?: number; guide?: boolean; ref?: string }
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
export function chequeHtml(c: ChequeSpec) {
  const L = CHEQUE_LAYOUTS.find(x => x.id === c.layout) ?? CHEQUE_LAYOUTS[0]
  const nx = c.nudgeX ?? 0, ny = c.nudgeY ?? 0
  const at = ([x, y]: readonly number[]) => `left:${x + nx}mm;top:${y + ny}mm`
  const ddmmyyyy = c.date.split('-').reverse().join('')
  const fig = c.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `<!doctype html><html><head><meta charset="utf-8"><title>Cheque ${esc(c.payee)}</title><style>
  @page { size: ${L.w}mm ${L.h}mm; margin: 0 } body { margin: 0; font: 12pt/1.25 "Courier New", ui-monospace, monospace; color: #000 }
  .leaf { position: relative; width: ${L.w}mm; height: ${L.h}mm; overflow: hidden; ${c.guide ? 'outline: 0.3mm dashed #9ca3af;' : ''} }
  .f { position: absolute; white-space: nowrap } .w { white-space: normal; width: ${L.words[2]}mm; line-height: 1.5 }
  .d { letter-spacing: 3.2mm; font-size: 13pt } .x { position: absolute; left: ${6 + nx}mm; top: ${5 + ny}mm; transform: rotate(-24deg); border-top: .4mm solid #000; border-bottom: .4mm solid #000; font: bold 8pt Arial, sans-serif; padding: .6mm 2mm }
  .g { position: absolute; font: 7pt Arial, sans-serif; color: #9ca3af } </style></head><body><div class="leaf" data-testid="cheque-leaf">
  ${c.acPayee ? '<div class="x">A/C PAYEE ONLY</div>' : ''}
  ${c.guide ? `<div class="g" style="left:4mm;bottom:3mm">${esc(L.name)} layout · ${L.w}×${L.h} mm · plain-paper alignment test${c.ref ? ' · ' + esc(c.ref) : ''}</div>` : ''}
  <div class="f d" style="${at(L.date)}">${esc(ddmmyyyy)}</div>
  <div class="f" style="${at(L.payee)}">**${esc(c.payee)}**</div>
  <div class="f w" style="${at(L.words)}">**${esc(amountInWords(c.amount))}**</div>
  <div class="f" style="${at(L.figures)};font-weight:bold">**${esc(fig)}**</div>
  </div></body></html>`
}

/* ---------------- salesman reports ---------------- */
/** An invoice's cost and gross profit, from the same lines as Sales Profitability. `costedNet` is the part of its net sales
 *  that carries a posted cost (a service costs nothing); the rest (goods not issued yet, an opening invoice, a cost the role
 *  may not see) is `uncostedNet` and is never counted as profit. */
export interface InvoiceProfit { costedNet: number; cost: number; margin: number; uncostedNet: number }
export function invoiceProfit(idx: Index): (inv: Invoice) => InvoiceProfit {
  const by = new Map<string, { cost: number; uncosted: number; costedLines: number }>()
  for (const l of profitLines(idx)) {
    if (l.kind !== 'sale') continue
    const e = by.get(l.invoiceId) ?? { cost: 0, uncosted: 0, costedLines: 0 }
    if (l.cost == null) e.uncosted += l.net; else { e.cost += l.cost; e.costedLines++ }
    by.set(l.invoiceId, e)
  }
  return inv => {
    const e = by.get(inv.id)
    if (!e?.costedLines) return { costedNet: 0, cost: 0, margin: 0, uncostedNet: inv.net }
    const costedNet = round2(inv.net - e.uncosted), cost = round2(e.cost)
    return { costedNet, cost, margin: round2(costedNet - cost), uncostedNet: round2(e.uncosted) }
  }
}
export const UNTAGGED = '__none__'
export function salesmanSummary(idx: Index, from: string, to: string, branch = 'all') {
  const d = idx.data, profit = invoiceProfit(idx)
  const invs = d.invoices.filter(i => i.date >= from && i.date <= to && (branch === 'all' || i.branchId === branch) && !i.interco)
  const months = Math.max(1, Math.round(daysBetween(from, to) / 30.4))
  const rows = new Map<string, { id: string; invoices: number; customers: Set<string>; net: number; vat: number; total: number; cost: number; costedNet: number; collected: number; outstanding: number; overdue: number }>()
  for (const i of invs) {
    const k = i.salesmanId ?? UNTAGGED
    const r = rows.get(k) ?? { id: k, invoices: 0, customers: new Set(), net: 0, vat: 0, total: 0, cost: 0, costedNet: 0, collected: 0, outstanding: 0, overdue: 0 }
    const p = profit(i)
    r.invoices += 1; r.customers.add(i.customerId); r.net += i.net; r.vat += i.vat; r.total += i.total; r.cost += p.cost; r.costedNet += p.costedNet; r.collected += i.paid
    const bal = invoiceBalance(i); r.outstanding += bal; if (i.dueDate < today()) r.overdue += bal
    rows.set(k, r)
  }
  for (const s of salesmenOf(d)) if (s.active && !rows.has(s.id)) rows.set(s.id, { id: s.id, invoices: 0, customers: new Set(), net: 0, vat: 0, total: 0, cost: 0, costedNet: 0, collected: 0, outstanding: 0, overdue: 0 })
  return [...rows.values()].map(r => {
    const s = salesmenOf(d).find(x => x.id === r.id)
    const target = s ? round2(s.target * months) : 0
    // gross margin is on the sales that carry a cost; none of them costed yet: no margin (null), not 100%
    const costedNet = round2(r.costedNet), margin = r.net && !costedNet ? null : round2(costedNet - r.cost)
    return { id: r.id, name: s?.name ?? NO.salesman, code: s?.code ?? '', area: s?.area ?? '', invoices: r.invoices, customers: r.customers.size, net: round2(r.net), vat: round2(r.vat), total: round2(r.total), cost: round2(r.cost), margin, marginPct: costedNet && margin != null ? round2(margin / costedNet * 100) : r.net ? null : 0, costedNet, uncostedNet: round2(r.net - costedNet),
      collected: round2(r.collected), outstanding: round2(r.outstanding), overdue: round2(r.overdue), target, achieved: target ? round2(r.net / target * 100) : null }
  }).sort((a, b) => b.net - a.net)
}
/** Net sales by salesman and month (for the trend chart). */
export function salesmanByMonth(d: Data, from: string, to: string, branch = 'all') {
  const out = new Map<string, Map<string, number>>()
  for (const i of d.invoices) if (i.date >= from && i.date <= to && (branch === 'all' || i.branchId === branch) && !i.interco) {
    const m = monthKey(i.date), k = i.salesmanId ?? UNTAGGED
    const row = out.get(m) ?? new Map(); row.set(k, (row.get(k) ?? 0) + i.net); out.set(m, row)
  }
  return [...out].sort(([a], [b]) => a.localeCompare(b)).map(([month, r]) => ({ month, ...Object.fromEntries([...r].map(([k, v]) => [k, round2(v)])) }))
}

/* ---------------- demo data ---------------- */
/** Prepaid schedules and a damage write-off, seeded before the VAT periods are filed and locked. */
export function seedTradeBooks(d: Data, T: string) {
  const cur = monthKey(T)
  const sched: [string, string, number, number, number, string | undefined][] = [
    ['Dubai warehouse rent (12 months, paid by cheque)', '6100', 180000, -5, 12, 'BR-DXB'],
    ['Goods-in-transit and stock insurance policy', '6700', 24000, -8, 12, undefined],
    ['Trade licence renewal, Dubai Economy', '6500', 15600, -2, 12, undefined],
  ]
  for (const [name, acc, amount, off, months, cc] of sched) {
    const start = addMonths(cur, off)
    try {
      const a = createAmortization(d, { name, expenseAccount: acc, amount, start, months, cc, paidFrom: '1110', date: `${start}-01` }, 'u2')
      for (let m = start; m < cur; m = addMonths(m, 1)) if (amortFor(a, m) > 0) postAmortization(d, m, 'u2')
    } catch { /* skip */ }
  }
  // breakages written off to the P&L
  for (const [ago, wh, sku, qty, type, note] of [[34, 'WH-DXB-MAIN', 'TUB-T8', 6, 'Breakage', 'Carton dropped from rack B-03 during picking'], [9, 'WH-DXB-AQZ', 'LED-12', 2, 'Damaged in transit', 'Panels cracked on the showroom delivery']] as const) {
    try { createStockEntry(d, { purpose: 'Damage', wh, lines: [{ sku, qty }], reason: note, damageType: type, date: addDays(T, -ago) }, 'u3') } catch { /* skip */ }
  }
}
/** Salesmen, customs data, bottom prices and the controls, seeded once customers have their salespeople. */
export function seedTrade(d: Data) {
  const emp = (id: string) => d.employees.find(e => e.id === id)
  const mk = (code: string, name: string, empId: string | undefined, branchId: string, area: string, target: number, phone: string, email: string): Salesman => ({ id: `sm-${code.slice(3)}`, code, name, empId, branchId, area, target, phone, email, active: true })
  d.salesmen = [
    mk('SM-001', emp('e6')?.name ?? 'Rohan Pillai', 'e6', 'BR-DXB', 'Dubai projects', 220000, emp('e6')?.phone ?? '+971 50 555 0106', emp('e6')?.email ?? 'rohan@marwacoast.example'),
    mk('SM-002', emp('e4')?.name ?? 'Aisha Rahman', 'e4', 'BR-DXB', 'Dubai trade counter', 160000, emp('e4')?.phone ?? '+971 50 555 0104', emp('e4')?.email ?? 'aisha@marwacoast.example'),
    mk('SM-003', emp('e7')?.name ?? 'Fatima Al Suwaidi', 'e7', 'BR-AUH', 'Abu Dhabi', 120000, emp('e7')?.phone ?? '+971 50 555 0107', emp('e7')?.email ?? 'fatima@marwacoast.example'),
    mk('SM-004', 'Imran Qureshi', undefined, 'BR-SHJ', 'Sharjah & Northern Emirates (agent)', 90000, '+971 55 555 0144', 'imran.q@agents.example'),
  ]
  // Sharjah accounts are looked after by the outside agent; the rest follow their commission salesperson
  for (const c of d.customers) if (c.city === 'Sharjah') c.salesmanId = 'sm-004'
  for (const so of d.salesOrders) so.salesmanId ??= salesmanForCustomer(d, so.customerId)
  for (const inv of d.invoices) if (!inv.posShiftId && !inv.interco) inv.salesmanId ??= (inv.soId ? d.salesOrders.find(s => s.id === inv.soId)?.salesmanId : undefined) ?? salesmanForCustomer(d, inv.customerId)
  // customs data on the item master
  const HS: Record<string, [string, string]> = {
    'LED-06': ['9405.11.00', 'CN'], 'LED-12': ['9405.11.00', 'CN'], 'LED-18': ['9405.11.00', 'CN'], 'BLB-09': ['8539.52.00', 'CN'], 'TUB-T8': ['8539.52.00', 'CN'],
    'FLD-50': ['9405.42.00', 'CN'], 'STL-100': ['9405.42.00', 'CN'], 'CBL-25': ['8544.49.00', 'AE'], 'CBL-40': ['8544.49.00', 'AE'], 'CND-20': ['3917.23.00', 'AE'],
    'SWT-1G': ['8536.50.00', 'TR'], 'SKT-13A': ['8536.69.00', 'TR'], 'MCB-32': ['8536.20.00', 'DE'], 'DB-12W': ['8537.10.00', 'AE'], 'EXT-04': ['8544.42.00', 'CN'], 'ADP-UK': ['8536.69.00', 'CN'], 'SIL-300': ['3214.10.00', 'IN'],
  }
  for (const it of d.items) {
    const base = HS[it.sku] ?? (it.variantOf ? HS['LED-18'] : undefined)
    if (base) { it.hsCode = base[0]; it.origin = base[1] }
    // bottom price: cost plus 12%, rounded up to 50 fils
    if (!it.hasVariants && it.cost > 0) it.minPrice = Math.ceil(it.cost * 1.12 * 2) / 2
  }
  d.company.controls = { bottomPrice: 'block', negativeStock: 'block', creditLimit: 'hold', creditDays: 'warn', graceDays: 30, maxLineDiscount: 15 }
}
