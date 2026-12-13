import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { today } from '../src/stock.js'

/* Category and brand reports (BRD v1.2, BR-30 and BR-31): filters by category (with its subcategories), brand, family,
   attribute, branch and warehouse; sales, profit, stock, variant valuation, family summary, fast and slow movers and
   customer purchase analysis; drill-down to the item and its documents. Totals come from the items, each counted once,
   and quantities are never added across units. Each role sees only its branches, and cost only where it may. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
type R = { statusCode: number; body: string; json: () => any }
const req = (method: 'GET' | 'POST', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } }) as unknown as Promise<R>
const ok = async (r: Promise<R>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const get = (url: string, cookie: string) => ok(req('GET', url, cookie))
const N = (v: unknown) => Number(v ?? 0)
const sum = (xs: any[], k: string) => Math.round(xs.reduce((t, x) => t + N(x[k]), 0) * 100) / 100
const T = today() // the business day in Dubai, as the server dates documents (UTC differs from 20:00 to midnight)
const Y = T.slice(0, 4) + '-01-01'

let STAT = '', PEN = '', BALL = '', PAPER = '', UNIT2 = '', INV1 = ''
test('a small stationery catalogue: a pen family in three colours and a paper item kept in another unit, stocked and sold in two branches', async () => {
  STAT = (await ok(req('POST', '/api/item-categories', OWN, { name: 'Stationery' }))).id
  PEN = (await ok(req('POST', '/api/item-categories', OWN, { name: 'Pen', parentId: STAT }))).id
  BALL = (await ok(req('POST', '/api/item-categories', OWN, { name: 'Ball Pen', parentId: PEN }))).id
  PAPER = (await ok(req('POST', '/api/item-categories', OWN, { name: 'Paper', parentId: STAT }))).id
  await ok(req('POST', `/api/item-categories/${PEN}/attributes`, OWN, { name: 'Ink colour', kind: 'list', options: ['Black', 'Blue', 'Red'] }))
  const units = (await get('/api/uoms', OWN)).map((u: { code: string }) => u.code)
  UNIT2 = units.find((u: string) => u !== 'PCS')!
  assert.ok(UNIT2, 'a second unit')
  await ok(req('POST', '/api/item-templates', OWN, { sku: 'RP-BP', name: 'Report Ball Pen', uom: 'PCS', cost: '2', price: '5', brand: 'Faber Castell', catId: BALL, spec: {},
    attributes: [{ name: 'Ink colour', values: [{ value: 'Black' }, { value: 'Blue' }, { value: 'Red' }] }],
    variants: [['Black', 'BK'], ['Blue', 'BL'], ['Red', 'RE']].map(([c, k]) => ({ values: { 'Ink colour': c }, sku: `RP-BP-${k}`, name: `Report Ball Pen ${c}` })) }))
  await ok(req('POST', '/api/items', OWN, { sku: 'RP-A4', name: 'Report A4 Paper', uom: UNIT2, brand: 'Double A', catId: PAPER, cost: '10', price: '18' }))
  for (const [sku, cost] of [['RP-BP-BL', '2'], ['RP-BP-RE', '2'], ['RP-BP-BK', '2'], ['RP-A4', '10']] as const)
    await ok(req('POST', `/api/items/${sku}/opening-stock`, OWN, { qty: '50', unitCost: cost, stores: [{ wh: 'WH-DXB-MAIN', qty: '40' }, { wh: 'WH-SHJ', qty: '10' }] }))
  INV1 = (await ok(req('POST', '/api/sales-invoices', OWN, { customerId: 'c3', wh: 'WH-DXB-MAIN', deliver: true,
    lines: [{ sku: 'RP-BP-BL', qty: 10, unitPrice: '5' }, { sku: 'RP-BP-RE', qty: 5, unitPrice: '5', discount: '2.5' }, { sku: 'RP-A4', qty: 3, unitPrice: '18' }] }))).id
  await ok(req('POST', '/api/sales-invoices', OWN, { customerId: 'c4', wh: 'WH-SHJ', deliver: true, lines: [{ sku: 'RP-BP-BL', qty: 2, unitPrice: '5' }] }))
  // two blue pens come back
  await ok(req('POST', `/api/sales-invoices/${INV1}/credit-note`, FIN, { reason: 'Returned unused', lines: [{ lineNo: 1, qty: 2, returnQty: 2 }] }))
})

test('sales by category: one group per first-level category; quantities only within one unit; totals are the sum of the items', async () => {
  const r = await get(`/api/reports/catalogue?report=sales&by=category&level=1&catId=${STAT}&from=${Y}&to=${T}`, OWN)
  assert.equal(r.groups.length, 1)
  const g = r.groups[0]
  assert.equal(g.label, 'Stationery')
  assert.equal(g.qty, null, 'pens and paper are kept in different units: no single quantity')
  assert.deepEqual(Object.fromEntries(g.units.map((u: any) => [u.uom, N(u.qty)])), { PCS: 15, [UNIT2]: 3 })
  // 10×5 − 2 returned × 5 + 5×5 − 2.5 + 3×18 + 2×5
  assert.equal(N(g.net), 50 - 10 + 22.5 + 54 + 10)
  assert.equal(N(r.totals.net), N(g.net)); assert.equal(sum(r.items, 'net'), N(g.net))
  assert.equal(g.invoices, 3, 'two invoices and the credit note'); assert.equal(g.customers, 2)
  assert.equal(r.items.length, 3, 'the black pen sold nothing and is left out of sales')
  assert.ok(r.items.every((i: any) => i.group === STAT))
  // subcategory: each item in its own node, with the full path
  const s = await get(`/api/reports/catalogue?report=sales&by=subcategory&catId=${STAT}&from=${Y}&to=${T}`, OWN)
  assert.deepEqual(s.groups.map((x: any) => x.label).sort(), ['Stationery › Paper', 'Stationery › Pen › Ball Pen'])
  const ball = s.groups.find((x: any) => x.key === BALL)
  assert.equal(N(ball.qty), 15); assert.equal(ball.uom, 'PCS')
  assert.equal(sum(s.groups, 'net'), N(s.totals.net), 'no double counting across groups')
  // second level: the paper under Stationery › Paper, the pens under Stationery › Pen
  const l2 = await get(`/api/reports/catalogue?report=sales&by=category&level=2&catId=${STAT}&from=${Y}&to=${T}`, OWN)
  assert.deepEqual(l2.groups.map((x: any) => x.label).sort(), ['Stationery › Paper', 'Stationery › Pen'])
})

test('filters: a subcategory takes its children; brand, family and attribute value; grouped by family and by attribute', async () => {
  const pen = await get(`/api/reports/catalogue?report=sales&by=item&catId=${PEN}&from=${Y}&to=${T}`, OWN)
  assert.deepEqual(pen.items.map((i: any) => i.sku).sort(), ['RP-BP-BL', 'RP-BP-RE'])
  const brand = await get(`/api/reports/catalogue?report=sales&by=brand&brand=double%20a&from=${Y}&to=${T}`, OWN)
  assert.deepEqual(brand.items.map((i: any) => i.sku), ['RP-A4']); assert.equal(brand.groups[0].label, 'Double A')
  const fam = await get(`/api/reports/catalogue?report=sales&by=family&catId=${STAT}&from=${Y}&to=${T}`, OWN)
  const f = fam.groups.find((x: any) => x.key === 'RP-BP')
  assert.equal(f.label, 'Report Ball Pen (RP-BP)'); assert.equal(N(f.qty), 15); assert.equal(f.items, 2)
  assert.ok(fam.groups.some((x: any) => x.label === 'Not in a family'))
  const colour = await get(`/api/reports/catalogue?report=sales&by=attribute&attr=Ink%20colour&catId=${PEN}&from=${Y}&to=${T}`, OWN)
  assert.deepEqual(Object.fromEntries(colour.groups.map((x: any) => [x.label, N(x.qty)])), { Blue: 10, Red: 5 })
  const red = await get(`/api/reports/catalogue?report=sales&by=item&attrName=Ink%20colour&attrValue=red&from=${Y}&to=${T}`, OWN)
  assert.deepEqual(red.items.map((i: any) => i.sku), ['RP-BP-RE'])
  const opts = await get('/api/reports/catalogue/options', OWN)
  assert.ok(opts.categories.some((c: any) => c.id === BALL && c.path === 'Stationery › Pen › Ball Pen' && c.depth === 3))
  assert.ok(opts.brands.includes('Double A')); assert.ok(opts.families.some((x: any) => x.sku === 'RP-BP' && x.variants === 3))
  assert.deepEqual(opts.attributes.find((a: any) => a.name === 'Ink colour').values.filter((v: string) => ['Black', 'Blue', 'Red'].includes(v)), ['Black', 'Blue', 'Red'])
  assert.equal((await req('GET', `/api/reports/catalogue?report=sales&by=attribute&from=${Y}&to=${T}`, OWN)).statusCode, 400, 'grouping by attribute names one')
})

test('branch and warehouse: the Sharjah sale shows under Sharjah only', async () => {
  const shj = await get(`/api/reports/catalogue?report=sales&by=item&catId=${STAT}&branchId=BR-SHJ&from=${Y}&to=${T}`, OWN)
  assert.deepEqual(shj.items.map((i: any) => [i.sku, N(i.qty)]), [['RP-BP-BL', 2]])
  const dxb = await get(`/api/reports/catalogue?report=sales&by=item&catId=${STAT}&wh=WH-DXB-MAIN&from=${Y}&to=${T}`, OWN)
  assert.equal(N(dxb.items.find((i: any) => i.sku === 'RP-BP-BL').qty), 8)
})

test('profit: cost is what the deliveries posted less the returns; gross profit adds up from the items', async () => {
  const r = await get(`/api/reports/catalogue?report=profit&by=subcategory&catId=${STAT}&from=${Y}&to=${T}`, FIN)
  const bl = r.items.find((i: any) => i.sku === 'RP-BP-BL')
  assert.equal(N(bl.cost), 10 * 2 - 2 * 2 + 2 * 2)
  assert.equal(N(bl.profit), N(bl.net) - N(bl.cost))
  assert.equal(sum(r.groups, 'profit'), N(r.totals.profit)); assert.equal(sum(r.items, 'cost'), N(r.totals.cost))
  assert.ok(r.totals.marginPct > 0 && r.totals.marginPct < 1)
})

test('stock, variant valuation and the family summary: stock as it stands, valued at average cost, by variant', async () => {
  const s = await get(`/api/reports/catalogue?report=stock&by=family&catId=${STAT}`, OWN)
  const fam = s.groups.find((x: any) => x.key === 'RP-BP')
  // 150 opening, 12 blue and 5 red sold, 2 blue back
  assert.equal(N(fam.onHand), 150 - 12 - 5 + 2); assert.equal(fam.stockUom, 'PCS'); assert.equal(fam.items, 3)
  const v = await get(`/api/reports/catalogue?report=valuation&catId=${STAT}`, FIN)
  assert.equal(v.by, 'family')
  const blk = v.items.find((i: any) => i.sku === 'RP-BP-BK')
  assert.equal(blk.values['Ink colour'], 'Black'); assert.equal(N(blk.value), 100)
  assert.equal(sum(v.groups, 'value'), N(v.totals.value))
  const f = await get(`/api/reports/catalogue?report=families&from=${Y}&to=${T}`, OWN)
  const g = f.groups.find((x: any) => x.key === 'RP-BP')
  assert.equal(g.items, 3); assert.equal(g.inStock, 3); assert.equal(N(g.qty), 15)
  assert.ok(f.items.every((i: any) => i.family), 'only items made as variants')
})

test('fast and slow movers: the black pen did not sell, the paper made most of the sales', async () => {
  const r = await get(`/api/reports/catalogue?report=movers&catId=${STAT}&from=${Y}&to=${T}`, OWN)
  const by = Object.fromEntries(r.items.map((i: any) => [i.sku, i.movement]))
  assert.equal(by['RP-BP-BK'], 'not_moving'); assert.equal(by['RP-A4'], 'fast')
  assert.equal(r.items.find((i: any) => i.sku === 'RP-A4').lastSold, T)
  assert.equal(r.totals.fast + r.totals.slow + r.totals.notMoving, r.items.length)
})

test('customer purchase analysis: each customer by category, with the items and documents behind it', async () => {
  const r = await get(`/api/reports/catalogue?report=customers&by=subcategory&catId=${STAT}&from=${Y}&to=${T}`, OWN)
  const c3 = r.groups.filter((g: any) => g.customerId === 'c3')
  assert.equal(c3.length, 2)
  assert.equal(sum(r.groups, 'net'), N(r.totals.net))
  const d = await get(`/api/reports/catalogue/item?sku=RP-BP-BL&customerId=c3&from=${Y}&to=${T}`, FIN)
  assert.deepEqual(d.docs.map((x: any) => [x.kind, N(x.qty)]), [['invoice', 10], ['credit_note', -2]])
  assert.ok(d.stock.some((s: any) => s.wh === 'WH-DXB-MAIN' && N(s.onHand) === 32 && N(s.value) === 64))
})

test('roles: sales sees its branches and no cost; the Sharjah storekeeper sees Sharjah stock and its value; HR none', async () => {
  const s = await get(`/api/reports/catalogue?report=sales&by=item&catId=${STAT}&from=${Y}&to=${T}`, SAL)
  assert.equal(N(s.items.find((i: any) => i.sku === 'RP-BP-BL').qty), 8, 'no Sharjah sale for Dubai and Abu Dhabi')
  assert.ok(s.items.every((i: any) => i.cost === undefined && i.profit === undefined))
  assert.equal(s.may.cost, false)
  assert.equal((await req('GET', `/api/reports/catalogue?report=profit&from=${Y}&to=${T}`, SAL)).statusCode, 403)
  assert.equal((await req('GET', '/api/reports/catalogue?report=valuation', SAL)).statusCode, 403)
  const st = await get(`/api/reports/catalogue?report=stock&by=item&catId=${STAT}`, SAL)
  assert.ok(st.items.every((i: any) => i.value === undefined))
  assert.equal((await req('GET', `/api/reports/catalogue?report=sales&branchId=BR-SHJ&from=${Y}&to=${T}`, SAL)).statusCode, 403)
  const w = await get(`/api/reports/catalogue?report=valuation&by=item&catId=${STAT}`, WH)
  assert.equal(N(w.items.find((i: any) => i.sku === 'RP-BP-BK').onHand), 10, 'Sharjah only')
  assert.equal((await req('GET', '/api/reports/catalogue?report=stock&wh=WH-DXB-MAIN', WH)).statusCode, 403)
  assert.equal((await req('GET', '/api/reports/catalogue/options', HR)).statusCode, 403)
  assert.equal((await req('GET', '/api/reports/catalogue?report=sales', HR)).statusCode, 403)
  assert.equal((await req('GET', '/api/reports/catalogue/item?sku=RP-A4', HR)).statusCode, 403)
})
