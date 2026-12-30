import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { badRequest, can, canBranch, forbidden, type Principal } from '../access.js'
import { D, Decimal } from '../money.js'
import { today } from '../stock.js'
import { availableTotal, committedAt } from '../backorders.js'
import { chain, nodes as catNodes, attrs as catAttrs, pathOf, subtree, type CatNode } from '../catalogue.js'
import { me } from '../app.js'

/*
 * Category and brand reports (BRD v1.2, BR-30 and BR-31). Read only, from posted documents and the stock ledger.
 *
 * Every report is built from final items (the variants, never their family template), one row per item, and each group's
 * figures are the sum of its own items: an item falls in exactly one group whatever the grouping, so a family, category or
 * brand total never counts an item twice, and the grand total is the sum of the items, not of the groups. Quantities are
 * only added up within one stock unit: a group whose items are kept in different units lists each unit's total, and no
 * unit is converted into another. Sales are net of VAT and of line discounts, in base currency as the books keep them,
 * less credit notes in the period. Cost is the cost the deliveries posted (and the returns took back), the same figures as
 * the profit and loss; stock value is on hand × average cost, as on the stock screen. Only the user's branches.
 */

export const REPORTS = ['sales', 'profit', 'stock', 'valuation', 'families', 'movers', 'customers'] as const
export type CatReport = typeof REPORTS[number]
export const DIMENSIONS = ['category', 'subcategory', 'brand', 'family', 'attribute', 'item'] as const
export type Dimension = typeof DIMENSIONS[number]

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const f2 = (d: Decimal) => d.toFixed(2)
const fq = (d: Decimal) => d.toDecimalPlaces(4).toFixed()
const branchesOf = (p: Principal) => (p.branches === 'all' ? null : p.branches)
/** Stock value and cost: Finance, or whoever may export inventory (as on the stock screen and stock ledger). */
export const seesCost = (p: Principal) => can(p, 'finance', 'view') || can(p, 'inventory', 'export')
const seesSales = (p: Principal) => can(p, 'sales', 'view') || can(p, 'finance', 'view')
const seesStock = (p: Principal) => can(p, 'inventory', 'view')
const NONE = '__none'

interface ItemRow {
  sku: string; name: string; uom: string; kind: string; active: boolean; catId: string | null; brand: string; variantOf: string | null; familyName: string | null
  spec: Record<string, string> | null; values: Record<string, string> | null; color: string; finish: string; size: string; reorderLevel: string; avgCost: string; pictureId: string | null; familyPictureId: string | null
}
/** An item's attribute values: its catalogue values, its variant values, and colour, finish and size where they are kept. */
export function valuesOf(i: Pick<ItemRow, 'spec' | 'values' | 'color' | 'finish' | 'size'>): Record<string, string> {
  const out = new Map<string, [string, string]>()
  const put = (k: string, v: unknown) => { const s = String(v ?? '').trim(); if (k.trim() && s && !out.has(k.trim().toLowerCase())) out.set(k.trim().toLowerCase(), [k.trim(), s]) }
  for (const [k, v] of Object.entries(i.values ?? {})) put(k, v)
  for (const [k, v] of Object.entries(i.spec ?? {})) put(k, v)
  put('Colour', i.color); put('Finish', i.finish); put('Size', i.size)
  return Object.fromEntries([...out.values()])
}
export const valueOf = (vals: Record<string, string>, name: string) => Object.entries(vals).find(([k]) => k.toLowerCase() === name.trim().toLowerCase())?.[1] ?? ''

/** The group an item falls in: one key and label per item, so no item is ever counted in two groups. */
export function groupOf(by: Dimension, i: { sku: string; name: string; catId: string | null; brand: string; variantOf: string | null; familyName: string | null; vals: Record<string, string> }, tree: CatNode[], o: { level: number; attr: string }) {
  switch (by) {
    case 'category': case 'subcategory': {
      if (!i.catId) return { key: NONE, label: 'No category' }
      const c = chain(tree, i.catId)
      if (!c.length) return { key: NONE, label: 'No category' }
      const at = by === 'subcategory' ? c.length : Math.min(o.level, c.length)
      const n = c[at - 1]!
      return { key: n.id, label: c.slice(0, at).map(x => x.name).join(' › ') }
    }
    case 'brand': return i.brand.trim() ? { key: i.brand.trim().toLowerCase(), label: i.brand.trim() } : { key: NONE, label: 'No brand' }
    case 'family': return i.variantOf ? { key: i.variantOf, label: i.familyName ? `${i.familyName} (${i.variantOf})` : i.variantOf } : { key: NONE, label: 'Not in a family' }
    case 'attribute': { const v = valueOf(i.vals, o.attr); return v ? { key: v.toLowerCase(), label: v } : { key: NONE, label: `No ${o.attr || 'value'}` } }
    default: return { key: i.sku, label: `${i.name} (${i.sku})` }
  }
}

