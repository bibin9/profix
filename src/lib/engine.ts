import { transitLineLeft } from './moneyfigures'
import { barcodesOf } from './barcodes'
import { riskCheck } from './ratings'
import { refuseFrozen } from './freeze'
import { termsOnCreate } from './terms'
import { CURRENCIES, fxTag, rateOn } from './currency'
import { wfGuard } from './customize'
import type { CostAdjustment, DocFx,
  Data, DocLine, Item, Movement, MovementKind, DocType, Transfer, PurchaseOrder, SalesOrder,
  Invoice, Party, Branch, Warehouse, Account, Uom, LineUnit, LineDisc, Deal, DealStage, Enquiry, EnquirySource, Quotation, SODelivery,
} from './types'
import { markShown } from './crmIndex'
import { approvalsOn } from './industry'
import { applyDiscounts, checkBottomPrice, controlsOf, overdueInvoices, salesmanForCustomer } from './trade'
import { addDays, round2, round4, today, uid, currencyCode } from './util'

export let VAT_RATE = 0.05
/** Set from the company's country pack; documents already issued keep the VAT they were issued with. */
export function setVatRate(r: number) { VAT_RATE = r }
export class PostingError extends Error {}
export const fail = (msg: string): never => { throw new PostingError(msg) }
/** A document's chosen currency, checked: nothing for AED (or none chosen), else a known currency with a rate above zero. */
export function docFx(fx?: { currency?: string; rate?: number }): { fx?: DocFx } {
  if (!fx?.currency || fx.currency === currencyCode()) return {}
  if (!CURRENCIES.some(c => c.code === fx.currency)) fail(`Currency ${fx.currency} is not set up. Add it in Finance › Currencies & Rates.`)
  if (!(Number(fx.rate) > 0)) fail(`Enter the exchange rate: how many AED one ${fx.currency} is worth.`)
  return { fx: { currency: fx.currency, rate: Math.round(Number(fx.rate) * 1e6) / 1e6 } }
}
/** The currency an order or quotation is made in. AED chosen for a party that bills in another currency is kept, so
 *  its invoices or bills stay in AED; with nothing chosen, the invoices take the party's currency as before. */
export function orderFx(fx: { currency?: string; rate?: number } | undefined, party: Party | undefined): { fx?: DocFx; inAed?: boolean } {
  if (fx?.currency === currencyCode() && party?.currency && party.currency !== currencyCode()) return { inAed: true }
  return docFx(fx)
}
/** The currency an invoice or bill takes from its order: the order's own, AED if AED was chosen, else the party's. */
export const inheritFx = (doc: { fx?: DocFx; inAed?: boolean }, fallback: { fx?: DocFx }): { fx?: DocFx } => (doc.fx ? { fx: { ...doc.fx } } : doc.inAed ? {} : fallback)

/* ---------------- numbering & low-level posting ---------------- */
/** A filed VAT return locks its period: nothing new can be dated inside it. */
export function assertVatOpen(d: Data, date: string, what = 'This document') {
  if (d.company.lockDate && date <= d.company.lockDate) throw new PostingError(`${what} is dated ${date}, but the books are closed through ${d.company.lockDate}. Date it after that, or ask Finance to reopen the period.`)
  const r = (d.vatReturns ?? []).find(v => date >= v.from && date <= v.to)
  if (r) throw new PostingError(`${what} is dated ${date}, inside ${r.label}, which was filed with the FTA on ${r.filedOn}. Date it in an open period.`)
}
/** Zero-rated (export) customers are invoiced at 0%; everyone else at the standard 5%. */
export const vatRateFor = (c?: { vatTreatment?: string }) => (c?.vatTreatment === 'zero' ? 0 : VAT_RATE)
export function nextNo(d: Data, prefix: string, width = 4): string {
  d.counters[prefix] = (d.counters[prefix] ?? 0) + 1
  return `${prefix}-${String(d.counters[prefix]).padStart(width, '0')}`
}
export function post(d: Data, m: { date: string; sku: string; wh: string; qty: number; kind: MovementKind;
  docType: DocType; docId: string; docNo: string; refNo: string; unitCost?: number; party?: string }) {
  d.seq += 1
  const mv: Movement = { id: `mv_${d.seq}`, seq: d.seq, ...m }
  d.movements.push(mv)
}
export const key = (sku: string, wh: string) => `${sku}|${wh}`
export function balance(d: Data, sku: string, wh: string): number {
  let q = 0
  for (const m of d.movements) if (m.sku === sku && m.wh === wh) q += m.qty
  return q
}
/** The stock figures people read are never below zero (25 Dec). What is ordered or delivered beyond the stock is shown as its own
 *  figure (back order, delivered before receipt) and still counts in full wherever a quantity to buy or move is worked out:
 *  those use the index's balance and reserved as they are. */
export const notBelowZero = (q: number) => Math.max(0, q)
/** On hand, reserved and available of an item in one warehouse, to show. `committed` is all that open sales
 *  orders still need here, in stock or not (client, 26 Dec: committed means committed for selling), and `backOrder` the part
 *  of it the stock does not cover, the same as the Item Stock Status figures. `net` is on hand less reserved as it is, for working
 *  out what is short; `ahead` is what went out on deliveries before the stock was received. */
export function stockShown(idx: Pick<Index, 'balance' | 'reserved'>, sku: string, wh: string) {
  const k = key(sku, wh), held = idx.balance.get(k) ?? 0, reserved = idx.reserved.get(k) ?? 0
  const onHand = notBelowZero(held), committed = notBelowZero(reserved)
  return { onHand, reserved, committed, backOrder: notBelowZero(committed - onHand), available: notBelowZero(held - reserved), net: held - reserved, ahead: notBelowZero(-held) }
}
/** An item's total over several warehouses (client, 26 Dec): free stock in one is set against what orders wait for in another, so
 *  the total reads on hand less committed, as each row does, and is not the rows' available and back order added up. */
export function stockTotal(rows: { onHand: number; committed: number }[]) {
  const onHand = rows.reduce((s, r) => s + r.onHand, 0), committed = rows.reduce((s, r) => s + r.committed, 0)
  const net = Math.round((onHand - committed) * 10000) / 10000
  return { onHand, committed, available: notBelowZero(net), backOrder: notBelowZero(-net) }
}
export function reservedQty(d: Data, sku: string, wh: string, excludeSo?: string): number {
  let q = 0
  for (const so of d.salesOrders) {
    if (!soReserves(so) || so.wh !== wh || so.id === excludeSo) continue
    for (const l of so.lines) if (l.sku === sku) q += Math.max(0, l.qty - deliveredQty(so, l.sku))
  }
  return q
}
const item = (d: Data, sku: string): Item => d.items.find(i => i.sku === sku) ?? fail(`Unknown SKU ${sku}`)
const whName = (d: Data, id: string) => d.warehouses.find(w => w.id === id)?.name ?? fail(`Unknown warehouse`)
/** Keep the unit a line was entered in (only when it is a pack or mixed units), and the description typed on it. */
const unitOf = (l: LineUnit) => ({ ...(l.mix ? { mix: true } : l.uom ? { uom: l.uom } : {}), ...(l.desc ? { desc: l.desc } : {}) })
function cleanLines<T extends DocLine>(lines: T[]): T[] {
  const out = lines.filter(l => l.sku && l.qty > 0)
  if (!out.length) fail('Add at least one line with a quantity above zero.')
  const seen = new Set<string>()
  for (const l of out) {
    if (!Number.isInteger(l.qty)) fail(`Quantity for ${l.sku} must be a whole number.`)
    if (seen.has(l.sku)) fail(`${l.sku} appears twice. Combine it into one line.`)
    seen.add(l.sku)
    if (item(dRef!, l.sku).hasVariants) fail(`${l.sku} is a template with variants. Choose the size, colour or other variant.`)
  }
  return out
}
let dRef: Data | null = null

