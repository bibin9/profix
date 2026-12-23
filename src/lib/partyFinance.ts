/* BRD v1.3 BR-82: the figures of the Finance block on a customer's or supplier's panel and profile: current balance
 * (Dr or Cr), open orders by count and value, and the advance money held or paid. Kept apart so they can be tested. */
import { invoicesFirst } from './docOrder'
import { awaitingDelivery, billsOrder, invoiceBalance, soToInvoice, VAT_RATE } from './engine'
import { billBalance, unbilledReceipts } from './accounting'
import { retainers, retApplied, retLeft } from './books'
import { advances, advLeft, advRecovered } from './terms'
import { poOpen, rowKey, soOpen } from './party360'
import { fmtAED, round2 } from './util'
import type { Data } from './types'

export type PartySide = 'customers' | 'suppliers'
interface AdvRow { id: string; no: string; date: string; amount: number; left: number }
export interface PartyFinanceFigures {
  /** Positive: Dr (the customer owes us, or we paid a supplier ahead). Negative: Cr. */
  balance: number
  openOrders: { key: string; id: string; no: string; date: string; amount: number; status: string }[]
  openValue: number
  advance: number
  advRows: AdvRow[]
  /** Client list 23 Dec (DA-05): every deposit or advance, with what is allocated and what is not. */
  allRows: (AdvRow & { allocated: number })[]
  allocated: number
  /** What is owed on open invoices or bills, before advances. */
  owed: number
}

/** The figures, from the same records as the rest of the panel (open invoices or bills, orders and advances). */
export function partyFinance(d: Data, side: PartySide, id: string, server: boolean): PartyFinanceFigures {
  if (side === 'customers') {
    const invs = d.invoices.filter(i => i.customerId === id)
    const owed = round2(invs.reduce((s, i) => s + invoiceBalance(i), 0))
    const allRows = retainers(d).filter(a => a.customerId === id).map(a => ({ id: a.id, no: a.no, date: a.date, amount: a.amount, left: retLeft(a), allocated: retApplied(a) }))
    const advRows = allRows.filter(a => a.left > 0.004)
    const advance = round2(advRows.reduce((s, a) => s + a.left, 0))
    // an order is open by the same rule as the 360 view's Open documents
    const openOrders = d.salesOrders.filter(x => x.customerId === id).filter(so => {
      const flow = server && so.serverFlow ? { deliver: so.serverFlow.actions.includes('deliver') || so.serverFlow.actions.includes('deliver_invoice'), ...(so.saleOrder ? { invoiceFirst: invoicesFirst({ saleOrder: so.saleOrder.slice(0, 1) }) } : {}), invoice: so.serverFlow.actions.includes('invoice') } : undefined
      return soOpen({ status: so.status, pendingDelivery: invs.some(i => billsOrder(i, so.id) && awaitingDelivery(i)), leftToInvoice: flow ? 0 : soToInvoice(d, so).reduce((s, l) => s + l.qty, 0), flow })
    }).map(so => ({ key: rowKey('Sales order', so.no), id: so.id, no: so.no, date: so.date, amount: round2(so.lines.reduce((s, l) => s + l.qty * l.price, 0) * (1 + VAT_RATE)), status: so.status }))
    return { balance: round2(owed - advance), openOrders, openValue: round2(openOrders.reduce((s, o) => s + o.amount, 0)), advance, advRows, allRows, allocated: round2(allRows.reduce((s, a) => s + a.allocated, 0)), owed }
  }
  const bills = d.bills.filter(b => b.supplierId === id)
  const owed = round2(bills.reduce((s, b) => s + billBalance(b), 0))
  const allRows = advances(d).filter(a => a.supplierId === id).map(a => ({ id: a.id, no: a.no, date: a.date, amount: a.amount, left: advLeft(a), allocated: advRecovered(a) }))
  const advRows = allRows.filter(a => a.left > 0.004)
  const advance = round2(advRows.reduce((s, a) => s + a.left, 0))
  const openOrders = d.pos.filter(x => x.supplierId === id).filter(po =>
    poOpen({ status: po.status, cancelled: po.cancelled, lines: po.lines, deliveries: (po.grns ?? po.receipts).length, unbilledReceipts: unbilledReceipts(d, po.id).length, draft: server && po.status === 'Awaiting approval' && !po.approvalId }))
    .map(po => ({ key: rowKey('Purchase order', po.no), id: po.id, no: po.no, date: po.date, amount: round2(po.lines.reduce((s, l) => s + l.qty * l.cost, 0) * (1 + VAT_RATE)), status: po.status }))
  // a supplier's balance is a credit (we owe them); an advance paid ahead of their bills is a debit
  return { balance: round2(advance - owed), openOrders, openValue: round2(openOrders.reduce((s, o) => s + o.amount, 0)), advance, advRows, allRows, allocated: round2(allRows.reduce((s, a) => s + a.allocated, 0)), owed }
}

/** "AED 1,250.00 Dr", "AED 300.00 Cr", or "AED 0.00" when settled. */
export const drCr = (n: number) => Math.abs(n) < 0.005 ? fmtAED(0) : `${fmtAED(Math.abs(n))} ${n > 0 ? 'Dr' : 'Cr'}`

