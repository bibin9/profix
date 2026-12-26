/* BRD v1.3, BR-89: the six stock figures of an item at a warehouse, worked out once, from the same figures the Low Stock,
   Back Orders and In Transit screens use, so every screen agrees.
     On hand     what is in the warehouse (the stock ledger), never below 0: goods delivered before they were received
                 are kept apart as `ahead`
     Committed   sold on open sales orders and not yet delivered, in stock or not (client, 26 Dec: committed for selling)
     Available   on hand less committed, never below 0
     Back order  the part of Committed that stock does not cover
     In transit  dispatched on transfers to this warehouse and not yet received (transfers only, open question D)
     On order    still to come into this warehouse on purchase orders that are not cancelled or fully received
   Committed is what open orders still need from the warehouse, the "Reserved" of the Low Stock report, so Low Stock
   lists an item by On hand less Committed, and shows Available itself, never below 0. Each figure keeps the documents behind
   it, so the report can open them. */
import type { Data } from './types'
import { key, notBelowZero, soReserves, transitLines, type Index } from './engine'
import { demoAllocation, liveSource, orderAllocation } from './backorders'
import { openPOLines } from './onorder'

export type StockFigure = 'committed' | 'backOrder' | 'inTransit' | 'onOrder'
/** One document behind a figure. */
export interface FigureDoc { kind: 'so' | 'transfer' | 'po'; id: string; no: string; date: string; qty: number; party?: string; expected?: string }
export interface StockStatus {
  sku: string; wh: string
  onHand: number; /** went out on deliveries before it was received */ ahead: number; committed: number; available: number; backOrder: number; inTransit: number; onOrder: number
  docs: Record<StockFigure, FigureDoc[]>
}
const blank = (sku: string, wh: string): StockStatus => ({ sku, wh, onHand: 0, ahead: 0, committed: 0, available: 0, backOrder: 0, inTransit: 0, onOrder: 0, docs: { committed: [], backOrder: [], inTransit: [], onOrder: [] } })
const r4 = (n: number) => Math.round(n * 10000) / 10000

/** Every stock item and warehouse with any of the six figures, keyed `sku|wh` (engine key). Services and non-stock items are left out. */
export function stockStatus(idx: Index): Map<string, StockStatus> {
  const d: Data = idx.data
  const out = new Map<string, StockStatus>()
  const stock = (sku: string) => { const it = idx.items.get(sku); return !!it && !it.kind }
  const at = (sku: string, wh: string) => { const k = key(sku, wh); let s = out.get(k); if (!s) { s = blank(sku, wh); out.set(k, s) } return s }
  // on hand
  for (const [k, q] of idx.balance) { if (!q) continue; const [sku, wh] = splitKey(k); if (stock(sku)) { const s = at(sku, wh); s.onHand = notBelowZero(q); s.ahead = notBelowZero(-q) } }
  // committed and back order: the order lines, as the Back Orders screen and the order's own "Waiting for stock" show them
  const demo = demoAllocation(d)
  for (const so of d.salesOrders) {
    if (!soReserves(so)) continue
    const party = idx.customers.get(so.customerId)?.name ?? so.customerId
    for (const a of orderAllocation(d, so, demo)) {
      if (!stock(a.sku)) continue
      const s = at(a.sku, so.wh)
      const sold = r4(a.allocated + a.backOrdered)
      if (sold > 0) { s.committed += sold; s.docs.committed.push({ kind: 'so', id: so.id, no: so.no, date: so.date, qty: sold, party }) }
      if (a.backOrdered > 0) {
        const line = so.lines.find(l => l.sku === a.sku)
        const src = liveSource(d, line?.boSource ?? so.boSources?.[a.sku])
        s.backOrder += a.backOrdered
        s.docs.backOrder.push({ kind: 'so', id: so.id, no: so.no, date: so.date, qty: a.backOrdered, party, ...(src?.expected ? { expected: src.expected } : {}) })
      }
    }
  }
  // in transit: dispatched and not yet received at this warehouse (the In Transit report's Outstanding)
  for (const l of transitLines(idx, '9999-12-31')) {
    if (!stock(l.sku) || l.outstanding <= 0) continue
    const t = l.transfer
    const s = at(l.sku, t.toWh)
    s.inTransit += l.outstanding
    s.docs.inTransit.push({ kind: 'transfer', id: t.id, no: t.no, date: l.dispatchDate, qty: l.outstanding, party: idx.whs.get(t.fromWh)?.name ?? t.fromName ?? t.fromWh })
  }
  // on order: the Low Stock report's On order (open purchase order lines with something still to come)
  const pairs = new Set<string>()
  for (const po of d.pos) for (const l of po.lines) if (stock(l.sku)) pairs.add(key(l.sku, po.wh))
  for (const k of pairs) {
    const [sku, wh] = splitKey(k)
    const ls = openPOLines(d, sku, wh)
    if (!ls.length) continue
    const s = at(sku, wh)
    for (const l of ls) { s.onOrder += l.toCome; s.docs.onOrder.push({ kind: 'po', id: l.poId, no: l.no, date: l.date, qty: l.toCome, party: idx.suppliers.get(l.supplierId)?.name ?? l.supplierId, expected: l.expected }) }
  }
  for (const s of out.values()) {
    s.onHand = r4(s.onHand); s.ahead = r4(s.ahead); s.committed = r4(s.committed); s.backOrder = r4(s.backOrder); s.inTransit = r4(s.inTransit); s.onOrder = r4(s.onOrder)
    s.available = r4(Math.max(0, s.onHand - s.committed))
  }
  return out
}

/** The engine's key is `${sku}|${wh}`; a SKU never holds "|" but split on the last one to be safe. */
function splitKey(k: string): [string, string] { const i = k.lastIndexOf('|'); return [k.slice(0, i), k.slice(i + 1)] }

/**
 * BR-94: what a sales order line shows instead of a negative Available. Available is never below 0; the part of the line
 * that stock cannot cover is Backordered; and when purchase orders are bringing the item in, On order with the quantity and
 * the first expected date.
 */
export interface LineStockBadges { available: number; backordered: number; onOrder: number; expected: string | null }
export function lineStockBadges(rawAvailable: number, qty: number, coming?: { coming: number; firstExpected: string | null }): LineStockBadges {
  const available = Math.max(0, r4(rawAvailable))
  const backordered = Math.max(0, r4(qty - available))
  return { available, backordered, onOrder: backordered > 0 && coming && coming.coming > 0 ? r4(coming.coming) : 0, expected: backordered > 0 && coming && coming.coming > 0 ? coming.firstExpected : null }
}
