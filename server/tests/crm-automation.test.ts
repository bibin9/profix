import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import type { Db } from '../src/db.js'
import { runActions } from '../src/process/actions.js'
import { today } from '../src/stock.js'

/* CRM stage 2a: what PROfixs does by itself for leads, deals, quotations and customers, set in Workflow Studio (the flow "crm"),
   and new leads given out by source, industry, city, branch and value. Aisha sells; Omar manages her team; Layla owns it all. */
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>, company = '', cust = ''
const C: Record<string, string> = {}, U: Record<string, string> = {}
const req = (method: 'GET' | 'POST' | 'PUT', url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, payload, headers: { cookie: C[who]! } })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const refused = async (r: ReturnType<typeof req>, re: RegExp) => { const x = await r; assert.ok(x.statusCode >= 400 && x.statusCode < 500, `${x.statusCode} ${x.body}`); assert.match(x.body, re) }
const day = (n: number) => new Date(Date.parse(today()) + n * 86400e3).toISOString().slice(0, 10)
const q = async (sql: string, args: unknown[] = []) => (await owner.query(sql, args)).rows as R[]
const auto = (id: string, on: string, extra: object) => ({ id, on, title: `Do ${id}`, ...extra })
const save = (automations: object[]) => req('PUT', '/process/templates/pt-crm/draft', 'layla', { definition: { automations } })
/** Publish these, as if they had been on for a year. */
const publish = async (automations: object[], since = 365) => { await ok(save(automations)); await ok(req('POST', '/process/templates/pt-crm/publish', 'layla', { note: 'test' })); if (since) await owner.query(`UPDATE workflow_action SET since=now() - make_interval(days => $1)`, [since]) }
const run = () => runActions(db, company)
const made = (docId: string) => q('SELECT * FROM workflow_task WHERE doc_id=$1 ORDER BY created_at, action_id', [docId])
const told = (who: string) => q(`SELECT event, title, body, doc_type, doc_id FROM notification WHERE user_id=$1 AND event LIKE 'crm.%' ORDER BY id`, [U[who]])
const acts = async (kind: string, id: string) => (await ok(req('GET', '/activities', 'layla')) as unknown as R[]).filter(a => a.relKind === kind && a.relId === id)
let n = 0
const lead = (more: object = {}) => { n++; return ok(req('POST', '/leads', 'layla', { name: `Person ${n}`, company: `Firm ${n} Works`, email: `p${n}@firm${n}.example`, source: 'Website', city: 'Dubai', estValue: 5000, ownerId: U.aisha, branchId: 'BR-DXB', ...more })) }
const deal = (more: object = {}) => ok(req('POST', '/deals', 'layla', { title: 'A deal', customerId: cust, expectedClose: day(30), amount: '1000', ownerId: U.aisha, branchId: 'BR-DXB', ...more }))

before(async () => {
  ({ app, db, owner, teardown } = await setup())
  for (const t of ['audit_log', 'sales_invoice']) await owner.query(`ALTER TABLE ${t} DISABLE TRIGGER USER`)
  for (const u of ['layla', 'yousuf', 'aisha', 'arjun']) { C[u] = await login(app, `${u}@marwacoast.example`); U[u] = (await ok(req('GET', '/auth/me', u))).user.id }
  company = (await q(`SELECT company_id FROM app_user WHERE email='layla@marwacoast.example'`))[0]!.company_id
  cust = (await q(`SELECT id FROM party WHERE kind='customer' AND active AND id <> 'c-walkin' ORDER BY id LIMIT 1`))[0]!.id
  await ok(req('GET', '/process/setup', 'layla'))
  await ok(req('POST', '/crm-setup/teams', 'layla', { name: 'Dubai sales', managerId: U.arjun, members: [U.aisha], active: true }))
})
after(async () => teardown?.())

