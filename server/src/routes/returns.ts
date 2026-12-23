import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, forbidden, notFound, conflict, type Principal } from '../access.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import * as proc from '../process/engine.js'
import { GATES, type DocType } from '../process/model.js'

/**
 * Return requests (client feedback 16 Dec, 8.2 to 8.5, first part). A sales or purchase return can be raised as a
 * request that is approved before anything is posted. Process Setup decides when:
 *  - the step "Sales return request" / "Purchase return request" set to mandatory: every return is a request, and
 *    someone posts it with "Post return" (after approval where a rule applies);
 *  - approval rules on "Post sales return" / "Post purchase return" (by amount, branch, item category, warranty case):
 *    a return that a rule catches becomes a request and waits for approval; any other return posts at once.
 * With nothing set up, returns post at once exactly as before. The request keeps the body the return screen sent and
 * posts it unchanged (dated the day it is posted) through the same code as a direct return.
 */
export type RetMode = 'invoice' | 'invoices' | 'direct' | 'order' | 'orders' | 'direct_purchase'
export interface RetLine { sku: string; qty: string; back: string; ref?: string }
export interface Posted { result: unknown; branchId: string; partyId: string; total: string; lines: RetLine[]; refs: string[]; docs: { type: string; id: string; docNo: string }[] }
export type Poster = (tx: Tx, p: Principal, raw: unknown, ip: string) => Promise<Posted>

/** The return endpoints of the sales and purchase routes register what posts each kind of return. */
export const posters: Partial<Record<RetMode, Poster>> = {}

const KIND: Record<RetMode, 'sales' | 'purchase'> = { invoice: 'sales', invoices: 'sales', direct: 'sales', order: 'purchase', orders: 'purchase', direct_purchase: 'purchase' }
const DOC: Record<'sales' | 'purchase', DocType> = { sales: 'sales_return', purchase: 'purchase_return' }
const STEP: Record<'sales' | 'purchase', string> = { sales: 'sales_return_request', purchase: 'purchase_return_request' }
const PREFIX: Record<'sales' | 'purchase', string> = { sales: 'SRR', purchase: 'PRR' }
const WORD: Record<'sales' | 'purchase', string> = { sales: 'Sales return request', purchase: 'Purchase return request' }

/** May this user post the return a request holds? The same rights as posting that return directly. */
export const mayPost = (p: Principal, kind: 'sales' | 'purchase') => kind === 'sales' ? can(p, 'finance', 'create') : can(p, 'procurement', 'post')
const mayView = (p: Principal, kind: 'sales' | 'purchase') => kind === 'sales' ? can(p, 'finance', 'view') || can(p, 'sales', 'view') : can(p, 'procurement', 'view')

const poster = (mode: RetMode): Poster => {
  const f = posters[mode]
  if (!f) throw new Error(`No poster for ${mode} returns`)
  return f
}

/**
 * Post a return now, or keep it as a request when Process Setup asks for one. The return is first tried in a savepoint,
 * so a request is only made for a return that would post today (stock, quantities and dates are checked as usual).
 */
