import type { GoodsReceiptDoc, PurchaseOrder } from './types'

export type GrnBilling = 'Not billed' | 'Partly billed' | 'Billed'
/** Client list 23 Dec (CR, a status on every list): how much of each goods receipt is on supplier bills. An order is billed as
 *  a whole, so its billed quantity goes to its receipts oldest first, as on the goods receipt register. What was received
 *  before the receipts at hand (only the latest are loaded) is taken off first. Goods returned before a bill are not waited
 *  for: an order with nothing left to bill has all its receipts billed. */
export function grnBilling(grns: readonly GoodsReceiptDoc[], pos: readonly Pick<PurchaseOrder, 'id' | 'lines'>[]): Map<string, GrnBilling> {
  const orders = new Map(pos.map(p => [p.id, p]))
  const poOf = (g: GoodsReceiptDoc, l: GoodsReceiptDoc['lines'][number]) => l.poId ?? g.poId ?? ''
  const own = (l: GoodsReceiptDoc['lines'][number]) => l.poLineNo === null
  const got = new Map<string, number>()
  for (const g of grns) for (const l of g.lines) if (!own(l)) { const k = `${poOf(g, l)}:${l.sku}`; got.set(k, (got.get(k) ?? 0) + l.qty) }
  const left = new Map<string, number>()
  for (const k of got.keys()) {
    const at = k.indexOf(':'), po = orders.get(k.slice(0, at)), ls = (po?.lines ?? []).filter(l => l.sku === k.slice(at + 1))
    const sum = (f: (l: (typeof ls)[number]) => number) => ls.reduce((s, l) => s + f(l), 0)
    const earlier = Math.max(0, sum(l => l.received) - got.get(k)!)
    left.set(k, ls.length && sum(l => l.toBill ?? 0) < 0.0001 && sum(l => l.billed ?? 0) > 0 ? Infinity : Math.max(0, sum(l => (l.billed ?? 0) - (l.transitQty ?? 0)) - earlier))
  }
  const out = new Map<string, GrnBilling>()
  for (const g of [...grns].sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no))) {
    let qty = 0, billed = 0
    for (const l of g.lines) {
      qty += l.qty
      if (own(l)) { billed += l.billed; continue }
      const k = `${poOf(g, l)}:${l.sku}`, take = Math.min(left.get(k) ?? 0, l.qty)
      billed += take; left.set(k, (left.get(k) ?? 0) - take)
    }
    out.set(g.id, billed < 0.0001 ? 'Not billed' : billed > qty - 0.0001 ? 'Billed' : 'Partly billed')
  }
  return out
}
