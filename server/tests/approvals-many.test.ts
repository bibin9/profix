import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login, PW } from './helpers.js' // first: it starts the whole app, whose parts need each other
import { tick } from '../src/process/actions.js'

/* Performance test 24 Dec, the approvals: with thousands waiting every one is listed, the oldest first; opening the list writes
   nothing; several people approving at the same moment all hear that it is approved; automatic tasks do not wait for the next look. */
let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>, OWN = '', SAL = ''
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = async (url: string, cookie: string) => { const r = await app.inject({ url: `/api${url}`, headers: { cookie } }); assert.equal(r.statusCode, 200, r.body); return r.json() as Row }
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url: `/api${url}`, payload, headers: { cookie } })
const ok = async (p: ReturnType<typeof send>) => { const r = await p; assert.equal(r.statusCode, 200, r.body); return r.json() as Row }
const publish = async (definition: object) => { await ok(send('/process/templates/pt-sales/draft', { definition }, OWN, 'PUT')); await ok(send('/process/templates/pt-sales/publish', { note: 'test' }, OWN)) }
const order = async (cookie: string) => { const d = await get('/customers?active=all&limit=1', OWN), w = (await get('/branches', OWN) as unknown as Row[])[0]!.warehouses[0].id, i = (await get('/items?active=all&limit=1', OWN)).rows[0].sku
  return ok(send('/sales-orders', { customerId: d.rows[0].id, wh: w, lines: [{ sku: i, qty: '1', unitPrice: '500.00' }] }, cookie)) }
before(async () => {
  ({ app, db, owner, teardown } = await setup())
  ;[OWN, SAL] = await Promise.all(['layla', 'aisha'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string]
  await get('/process/setup', OWN)
  for (const t of ['audit_log', 'sales_order', 'sales_line']) await owner.query(`ALTER TABLE ${t} DISABLE TRIGGER USER`)
})
after(() => teardown())
const rule = (extra: object = {}) => ({ approvals: [{ id: 'r1', name: 'Every order', gate: 'sales_order.confirm', conditions: {}, levels: [{ roles: ['owner'], ...extra }] }] })

test('6,000 waiting: all are listed with the true count, the overdue first and then the oldest', async () => {
  await publish(rule())
  const so = await order(SAL)
  await ok(send('/approvals', { docType: 'sales_order', docId: so.id }, SAL))
  await owner.query(`INSERT INTO approval_request (company_id, id, doc_type, doc_id, doc_no, doc_version, gate, branch_id, party_name, amount, rule, reasons, status, requested_by, note, requested_at, level_started_at, escalated)
    SELECT company_id, 'many-'||g, doc_type, 'none-'||g, 'SO-MANY-'||lpad(g::text,5,'0'), doc_version, gate, branch_id, party_name, amount, rule, reasons, 'pending', requested_by, note, now() - make_interval(mins => g), now() - make_interval(mins => g), g = 77
      FROM approval_request, generate_series(1, 5999) g WHERE company_id='marwa' AND doc_id=$1`, [so.id])
  const t0 = Date.now(), r = await get('/approvals/tasks?box=mine', OWN)
  assert.equal(r.rows.length, 6000); assert.equal(r.counts.mine, 6000)
  assert.equal(r.rows[0].docNo, 'SO-MANY-00077', 'the overdue one first')
  assert.equal(r.rows[1].docNo, 'SO-MANY-05999', 'then what has waited longest')
  assert.equal(r.rows.at(-1).docNo, so.docNo)
  assert.ok(Date.now() - t0 < 5000, `${Date.now() - t0} ms`)
  assert.equal((await get('/approvals?scope=mine', SAL) as unknown as Row[]).length, 0, 'the maker is not asked')
})

test('opening the list writes nothing and locks nothing; one that has come due meanwhile is still escalated', async () => {
  await publish(rule({ escalateAfterHours: 4, escalateToRole: 'finance' }))
  const so = await order(SAL)
  await ok(send('/approvals', { docType: 'sales_order', docId: so.id }, SAL))
  const c = await owner.connect()
  try {
    // someone is deciding it at this moment
    await c.query('BEGIN'); await c.query(`SELECT 1 FROM approval_request WHERE doc_id=$1 FOR UPDATE`, [so.id])
    const was = (await owner.query('SELECT max(xid)::text AS x FROM change_log')).rows[0].x
    const l = await get('/approvals/tasks?box=mine', OWN)
    assert.ok(l.rows.some((r: Row) => r.docId === so.id))
    assert.equal((await owner.query('SELECT max(xid)::text AS x FROM change_log')).rows[0].x, was, 'nothing was written')
  } finally { await c.query('ROLLBACK'); c.release() }
  await owner.query(`UPDATE approval_request SET level_started_at=now() - interval '5 hours' WHERE doc_id=$1`, [so.id])
  const late = (await get('/approvals/tasks?box=mine', OWN)).rows.find((r: Row) => r.docId === so.id)
  assert.equal(late.overdue, true)
})

test('20 people approve one document at the same moment: one does it, and all the others hear it is already approved', async () => {
  await publish(rule())
  const people: string[] = []
  for (let i = 0; i < 20; i++) {
    const u = await ok(send('/users', { email: `boss${i}@marwacoast.example`, name: `Boss ${i}`, roleId: 'owner', branches: 'all', password: PW }, OWN))
    await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [u.id])
    people.push(await login(app, `boss${i}@marwacoast.example`))
  }
  for (let round = 0; round < 5; round++) {
    const so = await order(SAL)
    const req = (await ok(send('/approvals', { docType: 'sales_order', docId: so.id }, SAL))).requestId ?? (await owner.query('SELECT id FROM approval_request WHERE doc_id=$1', [so.id])).rows[0].id
    const all = await Promise.all(people.map(c => send(`/approvals/${req}/approve`, {}, c)))
    assert.equal(all.filter(r => r.statusCode === 200).length, 1)
    for (const r of all.filter(r => r.statusCode !== 200)) { assert.equal(r.statusCode, 409, r.body); assert.match(r.json().message, /already approved/) }
    assert.equal((await owner.query('SELECT count(*)::int AS n FROM approval_step WHERE request_id=$1', [req])).rows[0].n, 1)
  }
})

