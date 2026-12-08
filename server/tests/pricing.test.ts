import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* Price lists and payment terms on the server (functionality list, item 1). */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const status = async (r: Promise<{ statusCode: number }>) => (await r).statusCode
const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }

test('sample price lists: Wholesale 10% and Contractor 5% under standard, readable by sales and finance, not HR', async () => {
  const lists = await ok(get('/api/price-lists', SAL))
  assert.deepEqual(lists.map((l: { name: string }) => l.name), ['Contractor', 'Wholesale'])
  const item = await ok(get('/api/items/LED-12', OWN))
  const ws = lists.find((l: { name: string }) => l.name === 'Wholesale')
  assert.equal(Number(ws.prices['LED-12']), Math.round(Number(item.salePrice) * 90) / 100)
  assert.equal((await ok(get('/api/price-lists', FIN))).length, 2)
  assert.equal(await status(get('/api/price-lists', HR)), 403)
})

let vip = ''
test('a new list from another list, moved by a percentage; names are unique; single prices never below cost or zero', async () => {
  const r = await ok(send('POST', '/api/price-lists', { name: 'VIP', fromList: 'pl-wholesale', pct: '-5' }, SAL))
  vip = r.id
  assert.ok(r.items > 0)
  const lists = await ok(get('/api/price-lists', SAL))
  const ws = lists.find((l: { id: string }) => l.id === 'pl-wholesale'), v = lists.find((l: { id: string }) => l.id === vip)
  assert.equal(Number(v.prices['LED-12']), Math.round(Number(ws.prices['LED-12']) * 95) / 100)
  assert.equal(await status(send('POST', '/api/price-lists', { name: 'vip' }, SAL)), 409)
  assert.equal(await status(send('POST', '/api/price-lists', { name: '' }, SAL)), 400)
  assert.equal(await status(send('POST', '/api/price-lists', { name: 'Bad base', fromList: 'nope' }, SAL)), 400)
  // the storekeeper and HR cannot change prices
  assert.equal(await status(send('POST', '/api/price-lists', { name: 'Store list' }, WH)), 403)
  assert.equal(await status(send('PUT', `/api/price-lists/${vip}/prices`, { sku: 'LED-12', price: '20' }, HR)), 403)
  const item = await ok(get('/api/items/LED-12', OWN))
  const below = '0.50'
  const r2 = await send('PUT', `/api/price-lists/${vip}/prices`, { sku: 'LED-12', price: below }, SAL)
  assert.equal(r2.statusCode, 400); assert.match(r2.json().message, /below the cost of LED-12/)
  assert.equal(await status(send('PUT', `/api/price-lists/${vip}/prices`, { sku: 'LED-12', price: '0' }, SAL)), 400)
  assert.equal(await status(send('PUT', `/api/price-lists/${vip}/prices`, { sku: 'NOPE', price: '10' }, SAL)), 404)
  const want = (Number(item.salePrice) - 0.25).toFixed(2)
  const set = await ok(send('PUT', `/api/price-lists/${vip}/prices`, { sku: 'LED-12', price: want }, SAL))
  assert.equal(set.price, want)
  assert.equal((await ok(get('/api/price-lists', SAL))).find((l: { id: string }) => l.id === vip).prices['LED-12'], want)
  // every change is in the audit trail
  const log = await ok(get('/api/audit?entity=price_list_price', OWN))
  assert.ok((Array.isArray(log) ? log : log.rows).some((e: { entityId?: string; entity_id?: string }) => (e.entityId ?? e.entity_id) === `${vip}:LED-12`))
})

