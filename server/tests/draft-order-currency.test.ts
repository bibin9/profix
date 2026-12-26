/* 25 Dec: a draft order in a foreign currency keeps it when it is changed. Sent without a currency it used to become AED,
 * with its rate and its own-currency total gone. A currency that is sent is still the one saved.
 * Aisha (Sales), Layla (Owner), Yousuf (Warehouse, Sharjah), Omar (Branch Manager, Dubai), Arjun (Finance). */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { today } from '../src/stock.js'
import { allowCurrencies, setup, login, PW } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
type R = Record<string, any>
const C: Record<string, string> = {}
const req = (method: 'GET' | 'POST' | 'PUT', url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const no = async (r: ReturnType<typeof req>, status: number, re?: RegExp) => { const x = await r; assert.equal(x.statusCode, status, x.body); if (re) assert.match(x.body, re) }
const line = { sku: 'LED-12', qty: '2', unitPrice: '100' }
let eur = '', aed = '', svc = '', non = ''
const doc = (more: object = {}) => ({ customerId: eur, wh: 'WH-DXB-MAIN', date: today(), lines: [line], ...more })
const draft = (more: object = {}, who = 'aisha') => ok(req('POST', '/sales-orders', who, doc({ draft: true, ...more })))
const put = (so: R, more: object = {}, who = 'aisha') => req('PUT', `/sales-orders/${so.id}`, who, { ...doc(), version: so.version, ...more })
const money = (o: R) => [o.currency ?? null, o.fxRate == null ? null : Number(o.fxRate), o.fxTotal == null ? null : Number(o.fxTotal), Number(o.total)]

before(async () => {
  ({ app, owner, teardown } = await setup()); await allowCurrencies(owner)
  for (const u of ['layla', 'arjun', 'aisha', 'yousuf']) C[u] = await login(app, `${u}@marwacoast.example`)
  const r = await ok(req('POST', '/users', 'layla', { email: 'omar@marwacoast.example', name: 'Omar Farouk', roleId: 'branch_manager', branches: ['BR-DXB'], password: PW }))
  await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [r.id]); C.omar = await login(app, 'omar@marwacoast.example')
  for (const [currency, rate] of [['EUR', '4'], ['USD', '3.6725']]) await ok(req('PUT', '/fx-rates', 'arjun', { currency, date: today(), rate }))
  eur = (await ok(req('POST', '/customers', 'aisha', { name: 'Draft Currency Customer', currency: 'EUR', vatTreatment: 'zero', country: 'DE', creditDays: 30 }))).id
  aed = (await ok(req('POST', '/customers', 'aisha', { name: 'Draft Dirham Customer', currency: 'AED', creditDays: 30 }))).id
  svc = (await ok(req('POST', '/items', 'layla', { name: 'Site survey', uom: 'PCS', kind: 'service', salePrice: '250' }))).sku
  non = (await ok(req('POST', '/items', 'layla', { name: 'Cable ties', uom: 'PCS', kind: 'nonstock', salePrice: '5' }))).sku
})
after(async () => teardown?.())

test('changed without a currency, a draft keeps its own currency and rate and its total follows the lines', async () => {
  // its own rate (4.05), not today's (4), and not the billing currency either (USD)
  const a = await draft({ fx: { currency: 'EUR', rate: '4.05' } }); assert.deepEqual(money(a), ['EUR', 4.05, 49.38, 200])
  const b = await ok(put(a, { lines: [{ ...line, qty: '4', unitPrice: '112.5' }] })); assert.deepEqual(money(b), ['EUR', 4.05, 111.11, 450]); assert.equal(b.status, 'draft')
  const u = await draft({ fx: { currency: 'USD', rate: '3.6725' } }); assert.deepEqual(money(await ok(put(u, { customerRef: 'LPO-7' }))), ['USD', 3.6725, 54.46, 200])
  assert.deepEqual(money(await ok(req('GET', `/sales-orders/${a.id}`, 'aisha'))), ['EUR', 4.05, 111.11, 450], 'read again')
})