test('450 orders due for a task at once: one look of the timer makes every task, each once', async () => {
  await publish({ approvals: [], automations: [{ id: 'pack', on: 'delivery_note', title: 'Pack the goods', act: 'task', days: 0, users: [], positions: [], groups: [], roles: ['warehouse'] }] })
  const so = await order(OWN)
  await ok(send(`/sales-orders/${so.id}/confirm`, {}, OWN))
  const cols = async (t: string, skip: string[]) => (await owner.query(`SELECT quote_ident(column_name) AS c FROM information_schema.columns WHERE table_name=$1 AND table_schema='public' AND is_generated='NEVER' AND column_name <> ALL($2)`, [t, skip])).rows.map(r => r.c).join(', ')
  const oc = await cols('sales_order', ['id', 'doc_no']), lc = await cols('sales_line', ['doc_id']), ac = await cols('audit_log', ['id', 'entity_id'])
  await owner.query(`INSERT INTO sales_order (id, doc_no, ${oc}) SELECT 'due-'||g, 'SO-DUE-'||g, ${oc} FROM sales_order, generate_series(1,449) g WHERE id=$1`, [so.id])
  await owner.query(`INSERT INTO sales_line (doc_id, ${lc}) SELECT 'due-'||g, ${lc} FROM sales_line, generate_series(1,449) g WHERE doc_id=$1 AND doc_kind='so'`, [so.id])
  await owner.query(`INSERT INTO audit_log (entity_id, ${ac}) SELECT 'due-'||g, ${ac} FROM audit_log, generate_series(1,449) g WHERE entity='sales_order' AND entity_id=$1`, [so.id])
  await tick(db, ['marwa'])
  const n = async () => (await owner.query(`SELECT count(*)::int AS n, count(DISTINCT doc_id)::int AS docs FROM workflow_task WHERE action_id='pack'`)).rows[0]
  assert.deepEqual(await n(), { n: 450, docs: 450 })
  await tick(db, ['marwa'], 0)
  assert.deepEqual(await n(), { n: 450, docs: 450 }, 'not made again')
})
