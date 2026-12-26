/* 26 Dec: a customer or supplier has at most three allowed currencies, the billing currency among them; purchase orders,
 * supplier bills and letters of credit follow the supplier's list as sales documents follow the customer's; a customer's own
 * price is in one of their currencies. What exists already goes on in the currency it has, also when it is amended.
 * Layla (Owner), Arjun (Finance), Aisha (Sales), Yousuf (Warehouse, Sharjah). */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { today } from '../src/stock.js'
import { setup, login } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
type R = Record<string, any>
const C: Record<string, string> = {}
const req = (method: 'GET' | 'POST' | 'PUT', url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const no = async (r: ReturnType<typeof req>, status: number, re: RegExp) => { const x = await r; assert.equal(x.statusCode, status, x.body); assert.match(x.body, re) }
const fx = (currency: string, rate = currency === 'AED' ? '1' : '4') => ({ fx: { currency, rate } })
let n = 0
const party = (kind: 'customers' | 'suppliers', extra: object = {}) => ok(req('POST', `/${kind}`, 'layla', { name: `Limit Party ${++n}`, currency: 'EUR', creditDays: 30, ...extra }))
const change = async (kind: 'customers' | 'suppliers', id: string, extra: object) => req('PUT', `/${kind}/${id}`, 'layla', { ...await ok(req('GET', `/${kind}/${id}`, 'layla')), ...extra })
const po = (supplierId: string, more: object = {}) => ({ supplierId, wh: 'WH-DXB-MAIN', date: today(), lines: [{ sku: 'LED-12', qty: '10', unitPrice: '8' }], ...more })
const bill = (supplierId: string, more: object = {}) => ({ supplierId, supplierInvoiceNo: `CL-${++n}`, date: today(), branchId: 'BR-DXB', lines: [{ account: '6000', description: 'Rent', qty: '1', unitPrice: '500' }], ...more })
const REFUSED = /not bought from in GBP\. Allowed currencies: EUR, USD\. .*on the supplier/

before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const u of ['layla', 'arjun', 'aisha', 'yousuf']) C[u] = await login(app, `${u}@marwacoast.example`)
  for (const [currency, rate] of [['EUR', '4'], ['USD', '3.6725'], ['GBP', '4.7'], ['SAR', '0.98']]) await ok(req('PUT', '/fx-rates', 'arjun', { currency, date: today(), rate }))
  const acc = (await owner.query(`SELECT code FROM account WHERE company_id='marwa' AND type='Expense' AND purpose IS NULL AND active ORDER BY code LIMIT 1`)).rows[0].code
  EXPENSE = acc
})
const billCur = async (id: string) => (await owner.query('SELECT currency FROM purchase_bill WHERE id=$1', [id])).rows[0].currency
let EXPENSE = '6000'
after(async () => teardown?.())

for (const kind of ['customers', 'suppliers'] as const) test(`${kind}: three currencies at most, the billing one counted; a longer list from before may stay or shrink`, async () => {
  const p = await party(kind, { allowedCurrencies: ['USD', 'GBP'] })
  assert.deepEqual(p.allowedCurrencies, ['EUR', 'USD', 'GBP'])
  await no(change(kind, p.id, { allowedCurrencies: ['EUR', 'USD', 'GBP', 'SAR'] }), 400, /at most 3 allowed currencies, the billing currency included/)
  await no(req('POST', `/${kind}`, 'layla', { name: 'Four at once', currency: 'EUR', allowedCurrencies: ['USD', 'GBP', 'SAR'] }), 400, /at most 3/)
  await no(change(kind, p.id, { currency: 'SAR' }), 400, /at most 3/)
  assert.deepEqual((await ok(change(kind, p.id, { currency: 'SAR', allowedCurrencies: ['USD', 'GBP'] }))).allowedCurrencies, ['SAR', 'USD', 'GBP'])
  await owner.query(`UPDATE party SET allowed_currencies='{SAR,USD,GBP,EUR,INR}' WHERE id=$1`, [p.id])
  assert.equal((await ok(change(kind, p.id, { contact: 'Lena' }))).allowedCurrencies.length, 5, 'unchanged')
  assert.equal((await ok(change(kind, p.id, { allowedCurrencies: ['SAR', 'USD', 'GBP', 'EUR'] }))).allowedCurrencies.length, 4, 'shorter')
  await no(change(kind, p.id, { allowedCurrencies: ['SAR', 'USD', 'GBP', 'OMR'] }), 400, /at most 3/)
})

