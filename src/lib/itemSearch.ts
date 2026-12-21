import type { CatNode, Item } from './types'
import { api } from './server'
import { wordFound } from './searchWords'

/* Universal item search for the item picker (BRD v1.2, BR-22 to BR-25, BR-64). In the server build the search runs on the
   server (GET /api/item-search), so the browser never needs the whole item list to find an item. The browser demo searches
   its own items with the same rules. */

export type PickCtx = 'sell' | 'buy' | 'stock'
export interface PickQuery {
  q: string; ctx: PickCtx
  brands: string[]; cat: string | null
  /** attribute name → the values chosen (any of them) */
  attrs: Record<string, string[]>
  wh?: string | null
  limit: number; offset: number
}
export interface PickUnit { uom: string; factor: number; price: number | null }
export interface PickItem {
  sku: string; name: string; brand: string; uom: string; kind: string
  catId: string | null; catPath: string; attrs: Record<string, string>
  barcode: string | null; partNumber: string; oldCode: string | null
  salePrice: number; buyUom: string | null; sellUom: string | null; variantOf: string | null
  units: PickUnit[]
  /** null: not a stock item (a service), so no stock to show */
  available: number | null
  /** the code typed is this item's own code or barcode */
  exact: boolean
  /** the barcode typed is a pack's: that pack */
  scannedUom: string | null
  /** what each store the user works in holds (stock items, on the server): 21 Dec */
  byWh?: { wh: string; name: string; qty: number }[] | null
  /** how often this company used the item on this kind of document: the most used come first */
  usedTimes?: number
}
export interface FacetValue { value: string; label?: string; count: number }
export interface Facet { key: string; label: string; values: FacetValue[] }
export interface PickResult { total: number; items: PickItem[]; facets: Facet[]
  /** nothing matched the words as typed: these corrected words were searched instead (21 Dec) */
  correctedQ?: string
}

export const words = (q: string) => q.toLowerCase().normalize('NFKC').split(/\s+/).filter(Boolean).slice(0, 8)
const compact = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, '')

/** Whether two searches are about different things: no word of the new one starts or contains a word of the old one.
 *  The picker then clears the filters of the old search (they no longer apply); the basket stays. */
export function unrelated(prev: string, next: string) {
  const a = words(prev), b = words(next)
  if (!a.length || !b.length) return false
  return !b.some(w => a.some(o => w.startsWith(o) || o.startsWith(w)))
}

export async function searchItems(server: boolean, local: LocalSource, q: PickQuery): Promise<PickResult> {
  if (server) {
    const s = { q: q.q, ctx: q.ctx, brands: q.brands, cat: q.cat, attrs: q.attrs, wh: q.wh ?? null, limit: q.limit, offset: q.offset }
    return api<PickResult>('GET', `/item-search?s=${encodeURIComponent(JSON.stringify(s))}`)
  }
  return searchLocal(local, q)
}

export interface MatchRow { row: number; code: string; qty: number; uom: string | null; status: 'matched' | 'notFound' | 'notAllowed' | 'several' | 'badUnit'; sku?: string; name?: string; reason?: string; candidates?: { sku: string; name: string }[] }
export async function matchRows(server: boolean, local: LocalSource, ctx: PickCtx, rows: { code: string; qty?: number; uom?: string }[]): Promise<MatchRow[]> {
  if (server) return (await api<{ rows: MatchRow[] }>('POST', '/item-search/match', { ctx, rows })).rows
  return rows.map((r, n) => matchLocal(local, ctx, r, n + 1))
}

/** Rows copied from Excel (or any sheet): code or name, then quantity, then unit, split by tabs, or by commas or
 *  semicolons. A first row of headings (no number in the quantity column) is left out. */
