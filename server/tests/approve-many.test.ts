import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login, PW } from './helpers.js'

/* Workflow Studio 2H: many waiting approvals given at once from My Tasks. Only where the rule allows it, only for documents
   that post nothing by themselves, and each one is checked and decided on its own. */

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', WH = '', BM = ''
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const call = (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url: '/api' + url, headers: { cookie }, ...(payload ? { payload } : {}) })
const ok = async (p: ReturnType<typeof call>) => { const r = await p; assert.equal(r.statusCode, 200, r.body); return r.json() as Row }
const publish = async (definition: object, flow = 'sales') => { await ok(call('GET', '/process/setup', OWN)); await ok(call('PUT', `/process/templates/pt-${flow}/draft`, OWN, { definition })); await ok(call('POST', `/process/templates/pt-${flow}/publish`, OWN, { note: 'test setup' })) }
const rule = (extra: object = {}, levels: object[] = [{ roles: ['finance'] }], id = 'r1', cond: object = { amountFrom: 0 }, gate = 'sales_order.confirm') => ({ id, name: `Rule ${id}`, gate, conditions: cond, levels, ...extra })
const order = async (qty = 1, wh = 'WH-DXB-MAIN') => { const o = await ok(call('POST', '/sales-orders', SAL, { customerId: 'c5', wh, lines: [{ sku: 'LED-12', qty }] })); return { id: o.id as string, docNo: o.docNo as string, req: (await ok(call('POST', '/approvals', SAL, { docType: 'sales_order', docId: o.id }))).requestId as string } }
const tasks = async (c: string) => (await ok(call('GET', '/approvals/tasks?box=mine', c))).rows as Row[]
const many = (c: string, ids: string[]) => call('POST', '/approvals/approve-many', c, { ids })
const status = async (id: string) => (await owner.query('SELECT status FROM approval_request WHERE id=$1', [id])).rows[0].status

before(async () => {
  ({ app, owner, teardown } = await setup());
  [OWN, FIN, SAL, WH] = await Promise.all(['layla', 'arjun', 'aisha', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string, string]
  const u = await ok(call('POST', '/users', OWN, { email: 'omar@marwacoast.example', name: 'Omar Farouk', roleId: 'branch_manager', branches: ['BR-DXB'], password: PW }))
  await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [u.id]); BM = await login(app, 'omar@marwacoast.example')
})
after(async () => teardown?.())

test('a rule may allow it only for quotations, orders and transfers; never for what posts money or stock', async () => {
  await ok(call('GET', '/process/setup', OWN))
  for (const [flow, gate] of [['sales', 'receipt.post'], ['sales', 'invoice.post'], ['sales', 'delivery.post'], ['sales', 'sales_return.post'], ['purchase', 'supplier_payment.post'], ['purchase', 'bill.post'], ['books', 'journal.post'], ['books', 'pdc.post']]) {
    const r = await call('PUT', `/process/templates/pt-${flow}/draft`, OWN, { definition: { approvals: [rule({ bulk: true }, undefined, 'x', {}, gate)] } })
    assert.equal(r.statusCode, 400, gate); assert.match(r.json().message, /one by one/)
  }
  for (const [flow, gate] of [['sales', 'quotation.convert'], ['sales', 'sales_order.confirm'], ['purchase', 'purchase_order.confirm'], ['transfer', 'transfer.dispatch']]) await ok(call('PUT', `/process/templates/pt-${flow}/draft`, OWN, { definition: { approvals: [rule({ bulk: true }, undefined, 'x', {}, gate)] } }))
})

test('a rule that does not allow it: no box in My Tasks, and the server refuses', async () => {
  await publish({ approvals: [rule()] })
  const a = await order(); assert.equal((await tasks(FIN)).find(t => t.id === a.req)!.bulk, false)
  const r = await ok(many(FIN, [a.req])); assert.equal(r.approved, 0); assert.match(r.results[0].problem, /on its own/); assert.equal(await status(a.req), 'pending')
  // one sent before the rule allowed it keeps the rule it was sent under
  await publish({ approvals: [rule({ bulk: true })] })
  assert.equal((await tasks(FIN)).find(t => t.id === a.req)!.bulk, false); assert.equal((await ok(many(FIN, [a.req]))).approved, 0)
  await ok(call('POST', `/approvals/${a.req}/approve`, FIN, {}))
})

test('several at once: each is approved with its own trail, and one that cannot be does not stop the others', async () => {
  const [a, b, c, d] = [await order(1), await order(2), await order(3), await order(4)]
  assert.ok((await tasks(FIN)).filter(t => t.bulk).length >= 4)
  await ok(call('POST', `/approvals/${b.req}/reject`, FIN, { reason: 'too many' }))
  await owner.query('UPDATE sales_order SET version=version+1 WHERE id=$1', [c.id])
  const r = await ok(many(FIN, [a.req, b.req, c.req, d.req, 'nope', a.req]))
  assert.equal(r.approved, 2); assert.deepEqual(r.results.map((x: Row) => x.ok), [true, false, false, true, false])
  assert.match(r.results[1].problem, /already rejected/); assert.match(r.results[2].problem, /changed after/); assert.match(r.results[4].problem, /not found/)
  assert.deepEqual(await Promise.all([a, b, c, d].map(x => status(x.req))), ['approved', 'rejected', 'cancelled', 'approved'])
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM audit_log WHERE action='approve' AND entity_id = ANY($1)`, [[a.id, d.id]])).rows[0].n, 2)
  assert.ok((await ok(call('GET', `/sales-orders/${a.id}`, SAL))).actions.includes('confirm'))
  assert.equal((await ok(call('GET', `/sales-orders/${a.id}`, SAL))).status, 'draft', 'approving confirms nothing by itself')
})

test('who may: not the person who sent it, not another role, not another branch; levels and the credit check still count', async () => {
  await publish({ approvals: [rule({ bulk: true }, [{ roles: ['branch_manager'] }, { roles: ['finance'] }])] })
  const a = await order(), b = await order(1, 'WH-AUH-MUS')
  for (const c of [SAL, WH]) { const r = await ok(many(c, [a.req])); assert.equal(r.approved, 0); assert.equal(await status(a.req), 'pending') }
  const r = await ok(many(BM, [a.req, b.req])); assert.equal(r.approved, 1); assert.match(r.results[1].problem, /not found/); assert.equal(r.results[0].status, 'pending')
  assert.equal(await status(a.req), 'pending'); assert.equal((await ok(many(BM, [a.req]))).approved, 0, 'the second level is not theirs')
  assert.equal((await ok(many(FIN, [a.req]))).results[0].status, 'approved')
  assert.equal((await many(FIN, [])).statusCode, 400); assert.equal((await many(FIN, Array.from({ length: 51 }, (_, i) => `x${i}`))).statusCode, 400)
  assert.equal((await app.inject({ method: 'POST', url: '/api/approvals/approve-many', payload: { ids: [a.req] } })).statusCode, 401)
})

test('two people at once: each document is approved once', async () => {
  await publish({ approvals: [rule({ bulk: true }, [{ roles: ['finance', 'branch_manager'] }])] })
  const list = [await order(), await order(), await order()], ids = list.map(x => x.req)
  const [x, y] = await Promise.all([ok(many(FIN, ids)), ok(many(BM, [...ids].reverse()))])
  assert.equal(x.approved + y.approved, 3)
  assert.equal((await owner.query('SELECT count(*)::int AS n FROM approval_step WHERE request_id = ANY($1)', [ids])).rows[0].n, 3)
})
