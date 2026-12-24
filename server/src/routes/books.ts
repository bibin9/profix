import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { can } from '../access.js'
import { cq, withCompany } from '../db.js'
import { me } from '../app.js'
import { changesSince } from '../changes.js'

/** What the running version is: lists read from another version may have another shape, so the screens read them all again. */
const VERSION = (process.env.RAILWAY_GIT_COMMIT_SHA ?? process.env.GIT_SHA ?? 'dev').slice(0, 12)

export async function bookRoutes(app: FastifyInstance) {
  /** The tables of this company changed since the screens' last read, so they read again only the lists made from them. */
  app.get('/books/changes', async req => {
    const p = me(req)
    const q = z.object({ since: z.string().regex(/^\d{1,20}$/).optional() }).parse(req.query)
    return withCompany(app.db, p.companyId, async tx => ({ version: VERSION, ...await changesSince(tx, p.companyId, q.since ?? null) }))
  })

  /** How many documents each list has in all, for the branches the user has: the lists hold the newest 500, and say so when there
   *  are more (performance test, 24 Dec). Only the lists this role may open. */
  app.get('/books/totals', async req => {
    const p = me(req), sales = can(p, 'sales', 'view') || can(p, 'finance', 'view'), buys = can(p, 'procurement', 'view'), stock = can(p, 'inventory', 'view')
    const one = (name: string, sql: string) => `SELECT '${name}' AS name, count(*)::int AS n FROM ${sql}`
    const parts = [
      ...(sales ? [one('quotations', 'quotation x WHERE x.company_id=$1 AND ($2::text[] IS NULL OR x.branch_id = ANY($2))'), one('salesOrders', 'sales_order x WHERE x.company_id=$1 AND ($2::text[] IS NULL OR x.branch_id = ANY($2))'),
        one('salesReturns', 'credit_note x LEFT JOIN sales_invoice v ON v.company_id=x.company_id AND v.id=x.invoice_id WHERE x.company_id=$1 AND ($2::text[] IS NULL OR COALESCE(v.branch_id, x.branch_id) = ANY($2))')] : []),
      ...(buys ? [one('purchaseOrders', 'purchase_order x WHERE x.company_id=$1 AND ($2::text[] IS NULL OR x.branch_id = ANY($2))'),
        one('goodsReceipts', 'goods_receipt x JOIN warehouse w ON w.company_id=x.company_id AND w.id=x.wh WHERE x.company_id=$1 AND ($2::text[] IS NULL OR COALESCE(x.branch_id, w.branch_id) = ANY($2))')] : []),
      ...(stock ? [one('transfers', 'transfer x JOIN warehouse f ON f.company_id=x.company_id AND f.id=x.from_wh JOIN warehouse w ON w.company_id=x.company_id AND w.id=x.to_wh WHERE x.company_id=$1 AND ($2::text[] IS NULL OR f.branch_id = ANY($2) OR w.branch_id = ANY($2))'),
        one('stockEntries', 'stock_adjustment x JOIN warehouse w ON w.company_id=x.company_id AND w.id=x.wh WHERE x.company_id=$1 AND ($2::text[] IS NULL OR w.branch_id = ANY($2))')] : []),
    ]
    if (!parts.length) return {}
    const r = await cq<{ name: string; n: number }>(app.db, p.companyId, parts.join(' UNION ALL '), [p.companyId, p.branches === 'all' ? null : p.branches])
    return Object.fromEntries(r.rows.map(x => [x.name, x.n]))
  })
}