test('the CRM is its own flow with nothing switched on; what does not fit is refused; only an administrator changes it', async () => {
  const s = await ok(req('GET', '/process/setup', 'layla'))
  const f = s.catalog.flows.find((x: R) => x.id === 'crm'); assert.deepEqual(f.steps.map((x: R) => x.id), ['lead', 'deal', 'quote', 'care']); assert.ok(f.steps.every((x: R) => x.gate === null))
  assert.equal(s.catalog.triggers.filter((t: R) => t.flow === 'crm').length, 10); assert.equal(s.catalog.crmPositions[0].id, 'sales_manager'); assert.ok(!s.catalog.positions.some((p: R) => p.id === 'sales_manager'), 'it approves nothing')
  await lead(); await deal(); assert.deepEqual(await run(), { made: 0, failed: 0, moved: 0 })
  const me = { maker: true }
  await refused(save([auto('a', 'lead', { ...me, act: 'followup' })]), /kind of follow-up/)
  await refused(save([auto('a', 'lead', { ...me, act: 'task', followUp: 'Call' })]), /kind of follow-up/)
  await refused(save([auto('a', 'quote_expiring', { ...me, act: 'task' })]), /how many days before/)
  await refused(save([auto('a', 'lead', { ...me, act: 'draft' })]), /cannot prepare/)
  await refused(save([auto('a', 'lead', { ...me, partyIds: [cust] })]), /no customer/)
  await refused(save([auto('a', 'payment', me)]), /choose when/)
  await refused(req('PUT', '/process/templates/pt-sales/draft', 'layla', { definition: { automations: [auto('a', 'payment', { ...me, act: 'notify' })] } }), /only for the CRM/)
  await refused(req('PUT', '/process/templates/pt-sales/draft', 'layla', { definition: { automations: [auto('a', 'payment', { positions: ['sales_manager'] })] } }), /only for the CRM/)
  await refused(req('PUT', '/process/templates/pt-crm/draft', 'aisha', { definition: {} }), /administrator/)
})

test('a lead nobody contacted: the manager of its salesperson is told once, only after the day has passed, and only of what is new since', async () => {
  const old = await lead()
  await owner.query(`UPDATE audit_log SET at=now() - interval '3 days' WHERE entity='lead' AND entity_id=$1`, [old.id])
  await publish([auto('late', 'lead', { positions: ['sales_manager'], days: 1, act: 'notify', title: 'A new lead waits' })], 0)
  const l = await lead(), met = await lead(), nobody = await lead({ ownerId: null, owner: 'Unassigned' })
  await run(); assert.equal((await made(old.id)).length + (await made(l.id)).length, 0, 'the old one was there before; the new one has a day')
  await ok(req('POST', `/leads/${met.id}/status`, 'aisha', { status: 'Contacted' }))
  await owner.query(`UPDATE audit_log SET at=now() - interval '25 hours' WHERE entity='lead' AND entity_id = ANY($1)`, [[l.id, met.id, nobody.id]]); await owner.query(`UPDATE workflow_action SET since=now() - interval '1 day'`)
  await run(); await run()
  const t = (await made(l.id)); assert.equal(t.length, 1); assert.equal(t[0]!.status, 'done'); assert.ok(t[0]!.who)
  assert.equal((await made(met.id)).length, 0)
  const x = (await told('arjun')).filter(m => m.doc_id === l.id); assert.equal(x.length, 1); assert.equal(x[0]!.event, 'crm.told'); assert.equal(x[0]!.title, 'A new lead waits'); assert.equal(x[0]!.doc_type, 'crm_lead'); assert.match(x[0]!.body, new RegExp(l.no))
  assert.equal((await told('aisha')).length, 0); assert.equal((await ok(req('GET', '/approvals/todo?box=closed', 'arjun'))).rows.length, 0, 'a message is no task')
  // a lead with no salesperson has no sales manager: that is said, and can be tried again once it has one
  const f = (await made(nobody.id))[0]!; assert.equal(f.status, 'failed'); assert.match(f.problem, /nobody to give it to/)
  const now = (await ok(req('GET', '/leads', 'layla')) as unknown as R[]).find(z => z.id === nobody.id)!
  await ok(req('PUT', `/leads/${nobody.id}`, 'layla', { name: now.name, company: now.company, email: now.email, source: now.source, city: now.city, estValue: 1, version: now.version, ownerId: U.aisha }))
  assert.equal((await ok(req('POST', `/process/actions/${f.id}/retry`, 'layla', {}))).status, 'open'); assert.equal((await told('arjun')).filter(m => m.doc_id === nobody.id).length, 1)
})

