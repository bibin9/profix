import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { can, forbidden, notFound, requirePerm, type Principal } from '../access.js'
import { audit } from '../audit.js'
import { availableTotal, committedAt } from '../backorders.js'
import { me } from '../app.js'
import { seesSales, seesAllCustomers, seesPurchase } from './pricehistory.js'

/*
 * Smart item preview (client, 21 Dec: "Smart search suggestions", from the dropdown and Find items). What to know about one
 * item while it is being added to a sales or purchase document, read only when the item is previewed (never per line):
 *
 * Sales:    stock; the last 5 suppliers (latest posted purchase from each) and the latest buy cost, for those who may
 *           see purchase prices; the last 5 sales to this customer; a suggested selling rate with its reason (the
 *           customer's price list, else their last rate, else the item's selling price); the margin against average
 *           cost, only for those who may see cost.
 * Purchase: stock, quantity on order (inbound) and net units sold in the last 30 days; days of cover; the last 5
 *           suppliers with their lead time (order to first receipt) and on-time share for this item; the best supplier
 *           by price, lead time and on-time delivery, with the reason; the last 5 sales to anyone; a suggested order
 *           quantity for the company's planning period (Settings, 14 days unless changed), never below the reorder
 *           level: max(0, daily demand × days − available − inbound). Too little history is said, not guessed.
 *
 * Posted documents only, in the user's branches. Every amount is per the item's stock unit in the base currency.
 */

const Q = z.object({
  sku: z.string().trim().toUpperCase().min(1).max(60),
  mode: z.enum(['sales', 'purchase']),
  party: z.string().trim().max(60).optional(),
})
/** Cost and margin: finance, and buyers who place orders (the same rule as the item card). */
const seesCost = (p: Principal) => can(p, 'finance', 'view') || can(p, 'procurement', 'create')
export const DEFAULT_PLANNING_DAYS = 14

const n4 = (x: number) => x.toFixed(4)
const n2 = (x: number) => x.toFixed(2)

async function planningDays(tx: Tx, companyId: string) {
  const f = (await tx.query<{ features: { planningDays?: number } | null }>('SELECT features FROM company WHERE id=$1', [companyId])).rows[0]?.features
  const d = Number(f?.planningDays)
  return Number.isInteger(d) && d >= 1 && d <= 365 ? d : DEFAULT_PLANNING_DAYS
}

