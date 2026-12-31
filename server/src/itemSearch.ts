import type { Tx } from './db.js'
import type { Principal } from './access.js'
import { nodes, pathOf, subtree } from './catalogue.js'
import { availableTotal } from './backorders.js'

/* Universal item search (BRD v1.2, BR-22 to BR-25 and BR-64), on the server so it copes with any number of items.
   Every word typed must appear somewhere in the item's search text (migration 094), in any order and any case.
   Exact code and barcode matches come first. Only final, active items that the transaction may take are found:
   never a product family (its variants are), never a switched-off item, and on a stock-only document never a
   service or non-stock item. Filters (brand, category, attributes) are worked out from what matched. */

export type SearchCtx = 'sell' | 'buy' | 'stock'
export interface SearchIn {
  q?: string; ctx: SearchCtx
  brands?: string[]; cat?: string | null
  /** attribute name → the values chosen (any of them) */
  attrs?: Record<string, string[]>
  /** the document's store: stock shown is what that store has, else every store the user works in */
  wh?: string | null
  limit: number; offset: number
}
export interface FacetValue { value: string; label?: string; count: number }
export interface Facet { key: string; label: string; values: FacetValue[] }

/** Lower case, single spaces, at most 8 words. */
export const words = (q: string | undefined) => (q ?? '').toLowerCase().normalize('NFKC').split(/\s+/).filter(Boolean).slice(0, 8)
const likeSafe = (s: string) => s.replace(/[\\%_]/g, m => '\\' + m)
const compact = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, '')
/** The other spellings a typed word is found by: the same rules as the screens (src/lib/searchWords). */
export function wordForms(w: string): string[] {
  const out = [w]
  const add = (x: string) => { if (x && !out.includes(x)) out.push(x) }
  if (/\p{L}{3,}$/u.test(w)) {
    if (w.endsWith('ies') && w.length > 4) add(w.slice(0, -3) + 'y')
    if (/(ses|xes|zes|ches|shes)$/.test(w)) add(w.slice(0, -2))
    if (w.endsWith('s') && !w.endsWith('ss')) add(w.slice(0, -1))
  }
  const u = /^(\d+(?:[.,]\d+)?)(mm|cm|m|ml|ltr|lt|l|kg|gm|g|gsm|mg|w|kw|v|a|mah|in|inch|ft|pcs|pc)$/.exec(w)
  if (u) add(u[1]!.replace(',', '.'))
  return out
}

/** The attributes an item is filtered by: its own attribute values, and its colour and size where it has no such attribute. */
const ATTRS = `(jsonb_strip_nulls(jsonb_build_object('Colour', NULLIF(i.color, ''), 'Size', NULLIF(i.size, ''))) || COALESCE(i.spec, '{}'::jsonb))`

class Sql {
  params: unknown[] = []
  p(v: unknown) { this.params.push(v); return `$${this.params.length}` }
}

/** The conditions every search applies, with every filter but `except` (a filter's own list leaves itself out). */
function where(s: Sql, companyId: string, inp: SearchIn, catIds: string[] | null, except?: string) {
  const out: string[] = [`i.company_id = ${s.p(companyId)}`, 'i.active', 'NOT i.has_variants']
  if (inp.ctx === 'stock') out.push(`i.kind = 'stock'`)
  for (const w of words(inp.q)) {
    const c = compact(w)
    const one = `i.search_doc LIKE ${s.p('%' + likeSafe(w) + '%')}`
    const any = [c && c !== w ? `(${one} OR i.search_doc LIKE ${s.p('%' + likeSafe(c) + '%')})` : one]
    // 18 Dec: a plural ("pens"), a number with its unit ("0.7mm") or a word run together ("ballpen" for the category
    // "Ball Pen") is found too. Only widens: what was found before still is.
    for (const f of wordForms(w).slice(1)) any.push(`i.search_doc LIKE ${s.p('%' + likeSafe(f) + '%')}`)
    for (const f of wordForms(w)) { const fc = compact(f); if (fc.length > 1 && !/^[\d.,]+$/.test(f)) any.push(`regexp_replace(i.search_doc, '[^[:alnum:]]', '', 'g') LIKE ${s.p('%' + likeSafe(fc) + '%')}`) }
    out.push(any.length > 1 ? `(${any.join(' OR ')})` : any[0]!)
  }
  if (inp.brands?.length && except !== 'brand') out.push(`lower(i.brand) = ANY(${s.p(inp.brands.map(b => b.toLowerCase()))}::text[])`)
  if (catIds && except !== 'cat') out.push(`i.cat_id = ANY(${s.p(catIds)}::text[])`)
  for (const [k, vs] of Object.entries(inp.attrs ?? {}))
    if (vs.length && except !== `a:${k}`) out.push(`lower(${ATTRS} ->> ${s.p(k)}::text) = ANY(${s.p(vs.map(v => v.toLowerCase()))}::text[])`)
  return out.join(' AND ')
}