export async function returnOrRequest(tx: Tx, p: Principal, mode: RetMode, raw: unknown, ip: string): Promise<unknown> {
  const post = poster(mode)
  const ctx = await proc.loadCtx(tx, p.companyId)
  if (ctx.plain) return (await post(tx, p, raw, ip)).result
  const kind = KIND[mode]
  await tx.query('SAVEPOINT return_try')
  const tried = await post(tx, p, raw, ip)
  const def = await proc.currentDef(tx, p, kind, tried.branchId)
  const gate = GATES[DOC[kind]].gate
  const mandatory = def?.steps[STEP[kind]] === 'mandatory'
  const rules = !!def?.approvals.some(r => r.active && r.gate === gate)
  if (!mandatory && !rules) { await tx.query('RELEASE SAVEPOINT return_try'); return tried.result }
  // a request is needed (or may be): undo the trial posting and keep the return as a request
  await tx.query('ROLLBACK TO SAVEPOINT return_try')
  const body = { ...(raw as Record<string, unknown>) }
  const warranty = body.warranty === true
  delete body.warranty
  const req = await createRequest(tx, p, kind, mode, body, warranty, tried, ip)
  const gs = await proc.gateState(tx, p, DOC[kind], req.id)
  if (gs.needs) {
    await proc.submit(tx, p, DOC[kind], req.id, mayPost(p, kind), '', ip)
    const v = await proc.gateState(tx, p, DOC[kind], req.id)
    await tx.query('RELEASE SAVEPOINT return_try')
    return { returnRequest: { id: req.id, docNo: req.docNo, status: 'pending', message: `${WORD[kind]} ${req.docNo} is saved and sent for approval. ${v.needs?.message ?? ''}`.trim() } }
  }
  if (!mandatory) {
    // a rule exists but does not catch this return: post it straight away, as before
    await tx.query('ROLLBACK TO SAVEPOINT return_try')
    const r = (await post(tx, p, raw, ip)).result
    await tx.query('RELEASE SAVEPOINT return_try')
    return r
  }
  await tx.query('RELEASE SAVEPOINT return_try')
  return { returnRequest: { id: req.id, docNo: req.docNo, status: 'draft', message: `${WORD[kind]} ${req.docNo} is saved. Post it from ${WORD[kind].toLowerCase()}s when the goods are back.` } }
}

