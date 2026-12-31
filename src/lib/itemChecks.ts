/** Data checks on the item list (UX review 11 Dec, problem 14). They only point at records to look at; nothing is changed. */
import type { ItemUnit } from './types'
import { packInverted, packPriceProblem } from './units'

export interface ItemLike { sku: string; name: string; category?: string; price?: number; kind?: string; inactive?: boolean; uom?: string; uoms?: ItemUnit[] }
export interface ItemChecks {
  /** Stock items for sale with a list price of 0: an invoice line would start at 0. */
  noPrice: string[]
  /** A pack dearer per piece than a smaller unit, or cheaper than one of it (client rule, 27 Dec). */
  packPrices: string[]
  /** A pack the wrong way round: one PCS "holding" 1,000 CTN (UAT review, 31 Dec). */
  packsTurned: string[]
  /** Category names that differ only in capitals, e.g. STATIONERY and Stationery. */
  categoryClashes: string[][]
  /** Item names typed all in capitals, worth a second look for spelling (e.g. A4 WHITE PAPAER). */
  shouting: string[]
  /** Items whose name shares no word with anything else in its category but shares two or more words with two or more
   *  items of another category (e.g. an A4 paper filed under Lighting). A hint to look, never a change. */
  oddCategory: { sku: string; category: string; looksLike: string }[]
}
const allCaps = (s: string) => /[A-Z]{3,}/.test(s) && s === s.toUpperCase() && /[A-Z]/.test(s) && s.replace(/[^A-Za-z]/g, '').length >= 6
/** The checks for one list of items, worked out once: every item panel asks for them (stream J, BR-69). */
const checked = new WeakMap<readonly ItemLike[], { n: number; c: ItemChecks }>()
export function itemChecks(items: ItemLike[]): ItemChecks {
  const held = checked.get(items)
  if (held && held.n === items.length) return held.c
  const c = checksOf(items)
  checked.set(items, { n: items.length, c })
  return c
}
function checksOf(items: ItemLike[]): ItemChecks {
  const live = items.filter(i => !i.inactive)
  const noPrice = live.filter(i => !i.kind && !(Number(i.price) > 0)).map(i => i.sku)
  const byKey = new Map<string, Set<string>>()
  for (const i of live) { const c = (i.category ?? '').trim(); if (!c) continue; const k = c.toLowerCase(); const s = byKey.get(k) ?? new Set(); s.add(c); byKey.set(k, s) }
  const categoryClashes = [...byKey.values()].filter(s => s.size > 1).map(s => [...s].sort())
  const shouting = live.filter(i => allCaps(i.name)).map(i => i.sku)
  const packsTurned = live.filter(i => i.uoms?.length && packInverted(i.uom ?? '', i.uoms)).map(i => i.sku)
  const packPrices = live.filter(i => !packsTurned.includes(i.sku)).filter(i => i.uoms?.length && packPriceProblem(i.uom ?? '', Number(i.price) || 0, i.uoms)).map(i => i.sku)
  return { noPrice, packPrices, packsTurned, categoryClashes, shouting, oddCategory: oddCategory(live) }
}
const STOP = new Set(['and', 'with', 'for', 'the', 'pcs', 'set', 'pack', 'box', 'new', 'per', 'roll', 'size', 'type', 'mm', 'cm'])
const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 2 && /[a-z]/.test(w) && !STOP.has(w)))
function oddCategory(items: ItemLike[]): ItemChecks['oddCategory'] {
  // Stream J (BR-69): the same answer as comparing every item with every other one, worked out from an index of which
  // items each word appears in. With 50,000 items the pairwise comparison took over a minute on the item list and on
  // every item panel; the index takes a fraction of a second.
  const rows = items.filter(i => (i.category ?? '').trim()).map(i => { const cat = i.category!.trim(); return { i, cat, key: cat.toLowerCase(), w: words(i.name) } })
  /** word → the rows whose name has it (in list order) */
  const where = new Map<string, number[]>()
  /** category (lower case) → word → how many of its rows have that word */
  const perCat = new Map<string, Map<string, number>>()
  /** category (lower case) → its first row, which names it */
  const firstOf = new Map<string, number>()
  rows.forEach((r, k) => {
    if (!firstOf.has(r.key)) firstOf.set(r.key, k)
    const pc = perCat.get(r.key) ?? new Map<string, number>(); perCat.set(r.key, pc)
    for (const w of r.w) { const l = where.get(w); if (l) l.push(k); else where.set(w, [k]); pc.set(w, (pc.get(w) ?? 0) + 1) }
  })
  const out: ItemChecks['oddCategory'] = []
  rows.forEach((r, k) => {
    if (!r.w.size) return
    // another item in its own category shares a word with it: nothing to point at
    const own = perCat.get(r.key)!
    for (const w of r.w) if ((own.get(w) ?? 0) >= 2) return
    // the other categories: how many of their items share a word with this name, and which words; the first item met
    // in list order sets the order of categories with the same count, as before
    const hits = new Map<string, { n: Set<number>; w: Set<string>; first: number }>()
    for (const w of r.w) for (const o of where.get(w) ?? []) {
      if (o === k) continue
      const c = rows[o].key
      const h = hits.get(c) ?? { n: new Set<number>(), w: new Set<string>(), first: o }
      h.n.add(o); h.w.add(w); if (o < h.first) h.first = o; hits.set(c, h)
    }
    // two or more items there, and two or more different words in common: one shared word (like "way") is not enough
    const best = [...hits].filter(([, h]) => h.n.size >= 2 && h.w.size >= 2).sort((a, b) => b[1].n.size - a[1].n.size || a[1].first - b[1].first)[0]
    if (best) out.push({ sku: r.i.sku, category: r.cat, looksLike: rows[firstOf.get(best[0])!].cat })
  })
  return out
}
/** An item named like a discount ("DISCOUNT", "Trade rebate", "خصم"). As a sales line it ADDS its price: a document's
 *  discount is its Disc % column or its discount box, never an item (UAT 24 Dec: a DISCOUNT line of 10 made the invoice
 *  10 higher). The line says so; nothing is refused or changed. */