export async function itemInsightRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/item-insight', async req => {
    const p = me(req)
    const q = Q.parse(req.query ?? {})
    if (q.mode === 'sales' && !seesSales(p)) throw forbidden('Your role cannot see selling prices.')
    if (q.mode === 'purchase' && !seesPurchase(p)) throw forbidden('Your role cannot see purchase prices.')
    const br = p.branches === 'all' ? null : p.branches
    return withCompany(db, p.companyId, async tx => {
      const it = (await tx.query<{ name: string; uom: string; price: string; minPrice: string | null; avgCost: string | null; reorder: string; kind: string | null }>(
        `SELECT i.name, i.uom, i.sale_price::text AS price, i.min_price::text AS "minPrice", COALESCE(nullif(c.avg_cost, 0), nullif(i.std_cost, 0))::text AS "avgCost",
                i.reorder_level::text AS reorder, i.kind
           FROM item i LEFT JOIN item_cost c ON c.company_id=i.company_id AND c.sku=i.sku WHERE i.company_id=$1 AND i.sku=$2`, [p.companyId, q.sku])).rows[0]
      if (!it) throw notFound('Item')
      const stocked = it.kind !== 'service' && it.kind !== 'nonstock'

      // stock in the user's warehouses, and what open orders still bring
      const st = (await tx.query<{ avail: string; net: string }>(
        `SELECT ${availableTotal('b')}::text AS avail, COALESCE(sum(b.on_hand - ${committedAt('b')}), 0)::text AS net FROM stock_balance b JOIN warehouse w ON w.company_id=b.company_id AND w.id=b.wh
          WHERE b.company_id=$1 AND b.sku=$2 AND w.active AND ($3::text[] IS NULL OR w.branch_id = ANY($3))`, [p.companyId, q.sku, br])).rows[0]!
      const inbound = Number((await tx.query<{ q: string }>(
        `SELECT COALESCE(sum(l.qty - l.received_qty), 0)::text AS q FROM purchase_order_line l JOIN purchase_order o ON o.company_id=l.company_id AND o.id=l.po_id
          WHERE l.company_id=$1 AND l.sku=$2 AND o.status NOT IN ('draft','cancelled','closed') AND l.qty > l.received_qty AND ($3::text[] IS NULL OR o.branch_id = ANY($3))`,
        [p.companyId, q.sku, br])).rows[0]!.q)
      // on hand less committed over the warehouses, shown never below zero; what to buy is worked out from the net, so a shortage is still bought
      const available = Number(st.avail), net = Number(st.net)

      // the latest posted purchase from each supplier (the bill, or the order while not billed), newest first
      type Buy = { supplierId: string; supplierName: string; date: string; docType: string; docId: string; docNo: string; qty: string; net: string }
      const buys = seesPurchase(p) ? (await tx.query<Buy>(
        `SELECT DISTINCT ON ("supplierId") * FROM (
           SELECT o.supplier_id AS "supplierId", s.name AS "supplierName", o.doc_date::text AS date, 'purchase_order' AS "docType", o.id AS "docId", o.doc_no AS "docNo",
                  l.qty::text AS qty, (l.net / nullif(l.qty, 0))::text AS net, o.created_at AS at
             FROM purchase_order_line l JOIN purchase_order o ON o.company_id=l.company_id AND o.id=l.po_id JOIN party s ON s.company_id=o.company_id AND s.id=o.supplier_id
            WHERE l.company_id=$1 AND l.sku=$2 AND o.status NOT IN ('draft','cancelled') AND ($3::text[] IS NULL OR o.branch_id = ANY($3))
              AND NOT EXISTS (SELECT 1 FROM purchase_bill bb WHERE bb.company_id=o.company_id AND bb.po_id=o.id)
              AND NOT EXISTS (SELECT 1 FROM purchase_bill_line bl WHERE bl.company_id=o.company_id AND bl.po_id=o.id)
           UNION ALL
           SELECT b.supplier_id, s.name, b.doc_date::text, 'purchase_bill', b.id, b.doc_no, l.qty::text,
                  (l.net / nullif(l.qty, 0))::text, b.posted_at
             FROM purchase_bill_line l JOIN purchase_bill b ON b.company_id=l.company_id AND b.id=l.bill_id JOIN party s ON s.company_id=b.company_id AND s.id=b.supplier_id
            WHERE l.company_id=$1 AND l.sku=$2 AND l.qty > 0 AND NOT b.opening AND ($3::text[] IS NULL OR b.branch_id = ANY($3))
         ) x ORDER BY "supplierId", date DESC, at DESC`, [p.companyId, q.sku, br])).rows.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5) : []

      // lead time (order date to its first receipt) and on time (received by the expected date), per supplier, this item
      const perf = buys.length ? new Map((await tx.query<{ supplierId: string; lead: string | null; orders: string; onTime: string }>(
        `SELECT o.supplier_id AS "supplierId", avg(r.first - o.doc_date)::text AS lead, count(*)::text AS orders,
                count(*) FILTER (WHERE o.expected_date IS NULL OR r.first <= o.expected_date)::text AS "onTime"
           FROM purchase_order o JOIN (SELECT po_id, min(doc_date) AS first FROM goods_receipt_order WHERE company_id=$1 GROUP BY po_id) r ON r.po_id=o.id
          WHERE o.company_id=$1 AND o.supplier_id = ANY($2) AND ($3::text[] IS NULL OR o.branch_id = ANY($3))
            AND EXISTS (SELECT 1 FROM purchase_order_line l WHERE l.company_id=o.company_id AND l.po_id=o.id AND l.sku=$4)
          GROUP BY o.supplier_id`, [p.companyId, buys.map(b => b.supplierId), br, q.sku])).rows.map(r => [r.supplierId, r])) : new Map()
      const suppliers = buys.map(b => {
        const f = perf.get(b.supplierId)
        return { supplierId: b.supplierId, supplierName: b.supplierName, date: b.date, docType: b.docType, docId: b.docId, docNo: b.docNo, qty: b.qty, cost: n4(Number(b.net)),
          leadDays: f?.lead != null ? Math.round(Number(f.lead) * 10) / 10 : null, onTime: f ? Number(f.onTime) / Number(f.orders) : null, receipts: f ? Number(f.orders) : 0 }
      })
      const latestCost = suppliers[0] ? suppliers[0].cost : null

      // sales: to this customer (sales), or to anyone (purchase, for those who may see every customer's rates)
      const saleParty = q.mode === 'sales' ? (q.party || null) : null
      const mayAnySales = q.mode === 'purchase' ? seesSales(p) && seesAllCustomers(p) : !!saleParty
      const sales = mayAnySales ? (await tx.query<{ date: string; docId: string; docNo: string; customerId: string; customerName: string; qty: string; gross: string; net: string }>(
        `SELECT v.doc_date::text AS date, v.id AS "docId", v.doc_no AS "docNo", v.customer_id AS "customerId", pt.name AS "customerName", l.qty::text,
                l.unit_price::text AS gross, (l.net / nullif(l.qty, 0))::text AS net
           FROM sales_invoice_line l JOIN sales_invoice v ON v.company_id=l.company_id AND v.id=l.invoice_id JOIN party pt ON pt.company_id=v.company_id AND pt.id=v.customer_id
          WHERE l.company_id=$1 AND l.sku=$2 AND l.qty > 0 AND NOT v.opening AND ($3::text IS NULL OR v.customer_id=$3) AND ($4::text[] IS NULL OR v.branch_id = ANY($4))
          ORDER BY v.doc_date DESC, v.posted_at DESC LIMIT 5`, [p.companyId, q.sku, saleParty, br])).rows.map(r => ({ ...r, gross: n4(Number(r.gross)), net: n4(Number(r.net)) })) : []

      const cost = seesCost(p) && it.avgCost ? Number(it.avgCost) : null
      const base = { sku: q.sku, mode: q.mode, name: it.name, uom: it.uom, stocked, available: n4(available), suppliers, latestCost, sales, mayCost: seesCost(p), mayPurchase: seesPurchase(p) }

      if (q.mode === 'sales') {
        // the suggested rate and why: the customer's price list, else their last net rate, else the item's selling price
        let rate = Number(it.price ?? 0), reason = 'The item\'s selling price.'
        if (saleParty) {
          const pl = (await tx.query<{ price: string; list: string; group: string | null }>(
            // their own list first, else their customer group's (22 Dec)
            `SELECT pp.price::text AS price, pl.name AS list, CASE WHEN pp.list_id = c.price_list_id THEN NULL ELSE g.name END AS "group"
               FROM party c LEFT JOIN customer_group g ON g.company_id=c.company_id AND g.id=c.customer_group_id
               JOIN price_list_price pp ON pp.company_id=c.company_id AND pp.list_id IN (c.price_list_id, g.price_list_id) AND pp.sku=$3
               JOIN price_list pl ON pl.company_id=pp.company_id AND pl.id=pp.list_id WHERE c.company_id=$1 AND c.id=$2
              ORDER BY (pp.list_id = c.price_list_id) DESC NULLS LAST LIMIT 1`, [p.companyId, saleParty, q.sku])).rows[0]
          if (pl) { rate = Number(pl.price); reason = pl.group ? `The price list of the customer's group ${pl.group}, ${pl.list}.` : `The customer's price list, ${pl.list}.` }
          else if (sales[0]) { rate = Number(sales[0].net); reason = `This customer's last rate, on ${sales[0].docNo}.` }
          else reason = 'No sales to this customer yet: the item\'s selling price.'
        }
        if (it.minPrice && rate < Number(it.minPrice)) { rate = Number(it.minPrice); reason += ' Raised to the bottom price.' }
        const margin = cost != null && rate > 0 ? (rate - cost) / rate : null
        return { ...base, suggestedRate: n2(rate), rateReason: reason, costBasis: cost != null ? n4(cost) : null, margin: margin == null ? null : Math.round(margin * 1000) / 10 }
      }

      // purchase: demand, cover, the suggested quantity and the best supplier
      const days = await planningDays(tx, p.companyId)
      const sold30 = Number((await tx.query<{ q: string }>(
        `SELECT (COALESCE((SELECT sum(l.qty) FROM sales_invoice_line l JOIN sales_invoice v ON v.company_id=l.company_id AND v.id=l.invoice_id
                  WHERE l.company_id=$1 AND l.sku=$2 AND NOT v.opening AND v.doc_date > current_date - 30 AND ($3::text[] IS NULL OR v.branch_id = ANY($3))), 0)
               - COALESCE((SELECT sum(cl.returned_qty) FROM credit_note_line cl JOIN credit_note c ON c.company_id=cl.company_id AND c.id=cl.credit_id
                  WHERE cl.company_id=$1 AND cl.sku=$2 AND c.doc_date > current_date - 30 AND ($3::text[] IS NULL OR c.branch_id = ANY($3))), 0))::text AS q`,
        [p.companyId, q.sku, br])).rows[0]!.q)
      const daily = Math.max(0, sold30) / 30
      const cover = daily > 0 ? Math.max(0, Math.floor(net / daily)) : null
      const need = Math.ceil(Math.max(0, sold30) * days / 30 - 1e-9) // in one step, so 44.0000001 is never 45
      const reorder = Number(it.reorder || 0)
      let suggestQty: number | null = null, qtyReason: string
      if (!stocked) qtyReason = 'Not kept in stock.'
      else if (daily <= 0 && reorder <= 0) qtyReason = 'No sales in the last 30 days and no reorder level: nothing to suggest.'
      else {
        const byDemand = Math.max(0, need - net - inbound)
        const byReorder = reorder > 0 ? Math.max(0, Math.ceil(reorder - net - inbound)) : 0
        suggestQty = Math.max(byDemand, byReorder)
        qtyReason = byReorder > byDemand
          ? `Brings stock up to the reorder level of ${reorder}.`
          : net < 0 ? `${days} days of demand (${need}) plus ${-net} already short, less ${inbound} on order.`
            : `${days} days of demand (${need}) less ${net} available and ${inbound} on order.`
      }
      // best supplier: cheapest normalised cost 50%, shortest lead time 25%, on time 25%; only with 2 or more to compare
      let best: { supplierId: string; supplierName: string; reason: string } | null = null
      if (suppliers.length >= 2) {
        const costs = suppliers.map(s => Number(s.cost)), leads = suppliers.map(s => s.leadDays).filter((x): x is number => x != null)
        const lo = Math.min(...costs), hi = Math.max(...costs), lmin = leads.length ? Math.min(...leads) : 0, lmax = leads.length ? Math.max(...leads) : 0
        const scored = suppliers.map(s => {
          const c = hi > lo ? (hi - Number(s.cost)) / (hi - lo) : 1
          const l = s.leadDays == null ? 0.5 : lmax > lmin ? (lmax - s.leadDays) / (lmax - lmin) : 1
          const o = s.onTime == null ? 0.5 : s.onTime
          return { s, score: c * 0.5 + l * 0.25 + o * 0.25 }
        }).sort((a, b) => b.score - a.score)
        const w = scored[0]!.s
        const bits = [`cost ${Number(w.cost).toFixed(2)}${Number(w.cost) === lo ? ' (lowest)' : ''}`]
        if (w.leadDays != null) bits.push(`lead time ${w.leadDays} days${w.leadDays === lmin ? ' (shortest)' : ''}`)
        if (w.onTime != null) bits.push(`${Math.round(w.onTime * 100)}% on time`)
        best = { supplierId: w.supplierId, supplierName: w.supplierName, reason: bits.join(', ') + '.' }
      }
      return { ...base, inbound: n4(inbound), sold30: n4(Math.max(0, sold30)), coverDays: cover, planningDays: days, suggestQty, qtyReason, best }
    })
  })

  /** The planning period for suggested purchase quantities (Settings), 1 to 365 days; 14 unless changed. */
  app.put('/company/planning-days', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const b = z.object({ days: z.number().int().min(1).max(365) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const was = await planningDays(tx, p.companyId)
      await tx.query(`UPDATE company SET features=COALESCE(features, '{}'::jsonb) || $2::jsonb WHERE id=$1`, [p.companyId, JSON.stringify({ planningDays: b.days })])
      await audit(tx, p, 'update', 'company_planning_days', p.companyId, { planningDays: was }, { planningDays: b.days }, req.ip)
      return { planningDays: b.days }
    })
  })
}
