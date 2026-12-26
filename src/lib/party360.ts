/* Round 3: the "360 view" in a customer's or supplier's panel. The figures behind it, kept free of the screen so they can be
 * tested: what is owed split by age, how long the money usually takes, which open documents have a next step and which one,
 * twelve months of sales or purchases, the top items with their gross margin, and how much of a credit limit is used.
 * Customers and suppliers use the same rules from their own side: a customer owes us (invoices, receipts), we owe a supplier
 * (bills, payments). */
import { AGE_BANDS } from '../reports/charts/ageing'
import { STD_BOUNDS, lateBand, overdueLabels, shortBand } from './ageBuckets'
import { invoiceNextStep } from './docFacts'
import { poSteps } from './postatus'
import type { POStatus } from './types'
import { addDays, daysBetween, round2 } from './util'

export type PartySide = 'customers' | 'suppliers'

/* ---------- money: what is owed, by age ---------- */
/** The five age buckets, in the order the Receivables Ageing report and the Home ageing chart use. */
export const AGE_BUCKETS = ['Current', '1–30', '31–60', '61–90', '90+'] as const
export type AgeBucket = typeof AGE_BUCKETS[number]
/** The full band name of each bucket, as the ageing chart names it. */
export const AGE_BUCKET_NAME: Record<AgeBucket, string> = Object.fromEntries(AGE_BUCKETS.map((b, i) => [b, AGE_BANDS[i]])) as Record<AgeBucket, string>
export interface OpenBalanceDoc { id: string; no: string; dueDate: string; balance: number }
export interface AgeSlice { /** short name, such as 31–60 */ bucket: string; /** in full, such as 31–60 days */ name: string; amount: number; docs: OpenBalanceDoc[] }
export interface AgeSplit { total: number; overdue: number; slices: AgeSlice[] }
/** Open balances (invoices for a customer, bills for a supplier) split by days past their due date on `asOf`. A document with
 *  nothing left to pay, or a credit balance, is left out (it is not owed). */
export function ageSplit(docs: OpenBalanceDoc[], asOf: string, bounds: number[] = STD_BOUNDS): AgeSplit {
  const slices: AgeSlice[] = ['Current', ...overdueLabels(bounds)].map(name => ({ bucket: shortBand(name), name, amount: 0, docs: [] }))
  for (const d of docs) {
    if (!(d.balance > 0.005)) continue
    const s = slices[lateBand(daysBetween(d.dueDate, asOf), bounds)]
    s.amount += d.balance; s.docs.push(d)
  }
  for (const s of slices) s.amount = round2(s.amount)
  const total = round2(slices.reduce((a, s) => a + s.amount, 0))
  return { total, overdue: round2(total - slices[0].amount), slices }
}
/** Each bucket's share of the total, for the width of its part of the stacked bar (0 when nothing is owed). */
export const shareOfTotal = (amount: number, total: number) => (total > 0.005 ? Math.max(0, Math.min(1, amount / total)) : 0)

/* ---------- money: how long payment usually takes ---------- */
export interface PayableDoc { id: string; date: string; balance: number }
export interface PaymentIn { date: string; allocations: { docId: string; amount: number }[] }
export interface DaysToPay { days: number | null; count: number }
/** Fewer fully paid documents than this in the window and the panel says there is not enough history yet. */
export const MIN_PAID_DOCS = 2
/**
 * Average days from a document's date to its full settlement, over documents settled in the twelve months to `asOf`.
 * Customers: invoice date to the receipt that cleared it; suppliers: bill date to our payment that cleared it.
 * Paid in parts: settled on the date of the last payment set against it. Still partly open: not counted. Settled without a
 * dated payment (a credit note or an advance alone): not counted, because there is no day it was paid. A payment dated
 * before the document counts as 0 days.
 */