/* Smart search (21 Dec, "make it very easy for users to find the items"): on top of the search above,
   - the items this company uses most on this kind of document come first among equally good matches, so an empty
     search opens on the everyday items;
   - a word with a typing mistake is corrected when nothing matches as typed ("cabel" finds cable), and the screen says so;
   - each stock item carries what every store the user works in holds, not only the total. */
export async function searchItems(tx: Tx, p: Principal, inp: SearchIn) {
  const first = await searchOnce(tx, p, inp)
  if (first.total > 0 || inp.offset > 0) return first
  const ws = words(inp.q)
  if (!ws.length) return first
  const fixed = await correctWords(tx, p.companyId, ws)
  if (!fixed) return first
  const again = await searchOnce(tx, p, { ...inp, q: fixed })
  return again.total > 0 ? { ...again, correctedQ: fixed } : first
}

/** How often each item was used on this kind of document: sales lines, purchase lines, or stock moves. */
const USED: Record<SearchCtx, string> = {
  sell: `SELECT sku, count(*)::int AS n FROM (SELECT sku FROM sales_invoice_line WHERE company_id = $C UNION ALL SELECT sku FROM sales_line WHERE company_id = $C) x GROUP BY sku`,
  buy: `SELECT sku, count(*)::int AS n FROM (SELECT sku FROM purchase_order_line WHERE company_id = $C UNION ALL SELECT sku FROM purchase_bill_line WHERE company_id = $C AND sku IS NOT NULL) x GROUP BY sku`,
  stock: `SELECT sku, count(*)::int AS n FROM stock_move WHERE company_id = $C GROUP BY sku`,
}

/** The words items are found by, per company, kept a minute (one read of every item's search text). */
const vocab = new Map<string, { at: number; words: Map<string, number> }>()
async function vocabulary(tx: Tx, companyId: string) {
  const hit = vocab.get(companyId)
  if (hit && Date.now() - hit.at < 60_000) return hit.words
  const rows = (await tx.query<{ w: string; n: number }>(
    `SELECT w, count(*)::int AS n FROM item i, regexp_split_to_table(i.search_doc, '[[:space:]]+') AS w
      WHERE i.company_id = $1 AND i.active AND length(w) BETWEEN 2 AND 40 GROUP BY w`, [companyId])).rows
  const m = new Map(rows.map(r => [r.w, r.n]))
  vocab.set(companyId, { at: Date.now(), words: m })
  return m
}
/** Edit distance with a swap of two letters counted as one (restricted Damerau-Levenshtein), stopping early past `max`. */
export function typoDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 0; j <= b.length; j++) d[0]![j] = j
  for (let i = 1; i <= a.length; i++) {
    let low = Infinity
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + c)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1)
      d[i]![j] = v; if (v < low) low = v
    }
    if (low > max) return max + 1
  }
  return d[a.length]![b.length]!
}
/** The typed words with each one that no item has replaced by the closest word items do have, or null when none changes. */
export function correctWith(ws: string[], vocab: Map<string, number>): string | null {
  const all = [...vocab.keys()]
  let changed = false
  const out = ws.map(w => {
    // numbers, codes and very short words are never guessed at
    if (w.length < 3 || /\d/.test(w)) return w
    if (all.some(v => v.includes(w))) return w
    const max = w.length <= 4 ? 1 : 2
    let best: string | null = null, bestD = max + 1, bestN = 0
    for (const v of all) {
      if (/\d/.test(v) || v.length < 3) continue
      const dd = typoDistance(w, v, max)
      if (dd < bestD || (dd === bestD && (vocab.get(v) ?? 0) > bestN)) { best = v; bestD = dd; bestN = vocab.get(v) ?? 0 }
    }
    if (best && bestD <= max) { changed = true; return best }
    return w
  })
  return changed ? out.join(' ') : null
}
async function correctWords(tx: Tx, companyId: string, ws: string[]) {
  return correctWith(ws, await vocabulary(tx, companyId))
}

