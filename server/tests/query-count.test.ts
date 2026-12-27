import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import pg from 'pg'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/*
 * Database round trips per request (security and load review 8 Dec, item 5). On UAT each one costs the network latency
 * to the database, so these counts are held down: a list is 4 (session, begin with settings, the read, commit; it was 8),
 * posting a two-line invoice at most 32 (it was 41, then 30; Sales & Stock Controls, 26 Dec, reads the company's controls and
 * the customer's overdue invoices before it posts: two more).
 */
let app: FastifyInstance, teardown: () => Promise<void>, OWN = ''
let n = 0
const orig = pg.Client.prototype.query
before(async () => {
  ;(pg.Client.prototype as unknown as { query: (...a: unknown[]) => unknown }).query = function (this: pg.Client, ...a: unknown[]) { n++; return (orig as (...x: unknown[]) => unknown).apply(this, a) }
  ;({ app, teardown } = await setup())
  OWN = await login(app, 'layla@marwacoast.example')
})
after(async () => { pg.Client.prototype.query = orig; await teardown?.() })
const trips = async (f: () => Promise<{ statusCode: number; body: string }>) => { const a = n; const r = await f(); assert.equal(r.statusCode, 200, r.body); return n - a }

test('a list costs 4 round trips; who-am-I 4', async () => {
  for (const url of ['/api/sales-invoices', '/api/items', '/api/stock', '/api/customers', '/api/auth/me'])
    assert.ok(await trips(() => app.inject({ method: 'GET', url, headers: { cookie: OWN } })) <= 4, url)
})
test('posting a two-line invoice costs at most 32 round trips, delivering it too at most 68', async () => {
  const lines = [{ sku: 'LED-06', qty: 1 }, { sku: 'SWT-1G', qty: 1 }]
  const a = await trips(() => app.inject({ method: 'POST', url: '/api/sales-invoices', headers: { cookie: OWN }, payload: { customerId: 'c5', wh: 'WH-DXB-MAIN', lines } }))
  assert.ok(a <= 32, String(a))
  const b = await trips(() => app.inject({ method: 'POST', url: '/api/sales-invoices', headers: { cookie: OWN }, payload: { customerId: 'c5', wh: 'WH-DXB-MAIN', deliver: true, lines } }))
  assert.ok(b <= 68, String(b))
})
