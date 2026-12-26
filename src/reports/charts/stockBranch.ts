/* Stock by branch with the items below reorder level (four charts, 12 Dec). Quantity on hand is stockAsOf, its value
 * moving-average cost (stockLineValue), as Stock on Hand & Valuation and the Home inventory card use, and "below reorder
 * level" is exactly the engine's lowStock list for the same warehouses. */
import type { Index } from '../../lib/engine'
import { key, lowStock, notBelowZero, stockAsOf, stockLineValue, stockTotal, whInScope } from '../../lib/engine'
import { round2 } from '../../lib/util'
import { tCount, tf } from '../../lib/i18n'
import { inBranch, type BranchScope } from './scope'

export interface BranchStock {
  branchId: string; name: string
  /** One item: its quantity on hand, what is reserved for orders and what is free (never below zero, in any warehouse), in the item's stock unit.
   *  Free is on hand less reserved over the branch, as the item page's total: spare in one of its warehouses covers another's orders. */
  qty: number; reserved: number; available: number
  /** Value at average cost: all of it, and the part held in locations where the item is below reorder level. */
  value: number; lowValue: number
  /** Items with stock in the branch, and how many of them are below reorder level in at least one of its warehouses. */
  items: number; lowItems: number
  /** Items with stock in the branch that are not below reorder level anywhere in it. */
  okItems: number
  /** The warehouses of the branch where the item (or any item) is below reorder level. */
  lowWhs: string[]
}
/** Stock on `asOf` by branch, for one item (`sku`) or for all items (`sku` null). An item is "below reorder level" in a
 *  branch when the engine's lowStock lists it for one of the branch's warehouses (available, on hand less reserved, below
 *  the item's reorder level). Branches with no warehouse in scope are left out; branches with warehouses but no stock stay. */
export function stockByBranch(idx: Index, asOf: string, s: BranchScope, sku: string | null): BranchStock[] {
  const whs = whInScope(idx, s.branch, 'all').filter(w => inBranch(s)(w.branchId))
  const ids = new Set(whs.map(w => w.id))
  const low = lowStock(idx, ids).filter(r => !sku || r.sku === sku)
  const lowKey = new Set(low.map(r => key(r.sku, r.wh)))
  const st = stockAsOf(idx, asOf)
  const items = sku ? idx.data.items.filter(i => i.sku === sku) : idx.data.items
  const out = new Map<string, BranchStock & { _items: Set<string>; _low: Set<string>; _lowWh: Set<string> }>()
  for (const w of whs) {
    const b = out.get(w.branchId) ?? { branchId: w.branchId, name: idx.branches.get(w.branchId)?.name ?? w.branchId, qty: 0, reserved: 0, available: 0, value: 0, lowValue: 0, items: 0, lowItems: 0, okItems: 0, lowWhs: [], _items: new Set(), _low: new Set(), _lowWh: new Set() }
    out.set(w.branchId, b)
    for (const it of items) {
      const k = key(it.sku, w.id), q = st.get(k) ?? 0, res = idx.reserved.get(k) ?? 0, isLow = lowKey.has(k)
      if (isLow) { b._low.add(it.sku); b._lowWh.add(w.name) }
      if (!q && !res) continue
      const v = stockLineValue(idx, it.sku, q, asOf)
      b.qty += notBelowZero(q); b.reserved += res; b.available += notBelowZero(q - res); b.value += v
      if (isLow) b.lowValue += v
      if (q > 0) b._items.add(it.sku)
    }
  }
  return [...out.values()].map(({ _items, _low, _lowWh, ...b }) => ({ ...b, qty: round2(b.qty), reserved: round2(b.reserved), available: round2(sku ? stockTotal([{ onHand: b.qty, committed: b.reserved }]).available : b.available),
    value: round2(b.value), lowValue: round2(b.lowValue), items: _items.size, lowItems: _low.size, okItems: [..._items].filter(k => !_low.has(k)).length, lowWhs: [..._lowWh].sort() }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** The items the chart's item picker offers (round 3): stock items only, by SKU. A service or non-stock item is never in
 *  stock, so its chart would always be empty. */
export function stockChartItems<I extends { sku: string; kind?: string }>(items: I[]): I[] {
  return items.filter(i => !i.kind).sort((a, b) => a.sku.localeCompare(b.sku))
}

/** Round 9: the note under the all-items chart, "1 item below reorder level, counted once in each branch" (it read "1 items"),
 *  with the Arabic count forms. */
export const lowItemsNote = (n: number) => tf('{items} below reorder level, counted once in each branch', { items: tCount(n, 'item', 'items') })
