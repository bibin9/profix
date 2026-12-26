import { useEffect, useMemo, useState } from 'react'
import { useApp } from './store'
import { supplierOptions } from './ratings'
import { orderBuyingOnServer, ordersForOnServer, type SForOrder, type SOrderBuying } from './server'
import type { Data } from './types'

/* Buying what a sales order is short of (26 Dec). One place for what the screens ask: what an order is still short of and
   the purchase orders and transfers raised for it (server), and who to buy an item from. */

// the order's panel, its action bar and its linked documents ask for the same answer: one request, until the books change
const kept = new WeakMap<Data, Map<string, Promise<unknown>>>()
function once<T>(d: Data, key: string, ask: () => Promise<T>): Promise<T> {
  let m = kept.get(d)
  if (!m) kept.set(d, m = new Map())
  let p = m.get(key) as Promise<T> | undefined
  if (!p) { p = ask(); m.set(key, p); p.catch(() => m.delete(key)) }
  return p
}

/** What one sales order is short of and what was bought or moved for it. Null while it is read, in the demo, and for a role that sees neither side. */
export function useOrderBuying(soId?: string): SOrderBuying | null {
  const { idx, server, can } = useApp()
  const [got, setGot] = useState<{ id: string; r: SOrderBuying } | null>(null)
  const ok = server && !!soId && (can('sales', 'view') || can('finance', 'view') || can('procurement', 'view'))
  useEffect(() => {
    if (!ok || !soId) return
    let live = true
    once(idx.data, `so|${soId}`, () => orderBuyingOnServer(soId)).then(r => { if (live) setGot({ id: soId, r }) }, () => { if (live) setGot(null) })
    return () => { live = false }
  }, [ok, soId, idx.data])
  return ok && got?.id === soId ? got.r : null
}

const NONE: SForOrder[] = []
/** The sales orders a purchase order or transfer was raised for. */
export function useOrdersFor(type: 'po' | 'transfer', id?: string): SForOrder[] {
  const { idx, server, can } = useApp()
  const [got, setGot] = useState<{ id: string; r: SForOrder[] } | null>(null)
  const ok = server && !!id && can(type === 'po' ? 'procurement' : 'inventory', 'view')
  useEffect(() => {
    if (!ok || !id) return
    let live = true
    once(idx.data, `${type}|${id}`, () => ordersForOnServer(type, id)).then(r => { if (live) setGot({ id, r: r.orders }) }, () => { if (live) setGot(null) })
    return () => { live = false }
  }, [ok, type, id, idx.data])
  return ok && got?.id === id ? got.r : NONE
}

export type SupplierChoice = ReturnType<typeof supplierOptions>[number]
/** Who to buy an item from, best first: the same scoring as on a purchase order line and the supplier scorecards (the last
 *  price and the supplier's rating count half each). `cheapest` is the lowest last price, when it is another supplier. */
export function supplierAdvice(d: Data, sku: string): { best?: SupplierChoice; cheapest?: SupplierChoice; all: SupplierChoice[] } {
  const inUse = new Set(d.suppliers.filter(s => !s.internal).map(s => s.id))
  const all = supplierOptions(d, sku).filter(o => inUse.has(o.supplierId))
  const low = all.length ? all.reduce((a, b) => b.lastPrice < a.lastPrice ? b : a) : undefined
  return { best: all[0], cheapest: low && low.lastPrice < all[0]!.lastPrice ? low : undefined, all }
}
export function useSupplierAdvice(sku: string) {
  const { idx } = useApp()
  return useMemo(() => supplierAdvice(idx.data, sku), [idx.data, sku])
}
