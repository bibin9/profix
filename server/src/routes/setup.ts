import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { forbidden, notFound, type Principal } from '../access.js'
import { me } from '../app.js'

/* Report step 4 (21 Dec): the setup checklist a new company's Owner sees on Home.
   - Only a company made after this was built has a checklist (migration 142); every company made before sees Home as
     it was.
   - Each step ticks itself from the company's own records, so it is never out of step with what was really done. A
     person chooses only two things: to put a step off for later (and back), and, as the Owner, to hide the checklist
     for good. Both are kept on the company and written to the Audit Log.
   - Only the Owner sees it and changes it: setting up the company is theirs. */
export const SETUP_STEPS = ['company', 'vat', 'branches', 'import', 'opening', 'users', 'first-sale', 'einvoicing'] as const
export type SetupStep = typeof SETUP_STEPS[number]
const validTrn = (trn?: string | null) => /^1\d{14}$/.test((trn ?? '').replace(/\s/g, ''))

/** Which steps the company's own records show as done. */
export async function stepsDone(tx: Tx, companyId: string): Promise<Record<SetupStep, boolean>> {
  const r = (await tx.query<{ legal: string; address: string; trn: string | null; branches: boolean; items: boolean; parties: boolean; opening: boolean; users: boolean; sale: boolean; einv: boolean }>(
    `SELECT COALESCE(c.legal_name,'') AS legal, COALESCE(c.address,'') AS address, c.trn,
       EXISTS (SELECT 1 FROM branch b JOIN warehouse w ON w.company_id=b.company_id AND w.branch_id=b.id WHERE b.company_id=c.id AND b.active) AS branches,
       EXISTS (SELECT 1 FROM item i WHERE i.company_id=c.id) AS items,
       EXISTS (SELECT 1 FROM party p WHERE p.company_id=c.id AND p.kind IN ('customer','supplier')) AS parties,
       EXISTS (SELECT 1 FROM opening_batch o WHERE o.company_id=c.id) OR EXISTS (SELECT 1 FROM stock_move m WHERE m.company_id=c.id AND m.kind='opening') AS opening,
       (SELECT count(*) FROM app_user u WHERE u.company_id=c.id AND u.active) > 1 AS users,
       EXISTS (SELECT 1 FROM quotation q WHERE q.company_id=c.id) OR EXISTS (SELECT 1 FROM sales_invoice s WHERE s.company_id=c.id AND NOT s.opening) AS sale,
       EXISTS (SELECT 1 FROM einv_settings e WHERE e.company_id=c.id AND e.appointed AND e.licence_no <> '') AS einv
     FROM company c WHERE c.id=$1`, [companyId])).rows[0]
  if (!r) throw notFound('Company')
  return {
    company: !!r.legal.trim() && !!r.address.trim(), vat: validTrn(r.trn), branches: r.branches, import: r.items && r.parties,
    opening: r.opening, users: r.users, 'first-sale': r.sale, einvoicing: r.einv,
  }
}

const isOwner = (p: Principal) => p.roleId === 'owner'
interface Row { state: 'open' | 'hidden'; later: string[] }
const rowOf = async (tx: Tx, companyId: string) => (await tx.query<Row>('SELECT state, later FROM setup_checklist WHERE company_id=$1', [companyId])).rows[0] ?? null

export async function setupRoutes(app: FastifyInstance) {
  const db = app.db

  /** The checklist for Home: { show: false } for anyone but the Owner, for a company made before the checklist, and
   *  once the Owner has hidden it. Otherwise each step with done or later, in order. */
  app.get('/setup-checklist', async req => {
    const p = me(req)
    if (!isOwner(p)) return { show: false }
    return withCompany(db, p.companyId, async tx => {
      const row = await rowOf(tx, p.companyId)
      if (!row || row.state !== 'open') return { show: false }
      const done = await stepsDone(tx, p.companyId)
      const steps = SETUP_STEPS.map(id => ({ id, done: done[id], later: !done[id] && row.later.includes(id) }))
      return { show: true, steps, done: steps.filter(s => s.done).length, total: steps.length }
    })
  })

  /** Put a step off for later, or back on the list. */
  app.put('/setup-checklist/steps/:id', async req => {
    const p = me(req)
    if (!isOwner(p)) throw forbidden('Only the Owner sets up the company.')
    const { id } = z.object({ id: z.enum(SETUP_STEPS) }).parse(req.params)
    const { later } = z.object({ later: z.boolean() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const row = (await tx.query<Row>('SELECT state, later FROM setup_checklist WHERE company_id=$1 FOR UPDATE', [p.companyId])).rows[0]
      if (!row) throw notFound('Setup checklist')
      const next = later ? [...new Set([...row.later, id])] : row.later.filter(x => x !== id)
      await tx.query('UPDATE setup_checklist SET later=$2, updated_at=now(), updated_by=$3 WHERE company_id=$1', [p.companyId, next, p.userId])
      await audit(tx, p, later ? 'later' : 'undo_later', 'setup_checklist', id, { later: row.later }, { later: next }, req.ip)
      return { ok: true }
    })
  })

  /** The Owner hides the checklist for good. */
  app.post('/setup-checklist/hide', async req => {
    const p = me(req)
    if (!isOwner(p)) throw forbidden('Only the Owner sets up the company.')
    return withCompany(db, p.companyId, async tx => {
      const row = (await tx.query<Row>('SELECT state, later FROM setup_checklist WHERE company_id=$1 FOR UPDATE', [p.companyId])).rows[0]
      if (!row) throw notFound('Setup checklist')
      if (row.state === 'hidden') return { ok: true }
      const done = await stepsDone(tx, p.companyId)
      await tx.query(`UPDATE setup_checklist SET state='hidden', updated_at=now(), updated_by=$2 WHERE company_id=$1`, [p.companyId, p.userId])
      await audit(tx, p, 'hide', 'setup_checklist', p.companyId, { state: row.state }, { state: 'hidden', done: SETUP_STEPS.filter(s => done[s]) }, req.ip)
      return { ok: true }
    })
  })
}
