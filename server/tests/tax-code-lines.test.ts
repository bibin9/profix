// BRD v1.3, stream E (BR-91, BR-97, BR-99): the tax code chosen on a line carries from the quotation's sales order to its
// invoice, and from the purchase order to its bill, where it can be changed again before posting. A line left alone keeps
// the item's code (an overseas supplier is always reverse charge).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
type Line = { sku: string; taxCode: string; vat: string; net: string }

test('the Tax Codes master is open to the sales role, with each code\'s kind', async () => {
  const r = await get('/api/tax-codes', SAL)
  assert.equal(r.statusCode, 200, r.body)
  const codes = (r.json() as { code: string; kind: string }[]).map(c => `${c.code}:${c.kind}`)
  for (const c of ['SR:standard', 'ZR:zero', 'EX:exempt', 'RC:reverse']) assert.ok(codes.includes(c), c)
})

test('quotation to sales order: a line changed to ZR on accepting stays ZR on the order and is invoiced with no VAT', async () => {
  const q = (await send('POST', '/api/quotations', { customerId: 'c1', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 2 }, { sku: 'MCB-32', qty: 1 }] }, SAL)).json()
  assert.deepEqual(q.lines.map((l: Line) => l.taxCode), ['SR', 'SR'])
  const so = await send('POST', `/api/quotations/${q.id}/convert`, { wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '38', taxCode: 'ZR' }, { sku: 'MCB-32', qty: 1, unitPrice: '31' }] }, SAL)
  assert.equal(so.statusCode, 200, so.body)
  const lines = so.json().lines as Line[]
  assert.equal(lines.find(l => l.sku === 'LED-12')!.taxCode, 'ZR'); assert.equal(lines.find(l => l.sku === 'LED-12')!.vat, '0.00')
  assert.equal(lines.find(l => l.sku === 'MCB-32')!.taxCode, 'SR'); assert.equal(lines.find(l => l.sku === 'MCB-32')!.vat, '1.55')
  assert.equal(so.json().vat, '1.55')
  // reverse charge is refused on a sale
  const rc = await send('POST', '/api/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, taxCode: 'RC' }] }, SAL)
  assert.equal(rc.statusCode, 400)
  const id = so.json().id
  if (so.json().status !== 'confirmed') assert.equal((await send('POST', `/api/sales-orders/${id}/confirm`, {}, OWN)).statusCode, 200)
  // the order is dated in Dubai time (UTC+4): so is its invoice, also just after midnight there
  const inv = await send('POST', `/api/sales-orders/${id}/invoice`, { date: new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10), deliver: true }, OWN)
  assert.equal(inv.statusCode, 200, inv.body)
  const detail = (await get(`/api/sales-invoices/${inv.json().id}`, OWN)).json()
  const il = detail.lines as Line[]
  assert.equal(il.find(l => l.sku === 'LED-12')!.taxCode, 'ZR'); assert.equal(il.find(l => l.sku === 'LED-12')!.vat, '0.00')
  assert.equal(il.find(l => l.sku === 'MCB-32')!.taxCode, 'SR')
})

test('a changed sales order keeps the tax code chosen for each line', async () => {
  const so = (await send('POST', '/api/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, taxCode: 'EX' }] }, SAL)).json()
  assert.equal(so.lines[0].taxCode, 'EX'); assert.equal(so.vat, '0.00')
  const cur = (await get(`/api/sales-orders/${so.id}`, SAL)).json()
  const r = await send('PUT', `/api/sales-orders/${so.id}`, { customerId: 'c1', wh: 'WH-DXB-MAIN', date: String(cur.date).slice(0, 10), version: cur.version, lines: [{ sku: 'LED-12', qty: 3, taxCode: 'EX' }] }, SAL)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().lines[0].taxCode, 'EX'); assert.equal(r.json().vat, '0.00')
})

test('purchase order to bill: the order line\'s code comes to the bill and can be changed there before posting', async () => {
  const po = await send('POST', '/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 10, unitPrice: '20', taxCode: 'EX' }, { sku: 'SWT-1G', qty: 10, unitPrice: '5' }] }, FIN)
  assert.equal(po.statusCode, 200, po.body)
  assert.deepEqual(po.json().lines.map((l: Line) => l.taxCode), ['EX', 'SR'])
  assert.equal(po.json().vat, '2.50') // only the SR line: 50 × 5%
  const id = po.json().id
  assert.equal((await send('POST', `/api/purchase-orders/${id}/confirm`, {}, FIN)).statusCode, 200)
  assert.equal((await send('POST', `/api/purchase-orders/${id}/receive`, {}, OWN)).statusCode, 200)
  // line 1 as ordered (EX), line 2 changed on the bill from SR to ZR
  const bill = await send('POST', '/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'TAX-E-1', poId: id, lines: [{ poLineNo: 1, qty: 10 }, { poLineNo: 2, qty: 10, taxCode: 'ZR' }] }, FIN)
  assert.equal(bill.statusCode, 200, bill.body)
  assert.equal(bill.json().vat, '0.00'); assert.equal(bill.json().total, '250.00')
  const bl = (await get(`/api/purchase-bills/${bill.json().id}/lines`, FIN)).json() as Line[]
  assert.deepEqual(bl.map(l => l.taxCode).sort(), ['EX', 'ZR'])
})

// client answer 15 Dec (4.8, 16 Dec 3.3): an import is reverse charge unless VAT 0% or UNREG is chosen; never VAT 5%
test('an overseas supplier is reverse charge by default, may be VAT 0% or UNREG, never the UAE standard rate', async () => {
  const po = await send('POST', '/api/purchase-orders', { supplierId: 's1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 5, unitPrice: '20' }] }, OWN)
  assert.equal(po.statusCode, 200, po.body)
  assert.equal(po.json().lines[0].taxCode, 'RC'); assert.equal(po.json().total, '100.00')
  const sr = await send('POST', '/api/purchase-orders', { supplierId: 's1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 5, unitPrice: '20', taxCode: 'SR' }] }, OWN)
  assert.equal(sr.statusCode, 400, sr.body); assert.match(sr.json().message, /VAT-RCM IMPORT, VAT 0% or UNREG/)
  const zr = await send('POST', '/api/purchase-orders', { supplierId: 's1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 5, unitPrice: '20', taxCode: 'ZR' }, { sku: 'LED-06', qty: 5, unitPrice: '10', taxCode: 'UNREG' }] }, OWN)
  assert.equal(zr.statusCode, 200, zr.body)
  assert.deepEqual(zr.json().lines.map((l: Line) => l.taxCode), ['ZR', 'UNREG']); assert.equal(zr.json().vat, '0.00')
})
