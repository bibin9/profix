import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { badRequest, can, conflict, forbidden, notFound, type Principal } from '../access.js'
import { me } from '../app.js'
import { today } from '../stock.js'
import { freezeSql, isFrozen, mayUnlock, unlockers, whyFrozen, type FreezeFacts } from '../freeze.js'

const Reason = z.string().trim().min(5, 'Give a reason of at least 5 characters.').max(300)
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.')

/**
 * Customers frozen for not paying: the company's number of days, freezing one by hand, unlocking, and asking for it.
 * The paths are their own (not under /customers) because a salesman whose role has no Customers screen may still ask.
 */
export async function freezeRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/settings/customer-freeze', async req => {
    const p = me(req)
    return withCompany(db, p.companyId, async tx => (await tx.query('SELECT freeze_after_days AS "freezeAfterDays" FROM company WHERE id=$1', [p.companyId])).rows[0])
  })
  app.put('/settings/customer-freeze', async req => {
    const p = me(req)
    if (!can(p, 'settings', 'create')) throw forbidden('Only an administrator can change this setting.')
    const b = z.object({ freezeAfterDays: z.number().int().min(0).max(3650) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = (await tx.query('SELECT freeze_after_days AS "freezeAfterDays" FROM company WHERE id=$1', [p.companyId])).rows[0]
      await tx.query('UPDATE company SET freeze_after_days=$2 WHERE id=$1', [p.companyId, b.freezeAfterDays])
      await audit(tx, p, 'update', 'company_setting', 'freeze_after_days', before, b, req.ip)
      return b
    })
  })

  /** The customer, held while their freeze is changed. */
  async function held(tx: Tx, p: Principal, id: string) {
    const c = (await tx.query<{ id: string; name: string; code: string; freeze: FreezeFacts }>(
      `SELECT id, name, code, ${freezeSql()} AS freeze FROM party WHERE company_id=$1 AND id=$2 AND kind='customer' FOR UPDATE OF party`, [p.companyId, id])).rows[0]
    if (!c) throw notFound('Customer')
    return c
  }
  const tell = (tx: Tx, p: Principal, users: string[], event: string, c: { id: string; code: string }, title: string, body: string) => tx.query(
    `INSERT INTO notification (company_id, user_id, event, doc_type, doc_id, doc_no, title, body) SELECT $1,u,$3,'customer',$4,$5,$6,$7 FROM unnest($2::text[]) u`,
    [p.companyId, users.filter(u => u !== p.userId), event, c.id, c.code, title, body])
  const decide = async (tx: Tx, p: Principal, c: { id: string; code: string; name: string; freeze: FreezeFacts }, status: 'approved' | 'declined', note: string, title: string) => {
    if (!c.freeze.ask) return
    await tx.query(`UPDATE customer_unlock_request SET status=$3, decided_by=$4, decided_at=now(), note=$5 WHERE company_id=$1 AND id=$2`, [p.companyId, c.freeze.ask.id, status, p.userId, note])
    await tell(tx, p, [c.freeze.ask.byId], `customer.unlock.${status}`, c, title, `${p.name}: ${note}`)
  }

  app.post('/customer-freeze/:id/freeze', async req => {
    const p = me(req)
    if (!mayUnlock(p)) throw forbidden('Only an administrator or Finance can freeze a customer.')
    const b = z.object({ reason: Reason }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const c = await held(tx, p, (req.params as { id: string }).id)
      if (isFrozen(c.freeze)) throw conflict(`${c.name} is already frozen.`)
      await tx.query('UPDATE party SET frozen_at=now(), frozen_by=$3, frozen_reason=$4, unlocked_until=NULL, unlocked_by=NULL, unlocked_reason=NULL WHERE company_id=$1 AND id=$2', [p.companyId, c.id, p.userId, b.reason])
      await audit(tx, p, 'freeze', 'party', c.id, null, { frozen: true, reason: b.reason }, req.ip)
      return { id: c.id, frozen: true }
    })
  })

  app.post('/customer-freeze/:id/unlock', async req => {
    const p = me(req)
    if (!mayUnlock(p)) throw forbidden('Only an administrator or Finance can unlock a customer.')
    const b = z.object({ reason: Reason, until: day.optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const c = await held(tx, p, (req.params as { id: string }).id)
      if (!isFrozen(c.freeze)) throw conflict(`${c.name} is not frozen.`)
      const until = b.until ?? addDays(today(), 7)
      if (until < today() || until > addDays(today(), 365)) throw badRequest('Unlock until a day between today and one year from now.')
      await tx.query('UPDATE party SET frozen_at=NULL, frozen_by=NULL, frozen_reason=NULL, unlocked_until=$3, unlocked_by=$4, unlocked_reason=$5 WHERE company_id=$1 AND id=$2', [p.companyId, c.id, until, p.userId, b.reason])
      await audit(tx, p, 'unlock', 'party', c.id, { frozen: true, why: whyFrozen(c.freeze) }, { frozen: false, until, reason: b.reason }, req.ip)
      await decide(tx, p, c, 'approved', b.reason, `${c.name} is unlocked`)
      return { id: c.id, frozen: false, until }
    })
  })

  app.post('/customer-freeze/:id/ask', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'view') && !can(p, 'crm', 'view')) throw forbidden('Your role cannot see customers.')
    const b = z.object({ reason: Reason }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const c = await held(tx, p, (req.params as { id: string }).id)
      if (!isFrozen(c.freeze)) throw conflict(`${c.name} is not frozen. Open the customer again to see the latest.`)
      if (c.freeze.ask) throw conflict(`${c.freeze.ask.by ?? 'Someone'} already asked for ${c.name} to be unlocked. It is waiting for an administrator or Finance.`)
      const id = randomUUID()
      await tx.query('INSERT INTO customer_unlock_request (company_id, id, customer_id, reason, asked_by) VALUES ($1,$2,$3,$4,$5)', [p.companyId, id, c.id, b.reason, p.userId])
      await audit(tx, p, 'ask_unlock', 'party', c.id, null, { reason: b.reason }, req.ip)
      await tell(tx, p, await unlockers(tx, p.companyId), 'customer.unlock.asked', c, `Unlock ${c.name}?`, `${p.name} asks: ${b.reason}`)
      return { id }
    })
  })

  app.post('/customer-freeze/:id/decline', async req => {
    const p = me(req)
    if (!mayUnlock(p)) throw forbidden('Only an administrator or Finance can answer this request.')
    const b = z.object({ reason: Reason }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const c = await held(tx, p, (req.params as { id: string }).id)
      if (!c.freeze.ask) throw conflict('This request was already answered.')
      await decide(tx, p, c, 'declined', b.reason, `${c.name} stays frozen`)
      await audit(tx, p, 'decline_unlock', 'party', c.id, null, { reason: b.reason }, req.ip)
      return { id: c.id }
    })
  })
}