test('a customer buys on a list; a list in use cannot be switched off; edits carry a version', async () => {
  await ok(send('PUT', '/api/customers/c2/price-list', { priceListId: vip }, SAL))
  const c = await ok(get('/api/customers/c2', SAL))
  assert.equal(c.priceListId, vip)
  assert.equal(await status(send('PUT', '/api/customers/c2/price-list', { priceListId: 'nope' }, SAL)), 400)
  assert.equal(await status(send('PUT', '/api/customers/s1/price-list', { priceListId: vip }, SAL)), 404)
  const cur = (await ok(get('/api/price-lists', SAL))).find((l: { id: string }) => l.id === vip)
  const off = await send('PUT', `/api/price-lists/${vip}`, { name: 'VIP', active: false, version: cur.version }, SAL)
  assert.equal(off.statusCode, 409); assert.match(off.json().message, /still buy on this list/)
  await ok(send('PUT', `/api/price-lists/${vip}`, { name: 'VIP customers', active: true, version: cur.version }, SAL))
  assert.equal(await status(send('PUT', `/api/price-lists/${vip}`, { name: 'VIP again', version: cur.version }, SAL)), 409, 'stale version')
  // back to standard selling
  await ok(send('PUT', '/api/customers/c2/price-list', { priceListId: null }, SAL))
  assert.equal((await ok(get('/api/customers/c2', SAL))).priceListId, null)
})

test('payment terms: finance keeps them; instalments add up to 100% in date order; sales cannot change them', async () => {
  const t = await ok(get('/api/payment-terms', SAL))
  assert.deepEqual(t.map((x: { name: string }) => x.name).sort(), ['Contract 40 / 50 / 10 retention', 'Net 30', 'Supplier 50 / 50'])
  const line = (label: string, pct: string, days: number) => ({ label, pct, days })
  assert.match((await send('POST', '/api/payment-terms', { name: 'Bad', lines: [line('a', '50', 0), line('b', '40', 30)] }, FIN)).json().message, /add up to 90%/)
  assert.match((await send('POST', '/api/payment-terms', { name: 'Bad', lines: [line('a', '50', 30), line('b', '50', 0)] }, FIN)).json().message, /date order/)
  assert.match((await send('POST', '/api/payment-terms', { name: 'Bad', lines: [line('a', '0', 0), line('b', '100', 30)] }, FIN)).json().message, /above zero/)
  assert.match((await send('POST', '/api/payment-terms', { name: 'Bad', lines: [line('a', '100', 1.5)] }, FIN)).json().message, /whole number/)
  assert.equal(await status(send('POST', '/api/payment-terms', { name: 'Net 30', lines: [line('a', '100', 30)] }, FIN)), 409)
  assert.equal(await status(send('POST', '/api/payment-terms', { name: 'Sales terms', lines: [line('a', '100', 30)] }, SAL)), 403)
  const r = await ok(send('POST', '/api/payment-terms', { name: 'Thirds 0/30/60', lines: [line('Deposit', '33.34', 0), line('', '33.33', 30), line('Final', '33.33', 60)] }, FIN))
  assert.equal(r.lines[1].label, 'Instalment 2')
  const cur = (await ok(get('/api/payment-terms', FIN))).find((x: { id: string }) => x.id === r.id)
  await ok(send('PUT', `/api/payment-terms/${r.id}`, { name: 'Thirds 0 / 30 / 90', lines: [line('Deposit', '33.34', 0), line('Second', '33.33', 30), line('Final', '33.33', 90)], version: cur.version }, FIN))
  assert.equal(await status(send('PUT', `/api/payment-terms/${r.id}`, { name: 'x', lines: [line('a', '100', 0)], version: cur.version }, FIN)), 409)
})