export function avgDaysToPay(docs: PayableDoc[], payments: PaymentIn[], asOf: string, min = MIN_PAID_DOCS): DaysToPay {
  const last = new Map<string, string>()
  for (const p of payments) for (const a of p.allocations) {
    if (!(a.amount > 0)) continue
    const was = last.get(a.docId)
    if (!was || p.date > was) last.set(a.docId, p.date)
  }
  const from = addDays(asOf, -365)
  const days: number[] = []
  for (const d of docs) {
    if (d.balance > 0.005) continue
    const paidOn = last.get(d.id)
    if (!paidOn || paidOn <= from || paidOn > asOf) continue
    days.push(Math.max(0, daysBetween(d.date, paidOn)))
  }
  if (days.length < min) return { days: null, count: days.length }
  return { days: Math.round(days.reduce((a, n) => a + n, 0) / days.length), count: days.length }
}

/* ---------- open documents and their one next step ---------- */
/** The next step a document in the list offers. Each maps to the drawer that takes it. */
export type NextStep =
  | 'send-quote'     // a draft quotation: send it (quotation panel)
  | 'make-order'     // a sent quotation: make the sales order (order form from the quotation, or the quotation panel)
  | 'deliver'        // goods still to go out: the delivery note (invoice or sales order panel)
  | 'invoice'        // a sales order with something left to invoice (sales order panel)
  | 'receive-pay'    // an invoice with money due: receive payment
  | 'confirm-po'     // a draft purchase order with no approval behind it: confirm and issue (purchase order panel)
  | 'receive-goods'  // a live purchase order: receive goods (purchase order panel)
  | 'bill'           // goods received and not billed yet: record the bill
  | 'pay-bill'       // a bill with money due: pay the supplier
export const NEXT_LABEL: Record<NextStep, string> = {
  'send-quote': 'Send quotation', 'make-order': 'Make sales order', deliver: 'Create delivery note', invoice: 'Create invoice',
  'receive-pay': 'Receive payment', 'confirm-po': 'Confirm order', 'receive-goods': 'Receive goods', bill: 'Record bill', 'pay-bill': 'Pay bill',
}

/** A quotation is open while it is a draft, waiting for approval or sent and still valid. */
export const quoteOpen = (status: string) => status === 'Draft' || status === 'Awaiting approval' || status === 'Ready to send' || status === 'Sent'
/** Draft: send it. Sent: make the order. Waiting for approval: nothing for this user to do here (the approver acts). */
export function quoteNext(q: { status: string }, may: { create: boolean; convert?: boolean }): NextStep | undefined {
  if (!may.create) return undefined
  if (q.status === 'Draft') return 'send-quote'
  if ((q.status === 'Sent' || q.status === 'Ready to send') && may.convert !== false) return 'make-order'
  return undefined
}

export interface SoFacts {
  status: string
  /** invoices raised from it whose goods have not gone out yet */
  pendingDelivery: boolean
  /** quantity still to invoice on the order (demo) */
  leftToInvoice: number
  /** server: the steps the server offers this user */
  flow?: { deliver: boolean; invoice: boolean; /** Workflow Studio 2A: its invoice comes before its goods */ invoiceFirst?: boolean }
}
/** A sales order is open until it is cancelled, or delivered with nothing left to invoice. */
export function soOpen(o: SoFacts): boolean {
  if (o.status === 'Cancelled') return false
  if (o.flow) return o.status !== 'Delivered' || o.flow.deliver || o.flow.invoice || o.pendingDelivery
  return o.status !== 'Delivered' || o.leftToInvoice > 0.0001 || o.pendingDelivery
}
/** Goods invoiced but still in the warehouse go out first; then whatever is left is invoiced. A draft, an order waiting for
 *  approval and one on credit hold have no step here (an approver or Finance acts first). */
export function soNext(o: SoFacts, may: { deliver: boolean; invoice: boolean }): NextStep | undefined {
  if (!['Confirmed', 'Partly delivered', 'Delivered'].includes(o.status)) return undefined
  if (o.pendingDelivery && may.deliver) return 'deliver'
  if (o.flow) {
    if (o.flow.invoiceFirst && o.flow.invoice && may.invoice) return 'invoice'
    if (o.flow.deliver && may.deliver) return 'deliver'
    if (o.flow.invoice && may.invoice) return 'invoice'
    return undefined
  }
  if (o.leftToInvoice > 0.0001 && may.invoice) return 'invoice'
  return undefined
}

