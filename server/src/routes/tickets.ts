import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { badRequest, can, canBranch, conflict, forbidden, notFound, requirePerm, type Principal } from '../access.js'
import { branchFor, crmSql, ownerFor, requireCrm } from '../crmAccess.js'
import { nextDocNo } from '../numbering.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { managersOf, PRIORITIES, tellTicket, ticketSetup } from '../tickets.js'
import { customer } from './sales.js'
import { READ_ALL, teamsMoved } from './crmplus.js'
import { newer, since } from './reportData.js'
import { warranty } from './service.js'

/* CRM stage 3c (CRM BRD, CRM-10): customer complaints. Each has a category, a priority with its time to resolve, the team and the
   person who look after it, the product, invoice and order it is about, what was done, and what the customer said afterwards.
   While it waits for the customer its time does not run. Seen by the CRM's rule, and by the team it was given to. */
const RESULTS = ['Repaired', 'Replaced', 'Credit or refund', 'Explained', 'Not accepted', 'Other'] as const
const OPEN = ['New', 'In progress', 'Waiting']
const HOUR = 3_600_000
const TicketIn = z.object({
  customerId: z.string().min(1, 'Choose the customer.'), contact: z.string().trim().max(160).default(''), subject: z.string().trim().min(1, 'Say what the complaint is about.').max(200, 'Keep it to 200 letters; the rest goes into the details.'),
  details: z.string().trim().max(4000).default(''), category: z.string().min(1, 'Choose the category.'), priority: z.enum(PRIORITIES), ownerId: z.string().nullish(), teamId: z.string().nullish(), branchId: z.string().nullish(),
  sku: z.string().trim().max(60).nullish(), serial: z.string().trim().max(60).nullish(), invoiceId: z.string().nullish(), orderId: z.string().nullish(), version: z.number().int().optional(),
})
interface Ticket { id: string; no: string; customerId: string; customerName: string; subject: string; category: string; priority: typeof PRIORITIES[number]; status: string; branchId: string | null; teamId: string | null; ownerId: string | null; owner: string | null
  sku: string | null; serial: string | null; warranty: boolean | null; invoiceId: string | null; orderId: string | null; serviceCallId: string | null; openedAt: Date; dueAt: Date; waitingSince: Date | null; waitedMin: number; resolvedAt: Date | null; rating: number | null; reopened: number; version: number }
const UAE = (c: string) => `to_char(${c} AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD')`
const TICKET = `x.id, x.doc_no AS no, x.customer_id AS "customerId", (SELECT c.name FROM party c WHERE c.company_id=x.company_id AND c.id=x.customer_id) AS "customerName", x.contact, x.subject, x.details, x.category, x.priority, x.status,
  x.branch_id AS "branchId", x.team_id AS "teamId", (SELECT t.name FROM crm_team t WHERE t.company_id=x.company_id AND t.id=x.team_id) AS team, x.owner_id AS "ownerId", (SELECT u.name FROM app_user u WHERE u.company_id=x.company_id AND u.id=x.owner_id) AS owner,
  x.sku, x.serial_no AS serial, x.warranty, x.warranty_note AS "warrantyNote", x.invoice_id AS "invoiceId", (SELECT v.doc_no FROM sales_invoice v WHERE v.company_id=x.company_id AND v.id=x.invoice_id) AS "invoiceNo",
  x.order_id AS "orderId", (SELECT o.doc_no FROM sales_order o WHERE o.company_id=x.company_id AND o.id=x.order_id) AS "orderNo", x.service_call_id AS "serviceCallId", (SELECT s.doc_no FROM service_call s WHERE s.company_id=x.company_id AND s.id=x.service_call_id) AS "serviceCallNo",
  ${UAE('x.opened_at')} AS opened, x.opened_at AS "openedAt", x.started_at AS "startedAt", x.due_at AS "dueAt", x.waiting_since AS "waitingSince", x.waited_min AS "waitedMin", x.escalated_at AS "escalatedAt", x.resolved_at AS "resolvedAt", ${UAE('x.resolved_at')} AS "resolvedOn",
  x.result, x.resolution, x.reopened, x.closed_at AS "closedAt", x.rating, x.feedback, x.version`

export function ticketActions(p: Principal, t: { status: string; serviceCallId: string | null }): string[] {
  if (!can(p, 'crm', 'create')) return []
  const visit = !t.serviceCallId && can(p, 'projects', 'create') ? ['visit'] : []
  switch (t.status) {
    case 'New': return ['start', 'resolve', 'wait', ...visit, 'cancel']
    case 'In progress': return ['resolve', 'wait', ...visit, 'cancel']
    case 'Waiting': return ['resume', 'resolve', ...visit, 'cancel']
    case 'Resolved': return ['close', 'reopen']
    case 'Closed': return ['reopen']
    default: return []
  }
}

