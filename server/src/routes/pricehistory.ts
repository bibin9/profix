import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { can, forbidden, roleDocsSql, isScreenBased, screenCan, type Principal } from '../access.js'
import { me } from '../app.js'

/*
 * Price history of one item (BRD v1.2, BR-52 quick view and BR-53 detailed panel), read on demand when a document line's
 * history icon is hovered, focused or opened: never one call per line as a document opens.
 *
 * - sales: the item's sales invoice lines. Anyone who may see sales or finance reads the current customer's history; the
 *   other customers' rates (scope=all) only for those who set prices (sales create) or finance.
 * - purchase: the item's purchase order and supplier bill lines. Purchase prices are cost, so only procurement or finance
 *   viewers read them, in the API as on the screen.
 * - A user limited to some branches sees only those branches' documents.
 * Every rate is per the item's stock unit (the unit a line was entered in is kept beside it), in the document's own
 * currency and in the base currency at the document's own day rate, so rates in different units or currencies compare.
 */

const Side = z.enum(['sales', 'purchase'])
const Q = z.object({
  side: Side,
  sku: z.string().trim().toUpperCase().min(1).max(60),
  party: z.string().trim().max(60).optional(),
  scope: z.enum(['party', 'all']).default('party'),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** BR-102 (client, 20 Dec): the hover card's last 5 purchases list each buying once: the bill, or the order while it is
   *  not billed yet. Left out, orders and bills both show, as the full history panel always has. */
  billedOnce: z.enum(['true', 'false']).optional(),
})

export const seesSales = (p: Principal) => can(p, 'sales', 'view') || can(p, 'finance', 'view')
/** Other customers' selling rates: those who set prices, and finance. */
export const seesAllCustomers = (p: Principal) => can(p, 'sales', 'create') || can(p, 'finance', 'view')
/** Purchase prices are cost: procurement and finance only. */
export const seesPurchase = (p: Principal) => can(p, 'procurement', 'view') || can(p, 'finance', 'view')
/** Stock cost (the same rule as the stock screens): finance viewers, or inventory with export rights. */
const seesCost = (p: Principal) => can(p, 'finance', 'view') || can(p, 'inventory', 'export')

export interface PriceRow {
  date: string; docType: 'sales_invoice' | 'purchase_order' | 'purchase_bill' | 'tally_history'; docId: string; docNo: string
  partyId: string; partyName: string; branchId: string; qty: string; uom: string | null; uomFactor: string
  currency: string; fxRate: string | null
  /** per stock unit, in the document's currency */
  gross: string; discount: string; net: string
  /** net per stock unit in the base currency */
  netBase: string
}