test('a customer on terms: a new credit invoice follows them (due on the last instalment); a cash sale does not', async () => {
  await ok(send('PUT', '/api/customers/c4/payment-terms', { termsId: 'pt-contract' }, FIN))
  assert.equal((await ok(get('/api/customers/c4', FIN))).paymentTermsId, 'pt-contract')
  assert.equal(await status(send('PUT', '/api/customers/c4/payment-terms', { termsId: 'pt-contract' }, SAL)), 403)
  const inv = await ok(send('POST', '/api/sales-invoices', { customerId: 'c4', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2 }] }, OWN))
  const full = await ok(get(`/api/sales-invoices/${inv.id}`, OWN))
  assert.equal(full.termsId, 'pt-contract'); assert.equal(String(full.dueDate).slice(0, 10), addDays(String(full.date).slice(0, 10), 180))
  const cash = await ok(send('POST', '/api/sales-invoices', { customerId: 'c4', wh: 'WH-DXB-MAIN', saleType: 'cash', lines: [{ sku: 'LED-12', qty: 1 }] }, OWN))
  const cf = await ok(get(`/api/sales-invoices/${cash.id}`, OWN))
  assert.equal(cf.termsId, null); assert.equal(String(cf.dueDate).slice(0, 10), String(cf.date).slice(0, 10))
  // the report data carries the terms, so the screens can show the instalments
  const rd = await ok(get('/api/report-data/sales', FIN))
  assert.equal(rd.find((x: { id: string }) => x.id === inv.id).termsId, 'pt-contract')
  // terms on an unpaid invoice; not once payment has started
  const other = await ok(send('POST', '/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, OWN))
  const a = await ok(send('POST', `/api/sales-invoices/${other.id}/terms`, { termsId: 'pt-net30' }, FIN))
  assert.equal(a.dueDate, addDays(String((await ok(get(`/api/sales-invoices/${other.id}`, OWN))).date).slice(0, 10), 30))
  assert.equal(await status(send('POST', `/api/sales-invoices/${other.id}/terms`, { termsId: 'pt-net30' }, SAL)), 403)
  await ok(send('POST', '/api/customer-receipts', { customerId: 'c3', bankAccount: '1110', amount: '1.00', allocations: [{ invoiceId: other.id, amount: '1.00' }] }, FIN))
  const late = await send('POST', `/api/sales-invoices/${other.id}/terms`, { termsId: 'pt-contract' }, FIN)
  assert.equal(late.statusCode, 409); assert.match(late.json().message, /already part paid/)
  // back to credit days
  await ok(send('PUT', '/api/customers/c4/payment-terms', { termsId: null }, FIN))
  const after = await ok(send('POST', '/api/sales-invoices', { customerId: 'c4', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, OWN))
  assert.equal((await ok(get(`/api/sales-invoices/${after.id}`, OWN))).termsId, null)
})

test('a supplier on terms: a new bill follows them unless a due date is typed on it', async () => {
  const sup = (await ok(get('/api/suppliers?active=all&limit=200', OWN))).rows.find((s: { vatTreatment: string; currency: string; active: boolean }) => s.vatTreatment === 'standard' && s.currency === 'AED' && s.active).id
  await ok(send('PUT', `/api/suppliers/${sup}/payment-terms`, { termsId: 'pt-supplier5050' }, FIN))
  const body = { supplierId: sup, supplierInvoiceNo: 'PT-1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 4, unitPrice: '7.50' }] }
  const b = await ok(send('POST', '/api/purchase-bills', body, FIN))
  const list = await ok(get('/api/purchase-bills', FIN))
  const row = list.find((x: { id: string }) => x.id === b.id)
  assert.equal(row.termsId, 'pt-supplier5050'); assert.equal(String(row.dueDate).slice(0, 10), addDays(String(row.date).slice(0, 10), 60))
  const typed = await ok(send('POST', '/api/purchase-bills', { ...body, supplierInvoiceNo: 'PT-2', dueDate: addDays(String(row.date).slice(0, 10), 5) }, FIN))
  const row2 = (await ok(get('/api/purchase-bills', FIN))).find((x: { id: string }) => x.id === typed.id)
  assert.equal(row2.termsId, null)
  // terms put on a bill afterwards; a storekeeper cannot
  await ok(send('POST', `/api/purchase-bills/${typed.id}/terms`, { termsId: 'pt-net30' }, FIN))
  assert.equal((await ok(get('/api/purchase-bills', FIN))).find((x: { id: string }) => x.id === typed.id).termsId, 'pt-net30')
  assert.equal(await status(send('POST', `/api/purchase-bills/${typed.id}/terms`, { termsId: 'pt-net30' }, WH)), 403)
})
