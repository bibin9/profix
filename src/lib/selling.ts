/* Selling depth, after the usual ERP chain: price lists per customer, credit limits (in createSO),
   partial delivery (in deliverSO), sales returns with credit notes, and refunds of credit balances. */
import type { Data, Invoice, Payment, PriceList, SalesReturn } from './types'
import { PostingError, VAT_RATE, assertVatOpen, balance, buildIndex, customerExposure, deliveredQty, invoiceBalance, invoiceLines, nextNo, post } from './engine'
import { audit } from './approvals'
import { ACC } from './accounting'
import { addDays, round2, today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }

/* ---------------- sales returns and credit notes ---------------- */
/** What can still come back on an invoice: invoiced quantity less earlier returns. */
export function returnableOnInvoice(d: Data, invoiceId: string) {
  const inv = d.invoices.find(i => i.id === invoiceId) ?? fail('Invoice not found.')
  const prev = (d.salesReturns ?? []).filter(r => r.invoiceId === inv.id)
  return invoiceLines(d, inv).map(l => {
    const back = prev.reduce((s, r) => s + r.lines.filter(x => x.sku === l.sku).reduce((a, x) => a + x.qty, 0), 0)
    return { sku: l.sku, invoiced: l.qty, returned: back, left: l.qty - back, price: l.price, desc: (l as { desc?: string }).desc }
  })
}
/** Stock comes back at the cost it left at; the credit note reverses revenue and output VAT and is set off against the invoice. */
export function createSalesReturn(d: Data, p: { invoiceId: string; lines: { sku: string; qty: number }[]; reason: string; date?: string; wh?: string }, userId: string): SalesReturn {
  const inv = d.invoices.find(i => i.id === p.invoiceId) ?? fail('Invoice not found.')
  const so = d.salesOrders.find(s => s.id === inv.soId)
  const can = returnableOnInvoice(d, inv.id)
  const lines = p.lines.filter(l => l.qty > 0)
  if (!lines.length) fail('Enter a return quantity above zero for at least one line.')
  if (!p.reason.trim()) fail('Say why the goods came back, for example damaged, wrong item or not needed.')
  for (const l of lines) {
    const r = can.find(x => x.sku === l.sku) ?? fail(`${l.sku} is not on ${inv.no}.`)
    if (!Number.isInteger(l.qty)) fail('Return quantity must be a whole number.')
    if (l.qty > r.left) fail(`Cannot return ${l.qty} × ${l.sku}: ${r.invoiced} invoiced on ${inv.no}, ${r.returned} already returned.`)
  }
  const wh = p.wh ?? so?.wh ?? d.warehouses[0].id
  const date = p.date ?? today()
  // cost the goods left at, from the delivery behind this invoice
  const idx = buildIndex(d)
  const ref = inv.deliveryNo ?? so?.delivery?.no
  const costOf = (sku: string) => { const m = idx.sorted.find(x => x.kind === 'ISSUE' && x.sku === sku && x.refNo === ref); return m ? idx.movCost.get(m.id) ?? 0 : d.items.find(i => i.sku === sku)?.cost ?? 0 }
  const withPrice = lines.map(l => ({ sku: l.sku, qty: l.qty, price: can.find(x => x.sku === l.sku)!.price, cost: round2(costOf(l.sku)), desc: can.find(x => x.sku === l.sku)!.desc }))
  const net = round2(withPrice.reduce((s, l) => s + l.qty * l.price, 0)), vat = round2(net * (inv.zeroRated ? 0 : VAT_RATE)), total = round2(net + vat)
  assertVatOpen(d, date, 'The credit note')
  const no = nextNo(d, 'SRN')
  const r: SalesReturn = { id: uid('srn'), no, creditNoteNo: nextNo(d, 'CN'), date, invoiceId: inv.id, soId: so?.id, customerId: inv.customerId, wh, reason: p.reason.trim(), by: userId, lines: withPrice, net, vat, total }
  const cust = d.customers.find(c => c.id === inv.customerId)?.name
  for (const l of withPrice) post(d, { date, sku: l.sku, wh, qty: l.qty, kind: 'RETURN_IN', docType: 'SRN', docId: r.id, docNo: no, refNo: no, unitCost: l.cost, party: cust })
  inv.credits = round2((inv.credits ?? 0) + total)
  d.salesReturns = [...(d.salesReturns ?? []), r]
  audit(d, userId, inv.id, inv.no, 'Credit note issued', `${r.creditNoteNo} AED ${total.toFixed(2)} · ${r.reason}`)
  audit(d, userId, r.id, no, 'Created', `${r.creditNoteNo} against ${inv.no}`)
  return r
}
/** Pay back a customer whose invoice is in credit (paid more than they now owe after a credit note). */
export function refundCustomer(d: Data, invoiceId: string, amount: number, bankAccount: string = ACC.bank, userId = '', date = today()): Payment {
  const inv = d.invoices.find(i => i.id === invoiceId) ?? fail('Invoice not found.')
  const due = -invoiceBalance(inv)
  if (due <= 0.004) fail(`${inv.no} has no credit to refund.`)
  if (!(amount > 0) || amount > due + 0.004) fail(`Refund between AED 0.01 and AED ${due.toFixed(2)}.`)
  const p: Payment = { id: uid('pay'), no: nextNo(d, 'RF'), date, kind: 'refund', partyId: inv.customerId, bankAccount, amount: round2(amount), ref: inv.no, allocations: [{ docId: inv.id, amount: round2(amount) }] }
  d.payments.push(p)
  inv.paid = round2(inv.paid - amount)
  if (userId) audit(d, userId, inv.id, inv.no, 'Refunded', `${p.no} AED ${p.amount.toFixed(2)}`)
  return p
}
export const invoiceStatus = (inv: Invoice, on = today()) => {
  const b = invoiceBalance(inv)
  // UX review 11 Dec, problem 8: an invoice of AED 0.00 was never paid; it is shown as No charge
  if (Math.abs(inv.total) < 0.005 && !inv.paid && !inv.credits) return 'No charge'
  return b < -0.004 ? 'Credit due' : b <= 0.004 ? (inv.credits ? 'Credited' : 'Paid') : inv.paid > 0 || inv.credits ? (inv.dueDate < on ? 'Partly paid, overdue' : 'Partly paid') : inv.dueDate < on ? 'Overdue' : 'Unpaid'
}

