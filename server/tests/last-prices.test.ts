import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* 27 Dec (client): a purchase line starts at the price last paid to the supplier chosen. The server names one last price for
   each item and unit: the bill over its order, no drafts, only the user's branches, and not for a role that cannot see them. */
let app: FastifyInstance, teardown: () => Promise<void>
let FIN = '', WH = '', SAL = '', OWN = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['arjun', 'yousuf', 'aisha', 'layla', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  FIN = c[0]!; WH = c[1]!; SAL = c[2]!; OWN = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const post = async (url: string, payload: object, cookie: string) => { const r = await app.inject({ method: 'POST', url, payload, headers: { cookie } }); assert.equal(r.statusCode, 200, r.body); return r.json() as R }
const rowsOf = async (supplierId: string, cookie: string) => { const r = await get(`/api/last-prices/purchase?supplierId=${supplierId}`, cookie); assert.equal(r.statusCode, 200, r.body); return r.json().rows as R[] }
const priceOf = async (supplierId: string, sku: string, cookie = OWN) => (await rowsOf(supplierId, cookie)).filter(r => r.sku === sku)
const order = async (supplierId: string, wh: string, line: object, confirm = true) => {
  const po = await post('/api/purchase-orders', { supplierId, wh, lines: [line] }, FIN)
  if (confirm) await post(`/api/purchase-orders/${po.id}/confirm`, {}, FIN)
  return po
}

test('the last price paid to that supplier: a draft or cancelled order does not count, an issued one does, and its bill wins', async () => {
  const sku = 'LP-ONE'
  await post('/api/items', { sku, name: 'Last price item', uom: 'PCS', salePrice: '20', stdCost: '9', units: [{ uom: 'BOX', factor: '10' }] }, OWN)
  assert.deepEqual(await priceOf('s3', sku), [], 'never bought')
  await order('s3', 'WH-SHJ', { sku, qty: 10, unitPrice: '7.77' }, false)
  assert.deepEqual(await priceOf('s3', sku), [], 'a draft is not a purchase')
  const po = await order('s3', 'WH-SHJ', { sku, qty: 10, unitPrice: '6.10' })
  let r = await priceOf('s3', sku)
  assert.equal(r.length, 1); assert.equal(Number(r[0]!.price), 6.1); assert.equal(r[0]!.docNo, po.docNo); assert.equal(r[0]!.uom, 'PCS')
  await post(`/api/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 10 }] }, WH)
  const bill = await post('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: `LP-${Date.now()}`, poId: po.id, lines: [{ poLineNo: 1, qty: 10, unitPrice: '6.20' }] }, FIN)
  r = await priceOf('s3', sku)
  assert.equal(r.length, 1); assert.equal(Number(r[0]!.price), 6.2); assert.equal(r[0]!.docNo, bill.docNo)
  const off = await order('s3', 'WH-SHJ', { sku, qty: 1, unitPrice: '5.00' })
  assert.equal(Number((await priceOf('s3', sku))[0]!.price), 5)
  await post(`/api/purchase-orders/${off.id}/cancel`, { reason: 'Not needed' }, FIN)
  assert.equal(Number((await priceOf('s3', sku))[0]!.price), 6.2, 'a cancelled order does not count')
  assert.deepEqual(await priceOf('s1', sku), [], 'another supplier has none')
})

test('a line discount is in the price but not the discount on the whole order, and a unit bought in keeps its own last price', async () => {
  const sku = 'LP-ONE'
  await order('s2', 'WH-SHJ', { sku, qty: 10, unitPrice: '8.00', discountPct: '10' })
  const whole = await post('/api/purchase-orders', { supplierId: 's4', wh: 'WH-SHJ', docDiscount: '15', lines: [{ sku, qty: 3, unitPrice: '10.00' }] }, FIN)
  await post(`/api/purchase-orders/${whole.id}/confirm`, {}, FIN)
  assert.equal(Number((await priceOf('s4', sku))[0]!.price), 10)
  await order('s2', 'WH-SHJ', { sku, qty: 20, unitPrice: '5.00', uom: 'BOX' })
  const r = await priceOf('s2', sku)
  assert.deepEqual(r.map(x => [x.uom, Number(x.price)]).sort(), [['BOX', 5], ['PCS', 7.2]])
})

test('a foreign currency purchase says its currency and rate', async () => {
  const sup = await post('/api/suppliers', { name: 'Osaka Tools', currency: 'USD', vatTreatment: 'overseas', country: 'JP' }, OWN)
  const po = await post('/api/purchase-orders', { supplierId: sup.id, wh: 'WH-SHJ', fx: { currency: 'USD', rate: '3.6725', pricesIn: 'currency' }, lines: [{ sku: 'LP-ONE', qty: 5, unitPrice: '2.00' }] }, FIN)
  await post(`/api/purchase-orders/${po.id}/confirm`, {}, FIN)
  const [r] = await priceOf(sup.id, 'LP-ONE')
  assert.equal(r!.currency, 'USD'); assert.equal(Number(r!.fxRate), 3.6725); assert.equal(Number(r!.price), 7.345)
})

test('who sees it: the Sharjah storekeeper only Sharjah purchases; sales staff and HR none', async () => {
  await order('s1', 'WH-DXB-MAIN', { sku: 'LP-ONE', qty: 5, unitPrice: '4.40' })
  assert.equal(Number((await priceOf('s1', 'LP-ONE'))[0]!.price), 4.4)
  assert.deepEqual(await priceOf('s1', 'LP-ONE', WH), [])
  assert.equal(Number((await priceOf('s3', 'LP-ONE', WH))[0]!.price), 6.2)
  for (const c of [SAL, HR]) assert.equal((await get('/api/last-prices/purchase?supplierId=s1', c)).statusCode, 403)
  assert.equal((await get('/api/last-prices/purchase', OWN)).statusCode, 400)
})
