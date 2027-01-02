import { randomUUID } from 'node:crypto'
import type { Db, Tx } from '../db.js'
import { savepoint, withCompany } from '../db.js'
import { audit } from '../audit.js'
import { canBranch, docVisible, forbidden, HttpError, notFound, conflict, type Principal } from '../access.js'
import { D } from '../money.js'
import { today } from '../stock.js'
import * as proc from './engine.js'
import { links, type Link } from './links.js'
import { triggerOf, type Automation, type Flow, type Trigger } from './model.js'
import { nextDocNo } from '../numbering.js'
import { crmVisible } from '../crmAccess.js'
import { CRM_MOMENTS, mayRead, WAITS } from './times.js'

/* Workflow Studio, Phase 3 step 4 (23 Dec): what PROfixs does by itself when a document waits at a step. A task for someone, or the
   next document prepared as a draft with its task. Or a message to an outside system (process/links.ts). It never posts, approves or pays anything: a draft is submitted by a
   person, with every check and approval that has always had.

   It reads the same waits as "Where work waits" (process/times.ts), so it counts for a document however it was made. It works on
   its own, after the document was saved, so that nothing here can stop or slow a document. Each action runs once for a document
   (a unique key), and only for what happens after it was published. One that cannot be made is kept with the reason, to try again. */

const PARTY: Partial<Record<Trigger['kind'], string>> = { crm_ticket: 'customer_id', deal: 'customer_id', quotation: 'customer_id', sales_order: 'customer_id', delivery_note: 'customer_id', sales_invoice: 'customer_id', purchase_order: 'supplier_id', goods_receipt: 'supplier_id', purchase_bill: 'supplier_id' }
const TABLE: Record<Trigger['kind'], string> = { crm_ticket: 'crm_ticket', crm_lead: 'crm_lead', deal: 'deal', quotation: 'quotation', sales_order: 'sales_order', delivery_note: 'delivery_note', sales_invoice: 'sales_invoice', material_request: 'material_request', rfq: 'rfq', purchase_order: 'purchase_order', goods_receipt: 'goods_receipt', purchase_bill: 'purchase_bill', transfer: 'transfer', expense_claim: 'expense_claim', leave: 'leave_request' }
const MAKER: Record<Trigger['kind'], string> = { crm_ticket: 'owner_id', crm_lead: 'owner_id', deal: 'owner_id', quotation: 'created_by', sales_order: 'created_by', delivery_note: 'posted_by', sales_invoice: 'posted_by', material_request: 'requested_by', rfq: 'created_by', purchase_order: 'created_by', goods_receipt: 'posted_by', purchase_bill: 'posted_by', transfer: 'created_by', expense_claim: 'created_by', leave: 'requested_by' }
/** The total of a document, as "only from a total of" reads it: a lead's estimated value, a deal's amount or the sum of its lines. */
const TOTAL = (kind: Trigger['kind']) => kind === 'crm_lead' ? 'd.est_value' : kind === 'deal' ? 'COALESCE(d.amount, (SELECT sum(l.qty * l.unit_price) FROM deal_line l WHERE l.company_id=d.company_id AND l.deal_id=d.id), 0) * COALESCE(d.fx_rate, 1)' : 'd.total'
/** In the CRM the record belongs to its salesperson: the owner of the lead or deal, the deal's owner for its quotation, the salesman of an invoice or of its customer. */
const SALESPERSON: Partial<Record<Trigger['kind'], string>> = { crm_ticket: 'COALESCE(d.owner_id, d.created_by)', crm_lead: 'd.owner_id', deal: 'd.owner_id',
  quotation: `COALESCE((SELECT x.owner_id FROM deal x WHERE x.company_id=d.company_id AND x.quote_id=d.id AND x.owner_id IS NOT NULL LIMIT 1), d.created_by)`,
  sales_invoice: `COALESCE(d.salesman_id, (SELECT c.salesman_id FROM party c WHERE c.company_id=d.company_id AND c.id=d.customer_id), d.posted_by)` }
const waitSql = (flow: Flow, id: string) => (flow === 'crm' ? CRM_MOMENTS[id] : undefined) ?? WAITS[flow]?.find(w => w.id === id)?.sql
/** What a task is counted under: once for a record, or once for each time it happens to it (`again`), told apart by the day it began. */
const DAY_KEY = /@\d{4}-\d{2}-\d{2}$/
const actionOf = (key: string) => key.replace(DAY_KEY, '')

interface Doc { id: string; no: string; party: string | null; branch: string; /** the day it began to wait */ day?: string }
export interface TaskDb { id: string; template_id: string; action_id: string; action: Automation; flow: Flow; trigger_id: string; title: string; doc_kind: Trigger['kind']; doc_id: string; doc_no: string; party_name: string; branch_id: string; user_ids: string[]; role_ids: string[]
  who: string; due_on: string | null; draft_id: string | null; draft_note: string; status: 'open' | 'done' | 'moved' | 'failed' | 'sending' | 'sent'; problem: string; note: string; created_at: Date; closed_at: Date | null; closed_by: string | null }