test('an order in AED stays in AED, also for a customer billed in EUR', async () => {
  const a = await draft({ fx: { currency: 'AED', rate: '1' } }); assert.deepEqual(money(await ok(put(a, { lines: [{ ...line, qty: '3' }] }))), [null, null, null, 300])
  const b = await draft({ customerId: aed }); assert.deepEqual(money(await ok(put(b, { customerId: aed }))), [null, null, null, 210])
})

test('a currency that is sent is the one saved: another one, another rate, AED; without a rate it is refused', async () => {
  let so = await draft({ fx: { currency: 'EUR', rate: '4' } })
  so = await ok(put(so, { fx: { currency: 'EUR', rate: '4.2' } })); assert.deepEqual(money(so), ['EUR', 4.2, 47.62, 200])
  so = await ok(put(so, { fx: { currency: 'USD', rate: '3.6725' } })); assert.deepEqual(money(so), ['USD', 3.6725, 54.46, 200])
  await no(put(so, { fx: { currency: 'EUR', rate: '0' } }), 400, /Exchange rate/)
  assert.deepEqual(money(await ok(req('GET', `/sales-orders/${so.id}`, 'aisha'))), ['USD', 3.6725, 54.46, 200], 'nothing changed by the refusal')
  so = await ok(put(so, { fx: { currency: 'AED', rate: '1' } })); assert.deepEqual(money(so), [null, null, null, 200])
})

test('moved to another customer without a currency, the old customer\'s currency does not go along', async () => {
  assert.deepEqual(money(await ok(put(await draft({ fx: { currency: 'EUR', rate: '4' } }), { customerId: aed }))), [null, null, null, 210])
})

test('service and non-stock lines, another branch, and every role that may change the order', async () => {
  const lines = [{ sku: svc, qty: '1', unitPrice: '250' }, { sku: non, qty: '3', unitPrice: '5' }]
  const a = await draft({ wh: 'WH-AUH-MUS', lines, fx: { currency: 'EUR', rate: '4.05' } })
  assert.deepEqual(money(await ok(put(a, { wh: 'WH-AUH-MUS', lines: [...lines, line] }))), ['EUR', 4.05, 114.81, 465])
  let so = await draft({ fx: { currency: 'EUR', rate: '4.05' } })
  for (const who of ['aisha', 'omar', 'layla']) { so = await ok(put(so, {}, who)); assert.equal(so.currency, 'EUR', who) }
  const x = await req('PUT', `/sales-orders/${so.id}`, 'yousuf', { ...doc(), version: so.version }); assert.ok([403, 404].includes(x.statusCode), x.body)
})

test('from the changed draft to the money: confirmed, changed again, part delivered, part invoiced, all in EUR at its own rate', async () => {
  let so = await ok(put(await draft({ fx: { currency: 'EUR', rate: '4.05' } }), { lines: [{ ...line, qty: '4' }] }))
  so = await ok(req('POST', `/sales-orders/${so.id}/confirm`, 'aisha', {}))
  const cur = await ok(req('GET', `/sales-orders/${so.id}`, 'aisha')); assert.equal(cur.status, 'confirmed')
  await ok(req('POST', `/sales-orders/${so.id}/amend`, 'aisha', { lines: [{ ...line, qty: '5' }], version: cur.version }))
  assert.deepEqual(money(await ok(req('GET', `/sales-orders/${so.id}`, 'aisha'))), ['EUR', 4.05, 123.46, 500])
  await ok(req('POST', `/sales-orders/${so.id}/deliver`, 'layla', { lines: [{ lineNo: 1, qty: '2' }] }))
  const inv = await ok(req('POST', `/sales-orders/${so.id}/invoice`, 'layla', { lines: [{ lineNo: 1, qty: '2' }] }))
  assert.deepEqual(money(await ok(req('GET', `/sales-invoices/${inv.id}`, 'arjun'))), ['EUR', 4.05, 49.38, 200])
  await no(put(cur), 409, /Only a draft order/)
})
