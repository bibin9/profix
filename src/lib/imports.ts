import type { Data, PurchaseOrder } from './types'
import { billsFirst } from './docOrder'

/**
 * Client answer 15 Dec (3.1, 16 Dec 2.4): Goods in Transit means goods billed but not yet received. An import order (from
 * an overseas supplier) can be billed before its goods arrive. This is how much of each line can still be billed that way:
 * ordered, less what came in, less what was already billed ahead. Nil for a local supplier, whose bills follow the goods.
 */
export function aheadOf(d: Data, po: PurchaseOrder | undefined): Map<string, number> {
  const out = new Map<string, number>()
  if (!po || po.cancelled || po.closedShort || po.status === 'Awaiting approval' || po.status === 'Received') return out
  // (Workflow Studio 2A: or any supplier, on an order of a company that takes the bill before the goods)
  if (!billsFirst(po) && d.suppliers.find(s => s.id === po.supplierId)?.vatTreatment !== 'overseas') return out
  for (const l of po.lines) { const n = Math.max(0, l.qty - l.received - (l.transitQty ?? 0)); if (n > 0.00001) out.set(l.sku, n) }
  return out
}
/** Can this import order be billed before (more of) its goods arrive? */
export const canBillAhead = (d: Data, po: PurchaseOrder | undefined) => aheadOf(d, po).size > 0