async function createRequest(tx: Tx, p: Principal, kind: 'sales' | 'purchase', mode: RetMode, body: Record<string, unknown>, warranty: boolean, t: Posted, ip: string) {
  const id = randomUUID()
  const date = typeof body.date === 'string' && body.date ? body.date : today()
  const docNo = await proc.docNo(tx, p, kind, PREFIX[kind], date, t.branchId)
  const skus = [...new Set(t.lines.map(l => l.sku).filter(Boolean))]
  const cats = skus.length ? (await tx.query<{ category: string }>(`SELECT DISTINCT category FROM item WHERE company_id=$1 AND sku = ANY($2) AND category <> ''`, [p.companyId, skus])).rows.map(r => r.category) : []
  const reason = typeof body.reason === 'string' ? body.reason : ''
  await tx.query(`INSERT INTO return_request (company_id, id, doc_no, kind, mode, doc_date, party_id, branch_id, reason, warranty, payload, summary, amount, categories, created_by)
                  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [p.companyId, id, docNo, kind, mode, date, t.partyId, t.branchId, reason, warranty, JSON.stringify(body), JSON.stringify({ lines: t.lines, refs: t.refs }), t.total, cats, p.userId])
  await proc.pin(tx, p, DOC[kind], id, t.branchId)
  await audit(tx, p, 'create', 'return_request', id, null, { docNo, kind, mode, amount: t.total, warranty, reason, refs: t.refs }, ip)
  return { id, docNo }
}

const SELECT = `SELECT r.id, r.doc_no AS "docNo", r.kind, r.mode, to_char(r.doc_date,'YYYY-MM-DD') AS date, r.party_id AS "partyId", c.name AS "partyName", r.branch_id AS "branchId", b.name AS "branchName",
                       r.reason, r.warranty, r.amount, r.categories, r.status, r.summary, r.posted_docs AS "postedDocs", r.created_at AS "createdAt", r.posted_at AS "postedAt", r.cancel_reason AS "cancelReason",
                       r.created_by AS "createdBy", u.name AS "createdByName", pu.name AS "postedByName"
                  FROM return_request r JOIN party c ON c.company_id=r.company_id AND c.id=r.party_id LEFT JOIN branch b ON b.company_id=r.company_id AND b.id=r.branch_id
                  LEFT JOIN app_user u ON u.company_id=r.company_id AND u.id=r.created_by LEFT JOIN app_user pu ON pu.company_id=r.company_id AND pu.id=r.posted_by`
interface Row { id: string; docNo: string; kind: 'sales' | 'purchase'; mode: RetMode; status: string; branchId: string; createdBy: string | null; [k: string]: unknown }

/** What the user can do next on a request: post it, or cancel it (approval actions are added by Process Setup). */
const actionsOf = (p: Principal, r: Row) => r.status !== 'draft' ? [] : [...(mayPost(p, r.kind) ? ['post'] : []), ...(mayPost(p, r.kind) || r.createdBy === p.userId ? ['cancel'] : [])]

async function readOne(tx: Tx, p: Principal, id: string) {
  const r = (await tx.query<Row>(`${SELECT} WHERE r.company_id=$1 AND r.id=$2`, [p.companyId, id])).rows[0]
  if (!r || !canBranch(p, r.branchId) || !mayView(p, r.kind)) throw notFound('Return request')
  return proc.decorateOne(tx, p, DOC[r.kind], { ...r, actions: actionsOf(p, r) })
}

export async function returnRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/return-requests', async req => {
    const p = me(req)
    const q = z.object({ kind: z.enum(['sales', 'purchase']) }).parse(req.query)
    if (!mayView(p, q.kind)) throw forbidden('Your role cannot see these returns.')
    return withCompany(db, p.companyId, async tx => {
      const rows = (await tx.query<Row>(`${SELECT} WHERE r.company_id=$1 AND r.kind=$2 ORDER BY (r.status='draft') DESC, r.doc_date DESC, r.doc_no DESC LIMIT 5000`, [p.companyId, q.kind])).rows
        .filter(r => canBranch(p, r.branchId))
      return proc.decorate(tx, p, DOC[q.kind], rows.map(r => ({ ...r, actions: actionsOf(p, r) })))
    })
  })

  app.get('/return-requests/:id', async req => {
    const p = me(req)
    return withCompany(db, p.companyId, tx => readOne(tx, p, (req.params as { id: string }).id))
  })

  /** Post the return a request holds: once approved where a rule applies. It is dated today. */
  app.post('/return-requests/:id/post', async req => {
    const p = me(req)
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const r = (await tx.query<{ kind: 'sales' | 'purchase'; mode: RetMode; status: string; branch_id: string; doc_no: string; payload: Record<string, unknown> }>(
        'SELECT kind, mode, status, branch_id, doc_no, payload FROM return_request WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
      if (!r || !canBranch(p, r.branch_id)) throw notFound('Return request')
      if (!mayPost(p, r.kind)) throw forbidden(`Your role cannot post ${r.kind} returns.`)
      if (r.status !== 'draft') throw conflict(`${r.doc_no} is already ${r.status}.`)
      await proc.assertGate(tx, p, DOC[r.kind], id)
      const body = { ...r.payload }
      delete body.date
      const done = await poster(r.mode)(tx, p, body, req.ip)
      await tx.query(`UPDATE return_request SET status='posted', posted_by=$3, posted_at=now(), posted_docs=$4 WHERE company_id=$1 AND id=$2`, [p.companyId, id, p.userId, JSON.stringify(done.docs)])
      await audit(tx, p, 'post', 'return_request', id, { status: 'draft' }, { status: 'posted', docs: done.docs.map(d => d.docNo) }, req.ip)
      return { request: await readOne(tx, p, id), result: done.result }
    })
  })

  app.post('/return-requests/:id/cancel', async req => {
    const p = me(req)
    const id = (req.params as { id: string }).id
    const b = z.object({ reason: z.string().trim().min(3, 'Say why the request is cancelled.').max(300) }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const r = (await tx.query<{ kind: 'sales' | 'purchase'; status: string; branch_id: string; doc_no: string; created_by: string | null }>(
        'SELECT kind, status, branch_id, doc_no, created_by FROM return_request WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
      if (!r || !canBranch(p, r.branch_id)) throw notFound('Return request')
      if (!mayPost(p, r.kind) && r.created_by !== p.userId) throw forbidden('Only who raised the request, or who can post the return, can cancel it.')
      if (r.status !== 'draft') throw conflict(`${r.doc_no} is already ${r.status}.`)
      await tx.query(`UPDATE return_request SET status='cancelled', cancelled_by=$3, cancel_reason=$4 WHERE company_id=$1 AND id=$2`, [p.companyId, id, p.userId, b.reason])
      await proc.cancelPending(tx, p, DOC[r.kind], id, 'request cancelled', req.ip)
      await audit(tx, p, 'cancel', 'return_request', id, { status: 'draft' }, { status: 'cancelled', reason: b.reason }, req.ip)
      return readOne(tx, p, id)
    })
  })
}