/* ---------------- transfers ---------------- */
export function createTransfer(d: Data, p: { fromWh: string; toWh: string; lines: (DocLine & LineUnit)[]; date?: string; note?: string }): Transfer {
  dRef = d
  if (!p.fromWh || !p.toWh) fail('Choose both a source and a destination warehouse.')
  if (p.fromWh === p.toWh) fail('Source and destination must be different warehouses.')
  whName(d, p.fromWh); whName(d, p.toWh)
  const lines = cleanLines(p.lines)
  const t: Transfer = {
    id: uid('trf'), no: nextNo(d, 'TRF'), date: p.date ?? today(), fromWh: p.fromWh, toWh: p.toWh,
    status: 'Draft', lines: lines.map(l => ({ sku: l.sku, qty: l.qty, received: 0, ...unitOf(l) })), receipts: [], note: p.note ?? '',
  }
  d.transfers.push(t)
  return t
}
export function updateTransferDraft(d: Data, id: string, p: { fromWh: string; toWh: string; lines: DocLine[]; note?: string }) {
  dRef = d
  const t = d.transfers.find(x => x.id === id) ?? fail('Transfer not found.')
  if (t.status !== 'Draft') fail(`${t.no} is already ${t.status.toLowerCase()} and can no longer be edited.`)
  if (p.fromWh === p.toWh) fail('Source and destination must be different warehouses.')
  const lines = cleanLines(p.lines)
  t.fromWh = p.fromWh; t.toWh = p.toWh; t.note = p.note ?? t.note
  t.lines = (lines as (DocLine & LineUnit)[]).map(l => ({ sku: l.sku, qty: l.qty, received: 0, ...(l.desc ? { desc: l.desc } : {}) }))
}
export function dispatchTransfer(d: Data, id: string, date = today()) {
  dRef = d
  const t = d.transfers.find(x => x.id === id) ?? fail('Transfer not found.')
  if (t.status !== 'Draft' || t.dispatch) fail(`${t.no} has already been dispatched. Duplicate posting was blocked.`)
  for (const l of t.lines) {
    const avail = balance(d, l.sku, t.fromWh) - reservedQty(d, l.sku, t.fromWh)
    if (l.qty > avail) fail(`Not enough ${l.sku} in ${whName(d, t.fromWh)}: ${notBelowZero(avail)} available, ${l.qty} requested.`)
  }
  const no = nextNo(d, 'DSP')
  for (const l of t.lines) post(d, { date, sku: l.sku, wh: t.fromWh, qty: -l.qty, kind: 'TRANSFER_OUT', docType: 'TRF', docId: t.id, docNo: t.no, refNo: no, party: whName(d, t.toWh) })
  t.dispatch = { id: uid('dsp'), no, date, lines: t.lines.map(l => ({ sku: l.sku, qty: l.qty })), wh: t.fromWh }
  t.status = 'In Transit'
}
export function receiveTransfer(d: Data, id: string, lines: DocLine[], date = today()) {
  dRef = d
  const t = d.transfers.find(x => x.id === id) ?? fail('Transfer not found.')
  if (t.status === 'Draft') fail(`${t.no} has not been dispatched yet.`)
  if (t.status === 'Received') fail(`${t.no} is already fully received. Duplicate posting was blocked.`)
  const rec = lines.filter(l => l.qty > 0)
  if (!rec.length) fail('Enter a received quantity above zero for at least one line.')
  for (const r of rec) {
    const l = t.lines.find(x => x.sku === r.sku) ?? fail(`${r.sku} is not on ${t.no}.`)
    if (!Number.isInteger(r.qty)) fail('Received quantity must be a whole number.')
    const outstanding = l.qty - l.received
    if (r.qty > outstanding) fail(`Cannot receive ${r.qty} × ${r.sku}: only ${outstanding} outstanding on ${t.no}.`)
  }
  const no = nextNo(d, 'RCV')
  for (const r of rec) {
    const l = t.lines.find(x => x.sku === r.sku)!
    l.received += r.qty
    post(d, { date, sku: r.sku, wh: t.toWh, qty: r.qty, kind: 'TRANSFER_IN', docType: 'TRF', docId: t.id, docNo: t.no, refNo: no, party: whName(d, t.fromWh) })
  }
  t.receipts.push({ id: uid('rcv'), no, date, lines: rec.map(r => ({ sku: r.sku, qty: r.qty })), wh: t.toWh })
  t.status = t.lines.every(l => l.received >= l.qty) ? 'Received' : 'Partially Received'
}

/* ---------------- purchase orders ---------------- */
export function createPO(d: Data, p: { supplierId: string; wh: string; lines: ({ sku: string; qty: number; cost: number } & LineUnit)[]; date?: string; expected?: string; note?: string; fx?: { currency: string; rate?: number } }): PurchaseOrder {
  dRef = d
  if (!d.suppliers.find(s => s.id === p.supplierId)) fail('Choose a supplier.')
  whName(d, p.wh)
  const lines = cleanLines(p.lines)
  for (const l of lines) if (!(l.cost > 0)) fail(`Enter a unit cost for ${l.sku}.`)
  const date = p.date ?? today()
  const po: PurchaseOrder = {
    id: uid('po'), no: nextNo(d, 'PO'), date, expected: p.expected ?? addDays(date, 7), supplierId: p.supplierId, wh: p.wh,
    status: 'Open', lines: lines.map(l => ({ sku: l.sku, qty: l.qty, cost: round4(l.cost), received: 0, ...unitOf(l) })), receipts: [], note: p.note ?? '', ...orderFx(p.fx, d.suppliers.find(s => s.id === p.supplierId)),
  }
  d.pos.push(po)
  return po
}
export function receivePO(d: Data, id: string, lines: DocLine[], date = today()) {
  dRef = d
  const po = d.pos.find(x => x.id === id) ?? fail('Purchase order not found.')
  if (po.status === 'Received') fail(`${po.no} is already fully received. Duplicate posting was blocked.`)
  if (po.status === 'Awaiting approval') fail(`${po.no} is waiting for approval. Goods cannot be received against it yet.`)
  wfGuard(d, 'po', po.id)
  const rec = lines.filter(l => l.qty > 0)
  if (!rec.length) fail('Enter a received quantity above zero for at least one line.')
  for (const r of rec) {
    const l = po.lines.find(x => x.sku === r.sku) ?? fail(`${r.sku} is not on ${po.no}.`)
    if (!Number.isInteger(r.qty)) fail('Received quantity must be a whole number.')
    if (r.qty > l.qty - l.received) fail(`Cannot receive ${r.qty} × ${r.sku}: only ${l.qty - l.received} remaining on ${po.no}.`)
  }
  const sup = d.suppliers.find(s => s.id === po.supplierId)?.name
  const no = nextNo(d, 'GRN')
  for (const r of rec) {
    const l = po.lines.find(x => x.sku === r.sku)!
    l.received += r.qty
    post(d, { date, sku: r.sku, wh: po.wh, qty: r.qty, kind: 'RECEIPT', docType: 'PO', docId: po.id, docNo: po.no, refNo: no, unitCost: l.cost, party: sup })
  }
  po.receipts.push({ id: uid('grn'), no, date, lines: rec.map(r => ({ sku: r.sku, qty: r.qty })), wh: po.wh })
  po.status = po.lines.every(l => l.received >= l.qty) ? 'Received' : 'Partially Received'
}

/* ---------------- sales ---------------- */
/** Orders that still hold stock for the customer. */
export const soReserves = (so: SalesOrder) => so.status === 'Confirmed' || so.status === 'Partly delivered'
export const deliveriesOf = (so: SalesOrder): SODelivery[] => so.deliveries ?? (so.delivery ? [{ event: so.delivery, invoiceId: so.invoiceId ?? '' }] : [])
/** What has gone out of an order for one item. The server build keeps its delivery notes in serverDeliveries (round 6:
 *  without them a partly delivered order kept its whole quantity reserved); the demo counts its own delivery events. */
/** QA 21 Dec: the date goods last went out of an order. The server build keeps its delivery notes in serverDeliveries, so the
 *  Sales Orders list read an empty Delivered column for every order there. */
export const lastDeliveryDate = (so: SalesOrder): string =>
  (so.serverDeliveries ?? deliveriesOf(so)).map(x => x.event.date).filter(Boolean).sort().pop() ?? ''
