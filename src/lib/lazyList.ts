import { itemFindText } from './itemFind'
import type { CatNode } from './types'
/**
 * Stream J (BR-35, BR-50, BR-69): dropdowns with thousands of options (50,000 items in the large-data test).
 *
 * Every option of every item dropdown used to be in the page. With 50,000 items that made each step that measures the screen
 * about 40 times slower (a chart, a table, a popup), so pages with an item dropdown took seconds to draw. A long list now keeps
 * only the chosen option in the page (components/LazyOptions) and hands the whole list to the dropdown search (SelectSearch),
 * which shows it, searches it and picks from it as before. A list shorter than LAZY_FROM is drawn as it always was.
 */
export const LAZY_FROM = 1000
export interface LazyOption { value: string; label: string; /** more words the dropdown search finds the option by, not shown (an item's SKU and barcodes, 17 Dec) */ keys?: string
  /** still more words it is found by, not shown and never put first (an item's brand, category, attributes: 18 Dec) */ find?: string }
const lists = new WeakMap<HTMLSelectElement, LazyOption[]>()
/** The whole list behind a long dropdown, or undefined for an ordinary one. */
export const lazyListOf = (el: HTMLSelectElement) => lists.get(el)
export const handLazyList = (el: HTMLSelectElement, options: LazyOption[]) => { lists.set(el, options) }
/** Marks the place in the dropdown where the long list goes; the option shown for the chosen value carries data-lazy-cur. */
export const LAZY_MARK = '__lazy_list__'

/** Item options in the forms the dropdowns use: "SKU · Name" (dot), "SKU Name" (space), the SKU alone (sku), or the SKU and
 *  the name cut to a length (clip). Made once per item list and form, so a form typed into does not rebuild 50,000 of them. */
export type ItemFormat = 'dot' | 'space' | 'sku' | { clip: number }
const madeFor = new WeakMap<readonly { sku: string; name: string }[], Map<string, LazyOption[]>>()
export function itemOptions(items: readonly { sku: string; name: string }[], format: ItemFormat = 'dot', nodes?: readonly CatNode[]): LazyOption[] {
  const key = (typeof format === 'string' ? format : `clip${format.clip}`) + (nodes?.length ? `:${nodes.length}` : '')
  const held = madeFor.get(items) ?? new Map<string, LazyOption[]>()
  madeFor.set(items, held)
  const had = held.get(key)
  if (had && had.length === items.length) return had
  const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
  const made = items.map(i => ({ value: i.sku, label: format === 'sku' ? i.sku : format === 'space' ? `${i.sku} ${i.name}` : format === 'dot' ? `${i.sku} · ${i.name}` : `${i.sku} · ${clip(i.name, format.clip)}`, find: itemFindText(i, nodes) || undefined }))
  held.set(key, made)
  return made
}
