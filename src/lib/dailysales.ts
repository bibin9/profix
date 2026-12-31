/* Stationery checklist 8.4 and 8.5 (21 Dec): two sales reports a trader asks for every evening.
   Daily Sales & Collection: what was sold on a day (or dates), cash and credit apart, and the money that came in, by
   salesman and by the account it went into. Pending Deliveries: every confirmed sales order line whose goods have not
   all gone out yet, with the stock on hand in its warehouse, so the store knows what it can send today.
   Both read only the data the app has already loaded; nothing is posted. */
import type { Data, SalesOrder } from './types'

const r2 = (x: number) => Math.round(x * 100) / 100

export interface DailyInvoiceRow { id: string; no: string; date: string; customerId: string; customer: string; branchId: string
  salesmanId: string; salesman: string; saleType: 'cash' | 'credit'; net: number; vat: number; total: number; paid: number; due: number }
export interface DailyReceiptRow { id: string; no: string; date: string; customerId: string; customer: string; account: string; accountName: string; amount: number; ref: string
  /** the invoices it settled, by number */ invoices: string[] }
export interface DailySalesmanRow { salesmanId: string; salesman: string; invoices: number; cash: number; credit: number; total: number; collected: number }
export interface DailyAccountRow { account: string; accountName: string; receipts: number; amount: number }
export interface DailySales {
  invoices: DailyInvoiceRow[]; receipts: DailyReceiptRow[]; bySalesman: DailySalesmanRow[]; byAccount: DailyAccountRow[]
  totals: { sales: number; cash: number; credit: number; vat: number; collected: number; cashUnpaid: number; invoices: number; receipts: number }
}

/**
 * The sales and the collections between two dates (both included).
 * branch: one branch id, or 'all'. mineOnly: a salesperson sees only their own invoices and the money received against them.
 * An invoice brought in as an opening balance is not a sale of the day and is left out.
 */
export function dailySales(d: Data, o: { from: string; to: string; branch: string; mineOnly?: boolean; userId?: string }): DailySales {
  const cust = new Map(d.customers.map(c => [c.id, c.name]))
  const sm = new Map((d.salesmen ?? []).map(s => [s.id, s.name]))
  const acc = new Map(d.accounts.map(a => [a.code, a.name]))
  const invById = new Map(d.invoices.map(i => [i.id, i]))
  const within = (x: string) => x.slice(0, 10) >= o.from && x.slice(0, 10) <= o.to
  const inBranch = (b: string | undefined) => o.branch === 'all' || b === o.branch
  const mine = (salesmanId: string | undefined) => !o.mineOnly || (!!salesmanId && salesmanId === o.userId)

  const invoices: DailyInvoiceRow[] = d.invoices
    .filter(i => !i.opening && within(i.date) && inBranch(i.branchId) && mine(i.salesmanId))
    .map(i => ({ id: i.id, no: i.no, date: i.date.slice(0, 10), customerId: i.customerId, customer: cust.get(i.customerId) ?? '', branchId: i.branchId,
      salesmanId: i.salesmanId ?? '', salesman: sm.get(i.salesmanId ?? '') ?? '', saleType: i.saleType === 'cash' ? 'cash' as const : 'credit' as const,
      net: r2(i.net), vat: r2(i.vat), total: r2(i.total), paid: r2(i.paid), due: r2(Math.max(0, i.total - i.paid - (i.credits ?? 0))) }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no))

  // a receipt counts for a branch when it was taken there; an older receipt with no branch, by the invoices it settled
  const receipts: DailyReceiptRow[] = d.payments
    .filter(p => p.kind === 'receipt' && within(p.date))
    .filter(p => {
      const settled = p.allocations.map(a => invById.get(a.docId)).filter(x => !!x)
      if (o.mineOnly && !settled.some(i => mine(i!.salesmanId))) return false
      if (o.branch === 'all') return true
      if (p.branchId) return p.branchId === o.branch
      return settled.some(i => i!.branchId === o.branch)
    })
    .map(p => {
      // a salesperson sees only the part of a receipt that settled their own invoices
      const own = o.mineOnly ? p.allocations.filter(a => mine(invById.get(a.docId)?.salesmanId)) : null
      return { id: p.id, no: p.no, date: p.date.slice(0, 10), customerId: p.partyId, customer: cust.get(p.partyId) ?? '', account: p.bankAccount, accountName: acc.get(p.bankAccount) ?? p.bankAccount,
        amount: r2(own ? own.reduce((t, a) => t + a.amount, 0) : p.amount), ref: p.ref ?? '', invoices: (own ?? p.allocations).map(a => invById.get(a.docId)?.no ?? '').filter(Boolean) }
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no))

  // money collected by salesman: each receipt's allocations go to the salesman of the invoice they settled;
  // what was not set against an invoice (an advance) is shown as No salesman
  const bySm = new Map<string, DailySalesmanRow>()
  const row = (id: string) => { let g = bySm.get(id); if (!g) { g = { salesmanId: id, salesman: sm.get(id) ?? '', invoices: 0, cash: 0, credit: 0, total: 0, collected: 0 }; bySm.set(id, g) } return g }
  for (const i of invoices) { const g = row(i.salesmanId); g.invoices++; g.total = r2(g.total + i.total); if (i.saleType === 'cash') g.cash = r2(g.cash + i.total); else g.credit = r2(g.credit + i.total) }
  for (const r of receipts) {
    const p = d.payments.find(x => x.id === r.id)!
    let left = r.amount
    for (const a of p.allocations) {
      const inv = invById.get(a.docId)
      if (!mine(inv?.salesmanId)) continue
      const g = row(inv?.salesmanId ?? ''); g.collected = r2(g.collected + a.amount); left = r2(left - a.amount)
    }
    if (left > 0.004 && !o.mineOnly) { const g = row(''); g.collected = r2(g.collected + left) }
  }
  const bySalesman = [...bySm.values()].sort((a, b) => b.total - a.total || b.collected - a.collected || a.salesman.localeCompare(b.salesman))

  const byAcc = new Map<string, DailyAccountRow>()
  for (const r of receipts) { const g = byAcc.get(r.account) ?? { account: r.account, accountName: r.accountName, receipts: 0, amount: 0 }; g.receipts++; g.amount = r2(g.amount + r.amount); byAcc.set(r.account, g) }
  const byAccount = [...byAcc.values()].sort((a, b) => b.amount - a.amount)

  const sum = (xs: number[]) => r2(xs.reduce((t, x) => t + x, 0))
  return { invoices, receipts, bySalesman, byAccount, totals: {
    sales: sum(invoices.map(i => i.total)), cash: sum(invoices.filter(i => i.saleType === 'cash').map(i => i.total)), credit: sum(invoices.filter(i => i.saleType === 'credit').map(i => i.total)),
    vat: sum(invoices.map(i => i.vat)), collected: sum(receipts.map(r => r.amount)), cashUnpaid: sum(invoices.filter(i => i.saleType === 'cash').map(i => i.due)),
    invoices: invoices.length, receipts: receipts.length } }
}

