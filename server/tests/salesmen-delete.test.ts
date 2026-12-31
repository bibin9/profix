import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { SALESMAN_OWN, SALESMAN_REFS } from '../src/salesmanUse.js'

/* Delete on Masters › Salesmen (25 Dec, "dont we need delete in salesmen?"): one nothing uses goes; one on an order, an
   invoice, a customer or anything else stays and says what uses them; a user who signs in keeps the login. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', WH = '', SAL = '', FIN = '', HR = '', CO = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'yousuf', 'aisha', 'arjun', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; WH = c[1]!; SAL = c[2]!; FIN = c[3]!; HR = c[4]!
  CO = (await owner.query(`SELECT company_id FROM app_user WHERE id='aisha'`)).rows[0].company_id
})
after(async () => teardown?.())
type R = { statusCode: number; body: string; json: () => any }
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url: '/api' + url, payload, headers: { cookie } }) as unknown as Promise<R>
const ok = async (r: Promise<R>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const fails = async (r: Promise<R>, code: number, text?: RegExp) => { const x = await r; assert.equal(x.statusCode, code, x.body); if (text) assert.match(x.json().message ?? x.body, text) }
const agent = async (name: string) => (await ok(req('POST', '/salesmen', OWN, { name, target: '1000' }))).id as string
const canGo = async (id: string) => (await ok(req('GET', '/salesmen/deletable', OWN))).some((x: any) => x.id === id)
const listed = async (id: string) => (await ok(req('GET', '/salesmen', OWN))).some((x: any) => x.id === id && x.profile)
/** Blocked everywhere at once: no bin, the check names it, and the delete is refused. */
const blocked = async (id: string, label: string) => {
  assert.equal(await canGo(id), false, `${label}: no bin`)
  const c = await ok(req('GET', `/records/salesman/${id}/dependents`, OWN))
  assert.equal(c.deletable, false); assert.ok(c.blockers.some((b: any) => b.label === label), JSON.stringify(c.blockers))
  await fails(req('DELETE', `/records/salesman/${id}`, OWN), 409, /cannot be deleted/)
  assert.ok(await listed(id))
}

test('every foreign key to a user is either the salesman\'s own setup, goes by cascade, or blocks the delete', async () => {
  const fks = (await owner.query(`SELECT c.conrelid::regclass::text AS t, a.attname AS col FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[2]
    WHERE c.confrelid='app_user'::regclass AND c.contype='f' AND c.confdeltype <> 'c'`)).rows as { t: string; col: string }[]
  const missing = fks.filter(f => !SALESMAN_OWN.includes(f.t) && f.t !== 'crm_suggestion_hidden' && !SALESMAN_REFS.some(r => r.table === f.t && r.col === f.col))
  assert.deepEqual(missing, [])
})

test('an unused agent goes with targets and plan, cannot come back, and the audit trail keeps it; the name can be used again', async () => {
  const id = await agent('Unused Agent')
  await ok(req('PUT', '/salesman-targets', OWN, { salesmanId: id, month: '2026-12', amount: '500' }))
  // 31 Dec: a figure of the company's own (Commission › Targets and figures) typed for them goes with them, like the target
  await owner.query(`INSERT INTO commission_figure (company_id, id, name, unit) VALUES ($1, 'fig-del', 'Visits', 'number') ON CONFLICT DO NOTHING`, [CO])
  await owner.query(`INSERT INTO commission_figure_value (company_id, figure_id, user_id, month, value) VALUES ($1, 'fig-del', $2, '2026-12', 12)`, [CO, id])
  assert.ok(await canGo(id))
  assert.deepEqual(await ok(req('DELETE', `/records/salesman/${id}`, OWN)), { ok: true, deleted: 'Unused Agent' })
  assert.equal((await owner.query('SELECT 1 FROM app_user WHERE id=$1', [id])).rowCount, 0)
  for (const t of SALESMAN_OWN) assert.equal((await owner.query(`SELECT 1 FROM ${t} WHERE user_id=$1`, [id])).rowCount, 0, t)
  assert.equal((await owner.query(`SELECT 1 FROM audit_log WHERE action='delete' AND entity_id=$1`, [id])).rowCount, 1)
  await fails(req('DELETE', `/records/salesman/${id}`, OWN), 404)
  await agent('Unused Agent')
})

test('after a delete the next new salesman gets a code nobody has', async () => {
  const [a] = [await agent('Code One'), await agent('Code Two')]
  await ok(req('DELETE', `/records/salesman/${a}`, OWN))
  await agent('Code Three')
  const codes = (await ok(req('GET', '/salesmen', OWN))).filter((x: any) => x.code).map((x: any) => x.code)
  assert.equal(new Set(codes).size, codes.length, codes.join(', '))
})