export const deliveredQty = (so: SalesOrder, sku: string) => (so.serverDeliveries ?? deliveriesOf(so)).reduce((s, x) => s + x.event.lines.filter(l => l.sku === sku).reduce((a, l) => a + l.qty, 0), 0)
/** Every delivered line of an order, one row per delivery. */
export const deliveredLines = (so: SalesOrder) => deliveriesOf(so).flatMap(x => x.event.lines.map(l => ({ date: x.event.date, no: x.event.no, invoiceId: x.invoiceId, sku: l.sku, qty: l.qty, price: so.lines.find(y => y.sku === l.sku)?.price ?? 0 })))
/**
 * Share of an order's goods that has gone out, 0 to 1 (graphics, 11 Dec), or null when there is nothing to send.
 * The server build counts its own delivered quantities per stock line (services never go out); the demo counts its
 * delivery events. An order marked Delivered with nothing counted (old data) reads as all gone out.
 */
export function soShippedShare(so: SalesOrder): number | null {
  let want = 0, got = 0
  if (so.serverFlow?.lines.length) {
    for (const l of so.serverFlow.lines) {
      if (l.kind !== 'stock') continue
      const q = Number(so.lines.find(x => (x.lineNo != null && x.lineNo === l.lineNo) || (x.lineNo == null && x.sku === l.sku))?.qty ?? (l.delivered + l.toDeliver))
      want += q; got += Math.min(q, Number(l.delivered) || 0)
    }
  } else {
    const dels = so.serverDeliveries ?? deliveriesOf(so)
    const sent = (sku: string) => dels.reduce((s, x) => s + x.event.lines.filter(l => l.sku === sku).reduce((a, l) => a + Number(l.qty), 0), 0)
    const seen = new Map<string, number>()
    for (const l of so.lines) {
      const q = Number(l.qty); want += q
      const left = Math.max(0, sent(l.sku) - (seen.get(l.sku) ?? 0))
      const take = Math.min(q, left); got += take; seen.set(l.sku, (seen.get(l.sku) ?? 0) + take)
    }
  }
  if (!(want > 0)) return so.status === 'Delivered' ? 1 : null
  if (got === 0 && so.status === 'Delivered') return 1
  return Math.max(0, Math.min(1, got / want))
}
export const soOutstanding = (so: SalesOrder) => so.lines.map(l => ({ sku: l.sku, qty: l.qty - deliveredQty(so, l.sku), price: l.price, ...(l.desc ? { desc: l.desc } : {}) })).filter(l => l.qty > 0)
/** Quantity of an order line already on a tax invoice, whether the goods have gone out yet or not. */
export const invoicedQty = (d: Data, so: SalesOrder, sku: string) => d.invoices.filter(i => billsOrder(i, so.id)).reduce((s, i) => s + invoiceLines(d, i).filter(l => l.sku === sku && (!('soId' in l) || !l.soId || l.soId === so.id)).reduce((a, l) => a + l.qty, 0), 0)
/** D14: the invoice bills this order: its own, or one of several orders of the customer on it. */
export const billsOrder = (i: Invoice, soId: string) => i.soId === soId || !!i.soIds?.includes(soId)
/** What is left on an order to put on an invoice. */
export const soToInvoice = (d: Data, so: SalesOrder) => so.lines.map(l => ({ sku: l.sku, qty: l.qty - invoicedQty(d, so, l.sku), price: l.price, ...(l.desc ? { desc: l.desc } : {}) })).filter(l => l.qty > 0)
/** Invoiced first, goods not gone out yet: the delivery note is still to come. */
export const awaitingDelivery = (inv: Invoice) => !!inv.deliverLater && !inv.deliveryNo
/** Workflow Studio 2A: its goods wait for the payment (the company is paid before it delivers). */
export const heldForPayment = (inv: Invoice) => awaitingDelivery(inv) && !!inv.payFirst && invoiceBalance(inv) > 0.004
/** Lines on a tax invoice. Invoices from before partial delivery take them from the sales order. */
export function invoiceLines(d: Data, inv: Invoice) {
  return inv.lines ?? d.salesOrders.find(s => s.id === inv.soId)?.lines ?? []
}
/**
 * BR-103: the customer's own price for an item on a date, per the item's own (stock) unit: the price set for this unit,
 * else the one for the item's own unit, else any unit they have one for (divided by its size). A price in a foreign
 * currency is taken at that day's rate. Undefined when the customer has none on that date.
 */