const COLS = `id, template_id, action_id, action, flow, trigger_id, title, doc_kind, doc_id, doc_no, party_name, branch_id, user_ids, role_ids, who, to_char(due_on,'YYYY-MM-DD') AS due_on, draft_id, draft_note, status, problem, note, created_at, closed_at, closed_by`

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

/** Where each action holds: a branch with its own list follows that one, every other branch the company's. */
async function live(tx: Tx, companyId: string): Promise<{ templateId: string; flow: Flow; branches: string[]; since: Date; action: Automation; trigger: Trigger; link?: Link }[]> {
  const rows = (await tx.query<{ template_id: string; action_id: string; since: Date; flow: Flow; scope_kind: string; branch_id: string | null; list: Automation[] | null }>(
    `SELECT a.template_id, a.action_id, a.since, t.flow, t.scope_kind, t.branch_id, v.definition->'automations' AS list FROM workflow_action a
       JOIN process_template t ON t.company_id=a.company_id AND t.id=a.template_id JOIN process_version v ON v.company_id=t.company_id AND v.template_id=t.id AND v.status='published' WHERE a.company_id=$1 ORDER BY a.since, a.action_id`, [companyId])).rows
  if (!rows.length) return []
  const own = (await tx.query<{ flow: Flow; branch_id: string }>(`SELECT t.flow, t.branch_id FROM process_template t JOIN process_version v ON v.company_id=t.company_id AND v.template_id=t.id AND v.status='published'
    WHERE t.company_id=$1 AND t.scope_kind='branch' AND v.definition ? 'automations'`, [companyId])).rows
  const all = (await tx.query<{ id: string }>('SELECT id FROM branch WHERE company_id=$1', [companyId])).rows.map(b => b.id)
  const to = new Map((await links(tx, companyId)).map(l => [l.id, l]))
  return rows.flatMap(r => {
    const action = r.list?.find(x => x.id === r.action_id && x.active), trigger = action && triggerOf(r.flow, action.on)
    if (!action || !trigger) return []
    const link = action.act === 'send' ? to.get(action.link ?? '') : undefined
    if (action.act === 'send' && !link?.active) return []
    const scope = r.scope_kind === 'branch' ? [r.branch_id!] : all.filter(b => !own.some(o => o.flow === r.flow && o.branch_id === b))
    return [{ templateId: r.template_id, flow: r.flow, since: r.since, action, trigger, ...(link ? { link } : {}), branches: action.branchIds?.length ? scope.filter(b => action.branchIds!.includes(b)) : scope }]
  })
}