test('blocked on a sales order, an invoice and a customer; off the customer they can go; inactive is always open', async () => {
  const line = { sku: 'LED-12', qty: '1', unitPrice: '50' }
  const so = await agent('Order Agent')
  await ok(req('POST', '/sales-orders', OWN, { customerId: 'c3', wh: 'WH-DXB-MAIN', salesmanId: so, draft: true, lines: [line] }))
  await blocked(so, 'Sales order')
  const inv = await agent('Invoice Agent')
  await ok(req('POST', '/sales-invoices', OWN, { customerId: 'c3', wh: 'WH-DXB-MAIN', saleType: 'cash', salesmanId: inv, lines: [line] }))
  await blocked(inv, 'Sales invoice')
  await ok(req('PUT', `/salesmen/${inv}`, OWN, { code: 'INV', active: false }))
  await blocked(inv, 'Sales invoice')
  const cust = await agent('Customer Agent')
  await owner.query('UPDATE party SET salesman_id=$1 WHERE id=$2 AND company_id=$3', [cust, 'c3', CO])
  await blocked(cust, 'Customer')
  await owner.query('UPDATE party SET salesman_id=NULL WHERE id=$1 AND company_id=$2', ['c3', CO])
  assert.ok(await canGo(cust))
  await ok(req('DELETE', `/records/salesman/${cust}`, OWN))
})

test('an agent is held by drafts and CRM records that name them without a foreign key', async () => {
  const id = await agent('Quiet Agent')
  const put = async (label: string, sql: string, undo: string, args: unknown[] = [CO, id]) => { await owner.query(sql, args); await blocked(id, label); await owner.query(undo, [CO]) }
  await put('Unposted draft', `INSERT INTO posting_draft (company_id, id, doc_type, draft_no, path, payload, created_by) VALUES ($1,'pd1','sales_invoice','DRAFT-1','/sales-invoices', jsonb_build_object('salesmanId',$2::text),'aisha')`, `DELETE FROM posting_draft WHERE company_id=$1 AND id='pd1'`)
  await put('Sales goal', `INSERT INTO sales_goal (company_id, id, scope, scope_id, metric, period, starts, amount) VALUES ($1,'g1','person',$2,'revenue','month','2026-12',10)`, `DELETE FROM sales_goal WHERE company_id=$1 AND id='g1'`)
  await put('Lead sharing rules', `INSERT INTO lead_routing (company_id, mode, owners) VALUES ($1, 'round-robin', jsonb_build_array($2::text)) ON CONFLICT (company_id) DO UPDATE SET owners=EXCLUDED.owners`, `UPDATE lead_routing SET owners='[]' WHERE company_id=$1`)
  assert.ok(await canGo(id))
})

test('a user who signs in: taken off the list with the login kept; one in the Sales role is always listed, so cannot be', async () => {
  await ok(req('PUT', '/salesmen/arjun', OWN, { code: 'AR', target: '10' }))
  assert.deepEqual((await ok(req('GET', '/salesmen/deletable', OWN))).find((x: any) => x.id === 'arjun'), { id: 'arjun', login: true })
  await ok(req('DELETE', '/records/salesman/arjun', OWN))
  assert.equal(await listed('arjun'), false)
  await login(app, 'arjun@marwacoast.example')
  await ok(req('PUT', '/salesmen/aisha', OWN, { code: 'AK' }))
  assert.equal(await canGo('aisha'), false)
  await fails(req('DELETE', '/records/salesman/aisha', OWN), 409, /Sales role/)
  // a user who was never a salesman is not one to delete
  await fails(req('DELETE', '/records/salesman/mariam', OWN), 404)
  assert.equal((await owner.query(`SELECT 1 FROM app_user WHERE id='mariam'`)).rowCount, 1)
})

test('several at once: the unused go, the used one is kept with the reason', async () => {
  const a = await agent('Bulk One'), b = await agent('Bulk Two'), used = (await ok(req('GET', '/salesmen', OWN))).find((x: any) => x.name === 'Order Agent').id
  const r = await ok(req('POST', '/records/salesman/bulk-delete', OWN, { ids: [a, b, used] }))
  assert.equal(r.deleted, 2); assert.equal(r.refused, 1)
  assert.match(r.results.find((x: any) => x.id === used).error, /Sales order/)
})

test('an agent left over from a factory reset (the profile is cleared, the person stays listed) can be deleted', async () => {
  const id = await agent('Left Over')
  await owner.query('DELETE FROM salesman_profile WHERE user_id=$1', [id])
  assert.ok(await canGo(id))
  await ok(req('DELETE', `/records/salesman/${id}`, OWN))
  assert.equal((await owner.query('SELECT 1 FROM app_user WHERE id=$1', [id])).rowCount, 0)
})

test('only who may set salesmen up may delete one', async () => {
  const id = await agent('Role Agent')
  for (const c of [SAL, WH, FIN, HR]) { await fails(req('DELETE', `/records/salesman/${id}`, c), 403); await fails(req('GET', '/salesmen/deletable', c), 403) }
  assert.ok(await listed(id))
})