/** The invoice panel's own next step (docFacts.invoiceNextStep), named for this list. The delivery receipt is only known
 *  inside the invoice panel on the server, so it is not offered here. */
export function invoiceNext(f: { awaitingDelivery: boolean; payHold?: boolean; balance: number; foreignCurrency?: boolean }, may: { deliver: boolean; pay: boolean }): NextStep | undefined {
  const canPay = f.balance > 0.005 && !f.foreignCurrency && may.pay
  const s = invoiceNextStep({ awaitingDelivery: f.awaitingDelivery && may.deliver, canPay, receiptDue: false, payHold: f.payHold })
  return s === 'deliver' ? 'deliver' : s === 'pay' ? 'receive-pay' : undefined
}
/** An invoice is open while goods are still to go out or money is still due. */
export const invoiceOpen = (f: { awaitingDelivery: boolean; balance: number }) => f.awaitingDelivery || f.balance > 0.005

export interface PoFacts { status: POStatus; cancelled?: boolean; lines: { qty: number; received: number }[]; deliveries: number; unbilledReceipts: number
  /** server: a draft with no approval request behind it, which the buyer confirms from the order */
  draft?: boolean }
/** A purchase order is open until it is cancelled, or received in full with every goods receipt billed. */
export const poOpen = (po: PoFacts) => !po.cancelled && (po.status !== 'Received' || po.unbilledReceipts > 0)
/** From the purchase order's own stepper (postatus.poSteps): waiting for approval, then receive, then bill what came in. */
export function poNext(po: PoFacts, may: { confirm: boolean; receive: boolean; bill: boolean }): NextStep | undefined {
  if (po.cancelled) return undefined
  const s = poSteps(po, po.deliveries)
  if (s.approved === 'current') return po.draft && may.confirm ? 'confirm-po' : undefined
  if (s.fully === 'current' && may.receive) return 'receive-goods'
  if (po.unbilledReceipts > 0 && may.bill) return 'bill'
  return undefined
}

/** A bill is open while money is due on it. Held for Finance (three-way match) and not released: no payment step yet. */
export const billOpen = (b: { balance: number }) => b.balance > 0.005
export function billNext(b: { balance: number; hold?: string; releasedBy?: string }, may: { pay: boolean }): NextStep | undefined {
  if (!(b.balance > 0.005) || !may.pay) return undefined
  if (b.hold && !b.releasedBy) return undefined
  return 'pay-bill'
}

/** A document's key in the panel's Transactions list: its type and number. */
export const rowKey = (kind: string, no: string) => `${kind}|${no}`
export interface OpenDoc { key: string; kind: string; no: string; date: string; amount: number; status: string; next?: NextStep }
/** Newest first, at most `max`, and how many there are in all. */
export function firstOpen<T extends { date: string; no: string }>(docs: T[], max = 5): { shown: T[]; total: number } {
  const all = [...docs].sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))
  return { shown: all.slice(0, max), total: all.length }
}

/* ---------- trend: twelve months ---------- */
export interface MonthFigure { month: string; value: number }
/** The `n` calendar months to the month of `asOf` (this month so far included), each with the sum of the amounts dated in it.
 *  Amounts are net of VAT (invoice lines less returns for a customer, bill net for a supplier). */
