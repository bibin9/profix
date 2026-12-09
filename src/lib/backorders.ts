/* Back orders (the Superfix parts-planning logic on sales orders). An open order holds what is free in its warehouse;
   the rest of each line is back-ordered until stock comes in. Stock that arrives goes to the lines it was bought or moved
   for first, then to the oldest order. A back-ordered line can be sourced once: a purchase order or a transfer from
   another warehouse, with the date the goods are expected.
   On the server the order lines carry what is held and back-ordered. In the demo it is worked out from the books: each
   warehouse's stock is shared out over its open orders in that order of priority, so a receipt fills them at once. */
import type { BackOrderSource, Data, PurchaseOrder, SalesOrder, Transfer } from './types'
import { balance, createPO, createTransfer, deliveredQty, soReserves } from './engine'

export interface LineAlloc { sku: string; ordered: number; delivered: number; allocated: number; backOrdered: number }
export interface BackOrderRow {
  soId: string; soNo: string; date: string; customerId: string; wh: string; sku: string; lineNo?: number
  ordered: number; allocated: number; backOrdered: number
  source: BackOrderSource | null
  /** Other warehouses with the item free (on hand less what their own orders need). */
  elsewhere: { wh: string; free: number }[]
  lastSupplier: { id: string; cost: number } | null
}

const stockItem = (d: Data, sku: string) => { const it = d.items.find(i => i.sku === sku); return !!it && !it.kind }
const OVER = ['Received', 'Cancelled', 'Closed']
const poLive = (po?: PurchaseOrder) => !!po && !OVER.includes(String(po.status))
const trLive = (t?: Transfer) => !!t && !OVER.includes(String(t.status))
/** A sourcing document that has brought goods in for the line: those lines are filled first. */
const sourceArrived = (d: Data, s?: BackOrderSource) => {
  if (!s?.id) return false
  if (s.type === 'po') return (d.pos.find(p => p.id === s.id)?.lines ?? []).some(l => l.received > 0)
  return (d.transfers.find(t => t.id === s.id)?.lines ?? []).some(l => l.received > 0)
}
/** The sourcing of a line while its purchase order or transfer is still on the way (a cancelled one frees the line). */
export function liveSource(d: Data, s?: BackOrderSource): BackOrderSource | null {
  if (!s) return null
  if (!s.id) return s.expected ? { expected: s.expected } : null
  const live = s.type === 'po' ? poLive(d.pos.find(p => p.id === s.id)) : trLive(d.transfers.find(t => t.id === s.id))
  return live ? s : s.expected ? { expected: s.expected } : null
}

/** Demo: what each open order holds and what is back-ordered, per order and SKU. */
export function demoAllocation(d: Data): Map<string, Map<string, LineAlloc>> {
  const out = new Map<string, Map<string, LineAlloc>>()
  const want: { so: SalesOrder; sku: string; ordered: number; delivered: number; left: number; first: boolean }[] = []
  // items looked up, not searched for each line (the first one kept, as find picks it)
  const items = new Map<string, Data['items'][number]>()
  for (const i of d.items) if (!items.has(i.sku)) items.set(i.sku, i)
  for (const so of d.salesOrders) {
    if (!soReserves(so)) continue
    for (const l of so.lines) {
      const it = items.get(l.sku)
      if (!(!!it && !it.kind)) continue
      const delivered = deliveredQty(so, l.sku)
      want.push({ so, sku: l.sku, ordered: l.qty, delivered, left: Math.max(0, l.qty - delivered), first: sourceArrived(d, so.boSources?.[l.sku]) })
    }
  }
  want.sort((a, b) => Number(b.first) - Number(a.first) || a.so.date.localeCompare(b.so.date) || a.so.no.localeCompare(b.so.no))
  const pool = new Map<string, number>()
  // what is on hand, in one pass over the stock moves instead of one per item and store (speed review 9 Dec), added up in
  // the same order as balance() does, so each figure is the same
  const onHand = new Map<string, number>()
  if (want.length) for (const m of d.movements) { const k = `${m.sku}\u0000${m.wh}`; onHand.set(k, (onHand.get(k) ?? 0) + m.qty) }
  for (const w of want) {
    const k = `${w.sku}|${w.so.wh}`
    if (!pool.has(k)) pool.set(k, Math.max(0, onHand.get(`${w.sku}\u0000${w.so.wh}`) ?? 0))
    const allocated = Math.min(w.left, pool.get(k)!)
    pool.set(k, pool.get(k)! - allocated)
    const m = out.get(w.so.id) ?? new Map<string, LineAlloc>()
    m.set(w.sku, { sku: w.sku, ordered: w.ordered, delivered: w.delivered, allocated, backOrdered: w.left - allocated })
    out.set(w.so.id, m)
  }
  return out
}

/** One order's lines: held and back-ordered (the server's figures in server mode). */
export function orderAllocation(d: Data, so: SalesOrder, demo?: Map<string, Map<string, LineAlloc>>): LineAlloc[] {
  if (so.lines.some(l => l.backOrdered !== undefined || l.allocated !== undefined))
    return so.lines.filter(l => stockItem(d, l.sku)).map(l => ({ sku: l.sku, ordered: l.qty, delivered: 0, allocated: l.allocated ?? 0, backOrdered: l.backOrdered ?? 0 }))
  const m = (demo ?? demoAllocation(d)).get(so.id)
  return m ? [...m.values()] : []
}