test('a deal left without a follow-up gets one for its salesperson; done and left again, it gets the next; never two for the same wait', async () => {
  await publish([auto('quiet', 'deal_quiet', { maker: true, days: 7, act: 'followup', followUp: 'Visit', due: 2, title: 'Visit them', amountFrom: 500 })])
  const d = await deal(), small = await deal({ amount: '100' }), busy = await deal(), lost = await deal()
  await ok(req('POST', '/activities', 'aisha', { type: 'Call', subject: 'Planned already', due: day(1), ownerId: U.aisha, related: { kind: 'deal', id: busy.id } }))
  await ok(req('POST', `/deals/${lost.id}/stage`, 'layla', { stage: 'Lost', reason: 'Price' }))
  await owner.query(`UPDATE deal SET created=$2 WHERE id = ANY($1)`, [[d.id, small.id, busy.id, lost.id], day(-8)])
  await run(); await run()
  for (const x of [small, busy, lost]) assert.equal((await made(x.id)).length, 0)
  let a = await acts('deal', d.id); assert.equal(a.length, 1); assert.equal(a[0]!.type, 'Visit'); assert.equal(a[0]!.ownerId, U.aisha); assert.equal(a[0]!.due, day(2)); assert.equal(a[0]!.branchId, 'BR-DXB'); assert.match(a[0]!.notes, /Planned by PROfixs/)
  assert.match((await made(d.id))[0]!.draft_note, /^ACT-.*Visit$/); assert.ok((await told('aisha')).some(m => m.event === 'crm.reminder' && m.doc_id === a[0]!.id && m.title === 'Visit: Visit them'))
  await ok(req('POST', `/activities/${a[0]!.id}/complete`, 'aisha', { outcome: 'Seen' })); await run(); assert.equal((await acts('deal', d.id)).length, 1, 'just visited')
  await owner.query('UPDATE crm_activity SET done_on=$2 WHERE id=$1', [a[0]!.id, day(-7)]); await run(); await run()
  a = await acts('deal', d.id); assert.equal(a.length, 2)
  // cancelled by the salesperson: not planned again for the same wait
  await ok(req('POST', `/activities/${a.find(x => x.status === 'Open')!.id}/cancel`, 'aisha', {})); await run(); assert.equal((await acts('deal', d.id)).length, 2)
  // the audit says who: PROfixs, not a person
  assert.equal((await q(`SELECT user_id FROM audit_log WHERE entity='activity' AND entity_id=$1 AND action='schedule'`, [a[0]!.id]))[0]!.user_id, null)
})

test('a deal past its close date, and a lost one: a task closes by itself when the deal moves or the customer has answered', async () => {
  await publish([auto('late', 'deal_late', { maker: true, act: 'task', due: 1 }), auto('why', 'deal_lost', { maker: true, act: 'task' })])
  const d = await deal(), l = await deal(); await owner.query('UPDATE deal SET expected_close=$2 WHERE id=$1', [d.id, day(-1)])
  await ok(req('POST', `/deals/${l.id}/stage`, 'layla', { stage: 'Lost', reason: 'Price' })); await run()
  const mine = async () => ((await ok(req('GET', '/approvals/todo?box=open', 'aisha'))).rows as R[]).filter(t => [d.id, l.id].includes(t.docId))
  let t = await mine(); assert.deepEqual(t.map(x => x.title).sort(), ['Do late', 'Do why']); assert.ok(t.every(x => x.opens && x.party)); assert.equal((await q(`SELECT 1 FROM workflow_task WHERE doc_id=$1`, [d.id])).length, 1)
  await owner.query('UPDATE deal SET expected_close=$2 WHERE id=$1', [d.id, day(20)])
  await ok(req('POST', '/activities', 'aisha', { type: 'Call', subject: 'Why', due: today(), done: true, outcome: 'Cheaper elsewhere', ownerId: U.aisha, related: { kind: 'deal', id: l.id } }))
  await run(); t = await mine(); assert.equal(t.length, 0)
  await owner.query('UPDATE deal SET expected_close=$2 WHERE id=$1', [d.id, day(-3)]); await run(); assert.equal((await made(d.id)).length, 2, 'late again after a new date')
})

