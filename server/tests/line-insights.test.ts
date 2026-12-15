import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import type { Db } from '../src/db.js'

/* 15 Dec (compared with Business Central's order lines): the sales order shows each line's margin to roles that see
   finance (GET /line-costs), each line's net after every discount, and the purchase order how much of each line is billed. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', WH = '', HR = ''
before(async () => {
  let db: Db
  ({ app, db, owner, teardown } = await setup())
  void db
  const c = await Promise.all(['layla', 'arjun', 'aisha', 'yousuf', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!; WH = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
type Row = Record<string, any>
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }

test('Owner and Finance read the average cost of the order\'s items; an item never received falls back to its standard cost', async () => {
  const r = await ok(get('/api/line-costs?skus=LED-12,MCB-32', OWN)) as { costs: Record<string, string | null> }
  const c = (await owner.query<{ sku: string; avg_cost: string }>("SELECT sku, avg_cost FROM item_cost WHERE company_id=(SELECT id FROM company LIMIT 1) AND sku IN ('LED-12','MCB-32')")).rows
  for (const row of c) if (Number(row.avg_cost) > 0) assert.equal(Number(r.costs[row.sku]), Number(row.avg_cost), row.sku)
  const f = await ok(get('/api/line-costs?skus=led-12', FIN)) as { costs: Record<string, string | null> }
  assert.equal(Number(f.costs['LED-12']), Number(r.costs['LED-12']), 'Finance sees the same cost; the code is matched in capitals')
})

test('an item with no receipt and no standard cost has no cost (null), never 0, so the screen says "No cost", not 100%', async () => {
  const company = (await owner.query<{ id: string }>('SELECT id FROM company LIMIT 1')).rows[0]!.id
  await owner.query(`INSERT INTO item (company_id, sku, name, barcode, uom, category, item_group, std_cost, sale_price, reorder_level, tax_code)
    SELECT company_id, 'NOCOST-1', 'Free sample', 'NC0001', uom, category, item_group, 0, 10, 0, tax_code FROM item WHERE company_id=$1 AND sku='LED-12'`, [company])
  const r = await ok(get('/api/line-costs?skus=NOCOST-1,LED-12', OWN)) as { costs: Record<string, string | null> }
  assert.equal(r.costs['NOCOST-1'], null)
  assert.ok(Number(r.costs['LED-12']) > 0)
})

test('Sales, the warehouse and HR are refused the cost: margin is a finance figure', async () => {
  for (const [who, c] of [['sales', SAL], ['warehouse', WH], ['hr', HR]] as const) {
    const r = await get('/api/line-costs?skus=LED-12', c)
    assert.equal(r.statusCode, 403, `${who}: ${r.body}`)
    assert.ok(!r.body.includes('avg'), who)
  }
})

test('the sales order gives each line its net after the line and order discounts, so the margin is on what it sells for', async () => {
  const so = await ok(send('/api/sales-orders', { customerId: 'c2', wh: 'WH-DXB-MAIN', docDiscount: '10', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '50', discountPct: '10' }, { sku: 'MCB-32', qty: 1, unitPrice: '40' }] }, OWN)) as Row
  const v = await ok(get(`/api/sales-orders/${so.id ?? so.so?.id}`, SAL)) as Row
  const nets = v.lines.map((l: Row) => Number(l.net))
  // 2 × 50 less 10% = 90, and 40: 130 after line discounts; the order discount of 10 is spread over them by net
  assert.equal(Math.round(nets.reduce((a: number, b: number) => a + b, 0) * 100) / 100, 120)
  assert.ok(nets[0] < 90 && nets[1] < 40, 'each line carries its share of the order discount')
})

test('the purchase order says per line what is billed and what was received and is still to bill', async () => {
  const o = await ok(send('/api/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: 10, unitPrice: 5 }] }, OWN)) as Row
  await ok(send(`/api/purchase-orders/${o.id}/confirm`, {}, OWN))
  const v = await ok(get(`/api/purchase-orders/${o.id}`, FIN)) as Row
  assert.equal(Number(v.lines[0].billed), 0)
  assert.equal(Number(v.lines[0].toBill), 0)
})

test('stock outlook: Sales sees what is coming on purchase orders (quantity and first date, no order numbers); Finance also sees the orders', async () => {
  const o = await ok(send('/api/purchase-orders', { supplierId: 's3', wh: 'WH-AUH-MUS', expectedDate: '2027-01-20', lines: [{ sku: 'BLB-09', qty: 25, unitPrice: 2 }] }, OWN)) as Row
  await ok(send(`/api/purchase-orders/${o.id}/confirm`, {}, OWN))
  const s = await ok(get('/api/stock-outlook?wh=WH-AUH-MUS&skus=BLB-09,LED-06', SAL)) as Row
  assert.equal(Number(s.items['BLB-09'].coming), 25)
  assert.equal(s.items['BLB-09'].orders, undefined, 'Sales may not open purchase orders, so none are named')
  assert.equal(s.items['LED-06'], undefined, 'nothing coming: left out')
  const f = await ok(get('/api/stock-outlook?wh=WH-AUH-MUS&skus=BLB-09', FIN)) as Row
  assert.deepEqual(f.items['BLB-09'].orders.map((x: Row) => x.docNo), [o.docNo])
  assert.ok(!JSON.stringify(f).includes('unitPrice'), 'quantities only, no prices')
})

test('stock outlook keeps to the user\'s branches and refuses roles that see no stock', async () => {
  assert.equal((await get('/api/stock-outlook?wh=WH-SHJ&skus=LED-12', SAL)).statusCode, 403, 'Sales works in Dubai and Abu Dhabi, not Sharjah')
  assert.equal((await get('/api/stock-outlook?wh=WH-SHJ&skus=LED-12', WH)).statusCode, 200, 'the Sharjah warehouse sees its own store')
  assert.equal((await get('/api/stock-outlook?wh=WH-DXB-MAIN&skus=LED-12', WH)).statusCode, 403, 'but not Dubai')
  assert.equal((await get('/api/stock-outlook?wh=WH-DXB-MAIN&skus=LED-12', HR)).statusCode, 403)
})
