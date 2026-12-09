import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// Corporate tax on the server (full test 9 Dec): estimate from the ledger, Finance's adjustments, the provision booked once.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let FIN = '', SAL = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['arjun', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  FIN = c[0]!; SAL = c[1]!
})
after(async () => teardown?.())
const req = (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const t = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

test('the accounts exist; the estimate follows the 9% rule above AED 375,000; Sales cannot see it', async () => {
  const acc = (await owner.query(`SELECT code FROM account WHERE company_id='marwa' AND purpose IN ('ct_expense','ct_payable') ORDER BY code`)).rows.map(r => r.code)
  assert.deepEqual(acc, ['2500', '6900'])
  assert.equal((await req('GET', '/api/corporate-tax', SAL)).statusCode, 403)
  const c = (await req('GET', `/api/corporate-tax?to=${t}`, FIN)).json()
  const taxable = Number(c.taxable)
  assert.equal(Number(c.tax), Math.round(Math.max(0, taxable - 375000) * 9) / 100)
})

test('adjustments are saved and change the estimate; the provision is booked once and then up to date', async () => {
  // a fine of 500,000 pushes taxable income well into the 9% band
  const s = await req('PUT', '/api/corporate-tax/settings', FIN, { year: t.slice(0, 4), entertainment: 0, fines: 500000, exemptIncome: 0, lossBroughtForward: 0, sbr: false }); assert.equal(s.statusCode, 200, s.body)
  const c = s.json(); assert.ok(Number(c.tax) > 0); assert.equal(c.toBook, c.tax)
  assert.equal((await req('PUT', '/api/corporate-tax/settings', FIN, { year: t.slice(0, 4), entertainment: -1, fines: 0, exemptIncome: 0, lossBroughtForward: 0, sbr: false })).statusCode, 400)
  assert.equal((await req('POST', '/api/corporate-tax/book', SAL, { to: t })).statusCode, 403)
  const b = await req('POST', '/api/corporate-tax/book', FIN, { to: t }); assert.equal(b.statusCode, 200, b.body)
  assert.equal(b.json().booked, c.tax); assert.equal(b.json().toBook, '0.00'); assert.equal(b.json().taxBooked, c.tax)
  assert.equal((await req('POST', '/api/corporate-tax/book', FIN, { to: t })).statusCode, 409)
  const bal = (await owner.query(`SELECT sum(credit-debit)::text v FROM journal_line WHERE company_id='marwa' AND account='2500'`)).rows[0].v
  assert.equal(Number(bal), Number(c.tax))
})