export async function ticketRoutes(app: FastifyInstance) {
  const db = app.db
  const view = (p: Principal) => requirePerm(p, 'crm', 'view'), edit = (p: Principal) => requirePerm(p, 'crm', 'create')
  const byId = async (tx: Tx, p: Principal, id: string) => (await tx.query<Ticket>(`SELECT ${TICKET} FROM crm_ticket x WHERE x.company_id=$1 AND x.id=$2`, [p.companyId, id])).rows[0]!
  /** One that this person may see, held until the change is saved. */
  const seen = async (tx: Tx, p: Principal, id: string) => {
    await tx.query('SELECT 1 FROM crm_ticket WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
    await requireCrm(tx, p, 'crm_ticket', id, 'Complaint')
    return byId(tx, p, id)
  }
  const whole = async (tx: Tx, p: Principal, id: string) => {
    const t = await byId(tx, p, id)
    return { ...t, actions: ticketActions(p, t), canEdit: can(p, 'crm', 'create') && OPEN.includes(t.status), canNote: can(p, 'crm', 'create') && t.status !== 'Cancelled',
      notes: (await tx.query(`SELECT n.id::text AS id, n.body, n.at, (SELECT u.name FROM app_user u WHERE u.company_id=n.company_id AND u.id=n.by_user) AS by FROM crm_ticket_note n WHERE n.company_id=$1 AND n.ticket_id=$2 ORDER BY n.id DESC`, [p.companyId, id])).rows }
  }

  app.get('/tickets', async req => {
    const p = me(req); view(p)
    const q = since.parse(req.query), seenBy = `x.company_id=$1${crmSql(p, 'x', 'crm_ticket')}`
    return withCompany(db, p.companyId, async tx => {
      if (!q.changedSince) return (await tx.query(`SELECT ${TICKET} FROM crm_ticket x WHERE ${seenBy} ORDER BY opened, no`, [p.companyId])).rows
      if (await teamsMoved(tx, p, q.changedSince, !!p.crmScope)) return READ_ALL
      const rows = (await tx.query(`SELECT ${TICKET} FROM crm_ticket x WHERE ${seenBy} AND ${newer('x', '$2')} ORDER BY opened, no`, [p.companyId, q.changedSince])).rows
      return { rows, ...(await tx.query<{ total: number; parts: number }>(`SELECT count(*)::int AS total, COALESCE(sum(x.version),0)::float AS parts FROM crm_ticket x WHERE ${seenBy}`, [p.companyId])).rows[0]! }
    })
  })

  /** What the form needs once the customer is chosen: their invoices and orders in this person's branches, newest first, and the warranty of a serial number. */
  app.get('/tickets/about', async req => {
    const p = me(req); view(p)
    const q = z.object({ customerId: z.string().min(1), serial: z.string().trim().max(60).optional() }).parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const mine = p.branches === 'all' ? null : p.branches
      const list = async (table: string, no: string) => (await tx.query(`SELECT x.id, x.doc_no AS no, to_char(x.doc_date,'YYYY-MM-DD') AS date, x.total::text AS total,
          COALESCE((SELECT array_agg(DISTINCT l.sku) FROM ${no} AND l.sku IS NOT NULL), '{}') AS skus FROM ${table} x WHERE x.company_id=$1 AND x.customer_id=$2 AND ($3::text[] IS NULL OR x.branch_id = ANY($3))${table === 'sales_order' ? ` AND x.status <> 'cancelled'` : ''} ORDER BY x.doc_date DESC, x.doc_no DESC LIMIT 300`, [p.companyId, q.customerId, mine])).rows
      return { invoices: await list('sales_invoice', 'sales_invoice_line l WHERE l.company_id=x.company_id AND l.invoice_id=x.id'), orders: await list('sales_order', `sales_line l WHERE l.company_id=x.company_id AND l.doc_kind='so' AND l.doc_id=x.id`),
        warranty: q.serial ? await covered(tx, p.companyId, q.serial, q.customerId) : null }
    })
  })
  app.get('/tickets/:id', async req => {
    const p = me(req); view(p)
    const { id } = req.params as { id: string }
    return withCompany(db, p.companyId, async tx => { await requireCrm(tx, p, 'crm_ticket', id, 'Complaint'); return whole(tx, p, id) })
  })

  /** The warranty of a serial number; it covers only the customer the unit was sold to. */
  async function covered(tx: Tx, companyId: string, serial: string, customerId: string) {
    const w = await warranty(tx, companyId, serial), other = 'partyId' in w && !!w.partyId && w.partyId !== customerId
    return { covered: w.covered && !other, note: other ? `${w.note}, but sold to ${w.party}` : w.note, sku: w.sku ?? null }
  }
  /** What is written is checked, and the rest is worked out: the item of the serial number, its warranty, the branch, the team of the category. */
  async function check(tx: Tx, p: Principal, b: z.infer<typeof TicketIn>, cur?: Ticket) {
    if (cur?.customerId !== b.customerId) await customer(tx, p.companyId, b.customerId, true)
    const setup = await ticketSetup(tx, p.companyId), cat = setup.categories.find(c => c.id === b.category)
    if (!cat || (!cat.active && cur?.category !== cat.id)) throw badRequest('Choose the category from the list.')
    const doc = async (table: 'sales_invoice' | 'sales_order', id: string | null | undefined, was: string | null | undefined, what: string) => {
      if (!id) return null
      const r = (await tx.query<{ b: string | null; c: string }>(`SELECT branch_id AS b, customer_id AS c FROM ${table} WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]
      if (!r || r.c !== b.customerId || (id !== was && r.b && !canBranch(p, r.b))) throw badRequest(`Choose one of this customer's ${what}.`)
      return r.b
    }
    const from = await doc('sales_invoice', b.invoiceId, cur?.invoiceId, 'invoices') ?? await doc('sales_order', b.orderId, cur?.orderId, 'orders')
    if (b.invoiceId && b.orderId) await doc('sales_order', b.orderId, cur?.orderId, 'orders')
    const w = b.serial ? await covered(tx, p.companyId, b.serial, b.customerId) : null, sku = b.sku?.toUpperCase() || w?.sku || null
    if (sku && sku !== cur?.sku && !(await tx.query('SELECT 1 FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, sku])).rowCount) throw badRequest(`Unknown item ${sku}.`)
    const teamId = b.teamId === undefined ? cur && cur.category === b.category ? cur.teamId : cat.teamId : b.teamId || null
    if (teamId && teamId !== cur?.teamId && !(await tx.query('SELECT 1 FROM crm_team WHERE company_id=$1 AND id=$2 AND active', [p.companyId, teamId])).rowCount) throw badRequest('Choose one of the sales teams in use.')
    // left without a person it is the team's to pick up; someone who sees only their own records may still hand it to the team
    const ownerId = b.ownerId ? cur?.ownerId === b.ownerId ? b.ownerId : (await ownerFor(tx, p, { ownerId: b.ownerId })).id : null
    const branchId = b.branchId === undefined && !cur && from ? from : await branchFor(tx, p, { branchId: b.branchId, whBranch: null, ownerId }, cur ? { branchId: cur.branchId } : undefined)
    return { setup, cat, w, sku, teamId, ownerId, branchId, label: cat.label }
  }
  const due = (from: Date, hours: number) => new Date(new Date(from).getTime() + hours * HOUR)
  const given = async (tx: Tx, p: Principal, t: Ticket, ownerId: string | null, teamId: string | null) => {
    const to = ownerId ? [ownerId] : teamId ? await managersOf(tx, p.companyId, { teamId, ownerId: null, branchId: t.branchId }) : []
    await tellTicket(tx, p.companyId, to.filter(u => u !== p.userId), 'crm.ticket.given', t, `Complaint for you: ${t.no}`, `${t.customerName} · ${t.subject}`)
  }

  app.post('/tickets', async req => {
    const p = me(req); edit(p)
    const b = TicketIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const x = await check(tx, p, b), id = randomUUID(), no = await nextDocNo(tx, p.companyId, 'TKT', today()), at = new Date()
      await tx.query(`INSERT INTO crm_ticket (company_id, id, doc_no, customer_id, contact, subject, details, category, priority, branch_id, team_id, owner_id, sku, serial_no, warranty, warranty_note, invoice_id, order_id, opened_at, due_at, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
        [p.companyId, id, no, b.customerId, b.contact, b.subject, b.details, b.category, b.priority, x.branchId, x.teamId, x.ownerId, x.sku, b.serial || null, x.w?.covered ?? null, x.w?.note ?? '', b.invoiceId || null, b.orderId || null, at, due(at, x.setup.hours[b.priority]), p.userId])
      const t = await byId(tx, p, id)
      await audit(tx, p, 'create', 'ticket', id, null, { no, customer: t.customerName, subject: b.subject, category: x.label, priority: b.priority, owner: t.owner }, req.ip)
      await given(tx, p, t, x.ownerId, x.teamId)
      return whole(tx, p, id)
    })
  })
  app.put('/tickets/:id', async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }, b = TicketIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const t = await seen(tx, p, id)
      if (!OPEN.includes(t.status)) throw conflict(`${t.no} is ${t.status.toLowerCase()}. Open it again to change it.`)
      if (b.version !== undefined && b.version !== t.version) throw conflict('Someone else changed this complaint. Reload and try again.')
      const x = await check(tx, p, b, t), dueAt = b.priority === t.priority ? t.dueAt : due(t.dueAt, x.setup.hours[b.priority] - x.setup.hours[t.priority])
      await tx.query(`UPDATE crm_ticket SET customer_id=$3, contact=$4, subject=$5, details=$6, category=$7, priority=$8, branch_id=$9, team_id=$10, owner_id=$11, sku=$12, serial_no=$13, warranty=$14, warranty_note=$15, invoice_id=$16, order_id=$17, due_at=$18,
          escalated_at=CASE WHEN $18 > now() THEN NULL ELSE escalated_at END, version=version+1 WHERE company_id=$1 AND id=$2`,
        [p.companyId, id, b.customerId, b.contact, b.subject, b.details, b.category, b.priority, x.branchId, x.teamId, x.ownerId, x.sku, b.serial || null, x.w?.covered ?? null, x.w?.note ?? '', b.invoiceId || null, b.orderId || null, dueAt])
      const n = await byId(tx, p, id), label = (k: string) => x.setup.categories.find(c => c.id === k)?.label ?? k
      const was = { customer: t.customerName, subject: t.subject, category: label(t.category), priority: t.priority, owner: t.owner, team: (t as unknown as { team: string | null }).team }, now = { customer: n.customerName, subject: n.subject, category: label(n.category), priority: n.priority, owner: n.owner, team: (n as unknown as { team: string | null }).team }
      await audit(tx, p, 'update', 'ticket', id, was, now, req.ip)
      if (n.ownerId !== t.ownerId || (!n.ownerId && n.teamId !== t.teamId)) await given(tx, p, n, n.ownerId, n.teamId)
      return whole(tx, p, id)
    })
  })

  app.post('/tickets/:id/notes', async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }, b = z.object({ body: z.string().trim().min(1, 'Write the note first.').max(2000, 'Keep a note to 2,000 letters.') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const t = await seen(tx, p, id)
      if (t.status === 'Cancelled') throw conflict(`${t.no} is cancelled.`)
      await tx.query('INSERT INTO crm_ticket_note (company_id, ticket_id, body, by_user) VALUES ($1,$2,$3,$4)', [p.companyId, id, b.body, p.userId])
      return whole(tx, p, id)
    })
  })

  /** One step of a complaint: allowed only when it is the next one. `set` is what changes beside the version. */
  const step = (name: string, fn: (tx: Tx, p: Principal, t: Ticket, body: unknown, now: Date) => Promise<{ set: Record<string, unknown>; after: Record<string, unknown> }>) => app.post(`/tickets/:id/${name}`, async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }
    return withCompany(db, p.companyId, async tx => {
      const t = await seen(tx, p, id)
      if (!ticketActions(p, t).includes(name)) {
        if (name === 'visit' && !can(p, 'projects', 'create')) throw forbidden('Your role cannot make service calls.')
        throw conflict(name === 'visit' && t.serviceCallId ? `${t.no} has a service call already.` : `${t.no} is ${t.status.toLowerCase()}, so this is not its next step.`)
      }
      const r = await fn(tx, p, t, req.body ?? {}, new Date()), keys = Object.keys(r.set)
      await tx.query(`UPDATE crm_ticket SET ${keys.map((k, i) => `${k}=$${i + 3}`).concat('version=version+1').join(', ')} WHERE company_id=$1 AND id=$2`, [p.companyId, id, ...keys.map(k => r.set[k])])
      await audit(tx, p, name, 'ticket', id, { status: t.status }, { status: r.set.status ?? t.status, ...r.after }, req.ip)
      return whole(tx, p, id)
    })
  })
  /** The time it waited for the customer is added to the time it has. */
  const waited = (t: Ticket, now: Date) => {
    if (!t.waitingSince) return {}
    const min = Math.max(0, Math.round((now.getTime() - new Date(t.waitingSince).getTime()) / 60_000))
    return { waiting_since: null, waited_min: t.waitedMin + min, due_at: new Date(new Date(t.dueAt).getTime() + min * 60_000) }
  }
  // whoever starts on one that nobody has takes it
  step('start', async (_tx, p, t, _b, now) => ({ set: { status: 'In progress', started_at: now, ...(t.ownerId ? {} : { owner_id: p.userId }) }, after: t.ownerId ? {} : { owner: p.name } }))
  step('wait', async (tx, p, t, body, now) => {
    const b = z.object({ note: z.string().trim().min(1, 'Say what you wait for.').max(2000) }).parse(body)
    await tx.query('INSERT INTO crm_ticket_note (company_id, ticket_id, body, by_user) VALUES ($1,$2,$3,$4)', [p.companyId, t.id, b.note, p.userId])
    return { set: { status: 'Waiting', waiting_since: now, ...(t.status === 'New' ? { started_at: now } : {}), ...(t.ownerId ? {} : { owner_id: p.userId }) }, after: { note: b.note } }
  })
  step('resume', async (_tx, _p, t, _b, now) => ({ set: { status: 'In progress', ...waited(t, now) }, after: {} }))
  step('resolve', async (_tx, p, t, body, now) => {
    const b = z.object({ result: z.enum(RESULTS, { message: 'Choose what was done.' }), resolution: z.string().trim().min(1, 'Write what was done for the customer.').max(2000) }).parse(body)
    return { set: { status: 'Resolved', resolved_at: now, result: b.result, resolution: b.resolution, ...waited(t, now), ...(t.status === 'New' ? { started_at: now } : {}), ...(t.ownerId ? {} : { owner_id: p.userId }) }, after: { result: b.result, resolution: b.resolution } }
  })
  step('close', async (_tx, _p, _t, body, now) => {
    const b = z.object({ rating: z.number().int().min(1).max(5).nullable().default(null), feedback: z.string().trim().max(1000).default('') }).parse(body)
    return { set: { status: 'Closed', closed_at: now, rating: b.rating, feedback: b.feedback }, after: { ...(b.rating ? { rating: b.rating } : {}), ...(b.feedback ? { feedback: b.feedback } : {}) } }
  })
  // opened again, it has its full time once more
  step('reopen', async (tx, p, t, body, now) => {
    const b = z.object({ reason: z.string().trim().min(1, 'Say why it is opened again.').max(2000) }).parse(body), { hours } = await ticketSetup(tx, p.companyId)
    await tx.query('INSERT INTO crm_ticket_note (company_id, ticket_id, body, by_user) VALUES ($1,$2,$3,$4)', [p.companyId, t.id, b.reason, p.userId])
    if (t.ownerId && t.ownerId !== p.userId) await given(tx, p, t, t.ownerId, null)
    return { set: { status: 'In progress', reopened: t.reopened + 1, resolved_at: null, closed_at: null, rating: null, feedback: '', escalated_at: null, due_at: due(now, hours[t.priority]) }, after: { reason: b.reason, ...(t.rating ? { rating: t.rating } : {}) } }
  })
  step('cancel', async (_tx, _p, t, body, now) => {
    const b = z.object({ reason: z.string().trim().min(1, 'Say why it is cancelled.').max(2000) }).parse(body)
    return { set: { status: 'Cancelled', closed_at: now, resolution: b.reason, ...waited(t, now) }, after: { reason: b.reason } }
  })
  /** A technician is needed: a service call is made from the complaint, and runs as any other in Projects. */
  step('visit', async (tx, p, t) => {
    const id = randomUUID(), on = today(), no = await nextDocNo(tx, p.companyId, 'SVC', on), w = t.serial ? await covered(tx, p.companyId, t.serial, t.customerId) : null, issue = `${t.subject} (${t.no})`.slice(0, 400)
    await tx.query(`INSERT INTO service_call (company_id, id, doc_no, customer_id, opened, issue, sku, serial_no, priority, warranty, warranty_note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [p.companyId, id, no, t.customerId, on, issue, t.sku, t.serial, t.priority, w?.covered ?? null, w?.note ?? null, p.userId])
    await audit(tx, p, 'create', 'service_call', id, null, { no, priority: t.priority, issue, warranty: w?.covered ?? null, complaint: t.no })
    return { set: { service_call_id: id, ...(t.status === 'New' ? { status: 'In progress', started_at: new Date(), ...(t.ownerId ? {} : { owner_id: p.userId }) } : {}) }, after: { serviceCall: no } }
  })
}