export async function priceHistoryRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/price-history', async req => {
    const p = me(req)
    const q = Q.parse(req.query ?? {})
    if (q.side === 'sales' && !seesSales(p)) throw forbidden('Your role cannot see selling prices.')
    if (q.side === 'purchase' && !seesPurchase(p)) throw forbidden('Your role cannot see purchase prices.')
    if (q.side === 'sales' && q.scope === 'all' && !seesAllCustomers(p)) throw forbidden("Your role sees only the current customer's prices.")
    const party = q.scope === 'party' ? (q.party || null) : null
    return withCompany(db, p.companyId, async tx => {
      const base = (await tx.query<{ base: string }>('SELECT base_currency AS base FROM company WHERE id=$1', [p.companyId])).rows[0]?.base ?? 'AED'
      const params: unknown[] = [p.companyId, q.sku, party, q.from ?? null, q.to ?? null, p.branches === 'all' ? null : p.branches, q.limit]
      // the money columns are in the base currency; the document's own currency is that divided by its day rate
      // 21 Dec (stationery checklist 10.6): rates from the sales history imported from Tally follow the invoices, marked as such
      const sql = q.side === 'sales' ? `
        SELECT * FROM (
        SELECT v.doc_date::text AS date, 'sales_invoice' AS "docType", v.id AS "docId", v.doc_no AS "docNo", v.customer_id AS "partyId", pt.name AS "partyName",
               v.branch_id AS "branchId", l.qty::text, NULL::text AS uom, '1' AS "uomFactor", COALESCE(v.currency, $8) AS currency, v.fx_rate::text AS "fxRate",
               l.unit_price AS g, l.discount AS d, l.net AS n, v.posted_at AS at
          FROM sales_invoice_line l JOIN sales_invoice v ON v.company_id=l.company_id AND v.id=l.invoice_id
          JOIN party pt ON pt.company_id=v.company_id AND pt.id=v.customer_id
         WHERE l.company_id=$1 AND l.sku=$2 AND ($3::text IS NULL OR v.customer_id=$3) AND ($4::date IS NULL OR v.doc_date >= $4) AND ($5::date IS NULL OR v.doc_date <= $5)
           AND ($6::text[] IS NULL OR v.branch_id = ANY($6)) AND NOT v.opening${roleDocsSql(p, 'v')}
        UNION ALL
        SELECT h.doc_date::text, 'tally_history', h.id::text, h.voucher_no, h.party_id, pt.name, '', h.qty::text, NULL::text, '1', $8, NULL::text,
               h.rate, GREATEST(h.rate * h.qty - h.amount, 0), h.amount, h.doc_date::timestamptz
          FROM sales_history h JOIN party pt ON pt.company_id=h.company_id AND pt.id=h.party_id
         WHERE h.company_id=$1 AND h.sku=$2 AND ($3::text IS NULL OR h.party_id=$3) AND ($4::date IS NULL OR h.doc_date >= $4) AND ($5::date IS NULL OR h.doc_date <= $5)${p.roleDocsOnly ? ' AND false' : ''}
        ) x`
        : `
        SELECT * FROM (
          SELECT o.doc_date::text AS date, 'purchase_order' AS "docType", o.id AS "docId", o.doc_no AS "docNo", o.supplier_id AS "partyId", pt.name AS "partyName",
                 o.branch_id AS "branchId", l.qty::text, l.uom, l.uom_factor::text AS "uomFactor", COALESCE(o.currency, $8) AS currency, o.fx_rate::text AS "fxRate",
                 l.unit_price AS g, (l.line_discount + l.doc_discount) AS d, l.net AS n, o.created_at AS at
            FROM purchase_order_line l JOIN purchase_order o ON o.company_id=l.company_id AND o.id=l.po_id
            JOIN party pt ON pt.company_id=o.company_id AND pt.id=o.supplier_id
           WHERE l.company_id=$1 AND l.sku=$2 AND o.status NOT IN ('draft','cancelled') AND ($3::text IS NULL OR o.supplier_id=$3)
             AND ($4::date IS NULL OR o.doc_date >= $4) AND ($5::date IS NULL OR o.doc_date <= $5) AND ($6::text[] IS NULL OR o.branch_id = ANY($6))${q.billedOnce === 'true' ? `
             AND NOT EXISTS (SELECT 1 FROM purchase_bill bb WHERE bb.company_id=o.company_id AND bb.po_id=o.id)
             AND NOT EXISTS (SELECT 1 FROM purchase_bill_line bl WHERE bl.company_id=o.company_id AND bl.po_id=o.id)` : ''}${p.roleDocsOnly || (isScreenBased(p.perms) && !screenCan(p.perms, 'procurement:orders', 'view')) ? ' AND false' : ''}
          UNION ALL
          SELECT b.doc_date::text, 'purchase_bill', b.id, b.doc_no, b.supplier_id, pt.name, b.branch_id, l.qty::text, l.uom, l.uom_factor::text,
                 COALESCE(b.currency, $8), b.fx_rate::text, l.unit_price, (l.line_discount + l.doc_discount), l.net, b.posted_at
            FROM purchase_bill_line l JOIN purchase_bill b ON b.company_id=l.company_id AND b.id=l.bill_id
            JOIN party pt ON pt.company_id=b.company_id AND pt.id=b.supplier_id
           WHERE l.company_id=$1 AND l.sku=$2 AND l.qty > 0 AND ($3::text IS NULL OR b.supplier_id=$3)
             AND ($4::date IS NULL OR b.doc_date >= $4) AND ($5::date IS NULL OR b.doc_date <= $5) AND ($6::text[] IS NULL OR b.branch_id = ANY($6)) AND NOT b.opening${roleDocsSql(p, 'b')}
        ) x`
      const rows = (await tx.query<Omit<PriceRow, 'gross' | 'discount' | 'net' | 'netBase'> & { g: string; d: string; n: string }>(
        `${sql} ORDER BY date DESC, at DESC, "docNo" DESC LIMIT $7`, [...params, base])).rows
      const out: PriceRow[] = rows.map(r => {
        const qty = Number(r.qty), fx = r.fxRate ? Number(r.fxRate) : 1
        const netBase = qty > 0 ? Number(r.n) / qty : 0
        const discBase = qty > 0 ? Number(r.d) / qty : 0
        const cur = (n: number) => (n / fx).toFixed(4)
        return { date: r.date, docType: r.docType, docId: r.docId, docNo: r.docNo, partyId: r.partyId, partyName: r.partyName, branchId: r.branchId, qty: r.qty, uom: r.uom, uomFactor: r.uomFactor,
          currency: r.currency, fxRate: r.fxRate, gross: cur(Number(r.g)), discount: cur(discBase), net: cur(netBase), netBase: netBase.toFixed(4) }
      })
      const it = (await tx.query<{ uom: string; price: string | null; cost: string | null; minPrice: string | null; name: string }>(
        `SELECT i.uom, i.sale_price::text AS price, COALESCE(c.avg_cost, i.std_cost)::text AS cost, i.min_price::text AS "minPrice", i.name
           FROM item i LEFT JOIN item_cost c ON c.company_id=i.company_id AND c.sku=i.sku WHERE i.company_id=$1 AND i.sku=$2`, [p.companyId, q.sku])).rows[0]
      return {
        sku: q.sku, side: q.side, scope: q.scope, base, rows: out,
        item: it ? { name: it.name, uom: it.uom, price: it.price, minPrice: it.minPrice, ...(seesCost(p) ? { cost: it.cost } : {}) } : null,
        may: { allParties: q.side === 'purchase' ? true : seesAllCustomers(p), purchase: seesPurchase(p), sales: seesSales(p), cost: seesCost(p) },
      }
    })
  })
}