export function parsePaste(text: string): { code: string; qty?: number; uom?: string }[] {
  const lines = text.replace(/\r/g, '').split('\n').map(l => l.trim()).filter(Boolean)
  const rows = lines.map(l => (l.includes('\t') ? l.split('\t') : l.split(/[;,](?=(?:[^"]*"[^"]*")*[^"]*$)/)).map(c => c.trim().replace(/^"|"$/g, '')))
  const out = rows.map(c => {
    const qty = c[1] != null && c[1] !== '' ? Number(c[1].replace(/,/g, '')) : undefined
    return { code: c[0] ?? '', qty: qty != null && Number.isFinite(qty) ? qty : undefined, uom: c[2] || undefined, headed: c[1] != null && c[1] !== '' && !Number.isFinite(qty) }
  })
  if (out[0]?.headed) out.shift()
  return out.slice(0, 500).map(({ headed: _h, ...r }) => r)
}

// ---- the demo's own search, with the same rules ---------------------------------------------------------------------

export interface LocalSource { items: Item[]; nodes: CatNode[]; stockOf?: (sku: string) => number | undefined }

function pathOf(nodes: CatNode[], id: string | undefined, it: Item) {
  if (id) { const n = nodes.find(x => x.id === id); if (n?.path) return n.path }
  return [it.category, it.group].filter(Boolean).join(' › ')
}
function attrsOf(it: Item): Record<string, string> {
  const base: Record<string, string> = {}
  if (it.color) base.Colour = it.color
  if (it.size) base.Size = it.size
  return { ...base, ...(it.spec ?? {}), ...(!it.spec && it.attrs ? it.attrs : {}) }
}
function docOf(it: Item, path: string) {
  const a = attrsOf(it)
  return [it.sku, it.name, it.partNumber, it.oldCode, it.barcode, ...(it.uoms ?? []).map(u => u.barcode), it.brand, it.finish, it.itemType, path,
    ...Object.entries(a).flatMap(([k, v]) => [k, v]), ...[it.sku, it.partNumber, it.oldCode].filter(Boolean).map(c => compact(c!)),
    compact(it.name)].filter(Boolean).join(' ').toLowerCase()
}
const valid = (it: Item, ctx: PickCtx) => !it.inactive && !it.hasVariants && (ctx !== 'stock' || !it.kind)

export function searchLocal(src: LocalSource, q: PickQuery): PickResult {
  const ws = words(q.q), full = ws.join(' ')
  const sub = (id: string) => { const out = [id]; for (let i = 0; i < out.length; i++) out.push(...src.nodes.filter(n => n.parentId === out[i]).map(n => n.id)); return out }
  const catIds = q.cat ? new Set(sub(q.cat)) : null
  const catKey = (it: Item) => it.catId ?? (it.category ? `cat:${it.category}` : '')
  const rows = src.items.filter(it => valid(it, q.ctx)).map(it => {
    const path = pathOf(src.nodes, it.catId, it)
    const doc = docOf(it, path)
    return { it, path, attrs: attrsOf(it), doc, flat: compact(doc) }
  }).filter(r => ws.every(w => { const c = compact(w); return r.doc.includes(w) || (!!c && c !== w && r.doc.includes(c)) || wordFound({ text: r.doc, flat: r.flat }, w) }))
  const lower = (vs: string[]) => vs.map(v => v.toLowerCase())
  const pass = (r: typeof rows[number], except?: string) =>
    (except === 'brand' || !q.brands.length || lower(q.brands).includes((r.it.brand ?? '').toLowerCase()))
    && (except === 'cat' || !catIds || catIds.has(catKey(r.it)) || (q.cat?.startsWith('cat:') && q.cat === catKey(r.it)))
    && Object.entries(q.attrs).every(([k, vs]) => except === `a:${k}` || !vs.length || lower(vs).includes((r.attrs[k] ?? '').toLowerCase()))
  const rank = (it: Item) => {
    if (!full) return 3
    const codes = [it.sku, it.barcode, it.partNumber, it.oldCode, ...(it.uoms ?? []).map(u => u.barcode)].filter(Boolean).map(c => c!.toLowerCase())
    if (codes.includes(full)) return 0
    if (it.sku.toLowerCase().startsWith(full) || it.name.toLowerCase().startsWith(full)) return 1
    return it.name.toLowerCase().includes(full) ? 2 : 3
  }
  const hits = rows.filter(r => pass(r)).sort((a, b) => rank(a.it) - rank(b.it) || a.it.name.localeCompare(b.it.name) || a.it.sku.localeCompare(b.it.sku))
  const items: PickItem[] = hits.slice(q.offset, q.offset + q.limit).map(({ it, path, attrs }) => ({
    sku: it.sku, name: it.name, brand: it.brand ?? '', uom: it.uom, kind: it.kind ?? 'stock', catId: catKey(it) || null, catPath: path, attrs,
    barcode: it.barcode || null, partNumber: it.partNumber ?? '', oldCode: it.oldCode ?? null, salePrice: it.price, buyUom: it.buyUom ?? null, sellUom: it.sellUom ?? null,
    variantOf: it.variantOf ?? null, units: (it.uoms ?? []).map(u => ({ uom: u.uom, factor: u.factor, price: u.price ?? null })),
    available: it.kind ? null : src.stockOf?.(it.sku) ?? null, exact: rank(it) === 0,
    scannedUom: (it.uoms ?? []).find(u => u.barcode && u.barcode.toLowerCase() === full)?.uom ?? null,
  }))
  const count = (except: string, key: (r: typeof rows[number]) => string[]) => {
    const m = new Map<string, { value: string; count: number }>()
    for (const r of rows) if (pass(r, except)) for (const v of key(r)) { if (!v) continue; const k = v.toLowerCase(); const e = m.get(k) ?? { value: v, count: 0 }; e.count++; m.set(k, e) }
    return [...m.values()].sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
  }
  const facets: Facet[] = []
  const brands = count('brand', r => [r.it.brand ?? ''])
  if (brands.length > 1 || q.brands.length) facets.push({ key: 'brand', label: 'Brand', values: brands.slice(0, 40) })
  const cats = count('cat', r => [catKey(r.it)]).map(v => ({ ...v, label: v.value.startsWith('cat:') ? v.value.slice(4) : pathOf(src.nodes, v.value, {} as Item) }))
  if (cats.length > 1 || q.cat) facets.push({ key: 'cat', label: 'Category', values: cats.slice(0, 40) })
  const keys = new Set(rows.flatMap(r => Object.keys(r.attrs)))
  const af = [...keys].map(k => ({ key: `a:${k}`, label: k, values: count(`a:${k}`, r => [r.attrs[k] ?? '']).slice(0, 30) }))
    .filter(f => f.values.length > 1 || (q.attrs[f.label]?.length ?? 0) > 0)
    .sort((a, b) => b.values.reduce((t, v) => t + v.count, 0) - a.values.reduce((t, v) => t + v.count, 0)).slice(0, 12)
  facets.push(...af)
  return { total: hits.length, items, facets }
}

function matchLocal(src: LocalSource, ctx: PickCtx, r: { code: string; qty?: number; uom?: string }, row: number): MatchRow {
  const code = r.code.trim(), c = code.toLowerCase(), qty = r.qty && r.qty > 0 ? r.qty : 1
  const base = { row, code, qty, uom: r.uom?.trim().toUpperCase() || null }
  if (!code) return { ...base, status: 'notFound', reason: 'No code or name on this row' }
  let it: Item | undefined, uom: string | null = null
  for (const x of src.items) {
    if (x.sku.toLowerCase() === c || (x.barcode && x.barcode.toLowerCase() === c) || (x.partNumber && x.partNumber.toLowerCase() === c) || (x.oldCode && x.oldCode.toLowerCase() === c) || x.name.toLowerCase() === c) { it = x; break }
    const u = x.uoms?.find(y => y.barcode && y.barcode.toLowerCase() === c)
    if (u) { it = x; uom = u.uom; break }
  }
  if (!it) {
    const res = searchLocal(src, { q: code, ctx, brands: [], cat: null, attrs: {}, limit: 5, offset: 0 })
    if (res.items.length === 1) it = src.items.find(x => x.sku === res.items[0]!.sku)
    else if (res.items.length > 1) return { ...base, status: 'several', reason: `${res.total} items match`, candidates: res.items.map(i => ({ sku: i.sku, name: i.name })) }
    else return { ...base, status: 'notFound', reason: 'No item has this code or these words' }
  }
  if (!it) return { ...base, status: 'notFound', reason: 'No item has this code or these words' }
  const why = it.inactive ? 'This item is switched off' : it.hasVariants ? 'This is a product family: pick one of its variants' : ctx === 'stock' && it.kind ? 'A service or non-stock item cannot be moved between stores' : ''
  if (why) return { ...base, sku: it.sku, name: it.name, status: 'notAllowed', reason: why }
  const u = base.uom ?? uom
  if (u && u !== it.uom && !it.uoms?.some(x => x.uom === u)) return { ...base, sku: it.sku, name: it.name, status: 'badUnit', reason: `${it.sku} is not kept in ${u}` }
  return { ...base, uom: u, sku: it.sku, name: it.name, status: 'matched' }
}

// ---- who each item was bought from, and the prices paid -------------------------------------------------------------

/** One supplier of an item: the last price paid (net, per stock unit, base currency), when and on which document, the
 *  lowest price paid and how many times. Purchase prices are cost: purchasing and finance only. */
export interface SupplierPrice {
  supplierId: string; supplierName: string
  lastDate: string; lastDocNo: string; lastDocType: 'purchase_order' | 'purchase_bill'
  lastPrice: string; lastPriceDoc: string | null; currency: string
  lowestPrice: string; times: number
}
export interface BuySource { pos: { no: string; date: string; supplierId: string; cancelled?: true; status?: string; lines: { sku: string; qty: number; cost: number; netUnit?: number }[] }[]; suppliers: { id: string; name: string }[] }

export async function supplierPrices(server: boolean, local: BuySource, skus: string[]): Promise<Record<string, SupplierPrice[]>> {
  if (!skus.length) return {}
  if (server) return (await api<{ items: Record<string, SupplierPrice[]> }>('GET', `/item-search/suppliers?skus=${encodeURIComponent(skus.join(','))}`)).items
  // the demo: its purchase orders
  const out: Record<string, SupplierPrice[]> = {}
  const want = new Set(skus)
  const seen = new Map<string, SupplierPrice>()
  const pos = [...local.pos].filter(p => !p.cancelled).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.no.localeCompare(a.no)))
  for (const po of pos) for (const l of po.lines) {
    if (!want.has(l.sku) || l.qty <= 0) continue
    const price = l.netUnit ?? l.cost, key = `${l.sku}|${po.supplierId}`
    const cur = seen.get(key)
    if (cur) { cur.times++; if (price < Number(cur.lowestPrice)) cur.lowestPrice = price.toFixed(4); continue }
    const row: SupplierPrice = { supplierId: po.supplierId, supplierName: local.suppliers.find(s => s.id === po.supplierId)?.name ?? po.supplierId, lastDate: po.date, lastDocNo: po.no,
      lastDocType: 'purchase_order', lastPrice: price.toFixed(4), lastPriceDoc: null, currency: '', lowestPrice: price.toFixed(4), times: 1 }
    seen.set(key, row); (out[l.sku] ??= []).push(row)
  }
  return out
}