export function customerPriceOn(d: Data, customerId: string | undefined, sku: string, date = today(), uom?: string) {
  if (!customerId || !d.customerPrices?.length) return undefined
  const at = d.customerPrices.filter(p => p.sku === sku && p.validFrom <= date && (!p.validTo || p.validTo >= date))
  let live = at.filter(p => p.customerId === customerId), group: ReturnType<typeof customerGroupOf>
  // 22 Dec: else their group's fixed price, unless the customer's own price list has the item: what is their own comes first
  if (!live.length && at.length) {
    const c = d.customers.find(x => x.id === customerId)
    if (d.priceLists?.find(p => p.id === c?.priceListId)?.prices[sku] == null && (group = customerGroupOf(d, customerId))) live = at.filter(p => p.customerGroupId === group!.id)
  }
  if (!live.length) return undefined
  const it = d.items.find(i => i.sku === sku)
  const rec = (uom ? live.find(p => p.uom === uom) : undefined) ?? live.find(p => p.uom === it?.uom) ?? live[0]!
  const factor = rec.uom === it?.uom ? 1 : it?.uoms?.find(u => u.uom === rec.uom)?.factor ?? 1
  const rate = rec.currency === currencyCode() ? 1 : rateOn(d, rec.currency, date)
  if (!(rate > 0)) return undefined
  return { rec, perBase: round4(rec.price * rate / factor), ...(group ? { group } : {}) }
}
/** 22 Dec: the customer group a customer is priced with, if any. */
export function customerGroupOf(d: Data, customerId: string | undefined) {
  const id = customerId ? d.customers.find(c => c.id === customerId)?.customerGroupId : undefined
  return id ? d.customerGroups?.find(g => g.id === id) : undefined
}
/** The discount % a new sales line starts at: the customer's own default discount, else their group's. */
export function customerDiscount(d: Data, customerId: string | undefined): number | undefined {
  return d.customers.find(c => c.id === customerId)?.defaultDiscount || customerGroupOf(d, customerId)?.discount || undefined
}
/** The price list a customer buys on: their own, else their group's. group: it comes from the group. */
export function customerPriceList(d: Data, customerId: string | undefined) {
  const find = (id?: string) => id ? d.priceLists?.find(p => p.id === id) : undefined
  const own = find(d.customers.find(c => c.id === customerId)?.priceListId)
  if (own) return { list: own }
  const group = customerGroupOf(d, customerId), list = find(group?.priceListId)
  return list ? { list, group } : undefined
}
/** Customer's price for an item: their own fixed price on the date (BR-103), else their price list, else their customer group's fixed price, else its price list, else the item's standard selling price. */
export function priceFor(d: Data, customerId: string | undefined, sku: string, date?: string, uom?: string) {
  const own = customerPriceOn(d, customerId, sku, date, uom)
  if (own) return own.perBase
  return customerPriceList(d, customerId)?.list.prices[sku] ?? d.items.find(i => i.sku === sku)?.price ?? 0
}
/** What the customer owes plus what they have ordered and not yet been invoiced for, VAT included. */
export function customerExposure(d: Data, customerId: string, excludeSo?: string) {
  const owed = d.invoices.filter(i => i.customerId === customerId).reduce((s, i) => s + invoiceBalance(i), 0)
  const open = d.salesOrders.filter(s => s.customerId === customerId && s.id !== excludeSo && (soReserves(s) || s.status === 'On credit hold'))
    .reduce((s, so) => s + soToInvoice(d, so).reduce((a, l) => a + l.qty * l.price, 0) * (1 + VAT_RATE), 0)
  // a post-dated cheque is still at risk until it clears
  const cheques = (d.pdcs ?? []).filter(c => c.direction === 'in' && c.partyId === customerId && (c.status === 'In hand' || c.status === 'Deposited')).reduce((s, c) => s + c.amount, 0)
  return round2(owed + open + cheques)
}
export function createSO(d: Data, p: { customerId: string; wh: string; lines: ({ sku: string; qty: number; price: number } & LineUnit & LineDisc)[]; date?: string; by?: string; salesmanId?: string | null; discount?: number; fx?: { currency: string; rate?: number }; risk?: { canOverride: boolean; reason?: string }; customerRef?: string }): SalesOrder {
  dRef = d
  const cust = d.customers.find(c => c.id === p.customerId) ?? fail('Choose a customer.')
  refuseFrozen(d, cust)
  // the customer's rating from their own history: grade D under the block policy needs Finance and a reason
  const risk = p.risk ? riskCheck(d, cust.id, p.risk) : undefined
  if (risk && !risk.ok) fail(risk.message)
  whName(d, p.wh)
  const ctl = controlsOf(d)
  let lines = cleanLines(p.lines)
  for (const l of lines) if (!((l.list ?? l.price) > 0)) fail(`Enter a selling price for ${l.sku}.`)
  // line discount % and a discount on the whole order become the net unit price on each line
  if (p.discount || lines.some(l => l.disc)) lines = applyDiscounts(lines, p.discount ?? 0, p.by ? ctl.maxLineDiscount : 100)
  checkBottomPrice(d, lines)
  if (p.salesmanId && !(d.salesmen ?? []).some(s => s.id === p.salesmanId)) fail('Choose a salesman from the list.')
  // round 8: null is "Not tagged" on the form: the order, and so its invoice, has no salesman (left out: the customer's)
  const salesmanId = p.salesmanId === null ? undefined : p.salesmanId ?? salesmanForCustomer(d, cust.id)
  const so: SalesOrder = { id: uid('so'), no: nextNo(d, 'SO'), date: p.date ?? today(), customerId: p.customerId, wh: p.wh, status: 'Confirmed', lines: lines.map(l => ({ ...l, price: round4(l.price) })), createdBy: p.by,
    ...(p.discount ? { discount: Math.round(p.discount * 100) / 100 } : {}), ...(salesmanId ? { salesmanId } : {}), ...orderFx(p.fx, cust),
    // client feedback 16 Dec (5b): the customer's LPO number, optional
    ...(p.customerRef?.trim() ? { customerRef: p.customerRef.trim().slice(0, 60) } : {}) }
  d.salesOrders.push(so)
  if (risk && 'override' in risk && risk.override) d.audit.push({ id: uid('aud'), at: new Date().toISOString(), userId: p.by ?? '', roleId: d.users.find(u => u.id === p.by)?.roleId ?? '', docId: so.id, docNo: so.no, action: 'Risk override', detail: `Customer rated D (score ${risk.rating!.score}): ${p.risk!.reason!.trim()}` })
  // an account on stop after a final notice: every new order waits for Finance (Starter has no approvals, so it is refused)
  if (cust.onStop && !approvalsOn(d.company)) fail(`${cust.name} is on stop after a final notice. Lift the stop in Finance › Payment Reminders once they pay.`)
  if (cust.onStop) {
    const by = p.by ?? d.users.find(u => u.roleId === 'sales')?.id ?? d.users[0]?.id ?? ''
    const value = round2(so.lines.reduce((s, l) => s + l.qty * l.price, 0) * (1 + VAT_RATE))
    const reason = `Account on stop after a final notice: owes AED ${fmtN(d.invoices.filter(i => i.customerId === cust.id).reduce((s, i) => s + invoiceBalance(i), 0))}`
    const a = { id: uid('apr'), no: nextNo(d, 'APR'), kind: 'credit' as const, docId: so.id, docNo: so.no, amount: value, reasons: [reason], requestedBy: by, requestedOn: so.date, status: 'Pending' as const }
    d.approvals.push(a)
    so.status = 'On credit hold'; so.approvalId = a.id
    d.audit.push({ id: uid('aud'), at: new Date().toISOString(), userId: by, roleId: d.users.find(u => u.id === by)?.roleId ?? '', docId: so.id, docNo: so.no, action: 'Put on credit hold', detail: reason })
    return so
  }
  // credit limit and credit days: an order over the limit, or for a customer with invoices past their credit days,
  // waits for Finance (hold), is refused (block) or goes through with a warning, as set in Sales & Stock Controls
  const value = round2(so.lines.reduce((s, l) => s + l.qty * l.price, 0) * (1 + VAT_RATE))
  const holds: string[] = [], blocks: string[] = []
  const limit = cust.creditLimit ?? 0
  if (limit > 0 && ctl.creditLimit !== 'warn' && ctl.creditLimit !== 'off' && (approvalsOn(d.company) || ctl.creditLimit === 'block')) {
    const exposure = customerExposure(d, cust.id, so.id)
    if (exposure + value > limit + 0.005) (ctl.creditLimit === 'block' ? blocks : holds).push(`Over credit limit: owes and has on order AED ${fmtN(exposure)}, this order AED ${fmtN(value)}, limit AED ${fmtN(limit)}`)
  }
  if (ctl.creditDays === 'hold' || ctl.creditDays === 'block') {
    const late = overdueInvoices(d, cust.id, so.date, ctl.graceDays)
    if (late.length && (approvalsOn(d.company) || ctl.creditDays === 'block')) (ctl.creditDays === 'block' ? blocks : holds).push(`Past credit days: ${late.length} invoice${late.length > 1 ? 's' : ''} unpaid beyond ${cust.creditDays} days${ctl.graceDays ? ` plus ${ctl.graceDays} days grace` : ''} (oldest ${late[0].inv.no}, ${late[0].late} days past due, AED ${fmtN(late.reduce((s, x) => s + x.balance, 0))})`)
  }
  if (blocks.length) { d.salesOrders.pop(); d.counters.SO -= 1; fail(`${cust.name}: ${blocks.join('; ')}. Collect payment first, or ask Finance to change the control in Settings › Sales & Stock Controls.`) }
  if (holds.length) {
    const by = p.by ?? d.users.find(u => u.roleId === 'sales')?.id ?? d.users[0]?.id ?? ''
    const a = { id: uid('apr'), no: nextNo(d, 'APR'), kind: 'credit' as const, docId: so.id, docNo: so.no, amount: value, reasons: holds, requestedBy: by, requestedOn: so.date, status: 'Pending' as const }
    d.approvals.push(a)
    so.status = 'On credit hold'; so.approvalId = a.id
    d.audit.push({ id: uid('aud'), at: new Date().toISOString(), userId: by, roleId: d.users.find(u => u.id === by)?.roleId ?? '', docId: so.id, docNo: so.no, action: 'Put on credit hold', detail: holds.join('; ') })
  }
  return so
}
const fmtN = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 0 })
/** Deliver all or part of a sales order. Each delivery gets its own delivery note and tax invoice. */
export function deliverSO(d: Data, id: string, date = today(), lines?: DocLine[]): Invoice {
  dRef = d
  const so = d.salesOrders.find(x => x.id === id) ?? fail('Sales order not found.')
  if (so.status === 'Delivered') fail(`${so.no} has already been delivered. Duplicate posting was blocked.`)
  if (so.status === 'On credit hold') fail(`${so.no} is on credit hold. The Owner or Finance Manager must release it before delivery.`)
  if (so.status === 'Cancelled') fail(`${so.no} was cancelled.`)
  wfGuard(d, 'so', so.id)
  // lines already invoiced (invoice first) go out on that invoice's delivery note, not here
  const toInv = soToInvoice(d, so)
  const out = soOutstanding(so).map(o => ({ ...o, qty: Math.min(o.qty, toInv.find(x => x.sku === o.sku)?.qty ?? 0) })).filter(o => o.qty > 0)
  const pending = d.invoices.filter(i => billsOrder(i, so.id) && awaitingDelivery(i))
  if (!out.length && pending.length) fail(`Everything left on ${so.no} is already invoiced. Send the delivery note from invoice ${pending.map(i => i.no).join(', ')}.`)
  const want = (lines ?? out).filter(l => l.qty > 0)
  if (!want.length) fail('Enter a quantity to deliver on at least one line.')
  for (const l of want) {
    const o = out.find(x => x.sku === l.sku)
    if (!Number.isInteger(l.qty)) fail(`Quantity for ${l.sku} must be a whole number.`)
    if (!o || l.qty > o.qty) fail(`Only ${o?.qty ?? 0} of ${l.sku} is left to deliver on ${so.no}.`)
    const avail = balance(d, l.sku, so.wh) - reservedQty(d, l.sku, so.wh, so.id)
    if (l.qty > avail && controlsOf(d).negativeStock !== 'allow') fail(`Not enough ${l.sku} in ${whName(d, so.wh)}: ${Math.max(0, avail)} available, ${l.qty} to deliver.`)
  }
  const cust = d.customers.find(c => c.id === so.customerId)!
  assertVatOpen(d, date, 'The delivery')
  const no = nextNo(d, 'DN')
  for (const l of want) post(d, { date, sku: l.sku, wh: so.wh, qty: -l.qty, kind: 'ISSUE', docType: 'SO', docId: so.id, docNo: so.no, refNo: no, party: cust.name })
  const event = { id: uid('dn'), no, date, lines: want.map(l => ({ sku: l.sku, qty: l.qty })), wh: so.wh }
  const invLines = want.map(l => { const o = so.lines.find(x => x.sku === l.sku)!; return { sku: l.sku, qty: l.qty, price: o.price, ...(o.list != null && o.list !== o.price ? { list: o.list } : {}), ...(o.disc ? { disc: o.disc } : {}) } })
  const net = round2(invLines.reduce((s, l) => s + l.qty * l.price, 0))
  const rate = vatRateFor(cust)
  const vat = round2(net * rate)
  const branchId = d.warehouses.find(w => w.id === so.wh)!.branchId
  const inv: Invoice = { id: uid('inv'), no: nextNo(d, 'INV'), date, dueDate: addDays(date, cust.creditDays), customerId: cust.id, branchId, soId: so.id, net, vat, total: round2(net + vat), paid: 0, lines: invLines, deliveryNo: no, ...(so.salesmanId ? { salesmanId: so.salesmanId } : {}), ...(rate === 0 ? { zeroRated: true } : {}), ...inheritFx(so, fxTag(d, cust, date)) }
  termsOnCreate(d, inv, cust)
  d.invoices.push(inv)
  so.deliveries = [...deliveriesOf(so), { event, invoiceId: inv.id }]
  if (!so.delivery) { so.delivery = event; so.invoiceId = inv.id }
  so.status = soOutstanding(so).length ? 'Partly delivered' : 'Delivered'
  if (cust.stage && cust.stage !== 'Customer') cust.stage = 'Customer'
  return inv
}
/** Order → invoice → delivery note: raise the tax invoice from the sales order before the goods leave.
 *  Stock stays reserved for the order; the delivery note is sent from the invoice with deliverInvoice. */