/** Quantities by stock unit: added only within one unit. One unit gives a single figure; several give none (see `units`). */
export class UnitSum {
  private m = new Map<string, Decimal>()
  add(uom: string, q: Decimal.Value) { if (!D(q).isZero()) this.m.set(uom, (this.m.get(uom) ?? D(0)).plus(q)) }
  addAll(o: UnitSum) { for (const [u, q] of o.m) this.add(u, q) }
  get units() { return [...this.m].sort((a, b) => a[0].localeCompare(b[0])).map(([uom, q]) => ({ uom, qty: fq(q) })) }
  /** The single figure when every quantity is in one unit, else null: never added across units. */
  get qty(): string | null { return this.m.size === 0 ? '0' : this.m.size === 1 ? fq([...this.m.values()][0]!) : null }
  get uom(): string | null { return this.m.size === 1 ? [...this.m.keys()][0]! : null }
}

interface Filters { catId?: string; brand?: string; family?: string; attrName?: string; attrValue?: string; branchId?: string; wh?: string; from: string; to: string; customerId?: string }

async function loadItems(tx: Tx, companyId: string) {
  return (await tx.query<ItemRow>(
    `SELECT i.sku, i.name, i.uom, i.kind, i.active, i.cat_id AS "catId", i.brand, i.variant_of AS "variantOf", t.name AS "familyName", i.spec, i.variant_values AS values,
            i.color, i.finish, i.size, i.reorder_level AS "reorderLevel", COALESCE(c.avg_cost, i.std_cost) AS "avgCost",
            (SELECT pp.id FROM item_picture pp WHERE pp.company_id=i.company_id AND pp.sku=i.sku AND pp.removed_at IS NULL) AS "pictureId",
            (SELECT pp.id FROM item_picture pp WHERE pp.company_id=i.company_id AND pp.sku=i.variant_of AND pp.removed_at IS NULL) AS "familyPictureId"
       FROM item i LEFT JOIN item t ON t.company_id=i.company_id AND t.sku=i.variant_of LEFT JOIN item_cost c ON c.company_id=i.company_id AND c.sku=i.sku
      -- final items only: a family template is never stocked or sold, so it never carries figures of its own
      WHERE i.company_id=$1 AND NOT i.has_variants`, [companyId])).rows
}

/** Items that pass the catalogue filters (category with its subcategories, brand, family, attribute value). */
function pick(items: ItemRow[], tree: CatNode[], f: Filters) {
  const under = f.catId ? new Set(f.catId === NONE ? [] : subtree(tree, f.catId)) : null
  return items.map(i => ({ ...i, vals: valuesOf(i) })).filter(i =>
    (!under || (f.catId === NONE ? !i.catId : !!i.catId && under.has(i.catId)))
    && (!f.brand || (f.brand === NONE ? !i.brand.trim() : i.brand.trim().toLowerCase() === f.brand.trim().toLowerCase()))
    && (!f.family || (f.family === NONE ? !i.variantOf : i.variantOf === f.family))
    && (!f.attrName || !f.attrValue || (f.attrValue === NONE ? !valueOf(i.vals, f.attrName) : valueOf(i.vals, f.attrName).toLowerCase() === f.attrValue.trim().toLowerCase())))
}

