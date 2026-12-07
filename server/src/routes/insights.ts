import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { audit } from '../audit.js'
import { can, forbidden, notFound } from '../access.js'
import { me } from '../app.js'
import { today } from '../stock.js'
import { customerRatings, supplierRatings, supplierOptions } from '../insights.js'

const viewCustomers = (p: Parameters<typeof can>[0]) => can(p, 'sales', 'view') || can(p, 'finance', 'view') || can(p, 'crm', 'view')
const viewSuppliers = (p: Parameters<typeof can>[0]) => can(p, 'procurement', 'view') || can(p, 'finance', 'view')
const GRADES = ['A', 'B', 'C', 'D', 'NEW'] as const

/** Customer and supplier ratings, the best supplier for an item, and the credit-risk policy. */
export async function insightRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/customers/:id/rating', async req => {
    const p = me(req)
    if (!viewCustomers(p)) throw forbidden('Your role cannot see customers.')
    return withCompany(db, p.companyId, async tx => {
      const r = (await customerRatings(tx, p.companyId, today(), (req.params as { id: string }).id))[0]
      if (!r) throw notFound('Customer')
      return r
    })
  })
  app.get('/insights/customers', async req => {
    const p = me(req)
    if (!viewCustomers(p)) throw forbidden('Your role cannot see customers.')
    const q = z.object({ grade: z.enum(GRADES).optional() }).parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const rows = (await customerRatings(tx, p.companyId, today())).filter(r => !q.grade || r.grade === q.grade)
      // Worst first: they need attention.
      rows.sort((a, b) => (a.score ?? 101) - (b.score ?? 101) || a.customerName.localeCompare(b.customerName))
      return { rows, counts: Object.fromEntries(GRADES.map(g => [g, rows.filter(r => r.grade === g).length])) }
    })
  })
  app.get('/suppliers/:id/rating', async req => {
    const p = me(req)
    if (!viewSuppliers(p)) throw forbidden('Your role cannot see suppliers.')
    return withCompany(db, p.companyId, async tx => {
      const r = (await supplierRatings(tx, p.companyId, today(), (req.params as { id: string }).id))[0]
      if (!r) throw notFound('Supplier')
      return r
    })
  })
  app.get('/insights/suppliers', async req => {
    const p = me(req)
    if (!viewSuppliers(p)) throw forbidden('Your role cannot see suppliers.')
    const q = z.object({ grade: z.enum(GRADES).optional() }).parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const rows = (await supplierRatings(tx, p.companyId, today())).filter(r => !q.grade || r.grade === q.grade)
      rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.supplierName.localeCompare(b.supplierName))
      return { rows, counts: Object.fromEntries(GRADES.map(g => [g, rows.filter(r => r.grade === g).length])) }
    })
  })
  app.get('/items/:sku/supplier-options', async req => {
    const p = me(req)
    if (!viewSuppliers(p)) throw forbidden('Your role cannot see suppliers.')
    const sku = (req.params as { sku: string }).sku
    return withCompany(db, p.companyId, async tx => {
      if (!(await tx.query('SELECT 1 FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, sku])).rowCount) throw notFound('Item')
      return { sku, rows: await supplierOptions(tx, p.companyId, today(), sku) }
    })
  })

  app.get('/settings/ratings', async req => {
    const p = me(req)
    return withCompany(db, p.companyId, async tx =>
      (await tx.query('SELECT customer_risk_policy AS "customerRiskPolicy" FROM company WHERE id=$1', [p.companyId])).rows[0])
  })
  app.put('/settings/ratings', async req => {
    const p = me(req)
    if (!can(p, 'settings', 'create')) throw forbidden('Only an administrator can change this setting.')
    const b = z.object({ customerRiskPolicy: z.enum(['off', 'warn', 'block']) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = (await tx.query('SELECT customer_risk_policy AS "customerRiskPolicy" FROM company WHERE id=$1', [p.companyId])).rows[0]
      await tx.query('UPDATE company SET customer_risk_policy=$2 WHERE id=$1', [p.companyId, b.customerRiskPolicy])
      await audit(tx, p, 'update', 'company', p.companyId, before, b, req.ip)
      return b
    })
  })
}