/* ---------------- price lists ---------------- */
export function createPriceList(d: Data, name: string, fromList?: string, pct = 0): PriceList {
  if (!name.trim()) fail('Give the price list a name.')
  if ((d.priceLists ?? []).some(p => p.name.toLowerCase() === name.trim().toLowerCase())) fail(`A price list called ${name.trim()} already exists.`)
  const base = (sku: string) => fromList ? d.priceLists?.find(p => p.id === fromList)?.prices[sku] ?? d.items.find(i => i.sku === sku)!.price : d.items.find(i => i.sku === sku)!.price
  const prices = Object.fromEntries(d.items.map(i => [i.sku, round2(base(i.sku) * (1 + pct / 100))]))
  const pl: PriceList = { id: uid('pl'), name: name.trim(), prices }
  d.priceLists = [...(d.priceLists ?? []), pl]
  return pl
}
export function setListPrice(d: Data, listId: string, sku: string, price: number) {
  const pl = d.priceLists?.find(p => p.id === listId) ?? fail('Price list not found.')
  if (!(price > 0)) fail('Enter a price above zero.')
  const it = d.items.find(i => i.sku === sku) ?? fail('Item not found.')
  if (price < it.cost) fail(`AED ${price.toFixed(2)} is below the cost of ${sku} (AED ${it.cost.toFixed(2)}).`)
  pl.prices[sku] = round2(price)
}
export function assignPriceList(d: Data, customerId: string, listId: string | undefined) {
  const c = d.customers.find(x => x.id === customerId) ?? fail('Customer not found.')
  if (listId && !d.priceLists?.some(p => p.id === listId)) fail('Price list not found.')
  c.priceListId = listId || undefined
}
export function setCreditLimit(d: Data, customerId: string, limit: number) {
  const c = d.customers.find(x => x.id === customerId) ?? fail('Customer not found.')
  if (!(limit >= 0)) fail('Enter a limit of zero or more. Zero means no limit.')
  c.creditLimit = round2(limit)
}