export function invoiceSO(d: Data, id: string, date = today(), lines?: DocLine[]): Invoice {
  dRef = d
  const so = d.salesOrders.find(x => x.id === id) ?? fail('Sales order not found.')
  if (so.status === 'On credit hold') fail(`${so.no} is on credit hold. The Owner or Finance Manager must release it before it is invoiced.`)
  if (so.status === 'Cancelled') fail(`${so.no} was cancelled.`)
  wfGuard(d, 'so', so.id)
  const left = soToInvoice(d, so)
  if (!left.length) fail(`${so.no} is fully invoiced. Duplicate invoice blocked.`)
  const want = (lines ?? left).filter(l => l.qty > 0)
  if (!want.length) fail('Enter a quantity to invoice on at least one line.')
  for (const l of want) {
    const o = left.find(x => x.sku === l.sku)
    if (!Number.isInteger(l.qty)) fail(`Quantity for ${l.sku} must be a whole number.`)
    if (!o || l.qty > o.qty) fail(`Only ${o?.qty ?? 0} of ${l.sku} is left to invoice on ${so.no}.`)
  }
  const cust = d.customers.find(c => c.id === so.customerId)!
  assertVatOpen(d, date, 'The invoice')
  const invLines = want.map(l => { const o = so.lines.find(x => x.sku === l.sku)!; return { sku: l.sku, qty: l.qty, price: o.price, ...(o.list != null && o.list !== o.price ? { list: o.list } : {}), ...(o.disc ? { disc: o.disc } : {}) } })
  const net = round2(invLines.reduce((s, l) => s + l.qty * l.price, 0))
  const rate = vatRateFor(cust)
  const vat = round2(net * rate)
  const branchId = d.warehouses.find(w => w.id === so.wh)!.branchId
  const inv: Invoice = { id: uid('inv'), no: nextNo(d, 'INV'), date, dueDate: addDays(date, cust.creditDays), customerId: cust.id, branchId, soId: so.id, net, vat, total: round2(net + vat), paid: 0, lines: invLines, deliverLater: true, ...(so.salesmanId ? { salesmanId: so.salesmanId } : {}), ...(rate === 0 ? { zeroRated: true } : {}), ...inheritFx(so, fxTag(d, cust, date)) }
  termsOnCreate(d, inv, cust)
  d.invoices.push(inv)
  if (cust.stage && cust.stage !== 'Customer') cust.stage = 'Customer'
  return inv
}
/** Send the goods on an invoice raised first: issue the stock and write the delivery note against the invoice and its order. */
export function deliverInvoice(d: Data, invoiceId: string, date = today()): SODelivery {
  dRef = d
  const inv = d.invoices.find(i => i.id === invoiceId) ?? fail('Invoice not found.')
  if (!inv.deliverLater) fail(`${inv.no} already has its delivery note.`)
  if (inv.deliveryNo) fail(`${inv.no} was delivered on ${inv.deliveryNo}. Duplicate delivery blocked.`)
  const so = d.salesOrders.find(s => s.id === inv.soId) ?? fail('The sales order for this invoice was not found.')
  if (so.status === 'Cancelled') fail(`${so.no} was cancelled.`)
  const want = invoiceLines(d, inv).filter(l => l.qty > 0)
  for (const l of want) {
    const avail = balance(d, l.sku, so.wh)
    if (l.qty > avail && controlsOf(d).negativeStock !== 'allow') fail(`Not enough ${l.sku} in ${whName(d, so.wh)}: ${Math.max(0, avail)} on hand, ${l.qty} to deliver.`)
  }
  const cust = d.customers.find(c => c.id === so.customerId)!
  assertVatOpen(d, date, 'The delivery')
  const no = nextNo(d, 'DN')
  for (const l of want) post(d, { date, sku: l.sku, wh: so.wh, qty: -l.qty, kind: 'ISSUE', docType: 'SO', docId: so.id, docNo: so.no, refNo: no, party: cust.name })
  const event = { id: uid('dn'), no, date, lines: want.map(l => ({ sku: l.sku, qty: l.qty })), wh: so.wh }
  const dl = { event, invoiceId: inv.id }
  so.deliveries = [...deliveriesOf(so), dl]
  if (!so.delivery) { so.delivery = event; so.invoiceId = inv.id }
  so.status = soOutstanding(so).length ? 'Partly delivered' : 'Delivered'
  inv.deliveryNo = no
  return dl
}
/* ---------------- masters ---------------- */
export function addItem(d: Data, it: Item) {
  if (!it.sku.trim() || !it.name.trim()) fail('SKU and item name are required.')
  if (d.items.some(i => i.sku.toLowerCase() === it.sku.trim().toLowerCase())) fail(`SKU ${it.sku} already exists.`)
  if (it.barcode && d.items.some(i => barcodesOf(i).some(b => b.barcode === it.barcode.trim()))) fail(`Barcode ${it.barcode} is already used.`)
  d.items.push({ ...it, sku: it.sku.trim().toUpperCase(), barcode: it.barcode.trim() })
}
export function updateItem(d: Data, sku: string, patch: Partial<Item>) {
  const it = d.items.find(i => i.sku === sku) ?? fail('Item not found.')
  if (patch.barcode && d.items.some(i => i.sku !== sku && barcodesOf(i).some(b => b.barcode === patch.barcode))) fail(`Barcode ${patch.barcode} is already used.`)
  Object.assign(it, patch, { sku })
}
export function addParty(d: Data, kind: 'customers' | 'suppliers', p: Omit<Party, 'id' | 'code'>): Party {
  if (!p.name.trim()) fail('Name is required.')
  const prefix = kind === 'customers' ? 'C' : 'S'
  const party: Party = { ...p, id: uid(prefix.toLowerCase()), code: nextNo(d, prefix, 3) }
  d[kind].push(party)
  return party
}
export function updateParty(d: Data, kind: 'customers' | 'suppliers', id: string, patch: Partial<Party>) {
  const p = d[kind].find(x => x.id === id) ?? fail('Record not found.')
  Object.assign(p, patch, { id: p.id, code: p.code })
}
export function addBranch(d: Data, b: Omit<Branch, 'id'>): Branch {
  if (!b.name.trim() || !b.code.trim()) fail('Branch code and name are required.')
  if (d.branches.some(x => x.code.toLowerCase() === b.code.trim().toLowerCase())) fail(`Branch code ${b.code} already exists.`)
  const br = { ...b, id: `BR-${b.code.trim().toUpperCase()}`, code: b.code.trim().toUpperCase() }
  d.branches.push(br)
  return br
}
export function addWarehouse(d: Data, w: Omit<Warehouse, 'id'>): Warehouse {
  if (!w.name.trim() || !w.code.trim()) fail('Warehouse code and name are required.')
  if (!d.branches.find(b => b.id === w.branchId)) fail('Choose a branch.')
  const id = `WH-${w.code.trim().toUpperCase()}`
  if (d.warehouses.some(x => x.id === id)) fail(`Warehouse code ${w.code} already exists.`)
  const wh = { ...w, id, code: w.code.trim().toUpperCase() }
  d.warehouses.push(wh)
  return wh
}
export function updateCompany(d: Data, patch: Partial<Data['company']>) {
  const next = { ...d.company, ...patch }
  if (!next.name.trim() || !next.legalName.trim()) fail('Company name and legal name are required.')
  if (next.trn && !/^\d{15}$/.test(next.trn.trim())) fail('A UAE TRN has 15 digits.')
  d.company = { ...next, currency: d.company.currency, vatRate: d.company.vatRate }
}
export function addAccount(d: Data, a: Account) {
  if (!a.code.trim() || !a.name.trim()) fail('Ledger code and account name are required.')
  if (d.accounts.some(x => x.code === a.code.trim())) fail(`Ledger code ${a.code} already exists.`)
  d.accounts.push({ ...a, code: a.code.trim() })
  d.accounts.sort((x, y) => x.code.localeCompare(y.code))
}

