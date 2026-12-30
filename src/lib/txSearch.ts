/*
 * The search over a customer's or supplier's Transactions (client, 26 Dec). One box finds a document by anything common to
 * all of them: its number, type, date, amount, balance and status as the list shows them, and what the list has no column
 * for: the references on it (LPO, supplier invoice, receipt, cheque), the documents it belongs to and the items on it. A document found by
 * something not on screen says what that was. The dates and the status narrow the same list.
 */
import { barcodesOf } from './barcodes'
import type { TxRow } from '../drawers/ProfileParts'
import type { Bill, Data, DocLine, Payment, PurchaseOrder, SalesOrder } from './types'
import { invoiceLines } from './engine'
import { presetRange, type DatePreset } from '../components/dateRange'
import { hasWords, searchWords } from './rowSearch'
import { statusCase } from './itemChecks'
import { toPlain } from './richText'
import { t, tStatus } from './i18n'
import { fmtAED, fmtDate, fmtQty } from './util'

export interface TxQuery { q: string; preset: DatePreset; from: string; to: string; /** what the third box picks: a status, or a warehouse on an item's movements */ pick: string }
/** What the third box lists. */
export type PickBy = 'status' | 'party'
export const NO_QUERY: TxQuery = { q: '', preset: 'All dates', from: '', to: '', pick: '' }

/** The status in the words of its chip. */
export const statusWords = (s: string) => { const w = tStatus(s); return w === s ? statusCase(s) : w }

/** The days asked for; an end left empty is open, and two dates typed the wrong way round are read in order. */
export function queryRange(x: Pick<TxQuery, 'preset' | 'from' | 'to'>): { from: string; to: string } | null {
  if (x.preset !== 'Custom') return presetRange(x.preset)
  if (!x.from && !x.to) return null
  const from = x.from || '0000-01-01', to = x.to || '9999-12-31'
  return from <= to ? { from, to } : { from: to, to: from }
}

const money = (v?: number) => { if (v == null) return ''; const s = fmtAED(v); return `${s} ${s.replace(/,/g, '')}` }
/** What the row shows, in one text. */
const onScreen = (r: TxRow) => [r.no, r.ref, r.kind, t(r.kind), r.date, fmtDate(r.date), r.due, r.due && fmtDate(r.due), money(r.amount), money(r.balance), r.party, r.qty == null ? '' : `${r.qty > 0 ? '+' : ''}${fmtQty(r.qty)} ${r.qty}`, r.status, r.status && statusWords(r.status)].filter(Boolean).join(' \u0001 ')

/** The rows the query leaves, in the same order. `why` holds, by row, what was found that the row does not show. */
export function searchTx(rows: TxRow[], x: TxQuery, by: PickBy = 'status'): { rows: TxRow[]; why: Map<TxRow, string> } {
  const range = queryRange(x), words = searchWords(x.q), why = new Map<TxRow, string>()
  const out = rows.filter(r => {
    if (range && (r.date < range.from || r.date > range.to)) return false
    if (x.pick && r[by] !== x.pick) return false
    if (!words.length) return true
    const text = onScreen(r), left = words.filter(w => !hasWords(text, [w]))
    if (!left.length) return true
    const more = r.find?.() ?? []
    if (!hasWords(more.join(' \u0001 '), left)) return false
    // the detail that holds the most of what was typed
    const held = (s: string) => left.filter(w => hasWords(s, [w])).length
    why.set(r, more.reduce((best, s) => held(s) > held(best) ? s : best))
    return true
  })
  return { rows: out, why }
}

