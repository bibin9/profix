import type { Data, PurchaseOrder } from './types'
import type { SBuyCheck } from './server'
import { key, type Index } from './engine'

/**
 * Stock already on order and stock free elsewhere, so nobody buys an item that is already coming or that another
 * warehouse can spare. Used by the New purchase order screen (warning before issuing), the item panel and profile,
 * the low-stock report and alerts, and the material request plan.
 */

/** One open purchase order line for an item: still to come into a warehouse. */
export interface OpenPOLine { poId: string; no: string; date: string; expected: string; supplierId: string; wh: string; status: PurchaseOrder['status']; createdBy?: string; qty: number; toCome: number }

/** An order still waiting for goods: awaiting approval, open or partly received, and not cancelled. */
export const poStillOpen = (po: PurchaseOrder) => !po.cancelled && po.status !== 'Received'

/** Every open order line for the item, oldest first; only lines with something still to come. In one warehouse when given. */
export function openPOLines(d: Data, sku: string, wh?: string): OpenPOLine[] {
  const out: OpenPOLine[] = []
  for (const po of d.pos) {
    if (!poStillOpen(po) || (wh && po.wh !== wh)) continue
    const toCome = po.lines.filter(l => l.sku === sku).reduce((s, l) => s + Math.max(0, l.qty - l.received), 0)
    if (toCome <= 0) continue
    out.push({ poId: po.id, no: po.no, date: po.date, expected: po.expected, supplierId: po.supplierId, wh: po.wh, status: po.status, createdBy: po.createdBy, qty: po.lines.filter(l => l.sku === sku).reduce((s, l) => s + l.qty, 0), toCome })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no))
}

/** Quantity still to come on open orders: for one warehouse, or for every warehouse when wh is left out. */
export const onOrderQty = (d: Data, sku: string, wh?: string) => openPOLines(d, sku, wh).reduce((s, l) => s + l.toCome, 0)

/** Stock another warehouse holds: available (on hand less reserved for sales orders, less draft transfers out) and the
 *  part above its reorder level (spare), as the material request plan counts it. Only warehouses with some available. */
export interface StockElsewhere { wh: string; available: number; spare: number }
export function stockElsewhere(idx: Index, sku: string, wh: string): StockElsewhere[] {
  const reorder = idx.items.get(sku)?.reorderLevel ?? 0
  return idx.data.warehouses.filter(w => w.id !== wh && !w.subcontractor).map(w => {
    const promised = idx.data.transfers.filter(t => t.status === 'Draft' && t.fromWh === w.id).reduce((s, t) => s + t.lines.filter(x => x.sku === sku).reduce((a, x) => a + x.qty, 0), 0)
    const available = (idx.balance.get(key(sku, w.id)) ?? 0) - (idx.reserved.get(key(sku, w.id)) ?? 0) - promised
    return { wh: w.id, available, spare: Math.max(0, Math.floor(available - reorder)) }
  }).filter(s => s.available > 0).sort((a, b) => b.spare - a.spare || b.available - a.available)
}

/** What the New purchase order screen warns about for one item, before the order is issued. */
export interface BuyCheck {
  sku: string
  openPOs: (OpenPOLine & { supplierName: string; whName: string; branchName: string; raisedBy: string; canOpen: boolean })[]
  elsewhere: (StockElsewhere & { whName: string; branchName: string })[]
}
export const hasWarning = (c?: BuyCheck) => !!c && (c.openPOs.length > 0 || c.elsewhere.length > 0)

/** Browser data: every order and warehouse the screen holds. */
export function buyCheck(idx: Index, sku: string, wh: string): BuyCheck {
  const d = idx.data
  const whName = (id: string) => idx.whs.get(id)?.name ?? id
  const branchName = (id: string) => idx.branches.get(idx.whs.get(id)?.branchId ?? '')?.name ?? ''
  return {
    sku,
    openPOs: openPOLines(d, sku).map(l => ({ ...l, supplierName: idx.suppliers.get(l.supplierId)?.name ?? l.supplierId, whName: whName(l.wh), branchName: branchName(l.wh),
      raisedBy: d.users.find(u => u.id === l.createdBy)?.name ?? '', canOpen: true })),
    elsewhere: stockElsewhere(idx, sku, wh).map(s => ({ ...s, whName: whName(s.wh), branchName: branchName(s.wh) })),
  }
}

const SERVER_STATUS: Record<string, PurchaseOrder['status']> = { draft: 'Awaiting approval', open: 'Open', partly_received: 'Partially Received' }
/** Server answer: every branch's orders (named, linked only where the user may open them) and every warehouse's stock. */
export const buyCheckFromServer = (c: SBuyCheck): BuyCheck => ({
  sku: c.sku,
  openPOs: c.openPOs.map(o => ({ poId: o.poId, no: o.docNo, date: String(o.date).slice(0, 10), expected: String(o.expected ?? o.date).slice(0, 10), supplierId: o.supplierId, wh: o.wh, status: SERVER_STATUS[o.status] ?? 'Open',
    qty: Number(o.qty), toCome: Number(o.toCome), supplierName: o.supplierName, whName: o.whName, branchName: o.branchName, raisedBy: o.raisedBy ?? '', canOpen: o.canOpen })),
  elsewhere: c.elsewhere.map(e => ({ wh: e.wh, whName: e.whName, branchName: e.branchName, available: Number(e.available), spare: Number(e.spare) })),
})