/* =================== calculations (shared by every report) =================== */
export interface Index {
  data: Data
  items: Map<string, Item>; whs: Map<string, Warehouse>; branches: Map<string, Branch>
  customers: Map<string, Party>; suppliers: Map<string, Party>
  sorted: Movement[]
  movCost: Map<string, number>
  avgTimeline: Map<string, { date: string; avg: number }[]>
  balance: Map<string, number>
  reserved: Map<string, number>
}
export function buildIndex(data: Data): Index {
  markShown(data)
  const sorted = [...data.movements].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq))
  const items = new Map([...(data.inactiveItems ?? []), ...data.items].map(i => [i.sku, i]))
  const fifo = data.company.valuation === 'fifo'
  const state = new Map<string, { qty: number; avg: number; layers: { qty: number; cost: number }[] }>()
  const movCost = new Map<string, number>()
  const sentAt = new Map<string, number>()
  const avgTimeline = new Map<string, { date: string; avg: number }[]>()
  const bal = new Map<string, number>()
  // landed cost: freight, duty and clearing spread over the receipt raise its unit cost
  const landed = new Map<string, number>()
  for (const lc of data.landedCosts ?? []) for (const a of lc.alloc) landed.set(a.movementId, (landed.get(a.movementId) ?? 0) + a.perUnit)
  const take = (st: { layers: { qty: number; cost: number }[] }, qty: number, fallback: number) => {
    // consume the oldest layers first; returns the average cost of what left
    let left = qty, value = 0
    while (left > 0 && st.layers.length) { const l = st.layers[0], q = Math.min(left, l.qty); value += q * l.cost; l.qty -= q; left -= q; if (l.qty <= 0) st.layers.shift() }
    value += left * fallback
    return qty > 0 ? value / qty : fallback
  }
  // value changes with no goods moving (a bill at a different price from its receipt, landed charges): the server
  // spreads each over the stock held at that moment, so apply it just before the first move posted after it
  const adjs = [...(data.costAdjustments ?? [])].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.afterMoveId - b.afterMoveId))
  let ai = 0
  const applyAdj = (a: CostAdjustment) => {
    const st = state.get(a.sku)
    if (!st || st.qty <= 0 || (!a.amount && !a.qty)) return
    if (a.qty) {
      // goods written off on a transfer: they leave at the value they had on the way; any gap to today's cost stays with the rest
      const left = st.qty + a.qty
      if (fifo) {
        const gap = take(st, -a.qty, st.avg) * -a.qty + a.amount, q = st.layers.reduce((s, l) => s + l.qty, 0)
        if (q > 0) { for (const l of st.layers) l.cost += gap / q; st.avg = st.layers.reduce((s, l) => s + l.qty * l.cost, 0) / q }
      } else if (left > 0) st.avg = (st.qty * st.avg + a.amount) / left
      st.qty = left
    } else if (fifo) {
      const q = st.layers.reduce((s, l) => s + l.qty, 0)
      if (q > 0) { for (const l of st.layers) l.cost += a.amount / q; st.avg = st.layers.reduce((s, l) => s + l.qty * l.cost, 0) / q }
      else st.avg += a.amount / st.qty
    } else st.avg += a.amount / st.qty
    const tl = avgTimeline.get(a.sku) ?? []
    tl.push({ date: a.date, avg: st.avg }); avgTimeline.set(a.sku, tl)
  }
  for (const m of sorted) {
    while (ai < adjs.length && (m.date > adjs[ai]!.date || (m.date === adjs[ai]!.date && (m.srvId ?? 0) > adjs[ai]!.afterMoveId))) applyAdj(adjs[ai++]!)
    const st = state.get(m.sku) ?? { qty: 0, avg: items.get(m.sku)?.cost ?? 0, layers: [] }
    if (m.kind === 'OPENING' || m.kind === 'RECEIPT' || m.kind === 'RETURN_IN' || m.kind === 'ADJUST_IN') {
      const c = (m.unitCost ?? st.avg) + (landed.get(m.id) ?? 0)
      // goods delivered before they were received (DN-04): this receipt covers them first
      const kept = m.qty + Math.min(st.qty, 0)
      st.avg = st.qty <= 0 ? c : (st.qty * st.avg + m.qty * c) / (st.qty + m.qty)
      st.qty += m.qty
      if (kept > 0) st.layers.push({ qty: kept, cost: c })
      movCost.set(m.id, c)
    } else if (m.kind === 'RETURN_OUT') {
      // goods sent back to the supplier leave at their purchase cost
      const c = m.unitCost ?? st.avg
      const left = st.qty + m.qty
      if (fifo) take(st, -m.qty, c)
      st.avg = left > 0 ? (st.qty * st.avg + m.qty * c) / left : st.avg
      st.qty = left
      movCost.set(m.id, c)
    } else if (m.kind === 'ISSUE' || m.kind === 'ADJUST_OUT') {
      const c = fifo ? take(st, -m.qty, st.avg) : st.avg
      movCost.set(m.id, c)
      st.qty += m.qty
      if (fifo) { const q = st.layers.reduce((s, l) => s + l.qty, 0); if (q > 0) st.avg = st.layers.reduce((s, l) => s + l.qty * l.cost, 0) / q }
    } else if (m.kind === 'TRANSFER_IN' && sentAt.has(`${m.docType}|${m.docId}|${m.sku}`)) {
      // 16 Dec: goods arrive at the cost they left with (Goods in transit holds that value), not at the average of the
      // day they arrive; otherwise a purchase made while they were on the road leaves a gap in transit and Inventory (1300)
      // drifts away from the stock value
      movCost.set(m.id, sentAt.get(`${m.docType}|${m.docId}|${m.sku}`)!)
    } else {
      movCost.set(m.id, st.avg)
      if (m.kind === 'TRANSFER_OUT') sentAt.set(`${m.docType}|${m.docId}|${m.sku}`, st.avg)
    }
    state.set(m.sku, st)
    const tl = avgTimeline.get(m.sku) ?? []
    tl.push({ date: m.date, avg: st.avg }); avgTimeline.set(m.sku, tl)
    bal.set(key(m.sku, m.wh), (bal.get(key(m.sku, m.wh)) ?? 0) + m.qty)
  }
  while (ai < adjs.length) applyAdj(adjs[ai++]!)
  const reserved = new Map<string, number>()
  for (const so of data.salesOrders) if (soReserves(so)) for (const l of so.lines) reserved.set(key(l.sku, so.wh), (reserved.get(key(l.sku, so.wh)) ?? 0) + Math.max(0, l.qty - deliveredQty(so, l.sku)))
  return {
    data, items, whs: new Map(data.warehouses.map(w => [w.id, w])), branches: new Map(data.branches.map(b => [b.id, b])),
    customers: new Map([...(data.inactiveCustomers ?? []), ...data.customers].map(c => [c.id, c])), suppliers: new Map([...(data.inactiveSuppliers ?? []), ...data.suppliers].map(s => [s.id, s])),
    sorted, movCost, avgTimeline, balance: bal, reserved,
  }
}
export function avgCostAsOf(idx: Index, sku: string, asOf: string): number {
  const tl = idx.avgTimeline.get(sku)
  let v = idx.items.get(sku)?.cost ?? 0
  if (!tl) return v
  // the timeline is in date order (built from the sorted moves): find the first entry after asOf by halving instead of
  // walking it from the start for every line of every invoice (speed review 9 Dec); the entry before it is the answer
  let lo = 0, hi = tl.length
  while (lo < hi) { const mid = (lo + hi) >> 1; if (tl[mid]!.date > asOf) hi = mid; else lo = mid + 1 }
  if (lo > 0) v = tl[lo - 1]!.avg
  return v
}
/** Value of one item in one warehouse, rounded to the fils once: the rule of Stock on Hand & Valuation (and of the server's
 *  stock list). Every stock total adds these lines, so a total, its breakdowns and the report agree (PFQA-002). */