test('before a quotation expires, on its deal when it has one; expired or ordered ones are left alone', async () => {
  await publish([auto('exp', 'quote_expiring', { maker: true, days: 3, act: 'followup', followUp: 'Call', title: 'Before it expires' })], 0)
  const quote = async (valid: number) => ok(req('POST', '/quotations', 'layla', { customerId: cust, branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', validDays: valid, lines: [{ sku: 'MCB-32', qty: 2, unitPrice: '60' }] }))
  const a = await quote(2), far = await quote(20), b = await quote(3), d = await deal(); await owner.query(`UPDATE quotation SET status='sent' WHERE id = ANY($1)`, [[a.id, far.id, b.id]])
  await owner.query('UPDATE deal SET quote_id=$2 WHERE id=$1', [d.id, b.id])
  await run(); await run()
  assert.equal((await made(a.id)).length, 1); assert.equal((await made(far.id)).length, 0); assert.equal((await made(b.id)).length, 1)
  const c = (await acts('customer', cust)).filter(x => x.subject.includes(a.docNo)); assert.equal(c.length, 1); assert.equal(c[0]!.ownerId, U.layla, 'no deal: who made it')
  const e = await acts('deal', d.id); assert.equal(e.length, 1); assert.equal(e[0]!.ownerId, U.aisha, 'the deal’s salesperson')
  assert.equal((await q('SELECT status FROM quotation WHERE id=$1', [a.id]))[0]!.status, 'sent', 'the quotation is not touched')
})

test('an overdue invoice for Finance, and a customer who stopped buying; a new invoice starts the count again', async () => {
  const c3 = 'c3', made3 = await ok(req('POST', '/sales-invoices', 'layla', { customerId: c3, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '100' }] })), inv = { id: made3.id as string, customer_id: c3 }
  await owner.query('UPDATE sales_invoice SET due_date=$2 WHERE id=$1', [inv.id, day(-2)]); await owner.query('UPDATE sales_invoice SET doc_date=$2 WHERE customer_id=$1', [inv.customer_id, day(-120)]); await owner.query('UPDATE sales_invoice SET doc_date=$2, salesman_id=$3 WHERE id=$1', [inv.id, day(-95), U.aisha])
  await publish([auto('pay', 'invoice_overdue', { roles: ['finance'], act: 'task', partyIds: [inv.customer_id] }), auto('back', 'customer_quiet', { maker: true, days: 90, act: 'followup', followUp: 'Call', title: 'Win back', partyIds: [inv.customer_id] })])
  await run(); await run()
  assert.equal(((await ok(req('GET', '/approvals/todo?box=open', 'arjun'))).rows as R[]).filter(t => t.docId === inv.id).length, 1)
  const w = (await acts('customer', inv.customer_id)).filter(a => a.subject.startsWith('Win back')); assert.equal(w.length, 1); assert.equal(w[0]!.ownerId, U.aisha)
  assert.equal((await made(inv.id)).length, 2)
  // bought again since: the older invoice is no longer the last, so nothing more until the new one is as old
  const again = await ok(req('POST', '/sales-invoices', 'layla', { customerId: c3, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '100' }] })); await run(); assert.equal((await made(again.id)).length, 0)
  assert.equal((await acts('customer', inv.customer_id)).filter(a => a.subject.startsWith('Win back')).length, 1)
})

test('someone limited to their own records does not read another’s lead through a task or the waiting times', async () => {
  await publish([auto('t', 'lead', { roles: ['sales'], act: 'task' })])
  await owner.query(`UPDATE role SET crm_scope='own' WHERE id='sales'`)
  const l = await lead({ ownerId: U.layla }); await run()
  const t = ((await ok(req('GET', '/approvals/todo?box=open', 'aisha'))).rows as R[]).find(x => x.docId === l.id)!; assert.equal(t.opens, false); assert.equal(t.party, '')
  await owner.query(`UPDATE role SET crm_scope='all' WHERE id='sales'`)
  const w = await ok(req('GET', '/process/times?flow=crm&days=30', 'layla')); assert.deepEqual(w.steps.map((s: R) => s.id), ['lead', 'lead_open', 'deal']); assert.ok(w.steps[0].now.count > 0 && w.steps[0].now.docs.length > 0)
})

