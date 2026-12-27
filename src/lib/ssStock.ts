/* What each item row of a dropdown says about stock, and the box beside the list with the purchases the highlighted item is
 * left from (client, 26 Dec: "show it in the drop down itself"). The list (components/SelectSearch) is drawn outside the app,
 * so it cannot read the books, the user's branches or permissions: the app hands it a reader for the rows, and fills the box
 * the list marks (components/ItemBatches, SelectSearchBatchesHost). */
export interface StoreStock { wh: string; name: string; onHand: number; avail: number }
export interface RowStock { stocked: boolean; uom: string; onHand: number; avail: number; /** the stores that hold it, the most available first */ stores: StoreStock[] }
export type StockReader = (sku: string, wh?: string) => RowStock | null
export interface BatchSlot { el: HTMLElement; sku: string; wh?: string }

function holder<T>(same: (a: T, b: T) => boolean) {
  let now: T | null = null
  const subs = new Set<() => void>()
  return {
    get: () => now,
    set: (next: T | null) => { if (now === next || (now && next && same(now, next))) return; now = next; subs.forEach(f => f()) },
    subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f) } },
  }
}
/** Reads an item's stock for its row; null where the user may not see stock. */
export const stockReader = holder<StockReader>((a, b) => a === b)
/** The box to fill with the highlighted item's purchases; none while no item list is open. */
export const batchSlot = holder<BatchSlot>((a, b) => a.el === b.el && a.sku === b.sku && a.wh === b.wh)
/** The stores named on a row: the document's own store first even when it is empty, then the fullest, up to `most`. */
export function rowStores(s: RowStock, wh: string | undefined, most = 4): { shown: StoreStock[]; more: number } {
  const all = [...s.stores].sort((a, b) => Number(b.wh === wh) - Number(a.wh === wh) || b.avail - a.avail)
  return { shown: all.slice(0, most), more: Math.max(0, all.length - most) }
}