/** A credit note's own scope: raised without an invoice, it has its own branch and return store ($1, $4, $5, $6, $8 as the invoices). */
const CREDIT_SCOPE = `cn.company_id=$1 AND ($4::text IS NULL OR COALESCE(v.branch_id, cn.branch_id)=$4) AND ($5::text IS NULL OR COALESCE(v.wh, cn.return_wh)=$5) AND ($6::text[] IS NULL OR COALESCE(v.branch_id, cn.branch_id) = ANY($6)) AND ($8::text IS NULL OR cn.customer_id=$8)`
interface SaleFact { sku: string; docId: string; customerId: string; customer: string; date: string; qty: Decimal; net: Decimal; matched: Decimal; cost: Decimal }
/** Invoice lines in the period (opening invoices aside), less credit notes in the period, per item, document and customer. */
async function salesFacts(tx: Tx, p: Principal, f: Filters, skus: string[] | null): Promise<SaleFact[]> {
  const args = [p.companyId, f.from, f.to, f.branchId ?? null, f.wh ?? null, branchesOf(p), skus, f.customerId ?? null]
  const scope = `v.company_id=$1 AND ($4::text IS NULL OR v.branch_id=$4) AND ($5::text IS NULL OR v.wh=$5) AND ($6::text[] IS NULL OR v.branch_id = ANY($6)) AND ($8::text IS NULL OR v.customer_id=$8)`
  const inv = (await tx.query<{ sku: string; docId: string; customerId: string; customer: string; date: string; qty: string; net: string; matched: string; cost: string }>(
    `SELECT l.sku, v.id AS "docId", v.customer_id AS "customerId", c.name AS customer, to_char(v.doc_date,'YYYY-MM-DD') AS date, sum(l.qty) AS qty, sum(l.net) AS net,
            -- revenue matched to the goods that went out, so a margin never sets an undelivered sale against no cost
            sum(CASE WHEN l.stock THEN round(l.net * l.delivered_qty / l.qty, 2) ELSE l.net END) AS matched, sum(l.delivered_value) AS cost
       FROM sales_invoice v JOIN sales_invoice_line l ON l.company_id=v.company_id AND l.invoice_id=v.id JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id
      WHERE ${scope} AND NOT v.opening AND v.doc_date BETWEEN $2 AND $3 AND ($7::text[] IS NULL OR l.sku = ANY($7))
      GROUP BY l.sku, v.id, v.customer_id, c.name, v.doc_date`, args)).rows
  const cn = (await tx.query<{ sku: string; docId: string; customerId: string; customer: string; date: string; qty: string; net: string; matched: string; cost: string }>(
    `SELECT cl.sku, cn.id AS "docId", cn.customer_id AS "customerId", c.name AS customer, to_char(cn.doc_date,'YYYY-MM-DD') AS date, sum(cl.returned_qty) AS qty, sum(cl.net) AS net,
            sum(CASE WHEN COALESCE(il.stock, ci.kind='stock') THEN round(cl.net * cl.returned_qty / cl.qty, 2) ELSE cl.net END) AS matched,
            COALESCE((SELECT sum(m.value) FROM stock_move m WHERE m.company_id=cn.company_id AND m.doc_type='CN' AND m.doc_id=cn.id AND m.sku=cl.sku), 0) AS cost
       FROM credit_note cn LEFT JOIN sales_invoice v ON v.company_id=cn.company_id AND v.id=cn.invoice_id
       JOIN credit_note_line cl ON cl.company_id=cn.company_id AND cl.credit_id=cn.id
       JOIN item ci ON ci.company_id=cl.company_id AND ci.sku=cl.sku
       LEFT JOIN sales_invoice_line il ON il.company_id=cl.company_id AND il.invoice_id=cn.invoice_id AND il.line_no=cl.invoice_line_no
       JOIN party c ON c.company_id=cn.company_id AND c.id=cn.customer_id
      WHERE ${CREDIT_SCOPE} AND cn.doc_date BETWEEN $2 AND $3 AND ($7::text[] IS NULL OR cl.sku = ANY($7))
      GROUP BY cn.company_id, cl.sku, cn.id, cn.customer_id, c.name, cn.doc_date`, args)).rows
  return [
    ...inv.map(r => ({ sku: r.sku, docId: r.docId, customerId: r.customerId, customer: r.customer, date: r.date, qty: D(r.qty), net: D(r.net), matched: D(r.matched), cost: D(r.cost) })),
    ...cn.map(r => ({ sku: r.sku, docId: r.docId, customerId: r.customerId, customer: r.customer, date: r.date, qty: D(r.qty).neg(), net: D(r.net).neg(), matched: D(r.matched).neg(), cost: D(r.cost).neg() })),
  ]
}

/** Stock now, per item (`onHand` never below zero in any warehouse; `committed` what open orders still take, held or waiting; `available` the one less the other; `net` and `ledger` as they are, for the reorder flag and the value), in the warehouses of the user's branches (or the branch or warehouse chosen). */
async function stockFacts(tx: Tx, p: Principal, f: Filters) {
  return (await tx.query<{ sku: string; onHand: string; reserved: string; committed: string; available: string; ledger: string; net: string; whs: number }>(
    `SELECT b.sku, sum(greatest(b.on_hand, 0)) AS "onHand", sum(b.reserved) AS reserved, sum(${committedAt('b')}) AS committed, ${availableTotal('b')} AS available,
            sum(b.on_hand) AS ledger, sum(b.on_hand - ${committedAt('b')}) AS net, count(*) FILTER (WHERE b.on_hand <> 0)::int AS whs
       FROM stock_balance b JOIN warehouse w ON w.company_id=b.company_id AND w.id=b.wh
      WHERE b.company_id=$1 AND ($2::text IS NULL OR w.branch_id=$2) AND ($3::text IS NULL OR b.wh=$3) AND ($4::text[] IS NULL OR w.branch_id = ANY($4))
      GROUP BY b.sku`, [p.companyId, f.branchId ?? null, f.wh ?? null, branchesOf(p)])).rows
}