export const stockLineValue = (idx: Index, sku: string, qty: number, asOf: string): number => round2(qty * avgCostAsOf(idx, sku, asOf))
/** Stock per item and store on a day. Home asks for the same day from several cards at once, so the last few days asked of
 *  one set of books are kept with it; new books bring a new index and start again. Read only: nobody may change the map. */
const STOCK_DAYS_KEPT = 4
const stockDays = new WeakMap<Index, Map<string, ReadonlyMap<string, number>>>()
export function stockAsOf(idx: Index, asOf: string): ReadonlyMap<string, number> {
  let days = stockDays.get(idx)
  if (!days) stockDays.set(idx, days = new Map())
  const kept = days.get(asOf)
  if (kept) return kept
  const out = new Map<string, number>()
  for (const m of idx.sorted) { if (m.date > asOf) break; const k = key(m.sku, m.wh); out.set(k, (out.get(k) ?? 0) + m.qty) }
  if (days.size >= STOCK_DAYS_KEPT) days.delete(days.keys().next().value!)
  days.set(asOf, out)
  return out
}
export interface TransitLine { transfer: Transfer; sku: string; dispatched: number; received: number; outstanding: number; dispatchDate: string; lastReceipt?: string
  /** value still in transit, as the Transfers list and the ledger have it (moneyfigures transitLineLeft) */
  value: number }
export function transitLines(idx: Index, asOf: string): TransitLine[] {
  const out: TransitLine[] = []
  for (const t of idx.data.transfers) {
    if (!t.dispatch || t.dispatch.date > asOf) continue
    for (const l of t.lines) {
      let received = 0; let last: string | undefined
      for (const r of t.receipts) if (r.date <= asOf) for (const rl of r.lines) if (rl.sku === l.sku) { received += rl.qty; last = r.date }
      // what went back to the sender or was written off is no longer on the move (BR-109), as on the Transfers list
      const outstanding = Math.max(0, l.qty - received - (l.returned ?? 0) - (l.writtenOff ?? 0))
      out.push({ transfer: t, sku: l.sku, dispatched: l.qty, received, outstanding, dispatchDate: t.dispatch.date, lastReceipt: last, value: transitLineLeft(t, l, outstanding, idx.data.movements, asOf, avgCostAsOf(idx, l.sku, asOf)) })
    }
  }
  return out
}
export function whInScope(idx: Index, branch: string, warehouse: string): Warehouse[] {
  return idx.data.warehouses.filter(w => (branch === 'all' || w.branchId === branch) && (warehouse === 'all' || w.id === warehouse))
}
export function invoiceBalance(inv: Invoice) { return round2(inv.total - inv.paid - (inv.credits ?? 0)) }

export interface LowStockRow { sku: string; wh: string; onHand: number; reserved: number; available: number; /** on hand less reserved as it is, below zero when orders or deliveries go beyond the stock: for quantities to buy or move */ net: number; /** went out on deliveries before it was received */ ahead: number; reorder: number; shortfall: number; others: { wh: string; qty: number }[]
  /** other locations that hold the item but have none free: all of it is reserved for orders */
  held: { wh: string; onHand: number; reserved: number }[] }
/** Low stock: per warehouse that has stocked the SKU, available (on hand − reserved) below the item's reorder level. */
export function lowStock(idx: Index, whIds: Set<string>): LowStockRow[] {
  // stream J (BR-69): an item that never moved in any store is passed over at once, not once per store. The index already
  // knows both from the moves it was built from: a balance for each item and store that moved, a cost line for each item.
  const rows: LowStockRow[] = []
  for (const it of idx.data.items) if (idx.avgTimeline.has(it.sku)) for (const w of idx.data.warehouses) {
    if (w.subcontractor || !whIds.has(w.id) || !idx.balance.has(key(it.sku, w.id))) continue
    const { onHand, reserved, available, net, ahead } = stockShown(idx, it.sku, w.id)
    if (net >= it.reorderLevel) continue
    const elsewhere = idx.data.warehouses.filter(o => o.id !== w.id && !o.subcontractor).map(o => ({ wh: o.id, onHand: idx.balance.get(key(it.sku, o.id)) ?? 0, reserved: idx.reserved.get(key(it.sku, o.id)) ?? 0 }))
    const others = elsewhere.map(o => ({ wh: o.wh, qty: o.onHand - o.reserved })).filter(o => o.qty > 0).sort((a, b) => b.qty - a.qty)
    const held = elsewhere.filter(o => o.onHand > 0 && o.onHand - o.reserved <= 0).sort((a, b) => b.onHand - a.onHand)
    rows.push({ sku: it.sku, wh: w.id, onHand, reserved, available, net, ahead, reorder: it.reorderLevel, shortfall: it.reorderLevel - net, others, held })
  }
  return rows
}
/** Suggested replenishment: bring available to 2× reorder level, rounded up to a carton of 10. */
export function suggestQty(available: number, reorder: number) {
  return Math.max(10, Math.ceil((2 * reorder - available) / 10) * 10)
}

export function postOpening(d: Data, date: string, lines: { sku: string; wh: string; qty: number; cost: number }[]) {
  const no = nextNo(d, 'OPN')
  const id = uid('opn')
  d.openings.push({ id, no, date })
  for (const l of lines) if (l.qty > 0) post(d, { date, sku: l.sku, wh: l.wh, qty: l.qty, kind: 'OPENING', docType: 'OPEN', docId: id, docNo: no, refNo: no, unitCost: l.cost })
}
export const UOMS: Uom[] = ['PCS', 'ROLL', 'LEN', 'BOX']