export function monthSeries(points: { date: string; amount: number }[], asOf: string, n = 12): MonthFigure[] {
  const [y, m] = asOf.split('-').map(Number)
  const months: string[] = []
  for (let i = n - 1; i >= 0; i--) { const d = new Date(Date.UTC(y, m - 1 - i, 1)); months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`) }
  const by = new Map(months.map(k => [k, 0]))
  for (const p of points) { if (p.date > asOf) continue; const k = p.date.slice(0, 7); if (by.has(k)) by.set(k, by.get(k)! + p.amount) }
  return months.map(month => ({ month, value: round2(by.get(month)!) }))
}
/** Months that carry a figure (zero does not count). */
export const monthsWithFigures = (s: MonthFigure[]) => s.filter(x => Math.abs(x.value) > 0.004).length
/** A chart needs at least two months with figures; fewer and the panel says so in one line instead. */
export const MIN_TREND_MONTHS = 2
export const trendDrawable = (s: MonthFigure[]) => monthsWithFigures(s) >= MIN_TREND_MONTHS
export const seriesTotal = (s: MonthFigure[]) => round2(s.reduce((a, x) => a + x.value, 0))

export interface SoldLine { key: string; label: string; net: number; cost: number | null }
export interface TopItem { key: string; label: string; net: number; margin: number | null }
/** The items with the most net sales, with their gross margin. As on Home, the margin is gross profit ÷ net sales of the lines
 *  that carry a posted cost; a line not costed yet stays out of the margin (it is not counted at zero cost). No costed lines:
 *  no margin (null, not zero). */
export function topItems(lines: SoldLine[], n = 3): TopItem[] {
  const m = new Map<string, { label: string; net: number; costedNet: number; gp: number }>()
  for (const l of lines) {
    const e = m.get(l.key) ?? { label: l.label, net: 0, costedNet: 0, gp: 0 }
    e.net += l.net
    if (l.cost != null) { e.costedNet += l.net; e.gp += l.net - l.cost }
    m.set(l.key, e)
  }
  return [...m.entries()].map(([key, e]) => ({ key, label: e.label, net: round2(e.net), margin: e.costedNet > 0.005 ? e.gp / e.costedNet : null }))
    .filter(x => x.net > 0.005).sort((a, b) => b.net - a.net).slice(0, n)
}

/* ---------- credit ---------- */
export type CreditTone = 'ok' | 'warn' | 'danger'
export interface CreditUse { limit: number; used: number; ratio: number; tone: CreditTone }
/** How much of the credit limit the open balance uses: above 80% warns, above 100% is over the limit. No limit (blank or 0):
 *  null, and the panel says no credit limit is set. */
export function creditUse(used: number, limit: number | undefined): CreditUse | null {
  if (!limit || !(limit > 0)) return null
  const u = Math.max(0, round2(used))
  const ratio = u / limit
  return { limit, used: u, ratio, tone: ratio > 1 + 1e-9 ? 'danger' : ratio > 0.8 + 1e-9 ? 'warn' : 'ok' }
}

/** The words on the money line, from the party's side. */
export const owedLabel = (side: PartySide) => (side === 'customers' ? 'Customer owes us' : 'We owe the supplier')
export const payLabel = (side: PartySide) => (side === 'customers' ? 'Usually pays in' : 'We usually pay in')

/** The latest of the party's documents (the first of the Transactions list, which is newest first). */
export function lastActivity<T extends { date: string; no: string }>(rows: T[]): T | undefined {
  let best: T | undefined
  for (const r of rows) if (!best || r.date > best.date || (r.date === best.date && r.no > best.no)) best = r
  return best
}

/* ---------- a customer's buying pattern ---------- */
export interface BuyingHabit { /** the day of the last purchase */ last: string | null; daysSince: number | null; /** the usual number of days between two purchases */ every: number | null; purchases: number; /** not bought for longer than usual */ late: boolean }
/** Fewer days with a purchase than this and no pattern is claimed. */
export const MIN_BUYING_DAYS = 3
/**
 * How often a customer buys, from the days with an invoice in the last twelve months. Several invoices on one day are one
 * purchase. The last purchase is the latest one ever. Late: more than half as long again as usual, and at least a week over.
 */
export function buyingHabit(dates: string[], asOf: string): BuyingHabit {
  const days = [...new Set(dates.filter(x => x <= asOf))].sort()
  const last = days.at(-1) ?? null, from = addDays(asOf, -365), recent = days.filter(x => x > from)
  const every = recent.length >= MIN_BUYING_DAYS ? Math.max(1, Math.round(daysBetween(recent[0], recent.at(-1)!) / (recent.length - 1))) : null
  const daysSince = last ? daysBetween(last, asOf) : null
  return { last, daysSince, every, purchases: recent.length, late: every !== null && daysSince !== null && daysSince > every * 1.5 && daysSince - every >= 7 }
}
