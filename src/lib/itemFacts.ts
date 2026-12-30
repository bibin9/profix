import { toPlain } from './richText'
import type { Item } from './types'

/** What a document line says about its item under the name (client list 23 Dec, QT-05 and CR-07). The code on the line is
 *  the SKU / Part Number; the maker's own part number shows when it is another one. `desc` is the description typed on the
 *  document's own line (25 Dec): it is shown in place of the item master's. A description that only repeats the name says nothing.
 *  `description` is its words alone, for lists, search and exports; `rich` is the text as it is kept, with its bold words and lists, for paper. */
export function itemFactsOf(it: Pick<Item, 'sku' | 'name' | 'brand' | 'partNumber' | 'description' | 'spec'> | undefined, desc?: string | null): { brand: string; part: string; description: string; rich: string } {
  const own = (s: string | null | undefined) => { const v = s?.trim() ?? ''; return v && toPlain(v).toLowerCase() !== it?.name.trim().toLowerCase() ? v : '' }
  // an item filed with Brand as one of its category's values, and no brand of its own, shows that value
  const brand = it?.brand?.trim() || Object.entries(it?.spec ?? {}).find(([k]) => k.toLowerCase() === 'brand')?.[1]?.trim() || '', part = it?.partNumber?.trim() ?? '', rich = own(desc) || own(it?.description)
  return { brand, part: part && part.toLowerCase() !== it!.sku.toLowerCase() ? part : '', description: toPlain(rich), rich }
}
/** Delivered lines with the description their order line carries, for the delivery note's paper. */
export const lineDescs = <T extends { sku: string }>(lines: T[], order: { sku: string; desc?: string }[]): (T & { desc?: string })[] =>
  lines.map(l => ({ ...l, desc: (l as { desc?: string }).desc ?? order.find(o => o.sku === l.sku)?.desc }))
/** The brand and the description as two columns of a list. */
export const itemWords = (it: Parameters<typeof itemFactsOf>[0]) => { const f = itemFactsOf(it); return { brand: f.brand || '—', description: f.description || '—' } }