export type PendingState = 'ready' | 'part' | 'waiting' | 'hold'
export interface PendingRow { key: string; soId: string; soNo: string; date: string; ageDays: number; customerId: string; customer: string; wh: string; whName: string; branchId: string
  salesmanId: string; salesman: string; sku: string; name: string; uom: string; ordered: number; delivered: number; toDeliver: number; onHand: number; state: PendingState; value: number }

const OPEN: SalesOrder['status'][] = ['Confirmed', 'Partly delivered', 'On credit hold']

/** What the order line has sent out so far, when the server has not said (the demo books). */
function deliveredOf(so: SalesOrder, sku: string): number {
  const evs = [...(so.deliveries ?? []), ...(so.serverDeliveries ?? [])].map(x => x.event)
  if (!evs.length && so.delivery) evs.push(so.delivery)
  return evs.reduce((t, e) => t + (e?.lines ?? []).filter(l => l.sku === sku).reduce((s, l) => s + l.qty, 0), 0)
}

/**
 * Every line of a confirmed sales order with goods still to go out, oldest order first.
 * onHand: the stock on hand of the item in the order's warehouse (balance by sku and warehouse).
 * ready: enough on hand for the whole line; part: some; waiting: none; hold: the order is on credit hold.
 */
export function pendingDeliveries(d: Data, balance: (sku: string, wh: string) => number, o: { branch: string; asOf: string; branchesAllowed?: string[] | 'all' }): PendingRow[] {
  const cust = new Map(d.customers.map(c => [c.id, c.name]))
  const sm = new Map((d.salesmen ?? []).map(s => [s.id, s.name]))
  const whs = new Map(d.warehouses.map(w => [w.id, w]))
  const items = new Map(d.items.map(i => [i.sku, i]))
  const day = (x: string) => Date.UTC(+x.slice(0, 4), +x.slice(5, 7) - 1, +x.slice(8, 10))
  const out: PendingRow[] = []
  for (const so of d.salesOrders) {
    if (!OPEN.includes(so.status)) continue
    const w = whs.get(so.wh)
    const b = w?.branchId ?? ''
    if (o.branchesAllowed && o.branchesAllowed !== 'all' && !o.branchesAllowed.includes(b)) continue
    if (o.branch !== 'all' && b !== o.branch) continue
    const flow = so.serverFlow?.lines
    so.lines.forEach((l, k) => {
      const it = items.get(l.sku)
      const f = flow?.find(x => (l.lineNo != null && x.lineNo === l.lineNo) || (l.lineNo == null && x.sku === l.sku))
      if (f && f.kind !== 'stock') return
      if (!f && it?.kind) return
      const delivered = f ? f.delivered : deliveredOf(so, l.sku)
      const toDeliver = r2(f ? f.toDeliver + (f.onInvoice ?? 0) : Math.max(0, l.qty - delivered))
      if (toDeliver <= 0) return
      const onHand = balance(l.sku, so.wh)
      const state: PendingState = so.status === 'On credit hold' ? 'hold' : onHand >= toDeliver ? 'ready' : onHand > 0 ? 'part' : 'waiting'
      const unit = l.lineNet != null && l.qty ? l.lineNet / l.qty : l.price
      out.push({ key: `${so.id}:${l.lineNo ?? k}`, soId: so.id, soNo: so.no, date: so.date.slice(0, 10), ageDays: Math.max(0, Math.round((day(o.asOf) - day(so.date)) / 86400000)),
        customerId: so.customerId, customer: cust.get(so.customerId) ?? '', wh: so.wh, whName: w?.name ?? so.wh, branchId: b,
        salesmanId: so.salesmanId ?? '', salesman: sm.get(so.salesmanId ?? '') ?? '', sku: l.sku, name: it?.name ?? l.sku, uom: it?.uom ?? '',
        ordered: l.qty, delivered, toDeliver, onHand, state, value: r2(unit * toDeliver) })
    })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.soNo.localeCompare(b.soNo) || a.key.localeCompare(b.key))
}