test('assignment rules: the first that fits, in turn; people who left are passed over; otherwise the usual way', async () => {
  const rule = (id: string, extra: object) => ({ id, name: `Rule ${id}`, owners: ['Aisha Karim'], ...extra }), put = (rules?: object[], more: object = {}) => req('PUT', '/lead-routing', 'layla', { mode: 'manual', owners: [], cityOwners: {}, ...(rules ? { rules } : {}), ...more })
  await refused(put([rule('a', { owners: [] })]), /who gets the leads/); await refused(put([rule('a', { owners: ['Nobody Here'] })]), /not an active user/); await refused(put([rule('a', { branchIds: ['X'] })]), /branches does not exist/); await refused(put([rule('a', {}), rule('a', {})]), /same id/)
  const names = (await q(`SELECT id, name FROM app_user WHERE id = ANY($1)`, [[U.arjun, U.yousuf]])), N = (u: string) => names.find(x => x.id === U[u])!.name as string
  await ok(put([rule('big', { minValue: 100000, owners: [N('arjun')] }), rule('fair', { sources: ['Exhibition'], cities: ['sharjah'], owners: [N('yousuf'), 'Aisha Karim'] }), rule('hotel', { industries: ['Hospitality'], branchIds: ['BR-AUH'] })]))
  const free = { ownerId: null, owner: '' }
  const a = await lead({ ...free, source: 'Exhibition', city: 'Sharjah' }), b = await lead({ ...free, source: 'Exhibition', city: 'SHARJAH ' }), c = await lead({ ...free, source: 'Exhibition', city: 'Sharjah' })
  assert.deepEqual([a.ownerId, b.ownerId, c.ownerId], [U.yousuf, U.aisha, U.yousuf]); assert.equal(a.assignedBy, 'rule “Rule fair”')
  assert.equal((await lead({ ...free, source: 'Exhibition', city: 'Sharjah', estValue: 100000 })).ownerId, U.arjun, 'the first rule wins')
  assert.equal((await lead({ ...free, industry: 'Hospitality', branchId: 'BR-DXB' })).ownerId, null); assert.equal((await lead({ ...free, industry: 'Hospitality', branchId: 'BR-AUH' })).ownerId, U.aisha)
  assert.equal((await lead({ source: 'Exhibition', city: 'Sharjah', ownerId: U.layla })).ownerId, U.layla, 'an owner chosen by hand stays')
  await owner.query('UPDATE app_user SET active=false WHERE id=$1', [U.yousuf]); assert.equal((await lead({ ...free, source: 'Exhibition', city: 'Sharjah' })).ownerId, U.aisha); await owner.query('UPDATE app_user SET active=true WHERE id=$1', [U.yousuf])
  // an older screen that knows no rules leaves them, and the usual way serves the rest
  const r = await ok(put(undefined, { mode: 'round-robin', owners: ['Aisha Karim'] })); assert.equal(r.rules.length, 3); assert.equal((await lead(free)).ownerId, U.aisha)
})

test('a complaint: a new one nobody starts on is told to the sales manager, and one past its time gets a follow-up for its owner', async () => {
  await publish([auto('fresh', 'ticket_new', { positions: ['sales_manager'], days: 1, act: 'notify', title: 'A complaint waits' }), auto('late', 'ticket_late', { maker: true, act: 'followup', followUp: 'Call', title: 'Call the customer' })])
  const make = () => ok(req('POST', '/tickets', 'layla', { customerId: cust, subject: 'Broken lamp', category: 'faulty', priority: 'High', ownerId: U.aisha, branchId: 'BR-DXB' }))
  const a = await make(), started = await make(), waits = await make()
  await ok(req('POST', `/tickets/${started.id}/start`, 'aisha', {})); await ok(req('POST', `/tickets/${waits.id}/wait`, 'aisha', { note: 'Photos' }))
  await owner.query(`UPDATE crm_ticket SET opened_at=opened_at - interval '2 days', due_at=due_at - interval '2 days' WHERE id = ANY($1)`, [[a.id, started.id, waits.id]]); await run(); await run()
  assert.deepEqual((await made(a.id)).map(t => t.trigger_id).sort(), ['ticket_late', 'ticket_new']); assert.deepEqual((await made(started.id)).map(t => t.trigger_id), ['ticket_late']); assert.equal((await made(waits.id)).length, 0, 'it waits for the customer')
  assert.equal((await told('arjun')).filter(m => m.doc_id === a.id && m.event === 'crm.told').length, 1)
  const c = (await acts('customer', cust)).filter(x => x.subject.startsWith('Call the customer')); assert.equal(c.length, 2); assert.ok(c.every(x => x.type === 'Call' && x.ownerId === U.aisha))
})
