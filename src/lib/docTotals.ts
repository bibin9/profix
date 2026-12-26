/* What an order or quotation comes to with VAT, for the lists that show it away from the document itself (the customer's and
 * supplier's page and panel). The server's own figures are used when they are there, so a discount or a zero-rated line
 * counts the same as on the document. */
import { VAT_RATE } from './engine'
import { round2 } from './util'
import type { Bill, Invoice, PurchaseOrder, PurchaseReturn, Quotation, SalesOrder, SalesReturn } from './types'

/** A line's VAT when the server has not worked it out: 5% with no tax code or the standard one, else none. */
const lineRate = (tax?: string) => !tax || tax === 'SR' ? VAT_RATE : 0

const soldTotal = (lines: { qty: number; price: number; tax?: string; lineNet?: number; lineVat?: number }[]) =>
  round2(lines.reduce((s, l) => s + (l.lineNet != null && l.lineVat != null ? l.lineNet + l.lineVat : l.qty * l.price * (1 + lineRate(l.tax))), 0))

export const salesOrderTotal = (so: Pick<SalesOrder, 'lines' | 'amounts'>) => so.amounts ? round2(so.amounts.total) : soldTotal(so.lines)
export const quotationTotal = (q: Pick<Quotation, 'lines' | 'roundOff'>) => round2(soldTotal(q.lines) + (q.roundOff ?? 0))
/** The round-off an invoice still has to give back: its own, less what its credit notes took (26 Dec). */
export const creditRoundLeft = (d: { invoices: Invoice[]; salesReturns?: SalesReturn[] }, invoiceId: string) =>
  round2((d.invoices.find(i => i.id === invoiceId)?.roundOff ?? 0) - (d.salesReturns ?? []).filter(r => r.invoiceId === invoiceId).reduce((t, r) => t + (r.roundOff ?? 0), 0))
/** The same on an order's bills, less what its debit notes took. A bill over several orders keeps its own. */
export const debitRoundLeft = (d: { bills: Bill[]; purchaseReturns: PurchaseReturn[] }, poId: string) =>
  round2(d.bills.filter(b => b.poId === poId && (b.poIds?.length ?? 1) < 2).reduce((t, b) => t + (b.roundOff ?? 0), 0) - d.purchaseReturns.filter(r => r.poId === poId).reduce((t, r) => t + (r.roundOff ?? 0), 0))
export const purchaseOrderTotal = (po: Pick<PurchaseOrder, 'lines' | 'amounts'>) =>
  po.amounts ? round2(po.amounts.total) : round2(po.lines.reduce((s, l) => s + l.qty * l.cost * (1 + lineRate(l.tax)), 0))
