/* Cash sales collection (demo mode): how long each cash sale took to be paid. A cash sale is due the day it is
   made; it counts as collected on the date of the payment or credit note that cleared it, and as late once it took,
   or has stayed open, more than the company's allowed days. The server works the same out in GET /sales/cash-collection,
   and the screen shows either in the same shape. */
import type { AppUser, Data, Invoice } from './types'
import type { CashStatus, SCashCollection, SCashRow, SCashSalesman } from './server'
import { invoiceBalance } from './engine'
import { salesmenOf } from './trade'
import { daysBetween, round2 } from './util'

/** Days a cash sale may stay unpaid before it is flagged (default 1, as on the server). */
export const cashCollectDays = (d: Data) => d.company.cashCollectDays ?? 1
export function setCashCollectDays(d: Data, days: number) {
  if (!Number.isInteger(days) || days < 0 || days > 30) throw new Error('Allowed days must be a whole number from 0 to 30.')
  d.company.cashCollectDays = days
}

/** A cash sale: marked Cash when it was made, or (sales from before the choice existed) paid in full into a cash account on the day. */
export function isCashSale(d: Data, inv: Invoice): boolean {
  if (inv.saleType) return inv.saleType === 'cash'
  if (inv.posShiftId || (d.posSales ?? []).some(p => p.invoiceId === inv.id) || inv.opening || inv.interco) return false
  const cash = new Set(d.accounts.filter(a => a.bank && /cash|till/i.test(a.name)).map(a => a.code))
  const onDay = d.payments.filter(p => p.kind === 'receipt' && cash.has(p.bankAccount) && p.date === inv.date)
    .reduce((s, p) => s + p.allocations.filter(a => a.docId === inv.id).reduce((t, a) => t + a.amount, 0), 0)
  return inv.total > 0 && onDay >= inv.total - 0.005
}

/** The date the invoice was fully settled, from its receipts and credit notes in date order. */
function settledOn(d: Data, inv: Invoice): string | null {
  if (invoiceBalance(inv) > 0.005) return null
  const ev: { date: string; amount: number }[] = []
  for (const p of d.payments) if (p.kind === 'receipt') for (const a of p.allocations) if (a.docId === inv.id) ev.push({ date: p.date, amount: a.amount })
  for (const r of d.salesReturns ?? []) if (r.invoiceId === inv.id) ev.push({ date: r.date, amount: r.total })
  ev.sort((a, b) => a.date.localeCompare(b.date))
  let sum = inv.advanceApplied ?? 0
  for (const e of ev) { sum += e.amount; if (sum >= inv.total - 0.005) return e.date < inv.date ? inv.date : e.date }
  return ev.length ? ev[ev.length - 1].date : inv.date
}

/** The same report as the server's: every cash sale with its days to collect and status, and a summary per salesman. */
export function cashCollection(d: Data, f: { from?: string; to?: string; salesmanId?: string; asOf: string; user?: AppUser; mineOnly?: boolean }): SCashCollection {
  const allowed = cashCollectDays(d)
  const sm = new Map(salesmenOf(d).map(s => [s.id, s]))
  // a salesperson sees only their own sales: the salesman set up with their email
  const mine = f.mineOnly ? new Set(salesmenOf(d).filter(s => s.email && f.user && s.email.toLowerCase() === f.user.email.toLowerCase()).map(s => s.id)) : null
  const branches = f.user && f.user.branches !== 'all' ? new Set(f.user.branches) : null
  const rows: SCashRow[] = d.invoices
    .filter(i => i.date <= f.asOf && (!f.from || i.date >= f.from) && (!f.to || i.date <= f.to) && isCashSale(d, i))
    .filter(i => (!mine || mine.has(i.salesmanId ?? '')) && (!f.salesmanId || i.salesmanId === f.salesmanId) && (!branches || branches.has(i.branchId)))
    .sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))
    .map(i => {
      const set = settledOn(d, i)
      const toCollect = set ? daysBetween(i.date, set) : null
      const open = set ? null : daysBetween(i.date, f.asOf)
      const status: CashStatus = set ? (toCollect! <= allowed ? 'collected' : 'collected_late') : (open! > allowed ? 'overdue' : 'open')
      return { invoiceId: i.id, docNo: i.no, date: i.date, customerId: i.customerId, customerName: d.customers.find(c => c.id === i.customerId)?.name ?? '',
        salesmanId: i.salesmanId ?? null, salesmanName: sm.get(i.salesmanId ?? '')?.name ?? null, branchId: i.branchId, total: i.total.toFixed(2),
        outstanding: Math.max(0, invoiceBalance(i)).toFixed(2), settledOn: set, daysToCollect: toCollect, daysOpen: open, allowedDays: allowed, status }
    })
  return { allowedDays: allowed, salesmen: cashBySalesman(rows), rows }
}

/** Per salesman: cash sales, on time, late, unpaid past the allowed days and the average days to collect; most unpaid first. */
export function cashBySalesman(rows: SCashRow[]): SCashSalesman[] {
  const by = new Map<string, SCashSalesman & { days: number; settled: number }>()
  for (const r of rows) {
    const k = r.salesmanId ?? ''
    const g = by.get(k) ?? { salesmanId: k, salesmanName: r.salesmanName ?? '', cashSales: 0, amount: '0', collectedOnTime: 0, collectedLate: 0, overdue: 0, overdueAmount: '0', avgDaysToCollect: null, days: 0, settled: 0 }
    g.cashSales++; g.amount = round2(Number(g.amount) + Number(r.total)).toFixed(2)
    if (r.status === 'collected') g.collectedOnTime++
    if (r.status === 'collected_late') g.collectedLate++
    if (r.status === 'overdue') { g.overdue++; g.overdueAmount = round2(Number(g.overdueAmount) + Number(r.outstanding)).toFixed(2) }
    if (r.daysToCollect != null) { g.days += r.daysToCollect; g.settled++ }
    by.set(k, g)
  }
  const salesmen = [...by.values()].map(({ days, settled, ...g }) => ({ ...g, avgDaysToCollect: settled ? (days / settled).toFixed(1) : null }))
    .sort((a, b) => b.overdue - a.overdue || b.collectedLate - a.collectedLate)
  return salesmen
}