export const namedLikeDiscount = (it?: { name: string; sku?: string } | null) => !!it && /(^|[^\p{L}])(discounts?|rebates?|خصم|الخصم|حسم)([^\p{L}]|$)/iu.test(`${it.sku ?? ''} ${it.name}`)
/** What one item needs looked at, for its own panel. */
export function itemAttention(item: ItemLike, all: ItemLike[]): string[] {
  const c = itemChecks(all)
  const out: string[] = []
  if (c.noPrice.includes(item.sku)) out.push('No list price: new invoice lines start at 0 and the margin cannot be worked out')
  if (c.packsTurned.includes(item.sku)) out.push(packInverted(item.uom ?? '', item.uoms, undefined, true)?.text ?? '')
  if (c.packPrices.includes(item.sku)) out.push(packPriceProblem(item.uom ?? '', Number(item.price) || 0, item.uoms)?.text ?? '')
  const odd = c.oddCategory.find(o => o.sku === item.sku)
  if (odd) out.push(`Category may be wrong: filed under ${odd.category}, but its name matches items in ${odd.looksLike}`)
  if (c.shouting.includes(item.sku)) out.push('Name is in capitals: check the spelling')
  return out
}

/** A name typed all in capitals, shown in the same case as the others (review 11 Dec, batch 6: "STATIONERY" beside
 *  "Lighting"). Display only: the stored name is not changed. Words of five letters or more lose their capitals
 *  ("STATIONERY" → "Stationery"); short words stay as typed, since they are often codes (LED, MCB, PVC, HVAC). A name
 *  with any small letter is left exactly as it is. */
export function displayCase(s: string | undefined | null): string {
  const v = s ?? ''
  if (!/[A-Z]/.test(v) || /[a-z]/.test(v) || v.replace(/[^A-Z]/g, '').length < 5) return v
  return v.replace(/[A-Z]{5,}/g, w => w[0] + w.slice(1).toLowerCase())
}

/**
 * Round 2 (11 Dec, item 6): a service or non-stock item is never in stock, so it takes no stock category, no transfer and no
 * purchase order (the server orders and moves stock items only). A stock item (no kind) keeps all of them.
 */
export const isStockItem = (it?: { kind?: string } | null) => !!it && !it.kind
/** The fields the item form asks for before it saves on the server. */
export function itemRequired(f: { sku: string; name: string; uom: string; category: string; kind?: string; catalogue?: boolean; }): [string, string][] {
  // Owner's choice, 22 Dec (changes BRD v1.3 BR-84): on the catalogue (server) form Brand is optional for every item, like
  // Category. An item saved without one shows as "No brand" in the reports. One SKU / Part Number.
  if (f.catalogue) return [['SKU / Part Number', f.sku], ['Item name', f.name], ['Stock unit', f.uom]]
  return [['SKU', f.sku], ['Item name', f.name], ['Stock unit', f.uom], ...(f.kind ? [] : [['Stock category', f.category] as [string, string]])]
}
/** Round 3 (UAT retest): the items a stock transfer's item picker and scanner offer: stock items only, since a service or
 *  non-stock item is never in a warehouse to move (the same test that hides Transfer on its panel). */
export const transferable = (it?: { kind?: string } | null) => isStockItem(it)

/**
 * Round 3: what a new item form starts with. No stock category or group is chosen (it used to start on Lighting / Indoor
 * Lighting), unless the form was opened from a category, which passes it. The name starts as what was typed when the item was
 * created from a line.
 */
export function newItemStart(o: { typed?: string; category?: string; group?: string } = {}) {
  return { sku: '', name: o.typed?.trim() ?? '', barcode: '', uom: 'PCS', cost: 0, price: 0, reorderLevel: 10, category: o.category ?? '', group: o.category ? o.group ?? '' : '' }
}
/** The item form's stock-only fields (Reorder level, Shelf / bin) show for a stock item only (round 3: Shelf / bin still
 *  showed for a service). */
export const showsStockFields = (kind?: string) => !kind

/**
 * Round 6: a status chip in sentence case, as most statuses already are ("Partly delivered"), so "In Transit" and
 * "Partially Received" read "In transit" and "Partially received". Display only: the stored status is unchanged. Only a
 * status written wholly in title case (every word one capital, then small letters) changes; one word, codes (OK, VAT) and
 * statuses already in sentence case, or naming something ("Sent to Tally"), stay as they are.
 */
export function statusCase(s: string): string {
  const w = s.split(' ')
  // BR-95: a word in brackets counts as a word ("Closed (Billed)" reads "Closed (billed)")
  if (w.length < 2 || !w.every(x => /^\(?[A-Z][a-z]+\)?$/.test(x))) return s
  return [w[0], ...w.slice(1).map(x => x.toLowerCase())].join(' ')
}

/** Round 6: the Stock group filter's choices: each group once, without the blank of items that have no group. */
export function stockGroupOptions(items: { category?: string; group?: string }[], category = 'all'): string[] {
  return [...new Set(items.filter(i => category === 'all' || i.category === category).map(i => i.group ?? '').filter(g => g.trim() !== ''))]
}

/** Round 8 item 13: the categories a Category filter offers, each once and never a blank choice for items with no
 *  category; the filter's own "All categories" stays its first option. */
export function categoryOptions(items: { category?: string }[]): string[] {
  return [...new Set(items.map(i => i.category ?? '').filter(c => c.trim() !== ''))]
}