/** What one side's documents can also be found by. Built once for a set of books, and read only while something is searched. */
export function txDetails(d: Data) {
  const memo = <K, V>(make: () => Map<K, V>) => { let m: Map<K, V> | undefined; return () => (m ??= make()) }
  const names = memo(() => new Map(d.items.map(i => [i.sku, i])))
  const orders = memo(() => new Map(d.salesOrders.map(o => [o.id, o])))
  const pos = memo(() => new Map(d.pos.map(o => [o.id, o])))
  const docNos = memo(() => new Map([...d.invoices, ...d.bills].map(x => [x.id, x.no])))
  const bought = memo(() => {
    const m = new Map<string, DocLine[]>()
    for (const x of d.movements) if (x.kind === 'RECEIPT') m.set(x.docId, [...(m.get(x.docId) ?? []), { sku: x.sku, qty: x.qty }])
    return m
  })
  // whose document it is: an order, invoice or bill, and the receipts and delivery notes that moved its goods
  const owners = memo(() => {
    const m = new Map<string, string>(), cust = new Map(d.customers.map(c => [c.id, c.name])), supp = new Map(d.suppliers.map(s => [s.id, s.name]))
    for (const o of d.salesOrders) for (const id of [o.id, ...(o.serverDeliveries ?? []).map(x => x.event.id)]) m.set(id, cust.get(o.customerId) ?? '')
    for (const i of d.invoices) for (const id of [i.id, ...(i.issueDocs ?? [])]) m.set(id, cust.get(i.customerId) ?? '')
    for (const r of d.salesReturns ?? []) m.set(r.id, cust.get(r.customerId) ?? '')
    for (const o of d.pos) for (const id of [o.id, ...(o.grns ?? []).map(g => g.id)]) m.set(id, supp.get(o.supplierId) ?? '')
    for (const b of d.bills) m.set(b.id, supp.get(b.supplierId) ?? '')
    return m
  })
  const text = (label: string, v?: string | null) => v ? [`${t(label)}: ${v}`] : []
  const items = (lines: { sku: string; desc?: string }[]) => [...new Set(lines.map(l => { const i = names().get(l.sku); return [l.sku, toPlain(l.desc ?? '') || i?.name, ...(i ? barcodesOf(i).map(b => b.barcode) : [])].filter(Boolean).join(' · ') }))]
  const against = (p: Pick<Payment, 'allocations'>) => p.allocations.flatMap(a => text('Against', docNos().get(a.docId)))
  const salesOrder = (o: SalesOrder) => [...text('Customer PO', o.customerRef), ...items(o.lines)]
  const purchaseOrder = (o: PurchaseOrder) => [...text('Supplier reference', o.supplierRef), ...text('Notes', o.notes || o.note), ...(o.grns ?? []).flatMap(g => [...text('Goods receipt', g.no), ...text('Delivery note', g.deliveryNote)]), ...items(o.lines)]
  return {
    salesOrder, purchaseOrder,
    quotation: (q: Data['quotations'][number]) => [...text('Sales order', q.soId && orders().get(q.soId)?.no), ...items(q.lines)],
    invoice: (i: Data['invoices'][number]) => [
      ...[...new Set([i.soId, ...(i.soIds ?? [])])].flatMap(id => { const o = id ? orders().get(id) : undefined; return o ? [...text('Sales order', o.no), ...text('Customer PO', o.customerRef)] : [] }),
      ...text('Delivery note', i.deliveryNo), ...items(invoiceLines(d, i)), ...(i.serviceLines ?? []).map(l => l.description)],
    bill: (b: Bill) => {
      const from = [...new Set([b.poId, ...(b.poIds ?? [])])].flatMap(id => { const o = id ? pos().get(id) : undefined; return o ? [o] : [] })
      // the books keep no lines on a bill: goods bought straight on it are its own stock moves, the rest come from its receipt or its order
      const receipt = from.flatMap(o => o.grns ?? []).find(g => g.no === b.receiptNo)
      const lines = bought().get(b.id) ?? receipt?.lines ?? from.flatMap(o => o.lines.filter(l => l.billed === undefined || l.billed > 0))
      return [...text('Supplier invoice', b.supplierRef), ...from.flatMap(o => text('Purchase order', o.no)), ...text('Goods receipt', b.receiptNo), ...text('Notes', b.memo), ...items(lines)]
    },
    /** An item's movement: the customer or supplier it was for. */
    movement: (docId: string, openId?: string) => [owners().get(docId) || (openId && owners().get(openId)) || ''].filter(Boolean),
    payment: (p: Payment) => [...text('Reference', p.ref), ...against(p)],
    deposit: (a: { ref?: string; note?: string; soId?: string; poId?: string }) => [...text('Reference', a.ref), ...text('Notes', a.note), ...text('Sales order', a.soId && orders().get(a.soId)?.no), ...text('Purchase order', a.poId && pos().get(a.poId)?.no)],
  }
}