async function searchOnce(tx: Tx, p: Principal, inp: SearchIn) {
  const all = await nodes(tx, p.companyId)
  const catIds = inp.cat ? subtree(all, inp.cat) : null
  const branches = p.branches === 'all' ? null : p.branches
  const full = words(inp.q).join(' ')

  // results, best first
  const s = new Sql()
  const cond = where(s, p.companyId, inp, catIds)
  const q = s.p(full)
  const wh = s.p(inp.wh ?? null), br = s.p(branches)
  const lim = s.p(inp.limit), off = s.p(inp.offset)
  const rows = (await tx.query(
    `SELECT i.sku, i.name, i.brand, i.uom, i.kind, i.cat_id AS "catId", ${ATTRS} AS attrs, i.barcode, i.part_number AS "partNumber", i.old_code AS "oldCode",
            i.sale_price AS "salePrice", i.buy_uom AS "buyUom", i.sell_uom AS "sellUom", i.variant_of AS "variantOf",
            COALESCE((SELECT json_agg(json_build_object('uom', u.uom, 'factor', u.factor, 'price', u.price) ORDER BY u.factor)
                        FROM item_unit u WHERE u.company_id = i.company_id AND u.sku = i.sku), '[]') AS units,
            CASE WHEN i.kind <> 'stock' THEN NULL ELSE
              (SELECT ${availableTotal('b')} FROM stock_balance b JOIN warehouse x ON x.company_id = b.company_id AND x.id = b.wh
                WHERE b.company_id = i.company_id AND b.sku = i.sku AND (${wh}::text IS NULL OR b.wh = ${wh}) AND x.active AND (${br}::text[] IS NULL OR x.branch_id = ANY(${br})))
            END AS available,
            (SELECT b.uom FROM item_barcode b WHERE b.company_id = i.company_id AND b.sku = i.sku AND lower(b.barcode) = ${q} LIMIT 1) AS "scannedUom",
            CASE WHEN ${q} = '' THEN 3
                 WHEN lower(i.sku) = ${q} OR lower(COALESCE(i.barcode, '')) = ${q} OR lower(i.part_number) = ${q} OR lower(COALESCE(i.old_code, '')) = ${q}
                   OR EXISTS (SELECT 1 FROM item_barcode b WHERE b.company_id = i.company_id AND b.sku = i.sku AND lower(b.barcode) = ${q}) THEN 0
                 WHEN lower(i.sku) LIKE ${q} || '%' OR lower(i.name) LIKE ${q} || '%' THEN 1
                 WHEN lower(i.name) LIKE '%' || ${q} || '%' THEN 2
                 ELSE 3 END AS rank,
            CASE WHEN i.kind <> 'stock' THEN NULL ELSE
              (SELECT COALESCE(json_agg(json_build_object('wh', b.wh, 'name', x.name, 'qty', b.on_hand - b.reserved) ORDER BY x.name), '[]')
                 FROM stock_balance b JOIN warehouse x ON x.company_id = b.company_id AND x.id = b.wh
                WHERE b.company_id = i.company_id AND b.sku = i.sku AND b.on_hand - b.reserved > 0 AND x.active AND (${br}::text[] IS NULL OR x.branch_id = ANY(${br})))
            END AS "byWh",
            COALESCE(u.n, 0) AS used,
            count(*) OVER () AS total
       FROM item i LEFT JOIN (${USED[inp.ctx].replaceAll('$C', s.p(p.companyId))}) u ON u.sku = i.sku
      WHERE ${cond}
      ORDER BY rank, COALESCE(u.n, 0) DESC, lower(i.name), i.sku LIMIT ${lim} OFFSET ${off}`, s.params)).rows

  const total = Number(rows[0]?.total ?? 0) || (inp.offset > 0 ? await countOnly(tx, p.companyId, inp, catIds) : 0)
  const items = rows.map(({ total: _t, rank, catId, available, units, byWh, used, ...r }) => ({
    ...r, catId, catPath: catId ? pathOf(all, catId) : '', exact: rank === 0,
    available: available == null ? null : Number(available),
    byWh: byWh == null ? null : (byWh as { wh: string; name: string; qty: string | number }[]).map(w => ({ wh: w.wh, name: w.name, qty: Number(w.qty) })),
    usedTimes: Number(used),
    salePrice: Number(r.salePrice),
    units: (units as { uom: string; factor: string | number; price: string | number | null }[]).map(u => ({ uom: u.uom, factor: Number(u.factor), price: u.price == null ? null : Number(u.price) })),
  }))

  // filters, each counted over what matches the words and every other filter
  const facets: Facet[] = []
  const brandQ = new Sql(); const bw = where(brandQ, p.companyId, inp, catIds, 'brand')
  const brands = (await tx.query<{ v: string; n: number }>(`SELECT min(i.brand) AS v, count(*)::int AS n FROM item i WHERE ${bw} AND i.brand <> '' GROUP BY lower(i.brand) ORDER BY n DESC, v LIMIT 40`, brandQ.params)).rows
  if (brands.length > 1 || inp.brands?.length) facets.push({ key: 'brand', label: 'Brand', values: brands.map(b => ({ value: b.v, count: b.n })) })

  const catQ = new Sql(); const cw = where(catQ, p.companyId, inp, catIds, 'cat')
  const cats = (await tx.query<{ v: string; n: number }>(`SELECT i.cat_id AS v, count(*)::int AS n FROM item i WHERE ${cw} AND i.cat_id IS NOT NULL GROUP BY i.cat_id ORDER BY n DESC LIMIT 40`, catQ.params)).rows
  if (cats.length > 1 || inp.cat) {
    const vals = cats.map(c => ({ value: c.v, label: pathOf(all, c.v), count: c.n }))
    if (inp.cat && !vals.some(v => v.value === inp.cat)) vals.unshift({ value: inp.cat, label: pathOf(all, inp.cat), count: 0 })
    facets.push({ key: 'cat', label: 'Category', values: vals })
  }

  // attributes: one count for the attributes not filtered on, and one per attribute that is (leaving its own filter out)
  const hidden = new Set((await tx.query<{ name: string }>(
    `SELECT lower(name) AS name FROM item_cat_attr WHERE company_id = $1 GROUP BY lower(name) HAVING bool_and(NOT filterable)`, [p.companyId])).rows.map(r => r.name))
  const attrRows = async (except?: string) => {
    const a = new Sql(); const aw = where(a, p.companyId, inp, catIds, except)
    return (await tx.query<{ k: string; v: string; n: number }>(
      `SELECT e.k, min(e.v) AS v, count(*)::int AS n FROM item i, jsonb_each_text(${ATTRS}) AS e(k, v)
        WHERE ${aw} AND e.v <> '' GROUP BY e.k, lower(e.v) ORDER BY e.k, n DESC LIMIT 400`, a.params)).rows
  }
  const chosen = Object.entries(inp.attrs ?? {}).filter(([, v]) => v.length).map(([k]) => k)
  const byKey = new Map<string, FacetValue[]>()
  for (const r of await attrRows()) if (!chosen.includes(r.k)) byKey.set(r.k, [...(byKey.get(r.k) ?? []), { value: r.v, count: r.n }])
  for (const k of chosen) byKey.set(k, (await attrRows(`a:${k}`)).filter(r => r.k === k).map(r => ({ value: r.v, count: r.n })))
  const attrFacets = [...byKey.entries()]
    .filter(([k, vs]) => !hidden.has(k.toLowerCase()) && (vs.length > 1 || chosen.includes(k)))
    .map(([k, vs]) => ({ key: `a:${k}`, label: k, values: vs.slice(0, 30) }))
    .sort((a, b) => b.values.reduce((t, v) => t + v.count, 0) - a.values.reduce((t, v) => t + v.count, 0))
    .slice(0, 12)
  facets.push(...attrFacets)

  return { total, items, facets }
}

