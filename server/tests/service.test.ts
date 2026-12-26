import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// Service calls on the server (full test 9 Dec): open, book a visit, resolve (charged outside warranty as an invoice), close.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let SAL = '', WH = '', FIN = '', CUST = '', EMP = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['aisha', 'yousuf', 'arjun'].map(u => login(app, `${u}@marwacoast.example`)))
  SAL = c[0]!; WH = c[1]!; FIN = c[2]!
  CUST = (await owner.query(`SELECT id FROM party WHERE company_id='marwa' AND kind='customer' AND active AND currency='AED' AND credit_limit=0 ORDER BY id LIMIT 1`)).rows[0]?.id
    ?? (await owner.query(`SELECT id FROM party WHERE company_id='marwa' AND kind='customer' AND active AND currency='AED' ORDER BY credit_limit DESC LIMIT 1`)).rows[0].id
  EMP = (await owner.query(`SELECT id FROM employee WHERE company_id='marwa' AND status='Active' ORDER BY id LIMIT 1`)).rows[0].id
})
after(async () => teardown?.())
const req = (method: 'GET' | 'POST', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const t = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

test('a call with an unknown serial is not under warranty; the respond-by date follows the priority', async () => {
  assert.equal((await req('POST', '/api/service-calls', SAL, { customerId: CUST, issue: '', priority: 'High' })).statusCode, 400)
  const c = await ok(req('POST', '/api/service-calls', SAL, { customerId: CUST, issue: 'Downlight flickers', serial: 'NOPE-1', priority: 'High' }))
  assert.match(c.no, /^SVC-/); assert.equal(c.warranty, false); assert.equal(c.warrantyNote, 'Serial number not found')
  assert.deepEqual(c.actions, ['edit', 'schedule', 'resolve'])
  const due = new Date(new Date(t + 'T09:00:00Z').getTime() + 24 * 3600000).toISOString().slice(0, 10); assert.equal(c.due, due)
})

test('visit booked, resolved with a charge: an invoice with VAT; then closed; steps out of order are refused', async () => {
  const c = await ok(req('POST', '/api/service-calls', SAL, { customerId: CUST, issue: 'Panel tripping', priority: 'Urgent' }))
  assert.equal((await req('POST', `/api/service-calls/${c.id}/close`, SAL, {})).statusCode, 409)
  const s = await ok(req('POST', `/api/service-calls/${c.id}/schedule`, SAL, { empId: EMP, date: t })); assert.equal(s.status, 'Scheduled')
  // the warehouse role may resolve a free visit but not raise an invoice
  assert.equal((await req('POST', `/api/service-calls/${c.id}/resolve`, WH, { resolution: 'Replaced breaker', charge: 350 })).statusCode, 403)
  const r = await ok(req('POST', `/api/service-calls/${c.id}/resolve`, SAL, { resolution: 'Replaced breaker', charge: 350 }))
  assert.equal(r.status, 'Resolved'); assert.match(r.invoiceNo, /^INV-/); assert.deepEqual(r.actions, ['close'])
  const v = (await owner.query(`SELECT total FROM sales_invoice WHERE company_id='marwa' AND id=$1`, [r.invoiceId])).rows[0]; assert.equal(Number(v.total), 367.5)
  assert.equal((await req('POST', `/api/service-calls/${c.id}/resolve`, SAL, { resolution: 'again', charge: 0 })).statusCode, 409)
  assert.equal((await ok(req('POST', `/api/service-calls/${c.id}/close`, SAL, {}))).status, 'Closed')
  assert.equal((await req('POST', `/api/service-calls/${c.id}/close`, SAL, {})).statusCode, 409)
})

test('finance sees calls but cannot open one; a free visit by the warehouse resolves without an invoice', async () => {
  assert.equal((await req('POST', '/api/service-calls', FIN, { customerId: CUST, issue: 'x', priority: 'Low' })).statusCode, 403)
  assert.ok((await ok(req('GET', '/api/service-calls', FIN))).rows.length >= 2)
  const c = await ok(req('POST', '/api/service-calls', WH, { customerId: CUST, issue: 'Loose fitting', priority: 'Low' }))
  const r = await ok(req('POST', `/api/service-calls/${c.id}/resolve`, WH, { resolution: 'Tightened', charge: 0 })); assert.equal(r.invoiceId, null)
})