/* ---------------- sales pipeline ---------------- */
/** A deal's value: its item lines when it has them, otherwise the estimated amount. */
export const dealValue = (d: Deal) => (d.lines.length ? round2(d.lines.reduce((s, l) => s + l.qty * l.price, 0)) : round2(d.amount ?? 0))
export function createDeal(d: Data, p: { title: string; customerId: string; owner: string; stage?: DealStage; expectedClose: string; wh: string; lines: { sku: string; qty: number; price: number }[]; date?: string; amount?: number; source?: string; leadId?: string; contactId?: string; nextStep?: string }): Deal {
  dRef = d
  if (!p.title.trim()) fail('Give the deal a short title.')
  if (!d.customers.find(c => c.id === p.customerId)) fail('Choose a customer or lead.')
  whName(d, p.wh)
  // a deal may start with just an estimated amount; item lines can be added when it is quoted
  const lines = p.lines.some(l => l.sku && l.qty > 0) || !(p.amount && p.amount > 0) ? cleanLines(p.lines) : []
  if (!lines.length && !(p.amount && p.amount > 0)) fail('Add item lines or an estimated amount.')
  for (const l of lines) if (!(l.price > 0)) fail(`Enter a price for ${l.sku}.`)
  const date = p.date ?? today()
  const deal: Deal = { id: uid('deal'), no: nextNo(d, 'DL'), title: p.title.trim(), customerId: p.customerId, owner: p.owner || 'Unassigned', stage: p.stage ?? 'Lead',
    created: date, expectedClose: p.expectedClose || addDays(date, 30), wh: p.wh, lines: lines.map(l => ({ ...l, price: round4(l.price) })), history: [{ date, stage: p.stage ?? 'Lead' }],
    ...(!lines.length ? { amount: round2(p.amount ?? 0) } : {}), ...(p.source ? { source: p.source } : {}), ...(p.leadId ? { leadId: p.leadId } : {}), ...(p.contactId ? { contactId: p.contactId } : {}), ...(p.nextStep ? { nextStep: p.nextStep } : {}) }
  d.deals.push(deal)
  return deal
}
export function moveDeal(d: Data, id: string, stage: DealStage, date = today()) {
  const deal = d.deals.find(x => x.id === id) ?? fail('Deal not found.')
  if (deal.soId) fail(`${deal.no} is already converted to a sales order and is closed.`)
  if (deal.stage === stage) return
  deal.stage = stage
  deal.history.push({ date, stage })
  const c = d.customers.find(x => x.id === deal.customerId)
  if (c && stage !== 'Lost' && c.stage === 'Lead' && stage !== 'Lead') c.stage = 'Qualified'
}
export function convertDeal(d: Data, id: string): SalesOrder {
  dRef = d
  const deal = d.deals.find(x => x.id === id) ?? fail('Deal not found.')
  if (deal.soId) fail(`${deal.no} has already been converted. Duplicate sales order was blocked.`)
  if (deal.stage !== 'Won') fail('Move the deal to Won before creating a sales order.')
  if (!deal.lines.length) fail(`${deal.no} has no item lines yet. Prepare a quotation from it, or add the items, before creating the sales order.`)
  const so = createSO(d, { customerId: deal.customerId, wh: deal.wh, lines: deal.lines, by: deal.owner })
  deal.soId = so.id
  const c = d.customers.find(x => x.id === deal.customerId)
  if (c) c.stage = 'Customer'
  return so
}

/* ---------------- enquiry → quotation → sales order ---------------- */
export const docValue = (lines: { qty: number; price: number }[]) => round2(lines.reduce((s, l) => s + l.qty * l.price, 0))
export function createEnquiry(d: Data, p: { customerId: string; source: EnquirySource; subject: string; owner: string; wh: string; lines: { sku: string; qty: number; price: number }[]; date?: string }): Enquiry {
  dRef = d
  if (!d.customers.find(c => c.id === p.customerId)) fail('Choose a customer or lead.')
  if (!p.subject.trim()) fail('Say briefly what the customer is asking for.')
  whName(d, p.wh)
  const lines = cleanLines(p.lines)
  const e: Enquiry = { id: uid('enq'), no: nextNo(d, 'ENQ'), date: p.date ?? today(), customerId: p.customerId, source: p.source, subject: p.subject.trim(), owner: p.owner || 'Unassigned', wh: p.wh,
    lines: lines.map(l => ({ ...l, price: round4(l.price || item(d, l.sku).price) })), status: 'Open' }
  d.enquiries.push(e)
  return e
}
export function quoteEnquiry(d: Data, id: string, p: { lines?: { sku: string; qty: number; price: number }[]; validDays?: number; date?: string; draft?: boolean; by?: string; fx?: { currency: string; rate?: number } } = {}): Quotation {
  dRef = d
  const e = d.enquiries.find(x => x.id === id) ?? fail('Enquiry not found.')
  if (e.quoteId) fail(`${e.no} already has a quotation. A duplicate quotation was blocked.`)
  if (e.status === 'Lost') fail(`${e.no} is closed as lost.`)
  const lines = cleanLines(p.lines ?? e.lines)
  for (const l of lines) if (!(l.price > 0)) fail(`Enter a price for ${l.sku}.`)
  const date = p.date ?? today()
  const q: Quotation = { id: uid('qt'), no: nextNo(d, 'QT'), date, validUntil: addDays(date, p.validDays ?? 14), customerId: e.customerId, wh: e.wh, owner: e.owner, enquiryId: e.id,
    lines: lines.map(l => ({ ...l, price: round4(l.price) })), status: p.draft ? 'Draft' : 'Sent', createdBy: p.by, ...orderFx(p.fx, d.customers.find(c => c.id === e.customerId)) }
  d.quotations.push(q)
  e.quoteId = q.id; e.status = 'Quoted'
  return q
}
/** A new version of a quotation the customer has, or that expired: a draft with the same lines; the old one is closed and
 *  stays readable. The enquiry and the deal go on with the new one. */
export function reviseQuote(d: Data, id: string, by?: string, date = today()): Quotation {
  const old = d.quotations.find(x => x.id === id) ?? fail('Quotation not found.')
  if (!canReviseQuote(old, date)) fail(`${old.no} is ${old.status.toLowerCase()} and cannot be revised.`)
  const seen = old.versions ?? [versionOf(old)], q: Quotation = { ...structuredClone(old), id: uid('qt'), no: `${seen[0].no}-R${seen.length}`, date, validUntil: addDays(date, 14), status: 'Draft', createdBy: by }
  delete q.approvalId; delete q.decidedOn; delete q.soId
  old.status = 'Revised'
  d.quotations.push(q)
  const all = [...seen.map(v => ({ ...v, status: 'Revised' as const })), versionOf(q)]
  for (const v of all) { const x = d.quotations.find(y => y.id === v.id); if (x) x.versions = all }
  for (const e of d.enquiries) if (e.quoteId === old.id) e.quoteId = q.id
  for (const x of d.deals) if (x.quoteId === old.id && !x.soId) x.quoteId = q.id
  return q
}
const versionOf = (q: Quotation) => ({ id: q.id, no: q.no, date: q.date, total: round2(docValue(q.lines) * (1 + VAT_RATE)), status: q.status })
export const canReviseQuote = (q: Quotation, on = today()) => q.status === 'Sent' || quoteExpired(q, on)
export function loseEnquiry(d: Data, id: string, reason: string) {
  const e = d.enquiries.find(x => x.id === id) ?? fail('Enquiry not found.')
  if (e.quoteId) fail(`${e.no} has been quoted. Decline the quotation instead.`)
  e.status = 'Lost'; e.lostReason = reason || 'No reason given'
}
export const quoteExpired = (q: Quotation, on = today()) => (q.status === 'Sent' || q.status === 'Ready to send') && q.validUntil < on
export function declineQuote(d: Data, id: string, date = today()) {
  const q = d.quotations.find(x => x.id === id) ?? fail('Quotation not found.')
  if (q.status !== 'Sent') fail(`${q.no} is ${q.status.toLowerCase()}, not with the customer.`)
  q.status = 'Declined'; q.decidedOn = date
}
export function acceptQuote(d: Data, id: string, date = today()): SalesOrder {
  dRef = d
  const q = d.quotations.find(x => x.id === id) ?? fail('Quotation not found.')
  if (q.soId) fail(`${q.no} has already been converted. A duplicate sales order was blocked.`)
  if (q.status !== 'Sent') fail(q.status === 'Draft' || q.status === 'Awaiting approval' ? `${q.no} has not been sent to the customer yet.` : `${q.no} is ${q.status.toLowerCase()} and cannot be converted.`)
  if (q.validUntil < date) fail(`${q.no} expired on ${q.validUntil}. Issue a new quotation.`)
  const so = createSO(d, { customerId: q.customerId, wh: q.wh, lines: q.lines, date, by: q.createdBy ?? q.owner, ...(q.fx ? { fx: q.fx } : q.inAed ? { fx: { currency: currencyCode() } } : {}) })
  so.quoteId = q.id
  // the deal it was made from is won with this order
  for (const deal of d.deals) if (deal.quoteId === q.id && !deal.soId) { if (deal.stage !== 'Won') moveDeal(d, deal.id, 'Won', date); deal.soId = so.id; deal.lostReason = undefined }
  q.status = 'Accepted'; q.decidedOn = date; q.soId = so.id
  const c = d.customers.find(x => x.id === q.customerId)
  if (c) c.stage = 'Customer'
  return so
}
