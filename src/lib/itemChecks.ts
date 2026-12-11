/** Data checks on the item list (UX review 11 Dec, problem 14). They only point at records to look at; nothing is changed. */
export interface ItemLike { sku: string; name: string; category?: string; price?: number; kind?: string; inactive?: boolean }
export interface ItemChecks {
  /** Stock items for sale with a list price of 0: an invoice line would start at 0. */
  noPrice: string[]
  /** Category names that differ only in capitals, e.g. STATIONERY and Stationery. */
  categoryClashes: string[][]
  /** Item names typed all in capitals, worth a second look for spelling (e.g. A4 WHITE PAPAER). */
  shouting: string[]
}
const allCaps = (s: string) => /[A-Z]{3,}/.test(s) && s === s.toUpperCase() && /[A-Z]/.test(s) && s.replace(/[^A-Za-z]/g, '').length >= 6
export function itemChecks(items: ItemLike[]): ItemChecks {
  const live = items.filter(i => !i.inactive)
  const noPrice = live.filter(i => !i.kind && !(Number(i.price) > 0)).map(i => i.sku)
  const byKey = new Map<string, Set<string>>()
  for (const i of live) { const c = (i.category ?? '').trim(); if (!c) continue; const k = c.toLowerCase(); const s = byKey.get(k) ?? new Set(); s.add(c); byKey.set(k, s) }
  const categoryClashes = [...byKey.values()].filter(s => s.size > 1).map(s => [...s].sort())
  const shouting = live.filter(i => allCaps(i.name)).map(i => i.sku)
  return { noPrice, categoryClashes, shouting }
}