/** The last sale of each item, any date, in the user's branches (the fast and slow movers' "last sold"). */
async function lastSold(tx: Tx, p: Principal, f: Filters) {
  return new Map((await tx.query<{ sku: string; last: string }>(
    `SELECT l.sku, to_char(max(v.doc_date),'YYYY-MM-DD') AS last FROM sales_invoice v JOIN sales_invoice_line l ON l.company_id=v.company_id AND l.invoice_id=v.id
      WHERE v.company_id=$1 AND NOT v.opening AND v.doc_date <= $2 AND ($3::text IS NULL OR v.branch_id=$3) AND ($4::text IS NULL OR v.wh=$4) AND ($5::text[] IS NULL OR v.branch_id = ANY($5))
      GROUP BY l.sku`, [p.companyId, f.to, f.branchId ?? null, f.wh ?? null, branchesOf(p)])).rows.map(r => [r.sku, r.last]))
}

const monthsIn = (from: string, to: string) => Math.max(1, Math.round(((Date.parse(to) - Date.parse(from)) / 86400000 + 1) / 30.4375 * 10) / 10)
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000)

export async function catReportRoutes(app: FastifyInstance) {
  const db = app.db

  /** What the filters offer: the category tree, brands, families, attributes with their values, branches and warehouses. */
  app.get('/reports/catalogue/options', async req => {
    const p = me(req)
    if (!seesSales(p) && !seesStock(p)) throw forbidden('Your role cannot see sales or stock reports.')
    return withCompany(db, p.companyId, async tx => {
      const tree = await catNodes(tx, p.companyId)
      const list = await catAttrs(tx, p.companyId)
      const items = (await loadItems(tx, p.companyId)).map(i => ({ ...i, vals: valuesOf(i) }))
      const depth = (id: string) => chain(tree, id).length
      const attrNames = new Map<string, string>()
      for (const a of list.filter(a => a.active && a.filterable)) if (!attrNames.has(a.name.toLowerCase())) attrNames.set(a.name.toLowerCase(), a.name)
      for (const i of items) for (const k of Object.keys(i.vals)) if (!attrNames.has(k.toLowerCase())) attrNames.set(k.toLowerCase(), k)
      const attributes = [...attrNames.values()].sort((a, b) => a.localeCompare(b)).map(name => {
        const vals = new Map<string, string>()
        for (const i of items) { const v = valueOf(i.vals, name); if (v && !vals.has(v.toLowerCase())) vals.set(v.toLowerCase(), v) }
        return { name, values: [...vals.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).slice(0, 300) }
      }).filter(a => a.values.length)
      const fams = (await tx.query<{ sku: string; name: string; variants: number }>(
        `SELECT t.sku, t.name, (SELECT count(*)::int FROM item v WHERE v.company_id=t.company_id AND v.variant_of=t.sku) AS variants
           FROM item t WHERE t.company_id=$1 AND (t.has_variants OR EXISTS (SELECT 1 FROM item v WHERE v.company_id=t.company_id AND v.variant_of=t.sku)) ORDER BY lower(t.name)`, [p.companyId])).rows
      const brands = new Map<string, string>()
      for (const i of items) if (i.brand.trim() && !brands.has(i.brand.trim().toLowerCase())) brands.set(i.brand.trim().toLowerCase(), i.brand.trim())
      const wh = (await tx.query<{ id: string; name: string; branchId: string; branch: string }>(
        `SELECT w.id, w.name, w.branch_id AS "branchId", b.name AS branch FROM warehouse w JOIN branch b ON b.company_id=w.company_id AND b.id=w.branch_id
          WHERE w.company_id=$1 AND ($2::text[] IS NULL OR w.branch_id = ANY($2)) ORDER BY b.name, w.name`, [p.companyId, branchesOf(p)])).rows
      const branches = [...new Map(wh.map(w => [w.branchId, { id: w.branchId, name: w.branch }])).values()]
      return {
        categories: tree.map(n => ({ id: n.id, path: pathOf(tree, n.id), depth: depth(n.id), active: n.active })).sort((a, b) => a.path.localeCompare(b.path)),
        maxDepth: Math.max(1, ...tree.map(n => depth(n.id))),
        brands: [...brands.values()].sort((a, b) => a.localeCompare(b)), families: fams, attributes, branches, warehouses: wh.map(w => ({ id: w.id, name: w.name, branchId: w.branchId })),
        may: { sales: seesSales(p), stock: seesStock(p), cost: seesCost(p) },
      }
    })
  })

  /**
   * One report, grouped by one dimension. `groups` are the group totals; `items` every final item in scope with its own
   * figures and its group key (the drill-down), `totals` the sum of the items. Measures a role may not see are left out.
   */
  app.get('/reports/catalogue', async req => {
    const p = me(req)
    const q = z.object({
      report: z.enum(REPORTS), by: z.enum(DIMENSIONS).optional(), level: z.coerce.number().int().min(1).max(20).default(1), attr: z.string().trim().max(80).optional(),
      from: dateStr.optional(), to: dateStr.optional(), catId: z.string().max(80).optional(), brand: z.string().trim().max(120).optional(), family: z.string().trim().max(80).optional(),
      attrName: z.string().trim().max(80).optional(), attrValue: z.string().trim().max(200).optional(), branchId: z.string().max(80).optional(), wh: z.string().max(80).optional(),
      fast: z.coerce.number().min(1).max(99).default(80),
    }).parse(req.query)
    const r = q.report
    const needsSales = r === 'sales' || r === 'profit' || r === 'customers'
    const needsStock = r === 'stock' || r === 'valuation'
    if (needsSales && !seesSales(p)) throw forbidden('Your role cannot see sales.')
    if (needsStock && !seesStock(p)) throw forbidden('Your role cannot see stock.')
    if ((r === 'families' || r === 'movers') && !seesSales(p) && !seesStock(p)) throw forbidden('Your role cannot see sales or stock.')
    if ((r === 'profit' || r === 'valuation') && !seesCost(p)) throw forbidden('Cost and stock value are kept for Finance and the warehouse: your role cannot see them.')
    const by: Dimension = r === 'families' ? 'family' : q.by ?? (r === 'valuation' ? 'family' : r === 'movers' ? 'item' : 'category')
    if (by === 'attribute' && !q.attr) throw badRequest('Choose the attribute to group by.')
    if (q.branchId && !canBranch(p, q.branchId)) throw forbidden('You do not have access to this branch.')
    const to = q.to ?? today(), from = q.from ?? `${to.slice(0, 4)}-01-01`
    if (to < from) throw badRequest('The end date is before the start date.')
    const f: Filters = { ...q, from, to }
    const cost = seesCost(p)
    const sales = seesSales(p) && (needsSales || r === 'families' || r === 'movers')
    const stock = seesStock(p) && (needsStock || r === 'families' || r === 'movers')
    return withCompany(db, p.companyId, async tx => {
      if (q.wh) {
        const w = (await tx.query<{ branchId: string }>('SELECT branch_id AS "branchId" FROM warehouse WHERE company_id=$1 AND id=$2', [p.companyId, q.wh])).rows[0]
        if (!w) throw badRequest('There is no such warehouse.')
        if (!canBranch(p, w.branchId)) throw forbidden('You do not have access to this warehouse.')
      }
      const tree = await catNodes(tx, p.companyId)
      const chosen = pick(await loadItems(tx, p.companyId), tree, f)
      const bySku = new Map(chosen.map(i => [i.sku, i]))
      const facts = sales ? (await salesFacts(tx, p, f, null)).filter(x => bySku.has(x.sku)) : []
      const st = stock ? new Map((await stockFacts(tx, p, f)).map(s => [s.sku, s])) : new Map()
      const last = r === 'movers' && sales ? await lastSold(tx, p, f) : new Map<string, string>()
      const mon = monthsIn(from, to)

      // one row per item (per customer and item for the customer analysis): the item's own figures
      type Acc = { sku: string; customerId?: string; customer?: string; qty: Decimal; net: Decimal; matched: Decimal; cost: Decimal; docs: Set<string>; customers: Set<string>; lastDate: string }
      const acc = new Map<string, Acc>()
      const keyOf = (sku: string, cust?: string) => (r === 'customers' ? `${cust}|${sku}` : sku)
      for (const x of facts) {
        const k = keyOf(x.sku, x.customerId)
        const a = acc.get(k) ?? { sku: x.sku, ...(r === 'customers' ? { customerId: x.customerId, customer: x.customer } : {}), qty: D(0), net: D(0), matched: D(0), cost: D(0), docs: new Set<string>(), customers: new Set<string>(), lastDate: '' }
        a.qty = a.qty.plus(x.qty); a.net = a.net.plus(x.net); a.matched = a.matched.plus(x.matched); a.cost = a.cost.plus(x.cost)
        a.docs.add(x.docId); a.customers.add(x.customerId); if (x.date > a.lastDate && x.net.gt(0)) a.lastDate = x.date
        acc.set(k, a)
      }
      const rows: Record<string, any>[] = []
      const push = (i: typeof chosen[number], a: Acc | undefined, extra: Record<string, unknown> = {}) => {
        const s = st.get(i.sku) as Awaited<ReturnType<typeof stockFacts>>[number] | undefined
        const g = groupOf(by, i, tree, { level: q.level, attr: q.attr ?? '' })
        const row: Record<string, any> = {
          sku: i.sku, name: i.name, uom: i.uom, kind: i.kind, active: i.active, catId: i.catId, category: i.catId ? pathOf(tree, i.catId) : '', brand: i.brand, family: i.variantOf ?? '', familyName: i.familyName ?? '',
          values: i.vals, pictureId: i.pictureId, familyPictureId: i.familyPictureId, group: g.key, groupLabel: g.label, ...extra,
        }
        if (sales) {
          row.qty = fq(a?.qty ?? D(0)); row.net = f2(a?.net ?? D(0)); row.invoices = a?.docs.size ?? 0; row.customers = a?.customers.size ?? 0
          if (cost) { const m = a?.matched ?? D(0), c = a?.cost ?? D(0); row.cost = f2(c); row.profit = f2(m.minus(c)); row.marginPct = m.isZero() ? null : m.minus(c).div(m).toDecimalPlaces(4).toNumber(); row.pending = f2((a?.net ?? D(0)).minus(m)) }
          if (a?.lastDate) row.lastDate = a.lastDate
        }
        if (stock) {
          row.onHand = fq(D(s?.onHand ?? 0)); row.committed = fq(D(s?.committed ?? 0)); row.available = fq(D(s?.available ?? 0)); row.reorderLevel = fq(D(i.reorderLevel))
          row.belowReorder = D(i.reorderLevel).gt(0) && D(s?.net ?? 0).lt(i.reorderLevel)
          if (cost) { row.avgCost = D(i.avgCost).toDecimalPlaces(4).toFixed(); row.value = f2(D(s?.ledger ?? 0).mul(i.avgCost).toDecimalPlaces(2)) }
        }
        rows.push(row)
      }
      if (r === 'customers') {
        for (const a of acc.values()) { const i = bySku.get(a.sku); if (i) push(i, a, { customerId: a.customerId, customer: a.customer }) }
      } else {
        for (const i of chosen) {
          const a = acc.get(i.sku)
          const s = st.get(i.sku) as { onHand: string; reserved: string; committed: string; whs: number } | undefined
          const moved = !!a, stocked = !!s && (!D(s.onHand).isZero() || !D(s.reserved).isZero())
          // only items with something to show: sold or returned in the period, or with stock (the stock reports), or in a family
          if (r === 'sales' || r === 'profit') { if (!moved) continue }
          else if (r === 'stock') { if (!stocked && !(s && D(s.committed).gt(0))) continue } // an item all sold out and still waited for is shown too
          else if (r === 'valuation') { if (!stocked) continue }
          else if (r === 'families') { if (!i.variantOf) continue }
          else if (r === 'movers') { if (!moved && !stocked) continue }
          push(i, a)
        }
      }
      // fast and slow movers: ranked by net sales value (units differ, values do not); the items making up the first
      // `fast` per cent of sales are fast movers, the rest that sold are slow, stock that did not sell is not moving
      if (r === 'movers') {
        const sold = rows.filter(x => D(x.net ?? 0).gt(0)).sort((a, b) => D(b.net).comparedTo(D(a.net)) || a.sku.localeCompare(b.sku))
        const all = sold.reduce<Decimal>((t, x) => t.plus(x.net), D(0))
        let run = D(0)
        for (const x of sold) { const before = run; run = run.plus(x.net); x.movement = all.gt(0) && before.div(all).mul(100).lt(q.fast) ? 'fast' : 'slow' }
        for (const x of rows) {
          if (!x.movement) x.movement = D(x.net ?? 0).gt(0) ? 'slow' : 'not_moving'
          x.perMonth = fq(D(x.qty ?? 0).div(mon).toDecimalPlaces(2))
          x.coverMonths = stock && D(x.qty ?? 0).gt(0) ? D(x.onHand ?? 0).div(D(x.qty).div(mon)).toDecimalPlaces(1).toNumber() : null
          const ls = last.get(x.sku)
          if (ls) { x.lastSold = ls; x.daysSinceSale = daysBetween(ls, to) }
        }
      }

      // group totals from the item rows: each item counted once, quantities only within one unit
      const groupKey = (x: Record<string, any>) => (r === 'customers' ? `${x.customerId}|${x.group}` : x.group)
      type G = { key: string; label: string; customerId?: string; customer?: string; items: Set<string>; units: UnitSum; sold: UnitSum; stockUnits: UnitSum; sums: Record<string, Decimal>; docs: Set<string>; customers: Set<string>; lastDate: string; moves: Record<string, number>; below: number; inStock: number }
      const SUMS = ['net', 'cost', 'profit', 'pending', 'value'] as const
      const groups = new Map<string, G>()
      const docsOf = new Map<string, Acc>()
      for (const a of acc.values()) docsOf.set(r === 'customers' ? `${a.customerId}|${a.sku}` : a.sku, a)
      const blank = (key: string, label: string, x?: Record<string, any>): G => ({ key, label, ...(r === 'customers' && x ? { customerId: x.customerId, customer: x.customer } : {}), items: new Set(), units: new UnitSum(), sold: new UnitSum(), stockUnits: new UnitSum(),
        sums: Object.fromEntries(SUMS.map(k => [k, D(0)])), docs: new Set(), customers: new Set(), lastDate: '', moves: { fast: 0, slow: 0, not_moving: 0 }, below: 0, inStock: 0 })
      const total = blank('', 'Total')
      const matchedOf = (x: Record<string, any>) => D(x.net ?? 0).minus(x.pending ?? 0)
      let matchedAll = D(0)
      const mGroup = new Map<string, Decimal>()
      for (const x of rows) {
        const k = groupKey(x)
        const g = groups.get(k) ?? blank(k, x.groupLabel, x)
        for (const t of [g, total]) {
          t.items.add(x.sku)
          if (sales) t.sold.add(x.uom, x.qty)
          if (stock) { t.stockUnits.add(x.uom, x.onHand); if (x.belowReorder) t.below++; if (D(x.onHand).gt(0)) t.inStock++ }
          for (const s of SUMS) if (x[s] != null) t.sums[s] = t.sums[s]!.plus(x[s])
          const a = docsOf.get(r === 'customers' ? `${x.customerId}|${x.sku}` : x.sku)
          if (a) { for (const d of a.docs) t.docs.add(d); for (const c of a.customers) t.customers.add(c); if (a.lastDate > t.lastDate) t.lastDate = a.lastDate }
          if (x.movement) t.moves[x.movement]!++
        }
        if (cost && sales) { mGroup.set(k, (mGroup.get(k) ?? D(0)).plus(matchedOf(x))); matchedAll = matchedAll.plus(matchedOf(x)) }
        groups.set(k, g)
      }
      const shape = (g: G, matched: Decimal) => ({
        key: g.key, label: g.label, ...(g.customerId ? { customerId: g.customerId, customer: g.customer } : {}), items: g.items.size,
        ...(sales ? { qty: g.sold.qty, uom: g.sold.uom, units: g.sold.units, net: f2(g.sums.net!), invoices: g.docs.size, customers: g.customers.size, ...(g.lastDate ? { lastDate: g.lastDate } : {}) } : {}),
        ...(sales && cost ? { cost: f2(g.sums.cost!), profit: f2(g.sums.profit!), pending: f2(g.sums.pending!), marginPct: matched.isZero() ? null : g.sums.profit!.div(matched).toDecimalPlaces(4).toNumber() } : {}),
        ...(stock ? { onHand: g.stockUnits.qty, stockUom: g.stockUnits.uom, stockUnits: g.stockUnits.units, belowReorder: g.below, inStock: g.inStock } : {}),
        ...(stock && cost ? { value: f2(g.sums.value!) } : {}),
        ...(r === 'movers' ? { fast: g.moves.fast, slow: g.moves.slow, notMoving: g.moves.not_moving } : {}),
      })
      const order = (a: ReturnType<typeof shape>, b: ReturnType<typeof shape>) => (a.key === NONE ? 1 : 0) - (b.key === NONE ? 1 : 0)
        || (sales ? D(b.net ?? 0).comparedTo(D(a.net ?? 0)) : 0) || (stock && cost ? D(b.value ?? 0).comparedTo(D(a.value ?? 0)) : 0) || (a.customer ?? '').localeCompare(b.customer ?? '') || a.label.localeCompare(b.label)
      const out = [...groups.values()].map(g => shape(g, mGroup.get(g.key) ?? D(0))).sort(order)
      const share = sales ? total.sums.net! : D(0)
      for (const g of out as (ReturnType<typeof shape> & { share?: number | null })[]) if (sales) g.share = share.isZero() ? null : D(g.net ?? 0).div(share).toDecimalPlaces(4).toNumber()
      const notes = [
        'Each item is counted once, in one group; totals are the sum of the items. Quantities are added only within one unit: a group with items in different units lists each unit.',
        ...(sales ? ['Sales are net of VAT and line discounts, in base currency, less credit notes dated in the period. Opening balance invoices are left out.'] : []),
        ...(sales && cost ? ['Cost is what the deliveries posted to cost of sales, less goods returned. Gross profit sets cost against the sales whose goods went out; sales not yet delivered are shown apart.'] : []),
        ...(stock ? ['Stock is as it stands today' + (cost ? ', valued at average cost as on the stock screen.' : '.')] : []),
        ...(r === 'movers' ? [`Fast movers: the items making up the first ${q.fast}% of net sales in the period. Slow movers sold less. Not moving: in stock with no sale in the period.`] : []),
        ...(r === 'families' ? ['Only items made as variants of a family are included.'] : []),
      ]
      return { report: r, by, level: q.level, attr: q.attr ?? null, from, to, months: mon, may: { sales, stock, cost }, groups: out, items: rows, totals: { ...shape(total, matchedAll), key: '', label: 'Total' }, notes }
    })
  })

  /** The drill-down's last step: the documents behind one item's figures (invoices and credit notes in the period) and its stock by warehouse. */
  app.get('/reports/catalogue/item', async req => {
    const p = me(req)
    if (!seesSales(p) && !seesStock(p)) throw forbidden('Your role cannot see sales or stock reports.')
    const q = z.object({ sku: z.string().trim().toUpperCase().min(1).max(80), from: dateStr.optional(), to: dateStr.optional(), branchId: z.string().max(80).optional(), wh: z.string().max(80).optional(), customerId: z.string().max(80).optional() }).parse(req.query)
    if (q.branchId && !canBranch(p, q.branchId)) throw forbidden('You do not have access to this branch.')
    const to = q.to ?? today(), from = q.from ?? `${to.slice(0, 4)}-01-01`
    const cost = seesCost(p)
    return withCompany(db, p.companyId, async tx => {
      const it = (await tx.query<{ sku: string; name: string; uom: string }>('SELECT sku, name, uom FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, q.sku])).rows[0]
      if (!it) throw badRequest('There is no such item.')
      const args = [p.companyId, from, to, q.branchId ?? null, q.wh ?? null, branchesOf(p), q.sku, q.customerId ?? null]
      const scope = `v.company_id=$1 AND ($4::text IS NULL OR v.branch_id=$4) AND ($5::text IS NULL OR v.wh=$5) AND ($6::text[] IS NULL OR v.branch_id = ANY($6)) AND ($8::text IS NULL OR v.customer_id=$8)`
      const docs = seesSales(p) ? (await tx.query<{ kind: string; id: string; docNo: string; date: string; customerId: string; customer: string; branch: string; qty: string; net: string; cost: string }>(
        `SELECT 'invoice' AS kind, v.id, v.doc_no AS "docNo", to_char(v.doc_date,'YYYY-MM-DD') AS date, v.customer_id AS "customerId", c.name AS customer, b.name AS branch,
                sum(l.qty) AS qty, sum(l.net) AS net, sum(l.delivered_value) AS cost
           FROM sales_invoice v JOIN sales_invoice_line l ON l.company_id=v.company_id AND l.invoice_id=v.id JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id JOIN branch b ON b.company_id=v.company_id AND b.id=v.branch_id
          WHERE ${scope} AND NOT v.opening AND v.doc_date BETWEEN $2 AND $3 AND l.sku=$7 GROUP BY v.company_id, v.id, c.name, b.name
         UNION ALL
         SELECT 'credit_note', cn.id, cn.doc_no, to_char(cn.doc_date,'YYYY-MM-DD'), cn.customer_id, c.name, b.name, -sum(cl.returned_qty), -sum(cl.net),
                -COALESCE((SELECT sum(m.value) FROM stock_move m WHERE m.company_id=cn.company_id AND m.doc_type='CN' AND m.doc_id=cn.id AND m.sku=$7), 0)
           FROM credit_note cn LEFT JOIN sales_invoice v ON v.company_id=cn.company_id AND v.id=cn.invoice_id JOIN credit_note_line cl ON cl.company_id=cn.company_id AND cl.credit_id=cn.id
           JOIN party c ON c.company_id=cn.company_id AND c.id=cn.customer_id JOIN branch b ON b.company_id=cn.company_id AND b.id=COALESCE(v.branch_id, cn.branch_id)
          WHERE ${CREDIT_SCOPE} AND cn.doc_date BETWEEN $2 AND $3 AND cl.sku=$7 GROUP BY cn.company_id, cn.id, c.name, b.name
          ORDER BY 4, 3`, args)).rows
        // by date, the invoice before a credit note against it on the same day
        .sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'invoice' ? 0 : 1) - (b.kind === 'invoice' ? 0 : 1) || a.docNo.localeCompare(b.docNo))
        .map(d => ({ ...d, qty: fq(D(d.qty)), net: f2(D(d.net)), cost: cost ? f2(D(d.cost)) : undefined })) : []
      const stock = seesStock(p) ? (await tx.query<{ wh: string; whName: string; branch: string; onHand: string; committed: string; available: string; value: string }>(
        `SELECT b.wh, w.name AS "whName", br.name AS branch, greatest(b.on_hand, 0) AS "onHand", ${committedAt('b')} AS committed, greatest(b.on_hand - ${committedAt('b')}, 0) AS available, round(b.on_hand * COALESCE(c.avg_cost, i.std_cost), 2) AS value
           FROM stock_balance b JOIN warehouse w ON w.company_id=b.company_id AND w.id=b.wh JOIN branch br ON br.company_id=w.company_id AND br.id=w.branch_id
           JOIN item i ON i.company_id=b.company_id AND i.sku=b.sku LEFT JOIN item_cost c ON c.company_id=b.company_id AND c.sku=b.sku
          WHERE b.company_id=$1 AND b.sku=$2 AND (b.on_hand <> 0 OR ${committedAt('b')} <> 0) AND ($3::text IS NULL OR w.branch_id=$3) AND ($4::text IS NULL OR b.wh=$4) AND ($5::text[] IS NULL OR w.branch_id = ANY($5))
          ORDER BY br.name, w.name`, [p.companyId, q.sku, q.branchId ?? null, q.wh ?? null, branchesOf(p)])).rows.map(s => ({ ...s, committed: fq(D(s.committed)), available: fq(D(s.available)), value: cost ? s.value : undefined })) : []
      return { item: it, from, to, docs, stock, may: { sales: seesSales(p), stock: seesStock(p), cost } }
    })
  })
}
