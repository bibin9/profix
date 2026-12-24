import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { withCompany } from '../src/db.js'
import { setup, login } from './helpers.js'
import { ticketSweep } from '../src/tickets.js'

/* CRM stage 3c: customer complaints: categories, teams and hours; steps, waiting, escalation, warranty, feedback; who sees what. */
let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = '', aisha = '', layla = '', CO = ''
before(async () => {
  ;({ app, db, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
  const u = (await owner.query<{ id: string; email: string; company_id: string }>(`SELECT id, email, company_id FROM app_user WHERE email LIKE 'aisha@%' OR email LIKE 'layla@%'`)).rows
  aisha = u.find(x => x.email.startsWith('aisha'))!.id; layla = u.find(x => x.email.startsWith('layla'))!.id; CO = u[0]!.company_id
})
after(async () => { await teardown?.() })
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof get>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const no = async (r: ReturnType<typeof get>, status: number, words?: RegExp) => { const x = await r; assert.equal(x.statusCode, status, x.body); if (words) assert.match(x.body, words) }
const hours = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 3_600_000)
const base = (o: object = {}) => ({ customerId: cust, subject: 'Two LED panels flicker', category: 'faulty', priority: 'High', ...o })
const make = async (o: object = {}, who = SAL) => ok(send('/api/tickets', base(o), who))
const bell = async (user: string, event: string) => (await owner.query<{ title: string; doc_id: string; body: string }>('SELECT title, doc_id, body FROM notification WHERE user_id=$1 AND event=$2 ORDER BY id', [user, event])).rows
let cust = '', other = '', inv: R = {}, so: R = {}, team = ''

test('settings: only a sales manager changes them; categories go to a team, hours by priority', async () => {
  cust = (await ok(send('/api/customers', { name: 'Harbour Hotels', city: 'Dubai', creditDays: 30, stage: 'Customer', creditLimit: 100000 }, OWN))).id
  other = (await ok(send('/api/customers', { name: 'Someone Else', city: 'Dubai', creditDays: 30, stage: 'Customer' }, OWN))).id
  const s = (await ok(get('/api/crm-setup', SAL))).tickets
  assert.equal(s.categories.length, 7); assert.deepEqual(s.hours, { Urgent: 4, High: 24, Medium: 72, Low: 168 }); assert.equal(s.escalateHours, 0)
  team = (await ok(send('/api/crm-setup/teams', { name: 'After sales', managerId: layla, members: [aisha] }, OWN))).id
  const body = { categories: [...s.categories.map((c: R) => (c.id === 'faulty' ? { ...c, teamId: team } : c)), { label: 'Installation', teamId: null, active: true }], hours: { Urgent: 2, High: 20, Medium: 72, Low: 168 }, escalateHours: 1 }
  await no(send('/api/crm-setup/tickets', body, SAL, 'PUT'), 403); await no(send('/api/crm-setup/tickets', body, WH, 'PUT'), 403)
  await no(send('/api/crm-setup/tickets', { ...body, hours: { ...body.hours, High: 1 } }, OWN, 'PUT'), 400, /more time/)
  await no(send('/api/crm-setup/tickets', { ...body, categories: [...body.categories, { label: 'installation' }] }, OWN, 'PUT'), 400, /two categories/)
  await no(send('/api/crm-setup/tickets', { ...body, categories: [{ label: 'X', teamId: 'nope' }] }, OWN, 'PUT'), 400, /sales teams/)
  const n = await ok(send('/api/crm-setup/tickets', body, OWN, 'PUT'))
  assert.equal(n.categories.length, 8); assert.ok(n.categories[7].id); assert.equal(n.hours.High, 20)
  // the other settings of the CRM are as they were
  assert.equal((await ok(get('/api/crm-setup', OWN))).inactiveDays, 14)
})

test('a complaint: its team, its time, the invoice and order of that customer only, and who may make one', async () => {
  so = await ok(send('/api/sales-orders', { customerId: cust, branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 3, unitPrice: '95' }] }, OWN))
  await ok(send(`/api/sales-orders/${so.id}/confirm`, {}, OWN))
  inv = await ok(send(`/api/sales-orders/${so.id}/invoice`, { deliver: true, lines: [{ lineNo: 1, qty: 2 }] }, OWN)); inv = inv.invoice ?? inv
  const a = await ok(get(`/api/tickets/about?customerId=${cust}`, SAL))
  assert.equal(a.invoices[0].id, inv.id); assert.equal(a.orders[0].id, so.id); assert.deepEqual(a.invoices[0].skus, ['LED-18'])
  const t = await make({ invoiceId: inv.id, orderId: so.id, sku: 'led-18', contact: 'Huda' })
  assert.match(t.no, /TKT/); assert.equal(t.status, 'New'); assert.equal(t.teamId, team); assert.equal(t.owner, null); assert.equal(t.branchId, 'BR-DXB'); assert.equal(t.sku, 'LED-18'); assert.equal(t.invoiceNo, inv.docNo)
  assert.equal(hours(t.dueAt, t.openedAt), 20); assert.deepEqual(t.actions, ['start', 'resolve', 'wait', 'visit', 'cancel'])
  assert.equal((await bell(layla, 'crm.ticket.given')).length, 1, 'the manager of the team is told')
  await no(send('/api/tickets', base({ customerId: other, invoiceId: inv.id }), SAL), 400, /customer's invoices/)
  await no(send('/api/tickets', base({ category: 'nope' }), SAL), 400, /category/); await no(send('/api/tickets', base({ sku: 'NOPE' }), SAL), 400, /Unknown item/); await no(send('/api/tickets', base({ subject: ' ' }), SAL), 400)
  for (const c of [WH, HR]) { await no(get('/api/tickets', c), 403); await no(send('/api/tickets', base(), c), 403); await no(get(`/api/tickets/${t.id}`, c), 403) }
  // finance reads and does not change
  const f = await ok(get(`/api/tickets/${t.id}`, FIN)); assert.deepEqual(f.actions, []); assert.equal(f.canEdit, false); await no(send(`/api/tickets/${t.id}/start`, {}, FIN), 403); await no(send(`/api/tickets/${t.id}/notes`, { body: 'x' }, FIN), 403)
})