test('purchase orders: only the supplier\'s currencies, in every branch; the billing one when none is given; AED only when listed', async () => {
  const s = await party('suppliers', { allowedCurrencies: ['USD'] })
  for (const wh of ['WH-DXB-MAIN', 'WH-AUH-MUS']) {
    await no(req('POST', '/purchase-orders', 'layla', po(s.id, { ...fx('GBP'), wh })), 409, REFUSED)
    await no(req('POST', '/purchase-orders', 'layla', po(s.id, { ...fx('AED'), wh })), 409, /not bought from in AED/)
    assert.equal((await ok(req('POST', '/purchase-orders', 'layla', po(s.id, { ...fx('USD'), wh })))).currency, 'USD')
  }
  const o = await ok(req('POST', '/purchase-orders', 'layla', po(s.id))); assert.equal(o.currency, 'EUR')
  const { version } = await ok(req('GET', `/purchase-orders/${o.id}`, 'layla'))
  await no(req('PUT', `/purchase-orders/${o.id}`, 'layla', { ...po(s.id, fx('GBP')), version }), 409, REFUSED)
  const free = await party('suppliers')
  for (const c of ['AED', 'GBP', 'SAR']) await no(req('POST', '/purchase-orders', 'layla', po(free.id, fx(c))), 409, new RegExp(`not bought from in ${c}\\. Allowed currencies: EUR\\.`))
  assert.equal((await ok(req('POST', '/purchase-orders', 'layla', po(free.id)))).currency, 'EUR', 'no list: the billing currency')
})

test('an order from before the list goes on in its currency: edited, issued, amended, received in part, billed', async () => {
  const s = await party('suppliers', { allowedCurrencies: ['GBP'] }), a = await ok(req('POST', '/purchase-orders', 'layla', po(s.id, fx('GBP', '4.7'))))
  await ok(change('suppliers', s.id, { allowedCurrencies: ['USD'] }))
  const v = async () => (await ok(req('GET', `/purchase-orders/${a.id}`, 'layla'))).version
  assert.equal((await ok(req('PUT', `/purchase-orders/${a.id}`, 'layla', { ...po(s.id, fx('GBP', '4.7')), version: await v() }))).currency, 'GBP')
  await ok(req('POST', `/purchase-orders/${a.id}/confirm`, 'layla', {}))
  await no(req('POST', `/purchase-orders/${a.id}/amend`, 'layla', { ...po(s.id, fx('SAR', '0.98')), version: await v() }), 409, /not bought from in SAR/)
  assert.equal((await ok(req('POST', `/purchase-orders/${a.id}/amend`, 'layla', { ...po(s.id, fx('GBP', '4.7')), version: await v() }))).currency, 'GBP')
  const other = await party('suppliers', { allowedCurrencies: ['USD'] }), d = await ok(req('POST', '/purchase-orders', 'layla', po((await party('suppliers', { allowedCurrencies: ['GBP'] })).id, fx('GBP'))))
  await no(req('PUT', `/purchase-orders/${d.id}`, 'layla', { ...po(other.id, fx('GBP')), version: d.version }), 409, REFUSED)
  await ok(req('POST', `/purchase-orders/${a.id}/receive`, 'layla', { date: today(), lines: [{ lineNo: 1, qty: '4' }] }))
  const b = await ok(req('POST', '/purchase-bills', 'layla', { supplierId: s.id, supplierInvoiceNo: 'OLD-1', date: today(), poId: a.id, lines: [{ poLineNo: 1, qty: '4' }] }))
  assert.equal(await billCur(b.id), 'GBP')
})

test('bills without an order: expense, service and stock items', async () => {
  const s = await party('suppliers', { allowedCurrencies: ['USD'] }), svc = await ok(req('POST', '/items', 'layla', { name: 'Crane hire', uom: 'PCS', kind: 'service', salePrice: '250' }))
  const kinds = [{ lines: [{ account: EXPENSE, description: 'Rent', qty: '1', unitPrice: '500' }] }, { lines: [{ sku: svc.sku, qty: '1', unitPrice: '90' }], wh: 'WH-DXB-MAIN' }, { lines: [{ sku: 'LED-12', qty: '2.0', unitPrice: '8' }], wh: 'WH-DXB-MAIN' }]
  for (const k of kinds) {
    await no(req('POST', '/purchase-bills', 'arjun', bill(s.id, { ...k, ...fx('GBP') })), 409, REFUSED)
    const b = await ok(req('POST', '/purchase-bills', 'arjun', bill(s.id, { ...k, ...fx('USD') }))); assert.equal(await billCur(b.id), 'USD')
    const e = await ok(req('POST', '/purchase-bills', 'arjun', bill(s.id, k))); assert.equal(await billCur(e.id), 'EUR')
  }
})