/** Every line waiting for stock, oldest order first, with free stock elsewhere and the supplier it was last bought from. */
export function backOrderRows(d: Data): BackOrderRow[] {
  const demo = demoAllocation(d)
  const rows: BackOrderRow[] = []
  for (const so of [...d.salesOrders].sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no))) {
    if (!soReserves(so)) continue
    for (const a of orderAllocation(d, so, demo)) {
      if (a.backOrdered <= 0) continue
      const line = so.lines.find(l => l.sku === a.sku)
      rows.push({ soId: so.id, soNo: so.no, date: so.date, customerId: so.customerId, wh: so.wh, sku: a.sku, lineNo: line?.lineNo,
        ordered: a.ordered, allocated: a.allocated, backOrdered: a.backOrdered, source: liveSource(d, line?.boSource ?? so.boSources?.[a.sku]),
        elsewhere: freeElsewhere(d, a.sku, so.wh, demo), lastSupplier: lastSupplier(d, a.sku) })
    }
  }
  return rows
}

/** Free stock of an item in the other warehouses: on hand less what their own open orders still need. */
export function freeElsewhere(d: Data, sku: string, wh: string, demo = demoAllocation(d)) {
  const held = new Map<string, number>()
  for (const so of d.salesOrders) {
    if (!soReserves(so)) continue
    const a = demo.get(so.id)?.get(sku)
    if (a) held.set(so.wh, (held.get(so.wh) ?? 0) + a.allocated + a.backOrdered)
  }
  return d.warehouses.filter(w => w.id !== wh && !w.subcontractor).map(w => ({ wh: w.id, free: balance(d, sku, w.id) - (held.get(w.id) ?? 0) }))
    .filter(x => x.free > 0).sort((a, b) => b.free - a.free)
}

export function lastSupplier(d: Data, sku: string) {
  const po = [...d.pos].filter(p => String(p.status) !== 'Cancelled' && p.lines.some(l => l.sku === sku)).sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))[0]
  return po ? { id: po.supplierId, cost: po.lines.find(l => l.sku === sku)!.cost } : null
}

const fail = (m: string): never => { throw new Error(m) }
function waiting(d: Data, soId: string, sku: string) {
  const r = backOrderRows(d).find(x => x.soId === soId && x.sku === sku) ?? fail('This line is no longer waiting for stock.')
  if (r.source?.id) fail(`This line is already being sourced by ${r.source.no}.`)
  return r
}
const setSource = (d: Data, soId: string, sku: string, s: BackOrderSource) => {
  const so = d.salesOrders.find(x => x.id === soId)!
  so.boSources = { ...(so.boSources ?? {}), [sku]: s }
}

/** Demo: a purchase order for the back-ordered quantity, to the order's warehouse, linked to the line. */
export function raiseBackOrderPO(d: Data, soId: string, sku: string, p: { supplierId: string; cost: number; expected?: string }) {
  const r = waiting(d, soId, sku)
  const po = createPO(d, { supplierId: p.supplierId, wh: r.wh, lines: [{ sku, qty: r.backOrdered, cost: p.cost }], ...(p.expected ? { expected: p.expected } : {}), note: `For back order on ${r.soNo}` })
  setSource(d, soId, sku, { type: 'po', id: po.id, no: po.no, ...(p.expected ? { expected: p.expected } : {}) })
  return po
}
/** Demo: ask another warehouse for the back-ordered quantity (up to what it has free): a draft transfer, linked to the line. */
export function requestBackOrderTransfer(d: Data, soId: string, sku: string, p: { fromWh: string; expected?: string }) {
  const r = waiting(d, soId, sku)
  const from = r.elsewhere.find(e => e.wh === p.fromWh) ?? fail(`That warehouse has no free ${sku}.`)
  const t = createTransfer(d, { fromWh: p.fromWh, toWh: r.wh, lines: [{ sku, qty: Math.min(r.backOrdered, from.free) }], note: `For back order on ${r.soNo}` })
  setSource(d, soId, sku, { type: 'transfer', id: t.id, no: t.no, ...(p.expected ? { expected: p.expected } : {}) })
  return t
}
/** Demo: when the goods are expected, so Sales can tell the customer. */
export function setBackOrderExpected(d: Data, soId: string, sku: string, date: string, today: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail('Choose a date.')
  if (date < today) fail('The expected date cannot be in the past.')
  const so = d.salesOrders.find(x => x.id === soId) ?? fail('Sales order not found.')
  if (!backOrderRows(d).some(x => x.soId === soId && x.sku === sku)) fail('This line is no longer waiting for stock.')
  so.boSources = { ...(so.boSources ?? {}), [sku]: { ...(so.boSources?.[sku] ?? {}), expected: date } }
}

/** Units back-ordered per item and warehouse (key `sku|wh`), for reports that show stock by location. */
export function backOrderedByLocation(d: Data): Map<string, number> {
  const m = new Map<string, number>()
  for (const r of backOrderRows(d)) m.set(`${r.sku}|${r.wh}`, (m.get(`${r.sku}|${r.wh}`) ?? 0) + r.backOrdered)
  return m
}