/** The documents an action is due for now: waiting, for as long as it says, since it was published, and not done for them yet. */
async function dueDocs(tx: Tx, companyId: string, a: Awaited<ReturnType<typeof live>>[number], most: number): Promise<Doc[]> {
  const sql = waitSql(a.flow, a.action.on)
  if (!sql || !a.branches.length) return []
  // an outside system is told of every document at once, also of one that has moved on in the same minute
  // most of what the CRM looks at is a day, not a moment, so there it counts from the day it was published
  const since = a.flow === 'crm' ? new Date(Date.parse(`${new Date(+new Date(a.since) + 4 * 3600_000).toISOString().slice(0, 10)}T00:00:00+04:00`)) : a.since
  const sends = a.action.act === 'send' && !a.action.days && a.action.on !== 'invoice_first'
  const col = PARTY[a.trigger.kind], table = TABLE[a.trigger.kind], args: unknown[] = [companyId, a.branches, since, a.action.days, a.action.id, most, sends]
  const more: string[] = []
  if (a.action.amountFrom !== undefined && a.trigger.amount) { args.push(a.action.amountFrom); more.push(`${TOTAL(a.trigger.kind)} >= $${args.length}`) }
  if (a.action.partyIds?.length && col) { args.push(a.action.partyIds); more.push(`d.${col} = ANY($${args.length})`) }
  return (await tx.query<Doc>(`SELECT z.id, z.no, z.party, z.branch, to_char(z.s AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD') AS day FROM (${sql}) z ${more.length ? `JOIN ${table} d ON d.company_id=$1 AND d.id=z.id` : ''}
    WHERE (z.waits OR $7) AND z.branch = ANY($2) AND z.s IS NOT NULL AND ${a.trigger.before ? 'z.s >= $3 AND z.s - make_interval(days => $4::int) <= now()' : 'z.s + make_interval(days => $4::int) >= $3 AND z.s + make_interval(days => $4::int) <= now()'} ${more.map(m => `AND ${m}`).join(' ')}
      AND NOT EXISTS (SELECT 1 FROM workflow_task w WHERE w.company_id=$1 AND w.action_id=$5${a.trigger.again ? ` || '@' || to_char(z.s AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD')` : ''} AND w.doc_id=z.id) ORDER BY z.s, z.id LIMIT $6`, args)).rows
}

/** Which of these documents still wait for it. */
async function stillWaits(tx: Tx, companyId: string, flow: Flow, on: string, ids: string[]): Promise<Set<string>> {
  const sql = waitSql(flow, on)
  if (!sql || !ids.length) return new Set()
  return new Set((await tx.query<{ id: string }>(`SELECT z.id FROM (${sql}) z WHERE z.id = ANY($2) AND z.waits`, [companyId, ids])).rows.map(r => r.id))
}

interface Who { users: string[]; roles: string[]; label: string; /** everyone who gets it now, those named first */ people: string[] }
/** Who gets the task: people by name, and roles as roles, so that someone who joins later sees it too. */
async function whoGets(tx: Tx, companyId: string, a: Automation, trigger: Pick<Trigger, 'kind' | 'flow'>, doc: Doc, n: proc.Names): Promise<Who> {
  const kind = trigger.kind, sold = trigger.flow === 'crm' ? SALESPERSON[kind] : undefined
  const row = (await tx.query<{ by: string | null; emp?: string | null; dept?: string | null }>(kind === 'leave' || kind === 'expense_claim'
    ? `SELECT d.${MAKER[kind]} AS by, e.user_id AS emp, e.department AS dept FROM ${TABLE[kind]} d JOIN employee e ON e.company_id=d.company_id AND e.id=d.emp_id WHERE d.company_id=$1 AND d.id=$2`
    : `SELECT ${sold ?? `d.${MAKER[kind]}`} AS by FROM ${TABLE[kind]} d WHERE d.company_id=$1 AND d.id=$2`, [companyId, doc.id])).rows[0]
  const at: proc.At = { branch_id: doc.branch, requested_by: row?.by ?? '', ...(row?.dept !== undefined ? { about: { userId: row.emp ?? null, department: row.dept ?? '' } as proc.At['about'] } : {}) }
  const managers = a.positions.includes('sales_manager') && row?.by ? (await tx.query<{ id: string }>(`SELECT DISTINCT t.manager_id AS id FROM crm_team t JOIN crm_team_member m ON m.company_id=t.company_id AND m.team_id=t.id WHERE t.company_id=$1 AND t.active AND m.user_id=$2 AND t.manager_id IS NOT NULL`, [companyId, row.by])).rows.map(r => r.id) : []
  // someone who works in another branch only does not get work of this one
  const here = (id: string | null | undefined): id is string => { const u = id ? n.users.get(id) : undefined; return !!u?.active && (u.allBranches || u.branches.includes(doc.branch)) }
  const users = [...new Set([...(a.maker ? [row?.by] : []), ...a.users, ...a.positions.flatMap(p => p === 'sales_manager' ? managers : [proc.inPosition(p, at, n)]), ...a.groups.flatMap(g => n.groups.get(g)?.members ?? [])].filter(here))]
  const inRole = [...n.users].filter(([id, u]) => a.roles.includes(u.roleId) && here(id)).sort((x, y) => x[1].name.localeCompare(y[1].name)).map(([id]) => id)
  const people = [...new Set([...users, ...inRole])]
  if (!people.length) throw new HttpError(409, `There is nobody to give it to: of those chosen, no active user works in ${n.branches.get(doc.branch) ?? 'this branch'}.`, 'nobody')
  const label = [...users.map(u => n.users.get(u)!.name), ...a.roles.filter(r => inRole.some(id => n.users.get(id)!.roleId === r)).map(r => n.roles.get(r)?.name ?? r)].join(', ')
  return { users, roles: a.roles, label, people }
}

/** The next document as a draft, kept in the name of the first of these people who may make it. Or why there is none. */
async function prepare(tx: Tx, companyId: string, kind: 'delivery' | 'invoice', from: Trigger['kind'], doc: Doc, people: string[]): Promise<{ id: string } | { why: string }> {
  const { readSO, soActions } = await import('../routes/sales.js'), { saveDraft, sourcesOf } = await import('../routes/postingDrafts.js'), { sender } = await import('./follow.js')
  const what = kind === 'delivery' ? 'delivery note' : 'invoice'
  let orders = [doc.id]
  let left: Map<number, string> | null = null
  if (from === 'delivery_note') {
    const rows = (await tx.query<{ so: string; line: number; qty: string }>(`SELECT g.so, g.line, (g.qty - COALESCE((SELECT sum(i.qty) FROM delivery_invoice i WHERE i.company_id=$1 AND i.delivery_id=$2 AND i.so_line_no=g.line AND COALESCE(i.so_id, g.so)=g.so), 0))::text AS qty
      FROM (SELECT COALESCE(l.so_id, d.so_id) AS so, l.so_line_no AS line, sum(l.qty) AS qty FROM delivery_note_line l JOIN delivery_note d ON d.company_id=l.company_id AND d.id=l.delivery_id WHERE l.company_id=$1 AND l.delivery_id=$2 AND l.so_line_no IS NOT NULL GROUP BY 1, 2) g ORDER BY g.line`, [companyId, doc.id])).rows.filter(r => D(r.qty).gt(0))
    orders = [...new Set(rows.map(r => r.so))]
    left = new Map(rows.map(r => [r.line, D(r.qty).toFixed(4)]))
  }
  if (orders.length !== 1) return { why: `No draft was prepared: ${doc.no} is for several orders. Make its ${what} by hand.` }
  const so = await readSO(tx, companyId, orders[0]!)
  if (!so) return { why: `No draft was prepared: the order of ${doc.no} is no longer there.` }
  // one that someone saved already is the one to submit
  const open = (await tx.query<{ id: string; draft_no: string; doc_type: string; path: string; payload: Record<string, unknown> }>(`SELECT id, draft_no, doc_type, path, payload FROM posting_draft WHERE company_id=$1 AND doc_type IN ('delivery','invoice') AND status IN ('draft','submitting') AND (position($2 in path) > 0 OR position($2 in payload::text) > 0)`, [companyId, so.id])).rows
    .find(d => sourcesOf(d.path, d.payload).includes(so.id) && (d.doc_type === kind || d.payload.deliver === true))
  if (open) return { id: open.id }
  const need = kind === 'delivery' ? 'deliver' : 'invoice'
  let who: Principal | null = null
  for (const id of people) { const p = await sender(tx, companyId, id, `/api/sales-orders/${so.id}/${need}`); if (p && soActions(p, so).includes(need)) { who = p; break } }
  if (!who) return { why: `No draft was prepared: nobody chosen here may make this ${what}, or it is not the next step of ${so.docNo}.` }
  const lines = so.lines.map(l => ({ l, qty: kind === 'delivery' ? (l.kind === 'stock' ? l.toDeliver : '0') : left ? (left.has(l.lineNo) ? left.get(l.lineNo)! : '0') : l.toInvoice })).filter(x => D(x.qty).gt(0))
  if (!lines.length) return { why: `No draft was prepared: nothing is left on ${so.docNo}.` }
  const share = lines.map(({ l, qty }) => { const net = D(D(l.net).mul(qty).div(l.qty).toFixed(2)); return { sku: l.sku, lineNo: l.lineNo, qty: Number(qty), net, vat: D(net.mul(l.vatRate ?? 0).toFixed(2)), price: D(net.div(qty).toFixed(2)).toNumber() } })
  const shown = share.map(x => ({ lineNo: x.lineNo, sku: x.sku, qty: x.qty, price: x.price, net: x.net.toNumber() }))
  const amount = share.reduce((s, x) => s.plus(x.net).plus(kind === 'invoice' ? x.vat : 0), D(0))
    .plus(kind === 'invoice' && lines.length === so.lines.length && so.lines.every(l => lines.some(x => x.l === l && D(x.qty).eq(D(l.qty).minus(l.invoiced)))) ? so.roundOffLeft : 0).toFixed(2)
  const dn = from === 'delivery_note' ? { id: doc.id, no: doc.no } : null
  const r = await saveDraft(tx, who, {
    docType: kind, path: `/sales-orders/${so.id}/${need}`,
    payload: { date: today(), ...(dn ? { deliveryId: dn.id } : {}), lines: lines.map(({ l, qty }) => ({ lineNo: l.lineNo, qty })) },
    form: { from: 'so', fromId: so.id, shown, ...(kind === 'delivery' ? { mode: 'dn' } : { mode: 'inv', inv: { qty: Object.fromEntries(so.lines.map(l => [l.lineNo, String(shown.find(x => x.lineNo === l.lineNo)?.qty ?? 0)])), ...(dn ? { dn } : {}) } }) },
    summary: { party: so.customerName, amount, date: today(), text: [so.docNo, ...(dn ? [dn.no] : []), shown.map(x => `${x.qty} × ${x.sku}`).join(', ')].join(' · ').slice(0, 400) },
  }, so.branchId)
  return { id: r.id }
}

/** Tell those who get it, in the bell and, where asked, by email. */
async function tell(tx: Tx, companyId: string, a: Automation, doc: Doc, w: Who, due: string | null, n: proc.Names, crm?: { event: string; type: string; id: string }) {
  const title = `${a.act === 'notify' ? '' : a.act === 'followup' ? `${a.followUp}: ` : 'To do: '}${a.title}`.slice(0, 200), body = [doc.no, doc.party ?? '', due ? `by ${due.split('-').reverse().join('/')}` : ''].filter(Boolean).join(' · ')
  for (const id of w.people) {
    const row = (await tx.query<{ id: string }>(`INSERT INTO notification (company_id, user_id, event, doc_type, doc_id, doc_no, title, body) VALUES ($1,$2,$6,$7,$8,$3,$4,$5) RETURNING id`, [companyId, id, doc.no, title, body, crm?.event ?? 'task.made', crm?.type ?? null, crm?.id ?? null])).rows[0]!
    const to = n.users.get(id)!.email
    if (a.email && to) await tx.query(`INSERT INTO notification_outbox (company_id, notification_id, channel, to_address, subject, body) VALUES ($1,$2,'email',$3,$4,$5)`, [companyId, row.id, to, title, body])
  }
}

/** A follow-up for the salesperson, on the lead, on the quotation's deal, or on the customer. It is an ordinary one: they do it, move it or cancel it. */
async function planFollowUp(tx: Tx, companyId: string, a: Automation, trigger: Trigger, doc: Doc, owner: string, n: proc.Names) {
  const table = TABLE[trigger.kind], rel = trigger.kind === 'crm_lead' ? { kind: 'lead', id: doc.id } : trigger.kind === 'deal' ? { kind: 'deal', id: doc.id }
    : await (async () => {
      const deal = trigger.kind === 'quotation' ? (await tx.query<{ id: string }>(`SELECT id FROM deal WHERE company_id=$1 AND quote_id=$2 AND stage NOT IN ('Won','Lost') LIMIT 1`, [companyId, doc.id])).rows[0] : undefined
      return deal ? { kind: 'deal', id: deal.id } : { kind: 'customer', id: (await tx.query<{ c: string }>(`SELECT customer_id AS c FROM ${table} WHERE company_id=$1 AND id=$2`, [companyId, doc.id])).rows[0]!.c }
    })()
  const t = today(), due = addDays(t, a.due ?? 0), id = randomUUID(), no = await nextDocNo(tx, companyId, 'ACT', t), subject = (trigger.kind === 'crm_lead' || trigger.kind === 'deal' ? a.title : `${a.title} (${doc.no})`).slice(0, 200)
  const own = trigger.kind === 'crm_lead' || trigger.kind === 'deal' ? (await tx.query<{ b: string | null }>(`SELECT branch_id AS b FROM ${table} WHERE company_id=$1 AND id=$2`, [companyId, doc.id])).rows[0]!.b : doc.branch
  await tx.query(`INSERT INTO crm_activity (company_id, id, doc_no, type, subject, due, owner, priority, status, rel_kind, rel_id, direction, notes, created, owner_id, branch_id) VALUES ($1,$2,$3,$4,$5,$6,$7,'Normal','Open',$8,$9,$10,$11,$12,$13,$14)`,
    [companyId, id, no, a.followUp, subject, due, n.users.get(owner)!.name.slice(0, 80), rel.kind, rel.id, a.followUp === 'Call' ? 'Outbound' : null, `Planned by PROfixs: ${trigger.label} (${doc.no}).`, t, owner, own])
  await audit(tx, { companyId, userId: null }, 'schedule', 'activity', id, null, { no, type: a.followUp, subject, by: 'Workflow Studio' })
  return { id, no, due }
}

/** Fill a claimed task: who, by when, its draft, and the message. */
async function make(tx: Tx, companyId: string, taskId: string, a: Automation, trigger: Trigger, doc: Doc) {
  const n = await proc.names(tx, companyId), w = await whoGets(tx, companyId, a, trigger, doc, n), due = a.due === undefined ? null : addDays(today(), a.due)
  // nothing to do for anyone: it is told, or planned among the salesperson's follow-ups, and that is all
  if (a.act === 'notify' || a.act === 'followup') {
    const plan = a.act === 'followup' ? await planFollowUp(tx, companyId, a, trigger, doc, w.people[0]!, n) : null
    await tx.query(`UPDATE workflow_task SET status='done', problem='', who=$3, due_on=$4, draft_note=$5, created_at=now(), closed_at=now() WHERE company_id=$1 AND id=$2`, [companyId, taskId, plan ? n.users.get(w.people[0]!)!.name : w.label, plan?.due ?? null, plan ? `${plan.no} · ${a.followUp}` : ''])
    if (!plan) await tell(tx, companyId, a, doc, w, null, n, { event: 'crm.told', type: trigger.kind, id: doc.id })
    else await tell(tx, companyId, a, doc, { ...w, people: [w.people[0]!] }, plan.due, n, { event: 'crm.reminder', type: 'crm_activity', id: plan.id })
    return
  }
  let d: { id: string } | { why: string } | null = null
  if (a.act === 'draft' && trigger.draft) try { d = await savepoint(tx, () => prepare(tx, companyId, trigger.draft!, trigger.kind, doc, w.people)) } catch (e) {
    // the task is still worth having: it says what the draft was refused for
    if (!(e instanceof HttpError)) throw e
    d = { why: `No draft was prepared: ${e.message}` }
  }
  await tx.query(`UPDATE workflow_task SET status='open', problem='', user_ids=$3, role_ids=$4, who=$5, due_on=$6, draft_id=$7, draft_note=$8, created_at=now() WHERE company_id=$1 AND id=$2`,
    [companyId, taskId, w.users, w.roles, w.label, due, d && 'id' in d ? d.id : null, d && 'why' in d ? d.why : ''])
  await tell(tx, companyId, a, doc, w, due, n)
}

/** What an outside system is told: the document and the moment. Names and totals only where the link says so. */
async function message(tx: Tx, companyId: string, a: Awaited<ReturnType<typeof live>>[number], id: string, doc: Doc) {
  const branch = (await tx.query<{ name: string }>('SELECT name FROM branch WHERE company_id=$1 AND id=$2', [companyId, doc.branch])).rows[0]?.name ?? ''
  const total = a.link?.details && a.trigger.amount ? (await tx.query<{ t: string }>(`SELECT (${TOTAL(a.trigger.kind)})::text AS t FROM ${TABLE[a.trigger.kind]} d WHERE company_id=$1 AND id=$2`, [companyId, doc.id])).rows[0]?.t : undefined
  return { id, event: a.trigger.event, waitedDays: a.action.days, at: new Date().toISOString(), title: a.action.title,
    document: { type: a.trigger.kind, id: doc.id, number: doc.no, branch, ...(a.link?.details ? { name: doc.party ?? '', ...(total === undefined ? {} : { total: D(total).toFixed(2), currency: 'AED' }) } : {}) } }
}

const problemOf = (e: unknown) => e instanceof HttpError ? e.message : 'Something went wrong while it was made. Try again; if it happens again, tell PROfixs support.'

/** Everything due in one company. Each task has a transaction of its own, so one that fails leaves the others alone. */
export async function runActions(db: Db, companyId: string, most = 200): Promise<{ made: number; failed: number; moved: number; /** one run stops at `most` for each action: there may be more to make */ more?: true }> {
  const out: { made: number; failed: number; moved: number; more?: true } = { made: 0, failed: 0, moved: await withCompany(db, companyId, tx => closeMoved(tx, companyId)) }
  const due = await withCompany(db, companyId, async tx => { const list: { a: Awaited<ReturnType<typeof live>>[number]; docs: Doc[] }[] = []; for (const a of await live(tx, companyId)) list.push({ a, docs: await dueDocs(tx, companyId, a, most) }); return list })
  if (due.some(x => x.docs.length >= most)) out.more = true
  for (const { a, docs } of due) for (const doc of docs) {
    const id = randomUUID(), key = a.trigger.again ? `${a.action.id}@${doc.day}` : a.action.id, send = a.action.act === 'send', claim = async (tx: Tx, problem = '') => tx.query(`INSERT INTO workflow_task (company_id, id, template_id, action_id, action, flow, trigger_id, title, doc_kind, doc_id, doc_no, party_name, branch_id, status, problem, link_id, who, message, next_try_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18, CASE WHEN $14='sending' THEN now() END) ON CONFLICT (company_id, action_id, doc_id) DO NOTHING`,
    [companyId, id, a.templateId, key, JSON.stringify(a.action), a.flow, a.trigger.id, a.action.title, a.trigger.kind, doc.id, doc.no, doc.party ?? '', doc.branch, problem ? 'failed' : send ? 'sending' : 'open', problem.slice(0, 500), a.link?.id ?? null, a.link?.name ?? '', send ? JSON.stringify(await message(tx, companyId, a, id, doc)) : null])
    try {
      out.made += await withCompany(db, companyId, async tx => { if (!(await claim(tx)).rowCount) return 0; if (!send) await make(tx, companyId, id, a.action, a.trigger, doc); return 1 })
    } catch (e) {
      if (!(e instanceof HttpError)) console.error('workflow action failed:', (e as Error).message)
      out.failed += await withCompany(db, companyId, async tx => (await claim(tx, problemOf(e))).rowCount ?? 0)
    }
  }
  return out
}

/** Tasks whose document has moved on close by themselves: their wait is over, or their draft was submitted or deleted. */
export async function closeMoved(tx: Tx, companyId: string, ids?: string[]): Promise<number> {
  const open = (await tx.query<Pick<TaskDb, 'id' | 'flow' | 'trigger_id' | 'doc_id' | 'draft_id'> & { stays: boolean; draft: string | null }>(`SELECT t.id, t.flow, t.trigger_id, t.doc_id, t.draft_id, t.action ? 'stays' AS stays, d.status AS draft
    FROM workflow_task t LEFT JOIN posting_draft d ON d.company_id=t.company_id AND d.id=t.draft_id WHERE t.company_id=$1 AND t.status='open' AND ($2::text[] IS NULL OR t.id = ANY($2))`, [companyId, ids ?? null])).rows
  const over: string[] = [], by = new Map<string, typeof open>()
  for (const t of open) if (!t.stays) { const k = `${t.flow}:${t.trigger_id}`; by.set(k, [...by.get(k) ?? [], t]) }
  for (const list of by.values()) {
    const waits = await stillWaits(tx, companyId, list[0]!.flow, list[0]!.trigger_id, list.map(t => t.doc_id))
    over.push(...list.filter(t => !waits.has(t.doc_id) || t.draft === 'submitted').map(t => t.id))
  }
  if (over.length) await tx.query(`UPDATE workflow_task SET status='moved', closed_at=now() WHERE company_id=$1 AND status='open' AND id = ANY($2)`, [companyId, over])
  return over.length
}

/* ---- the tasks themselves -------------------------------------------------------------------------------- */
const isFor = (p: Principal, t: Pick<TaskDb, 'user_ids' | 'role_ids' | 'branch_id'>) => canBranch(p, t.branch_id) && (t.user_ids.includes(p.userId) || t.role_ids.includes(p.roleId))
/** The document may be opened: its list is this person's to read, its branch too, and it is not one kept for others. */
async function opens(tx: Tx, p: Principal, t: Pick<TaskDb, 'doc_kind' | 'doc_id' | 'branch_id'>) {
  if (!mayRead(p, t.doc_kind)) return false
  if (t.doc_kind === 'crm_lead' || t.doc_kind === 'deal' || t.doc_kind === 'crm_ticket') return crmVisible(tx, p, t.doc_kind, t.doc_id)
  if (!canBranch(p, t.branch_id)) return false
  return t.doc_kind !== 'sales_invoice' && t.doc_kind !== 'purchase_bill' || docVisible(tx, p, t.doc_kind, t.doc_id)
}
export interface TodoRow { id: string; title: string; why: string; docKind: string; docId: string; docNo: string; party: string; branchName: string; who: string; dueOn: string | null; overdue: boolean; draftId: string | null; draftNo: string | null; draftNote: string
  status: TaskDb['status']; problem: string; note: string; /** a message to an outside system, not a task */ message?: true; madeAt: string; closedAt: string | null; closedBy: string; opens: boolean; mine: boolean }
async function view(tx: Tx, p: Principal, rows: TaskDb[]): Promise<TodoRow[]> {
  if (!rows.length) return []
  const n = await proc.names(tx, p.companyId), t = today(), { mayViewDraft } = await import('../routes/postingDrafts.js')
  const drafts = new Map((await tx.query<{ id: string; draft_no: string; doc_type: string; path: string; status: string }>('SELECT id, draft_no, doc_type, path, status FROM posting_draft WHERE company_id=$1 AND id = ANY($2)', [p.companyId, rows.map(r => r.draft_id).filter(Boolean)])).rows.map(d => [d.id, d]))
  const out: TodoRow[] = []
  for (const r of rows) {
    const d = r.draft_id ? drafts.get(r.draft_id) : undefined, open = await opens(tx, p, r)
    out.push({ id: r.id, title: r.title, why: triggerOf(r.flow, r.trigger_id)?.label ?? '', docKind: r.doc_kind, docId: r.doc_id, docNo: r.doc_no, party: open ? r.party_name : '', branchName: n.branches.get(r.branch_id) ?? '', who: r.who, dueOn: r.due_on, overdue: r.status === 'open' && !!r.due_on && r.due_on < t,
      draftId: d && r.status === 'open' && d.status === 'draft' && mayViewDraft(p, d) ? d.id : null, draftNo: d?.draft_no ?? null, draftNote: r.draft_note || (r.draft_id && !d && r.status === 'open' ? 'The draft was deleted.' : ''), status: r.status, ...(r.action.act === 'send' ? { message: true as const } : {}), problem: r.problem, note: r.note,
      madeAt: r.created_at.toISOString(), closedAt: r.closed_at?.toISOString() ?? null, closedBy: r.closed_by ? n.users.get(r.closed_by)?.name ?? '' : '', opens: open, mine: isFor(p, r) })
  }
  return out
}

const MINE = `(branch_id = ANY($4) OR $5) AND ($2 = ANY(user_ids) OR $3 = ANY(role_ids))`
const mineArgs = (p: Principal) => [p.companyId, p.userId, p.roleId, p.branches === 'all' ? [] : p.branches, p.branches === 'all']
/** What is to be done by this person, the most urgent first; or what was done lately. */
export async function todos(tx: Tx, p: Principal, box: 'open' | 'closed') {
  const ids = (await tx.query<{ id: string }>(`SELECT id FROM workflow_task WHERE company_id=$1 AND status='open' AND ${MINE}`, mineArgs(p))).rows.map(r => r.id)
  if (ids.length) await closeMoved(tx, p.companyId, ids)
  const rows = (await tx.query<TaskDb>(`SELECT ${COLS} FROM workflow_task WHERE company_id=$1 AND ${MINE} AND ${box === 'open' ? `status='open' ORDER BY due_on NULLS LAST, created_at` : `status IN ('done','moved') ORDER BY closed_at DESC`}, id LIMIT ${box === 'open' ? 5000 : 500}`, mineArgs(p))).rows
  const open = box === 'open' ? rows.length : (await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM workflow_task WHERE company_id=$1 AND status='open' AND ${MINE}`, mineArgs(p))).rows[0]!.n
  return { rows: await view(tx, p, rows), open }
}

async function lockTask(tx: Tx, p: Principal, id: string): Promise<TaskDb> {
  const t = (await tx.query<TaskDb>(`SELECT ${COLS} FROM workflow_task WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])).rows[0]
  if (!t) throw notFound('Task')
  return t
}
/** Someone it is for (or an administrator, for one nobody is left to do) says it is done. The document is not touched. */
export async function finish(tx: Tx, p: Principal, id: string, note: string, admin: boolean, ip?: string) {
  const t = await lockTask(tx, p, id)
  if (!isFor(p, t) && !admin) throw canBranch(p, t.branch_id) ? forbidden('This task is for someone else.') : notFound('Task')
  if (t.status === 'failed') throw conflict('This task was not made. Try it again first.')
  if (t.action.act === 'send') throw conflict('This is a message to an outside system, not a task.')
  if (t.status !== 'open') throw conflict(t.status === 'moved' ? `This task closed by itself: ${t.doc_no} has moved on.` : 'This task is already done.')
  await tx.query(`UPDATE workflow_task SET status='done', note=$3, closed_by=$4, closed_at=now() WHERE company_id=$1 AND id=$2`, [p.companyId, id, note, p.userId])
  await audit(tx, p, 'done', 'workflow_task', id, null, { title: t.title, docNo: t.doc_no, note }, ip)
  return { ok: true }
}

/** What these actions did lately, for those who may see the setup, in the branches they see. */
export async function runs(tx: Tx, p: Principal, flow: Flow) {
  await closeMoved(tx, p.companyId)
  const scope = [p.companyId, flow, p.branches === 'all' ? [] : p.branches, p.branches === 'all'], where = 'company_id=$1 AND flow=$2 AND (branch_id = ANY($3) OR $4)'
  const rows = (await tx.query<TaskDb>(`SELECT ${COLS} FROM workflow_task WHERE ${where} ORDER BY status='failed' DESC, created_at DESC, id LIMIT 200`, scope)).rows
  const counts = (await tx.query<{ status: string; n: number }>(`SELECT status, count(*)::int AS n FROM workflow_task WHERE ${where} GROUP BY 1`, scope)).rows
  return { rows: await view(tx, p, rows), counts: Object.fromEntries(counts.map(c => [c.status, c.n])) }
}

/** Try one again that could not be made. When its document has moved on meanwhile there is nothing left to do. */
export async function retry(tx: Tx, p: Principal, id: string, ip?: string): Promise<{ status: string; problem?: string }> {
  const t = await lockTask(tx, p, id), trigger = triggerOf(t.flow, t.trigger_id)
  if (!canBranch(p, t.branch_id)) throw notFound('Task')
  if (t.status !== 'failed') throw conflict('This one is made already.')
  // a message is sent again as it was, to where the setup sends it now
  if (t.action.act === 'send') {
    const now = (await live(tx, p.companyId)).find(x => x.templateId === t.template_id && x.action.id === actionOf(t.action_id))?.action ?? t.action, to = (await links(tx, p.companyId)).find(l => l.id === now.link)
    if (!to) throw conflict('The outside system it was for is no longer there.')
    if (!to.active) throw conflict(`${to.name} is switched off. Switch it on first.`)
    await tx.query(`UPDATE workflow_task SET status='sending', attempts=0, next_try_at=now(), link_id=$3, who=$4 WHERE company_id=$1 AND id=$2`, [p.companyId, id, to.id, to.name])
    await audit(tx, p, 'retry', 'workflow_task', id, { problem: t.problem }, { title: t.title, docNo: t.doc_no, to: to.name }, ip)
    return { status: 'sending' }
  }
  if (!trigger || !(await stillWaits(tx, p.companyId, t.flow, t.trigger_id, [t.doc_id])).has(t.doc_id)) {
    await tx.query(`UPDATE workflow_task SET status='moved', closed_at=now() WHERE company_id=$1 AND id=$2`, [p.companyId, id])
    return { status: 'moved' }
  }
  // as the setup says now, when it is still there: whoever was missing may have been put right in it
  const now = (await live(tx, p.companyId)).find(a => a.templateId === t.template_id && a.action.id === actionOf(t.action_id))?.action ?? t.action
  try {
    await savepoint(tx, async () => { await tx.query('UPDATE workflow_task SET action=$3, title=$4 WHERE company_id=$1 AND id=$2', [p.companyId, id, JSON.stringify(now), now.title]); await make(tx, p.companyId, id, now, trigger, { id: t.doc_id, no: t.doc_no, party: t.party_name, branch: t.branch_id }) })
  } catch (e) {
    if (!(e instanceof HttpError)) throw e
    await tx.query('UPDATE workflow_task SET problem=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, e.message.slice(0, 500)])
    return { status: 'failed', problem: e.message }
  }
  await audit(tx, p, 'retry', 'workflow_task', id, { problem: t.problem }, { title: now.title, docNo: t.doc_no }, ip)
  return { status: 'open' }
}

/* ---- the timer ------------------------------------------------------------------------------------------- */
const seen = new Map<string, { audit: string; at: number }>()
/** Every company with something switched on. One where nothing was saved since the last look waits for its next quarter of an hour (what is due after so many days). */
export async function tick(db: Db, companies: string[], every = 15 * 60_000) {
  for (const id of companies) {
    try {
      const last = await withCompany(db, id, async tx => (await tx.query<{ n: string }>('SELECT COALESCE(max(id),0)::text AS n FROM audit_log WHERE company_id=$1', [id])).rows[0]!.n)
      const was = seen.get(id)
      if (was && was.audit === last && Date.now() - was.at < every) continue
      // run again while there is more to make (performance test, 24 Dec: the rest of a thousand waited up to 45 minutes). After a
      // minute the other companies have their turn, and this one goes on at the next look
      const until = Date.now() + 60_000
      let r = await runActions(db, id)
      while (r.more && r.made + r.failed > 0 && Date.now() < until) r = await runActions(db, id)
      if (r.more && r.made + r.failed > 0) seen.delete(id); else seen.set(id, { audit: last, at: Date.now() })
    } catch (e) { console.error(`workflow actions failed for ${id}:`, (e as Error).message) }
  }
}