test('letters of credit follow the supplier\'s list, or the currency of their order', async () => {
  const s = await party('suppliers', { vatTreatment: 'overseas', country: 'DE', allowedCurrencies: ['GBP'] }), old = await ok(req('POST', '/purchase-orders', 'layla', po(s.id, fx('GBP', '4.7'))))
  await ok(change('suppliers', s.id, { allowedCurrencies: ['USD'] }))
  const day = (k: number) => new Date(Date.parse(today()) + k * 864e5).toISOString().slice(0, 10)
  const lc = (currency: string, more: object = {}) => ({ supplierId: s.id, bankAccount: '1110', bankRef: `LC-${++n}`, currency, amountFx: '1000', rate: currency === 'AED' ? '1' : '4', marginPct: '10', terms: 'sight', lastShipment: day(20), expiry: day(40), ...more })
  await no(req('POST', '/lcs', 'arjun', lc('GBP')), 409, REFUSED); await no(req('POST', '/lcs', 'arjun', lc('AED')), 409, /not bought from in AED/)
  await ok(req('POST', '/lcs', 'arjun', lc('EUR'))); await ok(req('POST', '/lcs', 'arjun', lc('GBP', { poId: old.id })))
})

test('a customer\'s price is in one of their currencies; a price from before may still be changed; a group\'s price may be in any', async () => {
  const c = await party('customers', { allowedCurrencies: ['USD'] }), price = (sku: string, more: object = {}) => ({ customerId: c.id, sku, price: '40', validFrom: today(), ...more })
  await no(req('POST', '/customer-prices', 'layla', price('LED-12', { currency: 'AED' })), 409, /not sold to in AED\. Allowed currencies: EUR, USD/)
  await no(req('POST', '/customer-prices', 'layla', price('LED-12', { currency: 'GBP' })), 409, /not sold to in GBP/)
  const e = await ok(req('POST', '/customer-prices', 'layla', price('LED-12'))); assert.equal(e.currency, 'EUR', 'left out: the billing currency, as AED is not on the list')
  await ok(change('customers', c.id, { currency: 'USD', allowedCurrencies: ['USD'] }))
  const p2 = await ok(req('PUT', `/customer-prices/${e.id}`, 'layla', { price: '42', version: e.version })); assert.deepEqual([p2.currency, Number(p2.price)], ['EUR', 42])
  const any = await party('customers'); assert.equal((await ok(req('POST', '/customer-prices', 'layla', { ...price('LED-12'), customerId: any.id }))).currency, 'EUR', 'no list: the billing currency')
})

test('a posted bill or invoice from before the list is amended in its own currency, and not into another one', async () => {
  const s = await party('suppliers', { allowedCurrencies: ['GBP'] }), c = await party('customers', { allowedCurrencies: ['GBP'] })
  const cases = [
    { type: 'bill', t: 'purchase_bill', path: '/purchase-bills', body: bill(s.id, { ...fx('GBP', '4.7'), lines: [{ account: EXPENSE, description: 'Rent', qty: '1', unitPrice: '500' }] }), kind: 'suppliers' as const, id: s.id },
    { type: 'invoice', t: 'sales_invoice', path: '/sales-invoices', body: { customerId: c.id, wh: 'WH-DXB-MAIN', date: today(), lines: [{ sku: 'LED-12', qty: '1', unitPrice: '40' }], ...fx('GBP', '4.7') }, kind: 'customers' as const, id: c.id },
  ]
  for (const x of cases) {
    const summary = { party: 'P', amount: 500, date: today(), text: 'x' }
    const d = await ok(req('POST', '/posting-drafts', 'layla', { docType: x.type, path: x.path, payload: x.body, form: {}, summary })).then(r => r.draft)
    const done = await ok(req('POST', `/posting-drafts/${d.id}/submit`, 'layla', {})); const docId = done.docId ?? done.result?.id
    await ok(change(x.kind, x.id, { allowedCurrencies: ['USD'] }))
    const amend = (payload: object) => req('POST', `/posted-amend/${x.t}/${docId}`, 'layla', { docType: x.type, reason: 'Wrong text', path: x.path, payload, form: {}, summary })
    await no(amend({ ...x.body, ...fx('SAR', '0.98') }), 409, /in SAR\. Allowed currencies: EUR, USD/)
    assert.equal((await ok(amend(x.body))).amended, true)
  }
})

test('every role that may save a supplier may set the list', async () => {
  const s = await party('suppliers')
  for (const who of ['arjun', 'layla']) {
    const cur = await ok(req('GET', `/suppliers/${s.id}`, who))
    assert.deepEqual((await ok(req('PUT', `/suppliers/${s.id}`, who, { ...cur, allowedCurrencies: who === 'arjun' ? ['USD'] : ['GBP'] }))).allowedCurrencies, who === 'arjun' ? ['EUR', 'USD'] : ['EUR', 'GBP'], who)
  }
})
