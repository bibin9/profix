import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, notFound, badRequest, conflict } from '../access.js'
import { today } from '../stock.js'
import { me } from '../app.js'

/* Customer portal access (Sales > Customer Portal, full test 9 Dec): Sales and the Owner invite a buyer at a customer by
   email, one sign-in per customer and an email used once; removing access is kept with who removed it. */
interface Row { id: string; customerId: string; customerName: string; email: string; invitedOn: string; invitedBy: string | null; invitedByName: string | null }
const read = async (tx: Tx, companyId: string, id?: string) => (await tx.query<Row>(
  `SELECT a.id, a.customer_id AS "customerId", c.name AS "customerName", a.email, to_char(a.invited_on,'YYYY-MM-DD') AS "invitedOn", a.invited_by AS "invitedBy", u.name AS "invitedByName"
     FROM portal_access a JOIN party c ON c.company_id=a.company_id AND c.id=a.customer_id LEFT JOIN app_user u ON u.id=a.invited_by
    WHERE a.company_id=$1 AND a.revoked_on IS NULL AND ($2::text IS NULL OR a.id=$2) ORDER BY c.name`, [companyId, id ?? null])).rows

export async function portalRoutes(app: FastifyInstance) {
  const db = app.db
  app.get('/portal-access', async req => {
    const p = me(req)
    requirePerm(p, 'sales', 'view')
    return withCompany(db, p.companyId, tx => read(tx, p.companyId))
  })
  app.post('/portal-access', async req => {
    const p = me(req)
    requirePerm(p, 'sales', 'create')
    const b = z.object({ customerId: z.string().min(1, 'Choose a customer.'), email: z.string().trim().toLowerCase() }).parse(req.body)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email)) throw badRequest('Enter a valid email address.')
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`portal:${p.companyId}`])
      const c = (await tx.query<{ id: string; name: string }>(`SELECT id, name FROM party WHERE company_id=$1 AND id=$2 AND kind='customer'`, [p.companyId, b.customerId])).rows[0]
      if (!c) throw badRequest('Choose a customer.')
      if ((await tx.query('SELECT 1 FROM portal_access WHERE company_id=$1 AND customer_id=$2 AND revoked_on IS NULL', [p.companyId, c.id])).rowCount) throw conflict(`${c.name} already has portal access.`)
      if ((await tx.query('SELECT 1 FROM portal_access WHERE company_id=$1 AND lower(email)=$2 AND revoked_on IS NULL', [p.companyId, b.email])).rowCount) throw conflict('That email is already used by another customer.')
      const id = randomUUID()
      await tx.query('INSERT INTO portal_access (company_id, id, customer_id, email, invited_on, invited_by) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, id, c.id, b.email, today(), p.userId])
      await audit(tx, p, 'invite', 'portal_access', id, null, { customer: c.name, email: b.email }, req.ip)
      return (await read(tx, p.companyId, id))[0]
    })
  })
  app.post('/portal-access/:id/revoke', async req => {
    const p = me(req)
    requirePerm(p, 'sales', 'create')
    const { id } = req.params as { id: string }
    return withCompany(db, p.companyId, async tx => {
      const r = await tx.query('UPDATE portal_access SET revoked_on=$3, revoked_by=$4 WHERE company_id=$1 AND id=$2 AND revoked_on IS NULL', [p.companyId, id, today(), p.userId])
      if (!r.rowCount) throw notFound('Portal access')
      await audit(tx, p, 'revoke', 'portal_access', id, null, null, req.ip)
      return { ok: true }
    })
  })
}
