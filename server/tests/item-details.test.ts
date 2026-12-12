import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* The item master on the server: part number and description, packs with their own price and the default buying and
   selling units, bin, shelf life and serials; opening stock with batches and their manufacturing and expiry dates,
   also on an item set up earlier and never stocked (posted with the change, or neither). */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', WH = '', SAL = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; WH = c[1]!; SAL = c[2]!
})
after(async () => teardown?.())
const req = (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }

test('part number, description, packs with price, buy and sell units, bin, colour; found by part number; left out = unchanged', async () => {
  const it = await ok(req('POST', '/api/items', OWN, { brand: 'Generic', sku: 'DRV-40', name: 'LED Driver 40W', uom: 'PCS', stdCost: '30', salePrice: '55', partNumber: 'PH-929002', description: 'Constant current LED driver 40W, 220-240V, IP20',
    units: [{ uom: 'BOX', factor: '10', barcode: '500100', price: '520' }], buyUom: 'BOX', sellUom: 'PCS', bin: 'A-02-1', color: 'White' }))
  assert.equal(it.partNumber, 'PH-929002'); assert.equal(it.description, 'Constant current LED driver 40W, 220-240V, IP20')
  assert.equal(it.buyUom, 'BOX'); assert.equal(it.sellUom, null, 'the stock unit is the default'); assert.equal(it.bin, 'A-02-1'); assert.equal(it.color, 'White')
  assert.equal(Number(it.units[0].price), 520)
  const list = await ok(req('GET', '/api/items?q=929002', SAL))
  assert.deepEqual(list.rows.map((r: { sku: string }) => r.sku), ['DRV-40'])
  assert.equal(list.rows[0].units[0].uom, 'BOX')
  assert.equal((await req('POST', '/api/items', OWN, { brand: 'Generic', sku: 'DRV-41', name: 'x', uom: 'PCS', buyUom: 'CTN' })).statusCode, 400, 'buy unit must be one of its packs')
  // a change that leaves the details out keeps them
  const cur = await ok(req('GET', '/api/items/DRV-40', OWN))
  const upd = await ok(req('PUT', '/api/items/DRV-40', OWN, { name: 'LED Driver 40W (new)', uom: 'PCS', stdCost: '30', salePrice: '56', units: cur.units, version: cur.version }))
  assert.equal(upd.partNumber, 'PH-929002'); assert.equal(upd.bin, 'A-02-1')
  // the description goes on the sales lines when none is typed
  const so = await ok(req('POST', '/api/sales-orders', SAL, { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'DRV-40', qty: 1 }] }))
  assert.equal(so.lines[0].description, 'Constant current LED driver 40W, 220-240V, IP20')
})

test('shelf life and serials; a bad serial prefix is refused', async () => {
  const it = await ok(req('POST', '/api/items', OWN, { brand: 'Generic', sku: 'UPS-1K', name: 'UPS 1kVA', uom: 'PCS', serialTracked: true, serialPrefix: 'ups-', shelfLifeDays: 0 }))
  assert.equal(it.serialTracked, true); assert.equal(it.serialPrefix, 'UPS-')
  assert.equal((await req('POST', '/api/items', OWN, { brand: 'Generic', sku: 'UPS-2K', name: 'UPS 2kVA', uom: 'PCS', serialTracked: true, serialPrefix: 'UPS 2' })).statusCode, 400)
})

test('opening stock with batches, manufacturing and expiry dates: on a new item, and later on an item never stocked, posted with the change', async () => {
  await ok(req('PUT', '/api/settings/batches', OWN, { batchTracking: true }))
  const d = (n: number) => { const x = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date()) + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
  const it = await ok(req('POST', '/api/items', OWN, { brand: 'Generic', sku: 'SIL-300', name: 'Silicone sealant 300ml', uom: 'PCS', stdCost: '8', batchTracked: true, hasExpiry: true, shelfLifeDays: 365,
    openingStock: { qty: '30', unitCost: '8', stores: [{ wh: 'WH-DXB-MAIN', qty: '30', batches: [{ batchNo: 'L-2411', qty: '20', mfgDate: d(-60), expiryDate: d(300) }, { batchNo: 'L-2412', qty: '10', mfgDate: d(-30), expiryDate: d(330) }] }] } }))
  assert.equal(it.shelfLifeDays, 365); assert.equal(it.openingStock.length, 1)
  const b = await ok(req('GET', '/api/stock/batches?sku=SIL-300', OWN))
  const rows = Array.isArray(b) ? b : b.rows
  assert.equal(rows.length, 2)
  assert.ok(rows.every((r: { mfgDate?: string; expiryDate?: string }) => r.mfgDate && r.expiryDate), JSON.stringify(rows))
  // set up first, stocked later from the item itself
  const p0 = await ok(req('POST', '/api/items', OWN, { brand: 'Generic', sku: 'GLU-50', name: 'Glue 50ml', uom: 'PCS', stdCost: '3' }))
  const bad = await req('PUT', '/api/items/GLU-50', OWN, { name: 'Glue 50ml', uom: 'PCS', stdCost: '3', version: p0.version, openingStock: { qty: '10', unitCost: '3', stores: [{ wh: 'WH-DXB-MAIN', qty: '9' }] } })
  assert.equal(bad.statusCode, 400, 'stores do not add up')
  assert.equal((await ok(req('GET', '/api/items/GLU-50', OWN))).version, p0.version, 'nothing saved when the opening stock is wrong')
  const up = await ok(req('PUT', '/api/items/GLU-50', OWN, { name: 'Glue 50ml', uom: 'PCS', stdCost: '3', partNumber: 'G-50', version: p0.version, openingStock: { qty: '10', unitCost: '3', stores: [{ wh: 'WH-DXB-MAIN', qty: '6' }, { wh: 'WH-SHJ', qty: '4' }] } }))
  assert.equal(up.openingStock.length, 2); assert.equal(up.partNumber, 'G-50')
  // the warehouse role (Sharjah only) cannot put opening stock into Dubai
  const g = await ok(req('POST', '/api/items', OWN, { brand: 'Generic', sku: 'GLU-60', name: 'Glue 60ml', uom: 'PCS' }))
  assert.equal((await req('PUT', '/api/items/GLU-60', WH, { name: 'Glue 60ml', uom: 'PCS', version: g.version, openingStock: { qty: '5', unitCost: '1', stores: [{ wh: 'WH-DXB-MAIN', qty: '5' }] } })).statusCode, 403)
})