async function countOnly(tx: Tx, companyId: string, inp: SearchIn, catIds: string[] | null) {
  const s = new Sql(); const w = where(s, companyId, inp, catIds)
  return (await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM item i WHERE ${w}`, s.params)).rows[0]?.n ?? 0
}

/** Rows pasted from a spreadsheet (code, quantity, unit): each matched to one item, or said why not. */
export interface PasteRow { code: string; qty?: number; uom?: string }
export type MatchStatus = 'matched' | 'notFound' | 'notAllowed' | 'several' | 'badUnit'
export async function matchRows(tx: Tx, p: Principal, ctx: SearchCtx, rows: PasteRow[]) {
  const out: { row: number; code: string; qty: number; uom: string | null; status: MatchStatus; sku?: string; name?: string; reason?: string; candidates?: { sku: string; name: string }[] }[] = []
  // every row's code looked up in one query (stream J: one query per row read all 50,000 items each time under the
  // company's row security, about 6 s for 200 rows); the order of preference is kept per row in `r`
  const found = new Map<number, { sku: string; name: string; active: boolean; has_variants: boolean; kind: string; uom: string | null }[]>()
  const codes = rows.map(r => r.code.trim())
  if (codes.some(Boolean)) {
    const all = (await tx.query<{ n: number; sku: string; name: string; active: boolean; has_variants: boolean; kind: string; uom: string | null; r: number }>(
      `WITH c AS (SELECT u.code, lower(u.code) AS lc, u.n::int AS n FROM unnest($2::text[]) WITH ORDINALITY u(code, n) WHERE u.code <> '')
       SELECT * FROM (
         SELECT c.n, i.sku, i.name, i.active, i.has_variants, i.kind, NULL::text AS uom, 1 AS r FROM c JOIN item i ON i.company_id = $1 AND lower(i.sku) = c.lc
         UNION ALL SELECT c.n, i.sku, i.name, i.active, i.has_variants, i.kind, b.uom, 2 FROM c JOIN item_barcode b ON b.company_id = $1 AND b.barcode = c.code JOIN item i ON i.company_id = b.company_id AND i.sku = b.sku
         UNION ALL SELECT c.n, i.sku, i.name, i.active, i.has_variants, i.kind, NULL, 3 FROM c JOIN item i ON i.company_id = $1 AND i.part_number <> '' AND lower(i.part_number) = c.lc
         UNION ALL SELECT c.n, i.sku, i.name, i.active, i.has_variants, i.kind, NULL, 4 FROM c JOIN item i ON i.company_id = $1 AND lower(i.old_code) = c.lc
         UNION ALL SELECT c.n, i.sku, i.name, i.active, i.has_variants, i.kind, NULL, 5 FROM c JOIN item i ON i.company_id = $1 AND lower(i.name) = c.lc
       ) x ORDER BY n, r, sku`, [p.companyId, codes])).rows
    for (const h of all) { const l = found.get(h.n) ?? []; if (l.length < 3) { const { n: _n, r: _r, ...rest } = h; l.push(rest) } found.set(h.n, l) }
  }
  for (const [n, r] of rows.entries()) {
    const code = r.code.trim(), qty = r.qty && r.qty > 0 ? r.qty : 1
    const base = { row: n + 1, code, qty, uom: r.uom?.trim().toUpperCase() || null }
    if (!code) { out.push({ ...base, status: 'notFound', reason: 'No code or name on this row' }); continue }
    // a code first: item code, any barcode (a pack barcode gives that pack), SKU / Part Number, old code, then the exact name
    const hit = found.get(n + 1) ?? []
    let pick = hit[0]
    if (!pick) {
      // no code matched: search the words; one result is taken, several are offered
      const res = await searchOnce(tx, p, { q: code, ctx, limit: 5, offset: 0 })
      if (res.items.length === 1) pick = { sku: res.items[0]!.sku, name: res.items[0]!.name, active: true, has_variants: false, kind: res.items[0]!.kind, uom: null }
      else if (res.items.length > 1) { out.push({ ...base, status: 'several', reason: `${res.total} items match`, candidates: res.items.map(i => ({ sku: i.sku, name: i.name })) }); continue }
      else { out.push({ ...base, status: 'notFound', reason: 'No item has this code or these words' }); continue }
    }
    const why = !pick.active ? 'This item is switched off' : pick.has_variants ? 'This is a product family: pick one of its variants' : ctx === 'stock' && pick.kind !== 'stock' ? 'A service or non-stock item cannot be moved between stores' : ''
    if (why) { out.push({ ...base, sku: pick.sku, name: pick.name, status: 'notAllowed', reason: why }); continue }
    const uom = base.uom ?? pick.uom
    if (uom) {
      const ok = (await tx.query(`SELECT 1 FROM item WHERE company_id = $1 AND sku = $2 AND uom = $3 UNION ALL SELECT 1 FROM item_unit WHERE company_id = $1 AND sku = $2 AND uom = $3`, [p.companyId, pick.sku, uom])).rowCount
      if (!ok) { out.push({ ...base, sku: pick.sku, name: pick.name, status: 'badUnit', reason: `${pick.sku} is not kept in ${uom}` }); continue }
    }
    out.push({ ...base, uom, sku: pick.sku, name: pick.name, status: 'matched' })
  }
  return out
}

/* Who an item was bought from, and at what price (Find items, 13 Dec request): for each item on the picker's page, every
   supplier it was bought from with the last price paid, the date and document, the lowest price paid and how often.
   Purchase prices are cost: only those who may see purchasing or finance read them (the same rule as the price history),
   and a user limited to some branches sees only those branches' documents.
   Sources: supplier bills (not opening balances, not charge lines), and purchase orders issued but not billed yet, so a
   bill raised from an order is not counted twice. Rates are per the item's stock unit, net of discounts, in the base
   currency (and in the document's own currency beside it). */
export interface SupplierPrice {
  supplierId: string; supplierName: string
  lastDate: string; lastDocNo: string; lastDocType: 'purchase_order' | 'purchase_bill'
  /** net per stock unit, base currency */
  lastPrice: string
  /** the same in the document's currency, when it was not the base currency */
  lastPriceDoc: string | null; currency: string
  lowestPrice: string; times: number
}
export async function supplierPrices(tx: Tx, p: Principal, skus: string[]): Promise<Record<string, SupplierPrice[]>> {
  if (!skus.length) return {}
  const base = (await tx.query<{ base: string }>('SELECT base_currency AS base FROM company WHERE id=$1', [p.companyId])).rows[0]?.base ?? 'AED'
  const rows = (await tx.query<{ sku: string; sid: string; sname: string; date: string; doc_no: string; kind: 'purchase_order' | 'purchase_bill'; unit: string; fx: string | null; currency: string; rn: string; lowest: string; times: string }>(`
    WITH lines AS (
      SELECT l.sku, b.supplier_id AS sid, b.doc_date AS date, b.doc_no, 'purchase_bill' AS kind, l.net / l.qty AS unit, b.fx_rate AS fx, COALESCE(b.currency, $4) AS currency, b.posted_at AS at
        FROM purchase_bill_line l JOIN purchase_bill b ON b.company_id = l.company_id AND b.id = l.bill_id
       WHERE l.company_id = $1 AND l.sku = ANY($2::text[]) AND l.qty > 0 AND l.charge_type IS NULL AND NOT b.opening
         AND ($3::text[] IS NULL OR b.branch_id = ANY($3))
      UNION ALL
      SELECT l.sku, o.supplier_id, o.doc_date, o.doc_no, 'purchase_order', l.net / l.qty, o.fx_rate, COALESCE(o.currency, $4), o.created_at
        FROM purchase_order_line l JOIN purchase_order o ON o.company_id = l.company_id AND o.id = l.po_id
       WHERE l.company_id = $1 AND l.sku = ANY($2::text[]) AND l.qty > 0 AND l.billed_qty = 0 AND o.status NOT IN ('draft', 'cancelled')
         AND ($3::text[] IS NULL OR o.branch_id = ANY($3))
    ), ranked AS (
      SELECT x.*, row_number() OVER (PARTITION BY sku, sid ORDER BY date DESC, at DESC, doc_no DESC) AS rn,
             min(unit) OVER (PARTITION BY sku, sid) AS lowest, count(*) OVER (PARTITION BY sku, sid) AS times
        FROM lines x)
    SELECT r.sku, r.sid, pt.name AS sname, r.at, r.date::text AS date, r.doc_no, r.kind, r.unit::text AS unit, r.fx::text AS fx, r.currency, r.rn::text, r.lowest::text, r.times::text
      FROM ranked r JOIN party pt ON pt.company_id = $1 AND pt.id = r.sid
     WHERE r.rn = 1 ORDER BY r.sku, r.date DESC, r.at DESC, pt.name`,
    [p.companyId, skus, p.branches === 'all' ? null : p.branches, base])).rows
  const out: Record<string, SupplierPrice[]> = {}
  for (const r of rows) {
    const fx = r.fx ? Number(r.fx) : 1
    ;(out[r.sku] ??= []).push({
      supplierId: r.sid, supplierName: r.sname, lastDate: r.date, lastDocNo: r.doc_no, lastDocType: r.kind,
      lastPrice: Number(r.unit).toFixed(4), lastPriceDoc: r.currency !== base && fx > 0 ? (Number(r.unit) / fx).toFixed(4) : null, currency: r.currency,
      lowestPrice: Number(r.lowest).toFixed(4), times: Number(r.times),
    })
  }
  return out
}