/** Proforma invoice: what the customer would be invoiced for the undelivered part of an order. Nothing is posted. */
export function proformaFor(d: Data, soId: string) {
  const so = d.salesOrders.find(s => s.id === soId) ?? fail('Sales order not found.')
  // a part of a line takes that part of its amounts too, so the proforma asks only for what is still to come
  const lines = so.lines.map(l => { const qty = l.qty - deliveredQty(so, l.sku), f = l.qty ? qty / l.qty : 0, x = l as typeof l & { lineNet?: number; lineVat?: number; docShare?: number }
    return { ...l, qty, ...(x.lineNet != null && x.lineVat != null ? { lineNet: round2(x.lineNet * f), lineVat: round2(x.lineVat * f) } : {}), ...(x.docShare ? { docShare: round2(x.docShare * f) } : {}) } }).filter(l => l.qty > 0)
  const whole = lines.length === so.lines.length && lines.every((l, i) => l.qty === so.lines[i]!.qty), roundOff = whole ? so.roundOff ?? 0 : 0
  const net = round2(lines.reduce((s, l) => s + l.qty * l.price, 0)), vat = round2(net * VAT_RATE)
  return { so, lines, net, vat, roundOff, total: round2(net + vat + roundOff), validUntil: addDays(today(), 14) }
}

/** Two price lists, credit limits on a few customers, and one return with a credit note, so the demo shows each. */
export function seedSelling(d: Data, T: string) {
  d.salesReturns = d.salesReturns ?? []
  const wholesale = createPriceList(d, 'Wholesale', undefined, -10)
  wholesale.note = '10% under standard, for distributors buying in bulk'
  const contractor = createPriceList(d, 'Contractor', undefined, -5)
  contractor.note = '5% under standard, for fit-out and MEP contractors'
  const roomy = (id: string) => Math.ceil((customerExposure(d, id) + 150000) / 50000) * 50000
  const c = (id: string) => d.customers.find(x => x.id === id)
  const c1 = c('c1'), c2 = c('c2'), c3 = c('c3'), c8 = c('c8')
  if (c1) { c1.priceListId = contractor.id; c1.creditLimit = roomy('c1') }
  if (c2) { c2.priceListId = wholesale.id; c2.creditLimit = roomy('c2') }
  if (c3) c3.creditLimit = roomy('c3')
  // close to its limit, so a new order shows the credit hold
  if (c8) { c8.priceListId = contractor.id; c8.creditLimit = Math.round(customerExposure(d, 'c8') + 500) }
  // one return on an older delivered invoice
  const inv = [...d.invoices].filter(i => i.date <= addDays(T, -20)).sort((a, b) => b.date.localeCompare(a.date)).find(i => invoiceLines(d, i).some(l => l.qty >= 4))
  if (inv) {
    const l = invoiceLines(d, inv).find(x => x.qty >= 4)!
    const so = d.salesOrders.find(s => s.id === inv.soId)
    if (so && balance(d, l.sku, so.wh) >= 0) createSalesReturn(d, { invoiceId: inv.id, lines: [{ sku: l.sku, qty: 2 }], reason: 'Two units arrived damaged', date: addDays(inv.date, 6) }, 'u4')
  }
}

/** The store a customer's goods usually leave from: the store on their newest sales order, else the main store of the
 *  branch that billed them last. Undefined for a new customer, so the form keeps its own default (UX review 11 Dec, problem 11). */
export function customerStore(d: Pick<Data, 'salesOrders' | 'invoices' | 'warehouses'>, customerId: string): string | undefined {
  if (!customerId) return undefined
  const usable = (id?: string) => !!id && d.warehouses.some(w => w.id === id && !w.subcontractor)
  const newest = <T extends { date: string; no: string }>(xs: T[]) => [...xs].sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))
  const so = newest(d.salesOrders.filter(s => s.customerId === customerId && usable(s.wh)))[0]
  if (so) return so.wh
  const inv = newest(d.invoices.filter(i => i.customerId === customerId && i.branchId))[0]
  if (!inv) return undefined
  const pool = d.warehouses.filter(w => w.branchId === inv.branchId && !w.subcontractor)
  return (pool.find(w => /MAIN/i.test(w.id) || /\bmain\b/i.test(w.name)) ?? pool[0])?.id
}