test('the steps: start takes it, waiting stops the clock, resolving needs what was done, the customer rates it, it can be opened again', async () => {
  const t = await make(), at = (s: string, b: object = {}, who = SAL) => ok(send(`/api/tickets/${t.id}/${s}`, b, who))
  await no(send(`/api/tickets/${t.id}/close`, {}, SAL), 409, /next step/); await no(send(`/api/tickets/${t.id}/resume`, {}, SAL), 409)
  const s = await at('start'); assert.equal(s.status, 'In progress'); assert.equal(s.ownerId, aisha); assert.ok(!s.actions.includes('start'))
  await no(send(`/api/tickets/${t.id}/start`, {}, SAL), 409)
  await no(send(`/api/tickets/${t.id}/wait`, {}, SAL), 400)
  const w = await at('wait', { note: 'Photos of the panels' }); assert.equal(w.status, 'Waiting'); assert.equal(w.notes[0].body, 'Photos of the panels'); assert.equal(w.notes[0].by, 'Aisha Karim')
  await owner.query(`UPDATE crm_ticket SET waiting_since=waiting_since - interval '30 hours' WHERE id=$1`, [t.id])
  const r = await at('resume'); assert.equal(r.waitedMin, 1800); assert.equal(hours(r.dueAt, t.dueAt), 30)
  // a more urgent one has less time, from what it had
  const p = await ok(send(`/api/tickets/${t.id}`, base({ priority: 'Urgent', ownerId: aisha }), SAL, 'PUT')); assert.equal(hours(r.dueAt, p.dueAt), 18)
  await no(send(`/api/tickets/${t.id}`, base({ version: 1 }), SAL, 'PUT'), 409, /Someone else/)
  await no(send(`/api/tickets/${t.id}/resolve`, { result: 'Repaired' }, SAL), 400); await no(send(`/api/tickets/${t.id}/resolve`, { resolution: 'x' }, SAL), 400, /what was done/)
  const d = await at('resolve', { result: 'Replaced', resolution: 'Two new panels delivered.' }); assert.equal(d.status, 'Resolved'); assert.deepEqual(d.actions, ['close', 'reopen']); assert.equal(d.canEdit, false)
  await no(send(`/api/tickets/${t.id}`, base(), SAL, 'PUT'), 409, /Open it again/); await no(send(`/api/tickets/${t.id}/close`, { rating: 6 }, SAL), 400)
  const c = await at('close', { rating: 2, feedback: 'Took too long' }); assert.equal(c.rating, 2); assert.deepEqual(c.actions, ['reopen'])
  const o = await at('reopen', { reason: 'One flickers again' }, OWN); assert.equal(o.status, 'In progress'); assert.equal(o.reopened, 1); assert.equal(o.rating, null); assert.equal(o.resolvedAt, null); assert.ok(Math.abs(Date.parse(o.dueAt) - Date.now() - 2 * 3_600_000) < 60_000)
  assert.ok((await bell(aisha, 'crm.ticket.given')).some(b => b.doc_id === t.id), 'its owner is told')
  const h = await ok(get(`/api/history/ticket/${t.id}`, SAL)), acts = (h.rows ?? h).map((x: R) => x.action)
  for (const a of ['create', 'start', 'wait', 'resume', 'update', 'resolve', 'close', 'reopen']) assert.ok(acts.includes(a), a)
  const x = await make(); await no(send(`/api/tickets/${x.id}/cancel`, {}, SAL), 400); const k = await ok(send(`/api/tickets/${x.id}/cancel`, { reason: 'Entered twice' }, SAL)); assert.equal(k.status, 'Cancelled'); assert.deepEqual(k.actions, []); assert.equal(k.canNote, false)
})

