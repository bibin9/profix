import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { can, forbidden, requireBranch, type Principal } from '../access.js'
import { warehouse } from '../stock.js'
import { openPOLines } from './purchase.js'
import { me } from '../app.js'

/*
 * Line margin (15 Dec, compared with Business Central's sales order lines): the cost of each item on a sales order, so the
 * order and its form can show the margin of each line and of the whole order.
 *
 * - Margin is a finance figure: only roles that see finance (Owner, Finance Manager, Branch Manager) read it. Sales and the
 *   warehouse never get a cost from here, in the API as on the screen.
 * - The cost is the item's current average cost per stock unit; before its first receipt, its standard cost. An item with
 *   neither has no cost (null): the screen says "No cost" instead of a margin of 100%.
 * - One call for all the items of a document, read when the document opens or its items change; never one call per line.
 *
 * Stock outlook (GET /stock-outlook): for a sales line, what is coming into its warehouse on open purchase orders. Sales has
 * no access to purchase orders, so it gets the quantity and the earliest expected date only; roles that may open purchase
 * orders (purchasing, finance) also get the order numbers. Quantities only, no prices.
 */

export const seesMargin = (p: Principal) => can(p, 'finance', 'view')

const Q = z.object({ skus: z.string().trim().max(4000) })

export async function lineCostRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/line-costs', async req => {
    const p = me(req)
    if (!seesMargin(p)) throw forbidden('Your role cannot see cost or margin.')
    const { skus: raw } = Q.parse(req.query ?? {})
    const skus = [...new Set(raw.split(',').map(s => s.trim().toUpperCase()).filter(Boolean))].slice(0, 300)
    if (!skus.length) return { costs: {} }
    return withCompany(db, p.companyId, async tx => {
      const r = await tx.query<{ sku: string; cost: string | null }>(
        `SELECT i.sku,
                CASE WHEN COALESCE(c.avg_cost, 0) > 0 THEN c.avg_cost::text
                     WHEN COALESCE(c.qty, 0) <= 0 AND i.std_cost > 0 THEN i.std_cost::text
                     ELSE NULL END AS cost
           FROM item i LEFT JOIN item_cost c ON c.company_id=i.company_id AND c.sku=i.sku
          WHERE i.company_id=$1 AND i.sku = ANY($2)`, [p.companyId, skus])
      const costs: Record<string, string | null> = {}
      for (const row of r.rows) costs[row.sku] = row.cost
      return { costs }
    })
  })

  app.get('/stock-outlook', async req => {
    const p = me(req)
    if (!(can(p, 'sales', 'view') || can(p, 'inventory', 'view') || can(p, 'procurement', 'view') || can(p, 'finance', 'view'))) throw forbidden('Your role cannot see stock.')
    const q = z.object({ wh: z.string().trim().min(1).max(60), skus: z.string().trim().max(4000) }).parse(req.query ?? {})
    const skus = [...new Set(q.skus.split(',').map(s => s.trim().toUpperCase()).filter(Boolean))].slice(0, 100)
    const seesOrders = can(p, 'procurement', 'view') || can(p, 'finance', 'view')
    return withCompany(db, p.companyId, async tx => {
      const w = await warehouse(tx, p.companyId, q.wh)
      requireBranch(p, w.branchId)
      const out: Record<string, { coming: string; firstExpected: string | null; orders?: { docNo: string; toCome: string; expected: string | null }[] }> = {}
      for (const sku of skus) {
        const rows = await openPOLines(tx, p.companyId, sku, w.id)
        if (!rows.length) continue
        const coming = rows.reduce((a, r) => a + Number(r.toCome), 0)
        const dates = rows.map(r => r.expected).filter((x): x is string => !!x).sort()
        out[sku] = { coming: coming.toFixed(4), firstExpected: dates[0] ?? null, ...(seesOrders ? { orders: rows.map(r => ({ docNo: r.docNo, toCome: r.toCome, expected: r.expected })) } : {}) }
      }
      return { wh: w.id, items: out }
    })
  })
}
