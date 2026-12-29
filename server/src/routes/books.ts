import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { can, screenCan } from '../access.js'
import { today } from '../stock.js'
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

  /** How many records the lists that are not sent with the books have (staff, leave, payroll, requests, pick lists …), for the
   *  numbers on the Masters and Transactions cards (PF8-012). Only for a screen this role may open, and the same records as that
   *  screen's own list: its branches, its status. A number only: no name or pay leaves the server here. */
  app.get('/books/counts', async req => {
    const p = me(req), t = today(), all = p.branches === 'all'
    const see = (...screens: string[]) => screens.some(s => screenCan(p.perms, s, 'view'))
    const mine = (branch: string) => `($2::text[] IS NULL OR ${branch} = ANY($2))`
    const list = (name: string, table: string, ok: boolean) => ok ? [`SELECT '${name}' AS name, count(*)::int AS n FROM ${table} x WHERE x.company_id=$1 AND ${mine('x.branch_id')}`] : []
    const ofStaff = (name: string, table: string, ok: boolean) => ok ? [`SELECT '${name}' AS name, count(*)::int AS n FROM ${table} x JOIN employee e ON e.company_id=x.company_id AND e.id=x.emp_id WHERE x.company_id=$1 AND ${mine('e.branch_id')}`] : []
    const parts = [
      ...(see('hr:employees') ? [`SELECT 'employees' AS name, count(*)::int AS n FROM employee x WHERE x.company_id=$1 AND x.status='Active' AND ${mine('x.branch_id')}`] : []),
      ...(see('hr:departments') ? [`SELECT 'departments' AS name, count(*)::int AS n FROM (SELECT x.name FROM department x WHERE x.company_id=$1 UNION SELECT x.department FROM employee x WHERE x.company_id=$1 AND x.status='Active' AND ${mine('x.branch_id')}) q`] : []),
      ...(see('hr:devices') ? [`SELECT 'devices' AS name, count(*)::int AS n FROM punch_device x LEFT JOIN project j ON j.company_id=x.company_id AND j.id=x.project_id WHERE x.company_id=$1 AND ${mine('COALESCE(x.branch_id, j.branch_id)')}`] : []),
      ...ofStaff('leave', 'leave_request', see('hr:leave')),
      ...ofStaff('settlement', 'final_settlement', see('hr:gratuity')),
      // a payroll run covers every branch, so only a person with all branches sees the runs, as on its screen
      ...(see('hr:payroll') && all ? [`SELECT 'payroll' AS name, count(*)::int AS n FROM payroll_run x WHERE x.company_id=$1`] : []),
      // the sheets the muster screen lists: this month's, the last 60 days', and any still waiting
      ...(see('hr:muster') ? [`SELECT 'muster' AS name, count(*)::int AS n FROM muster_sheet x JOIN project j ON j.company_id=x.company_id AND j.id=x.project_id WHERE x.company_id=$1 AND ${mine('j.branch_id')} AND (x.work_date >= '${t}'::date - 60 OR x.status='Submitted')`] : []),
      ...list('material-request', 'material_request', see('procurement:requests') || can(p, 'inventory', 'view')),
      ...list('rfq', 'rfq', see('procurement:rfqs')),
      ...list('letter-of-credit', 'letter_of_credit', can(p, 'finance', 'view')),
      ...list('trust-receipt', 'trust_receipt', can(p, 'finance', 'view')),
      ...list('package', 'package', see('sales:packages')),
      ...(see('sales:commissions') || can(p, 'finance', 'view') ? [`SELECT 'commissions' AS name, count(*)::int AS n FROM commission_run x WHERE x.company_id=$1 AND ($2::text[] IS NULL OR true)`] : []),
      ...list('pick-list', 'pick_list', see('inventory:pick-lists')),
      ...list('quality', 'qc_inspection', see('inventory:quality')),
      ...(see('projects:timesheets') ? [`SELECT 'timesheet' AS name, count(*)::int AS n FROM time_entry x JOIN project j ON j.company_id=x.company_id AND j.id=x.project_id WHERE x.company_id=$1 AND ${mine('j.branch_id')}`] : []),
    ]
    if (!parts.length) return {}
    const r = await cq<{ name: string; n: number }>(app.db, p.companyId, parts.map(x => `(${x})`).join(' UNION ALL '), [p.companyId, all ? null : p.branches])
    return Object.fromEntries(r.rows.map(x => [x.name, x.n]))
  })
}