test('past its time: the manager and the owner are told once, after the hours set; not while waiting, and never when switched off', async () => {
  const a = await make({ ownerId: aisha }), w = await make(), sweep = (h: number) => withCompany(db, CO, tx => ticketSweep(tx, CO, new Date(Date.now() + h * 3_600_000)))
  await ok(send(`/api/tickets/${w.id}/wait`, { note: 'The serial number' }, SAL))
  await sweep(20.5); assert.ok(!(await bell(layla, 'crm.ticket.late')).some(b => b.doc_id === a.id), 'an hour later only')
  await sweep(21.5); await sweep(22)
  assert.equal((await bell(layla, 'crm.ticket.late')).filter(b => b.doc_id === a.id).length, 1); assert.equal((await bell(aisha, 'crm.ticket.late')).filter(b => b.doc_id === a.id).length, 1)
  assert.equal((await bell(layla, 'crm.ticket.late')).filter(b => b.doc_id === w.id).length, 0)
  assert.ok((await ok(get(`/api/tickets/${a.id}`, OWN))).escalatedAt)
  // nobody's team: the sales managers of the branch
  const z = await make({ category: 'other' }); await sweep(30); assert.ok((await bell(layla, 'crm.ticket.late')).some(b => b.doc_id === z.id))
  const s = (await ok(get('/api/crm-setup', OWN))).tickets; await ok(send('/api/crm-setup/tickets', { ...s, escalateHours: null }, OWN, 'PUT'))
  await make(); assert.equal(await sweep(500), 0); await ok(send('/api/crm-setup/tickets', s, OWN, 'PUT'))
  await no(send('/api/crm-setup/tickets', { ...s, categories: s.categories.filter((c: R) => c.id !== 'other') }, OWN, 'PUT'), 409, /Switch it off/)
  assert.equal((await owner.query<{ n: number }>('SELECT count(*)::int AS n FROM crm_tickets_due()')).rows[0]!.n, 0)
})

test('warranty from the serial number, and a service call made once from the complaint', async () => {
  await owner.query(`INSERT INTO item_serial (company_id, serial_no, sku, seq, status, received_on, in_doc_type, in_doc_no, out_kind, out_date, party_id) VALUES ($1,'SN-900','LED-18',900,'out',current_date - 60,'grn','GRN-X','issue',current_date - 30,$2)`, [CO, cust])
  const w = (await ok(get(`/api/tickets/about?customerId=${cust}&serial=sn-900`, SAL))).warranty; assert.equal(w.covered, true); assert.equal(w.sku, 'LED-18')
  assert.match((await ok(get(`/api/tickets/about?customerId=${other}&serial=SN-900`, SAL))).warranty.note, /sold to Harbour Hotels/)
  const t = await make({ category: 'warranty', serial: 'SN-900' }); assert.equal(t.warranty, true); assert.equal(t.sku, 'LED-18')
  const v = await ok(send(`/api/tickets/${t.id}/visit`, {}, SAL)); assert.match(v.serviceCallNo, /SVC/); assert.equal(v.status, 'In progress'); assert.ok(!v.actions.includes('visit'))
  await no(send(`/api/tickets/${t.id}/visit`, {}, SAL), 409, /service call already/)
  const calls = (await ok(get('/api/service-calls', SAL))).rows; const c = calls.find((x: R) => x.id === v.serviceCallId); assert.equal(c.warranty, true); assert.equal(c.serial, 'SN-900'); assert.equal(calls.length, calls.filter((x: R) => /SVC/.test(x.no)).length, 'complaints are not service calls')
})

test('a role that sees only its own records sees its own, those it wrote and those of its team; another branch sees nothing', async () => {
  const mine = await make({ ownerId: aisha }, OWN), teams = await make({}, OWN), hers = await make({ category: 'other', ownerId: layla }, OWN), away = await make({ category: 'other', branchId: 'BR-SHJ' }, OWN)
  const list = async (c: string) => ((await ok(get('/api/tickets', c))) as unknown as R[]).map(x => x.id)
  let l = await list(SAL); assert.ok(l.includes(hers.id)); assert.ok(!l.includes(away.id)); await no(get(`/api/tickets/${away.id}`, SAL), 404); await no(send(`/api/tickets/${away.id}/start`, {}, SAL), 404)
  await owner.query(`UPDATE role SET crm_scope='own' WHERE company_id=$1 AND id=(SELECT role_id FROM app_user WHERE id=$2)`, [CO, aisha])
  l = await list(SAL); assert.ok(l.includes(mine.id)); assert.ok(l.includes(teams.id), 'her team\'s'); assert.ok(!l.includes(hers.id)); await no(get(`/api/history/ticket/${hers.id}`, SAL), 404)
  await ok(send('/api/tickets', base({ category: 'other' }), SAL)); await no(send('/api/tickets', base({ ownerId: layla }), SAL), 403)
  await owner.query(`UPDATE role SET crm_scope='all' WHERE company_id=$1`, [CO])
  // only what was written since is read again
  const at = (await owner.query<{ x: string }>('SELECT pg_current_xact_id()::text AS x')).rows[0]!.x; const n = await make(); const d = await ok(get(`/api/tickets?changedSince=${at}`, OWN)); assert.ok(d.rows.some((x: R) => x.id === n.id)); assert.equal(d.total, (await list(OWN)).length)
})