test('customer and supplier: address kept; opening balance posted as an open opening invoice or bill that a receipt settles; finance only; once per party is up to the screen', async () => {
  const FIN = await login(app, 'arjun@marwacoast.example')
  const c = await ok(req('POST', '/api/customers', OWN, { name: 'Gulf Fitout LLC', city: 'Dubai', address: 'Office 1204, Bay Square 3', address2: 'Business Bay', state: 'Dubai', poBox: '123456', country: 'AE', creditDays: 30 }))
  const back = await ok(req('GET', `/api/customers/${c.id}`, SAL))
  assert.equal(back.address, 'Office 1204, Bay Square 3'); assert.equal(back.poBox, '123456'); assert.equal(back.state, 'Dubai')
  assert.equal((await req('POST', `/api/customers/${c.id}/opening-balance`, SAL, { amount: '1000', date: '2026-01-01', branchId: 'BR-DXB' })).statusCode, 403)
  assert.equal((await req('POST', `/api/customers/${c.id}/opening-balance`, FIN, { amount: '0', date: '2026-01-01', branchId: 'BR-DXB' })).statusCode, 400)
  const ob = await ok(req('POST', `/api/customers/${c.id}/opening-balance`, FIN, { amount: '12500', date: '2026-01-01', ref: 'OLD-1042', dueDays: 60, branchId: 'BR-DXB' }))
  assert.match(ob.docNo, /^OB-INV-/)
  const inv = (await ok(req('GET', `/api/sales-invoices?customerId=${c.id}`, FIN)))[0]
  assert.equal(inv.opening, true); assert.equal(Number(inv.outstanding), 12500)
  const s = await ok(req('POST', '/api/suppliers', OWN, { name: 'Shenzhen Lumen Co', city: 'Shenzhen', country: 'CN', creditDays: 45 }))
  const ob2 = await ok(req('POST', `/api/suppliers/${s.id}/opening-balance`, FIN, { amount: '8000', date: '2026-01-01', branchId: 'BR-SHJ' }))
  assert.match(ob2.docNo, /^OB-BILL-/)
  const bill = (await ok(req('GET', `/api/purchase-bills?supplierId=${s.id}`, FIN)))[0]
  assert.equal(bill.opening, true); assert.equal(Number(bill.outstanding), 8000); assert.equal(bill.branchId, 'BR-SHJ')
})

test('opening stock for many items at once: posted together or not at all; batches with dates; rates per line', async () => {
  const st = async (sku: string, wh: string) => { const r = await ok(req('GET', `/api/stock?sku=${sku}&wh=${wh}`, OWN)); return Number(r[0]?.onHand ?? 0) }
  await ok(req('POST', '/api/items', OWN, { brand: 'Generic', sku: 'OS-A', name: 'Opening A', uom: 'PCS', stdCost: '5' }))
  await ok(req('POST', '/api/items', OWN, { brand: 'Generic', sku: 'OS-B', name: 'Opening B', uom: 'PCS', stdCost: '7', batchTracked: true, hasExpiry: true }))
  const bad = await req('POST', '/api/opening-stock', OWN, { lines: [{ sku: 'OS-A', wh: 'WH-DXB-MAIN', qty: '10', cost: '5' }, { sku: 'NOPE', wh: 'WH-DXB-MAIN', qty: '1', cost: '1' }] })
  assert.notEqual(bad.statusCode, 200)
  assert.equal(await st('OS-A', 'WH-DXB-MAIN'), 0, 'nothing posted when one line is wrong')
  const r = await ok(req('POST', '/api/opening-stock', OWN, { lines: [
    { sku: 'OS-A', wh: 'WH-DXB-MAIN', qty: '10', cost: '5' }, { sku: 'OS-A', wh: 'WH-SHJ', qty: '4', cost: '5' },
    { sku: 'OS-B', wh: 'WH-DXB-MAIN', qty: '6', cost: '7', batch: 'b-1', mfgDate: '2026-06-01', expiryDate: '2027-06-01' },
    { sku: 'OS-B', wh: 'WH-DXB-MAIN', qty: '3', cost: '7', batch: 'B-2', mfgDate: '2026-07-01', expiryDate: '2027-07-01' }] }))
  assert.equal(r.docs.length, 3)
  assert.equal(await st('OS-A', 'WH-DXB-MAIN'), 10); assert.equal(await st('OS-A', 'WH-SHJ'), 4); assert.equal(await st('OS-B', 'WH-DXB-MAIN'), 9)
  assert.equal((await req('POST', '/api/opening-stock', SAL, { lines: [{ sku: 'OS-A', wh: 'WH-DXB-MAIN', qty: '1', cost: '5' }] })).statusCode, 403)
})
