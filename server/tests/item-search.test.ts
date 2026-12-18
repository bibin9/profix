import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

/* Universal item search and picker (BRD v1.2, BR-22 to BR-25, BR-64), on the server: token search over name, alias, SKU /
   Part Number, barcodes, brand, category and attributes; exact codes first; only final active items the document may take;
   filters worked out from what matched; stock of the document's store; and pasted spreadsheet rows matched with reasons. */
let app: FastifyInstance, teardown: () => Promise<void>, owner: Db
let OWN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown, owner } = await setup())
  const c = await Promise.all(['layla', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; WH = c[1]!; SAL = c[2]!; HR = c[3]!
})
after(async () => teardown?.())
type R = { statusCode: number; body: string; json: () => any }
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } }) as unknown as Promise<R>
const ok = async (r: Promise<R>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const search = (cookie: string, body: object) => req('GET', `/api/item-search?s=${encodeURIComponent(JSON.stringify(body))}`, cookie)
const find = (cookie: string, body: object) => ok(search(cookie, { ctx: 'sell', ...body }))
const skus = (r: any) => r.items.map((i: any) => i.sku)

let BALL = '', PAPER = ''
test('set up a stationery catalogue: pen variants, paper, toner, stapler, a service and a switched-off item', async () => {
  const stat = (await ok(req('POST', '/api/item-categories', OWN, { name: 'Stationery' }))).id
  const pen = (await ok(req('POST', '/api/item-categories', OWN, { name: 'Pen', parentId: stat }))).id
  BALL = (await ok(req('POST', '/api/item-categories', OWN, { name: 'Ball Pen', parentId: pen }))).id
  PAPER = (await ok(req('POST', '/api/item-categories', OWN, { name: 'Copy Paper', parentId: stat }))).id
  await ok(req('POST', `/api/item-categories/${pen}/attributes`, OWN, { name: 'Ink colour', kind: 'list', options: ['Black', 'Blue', 'Green', 'Red'] }))
  await ok(req('POST', `/api/item-categories/${BALL}/attributes`, OWN, { name: 'Tip size', unit: 'mm', kind: 'number' }))
  await ok(req('POST', `/api/item-categories/${BALL}/attributes`, OWN, { name: 'Model', kind: 'text' }))
  await ok(req('POST', `/api/item-categories/${PAPER}/attributes`, OWN, { name: 'GSM', kind: 'number' }))
  const fam = { sku: 'FC-BP-1423', name: 'Faber Castell Ball Pen 1423', uom: 'PCS', cost: '3', price: '5', brand: 'Faber Castell', catId: BALL, spec: { 'Tip size': '0.7', Model: '1423' },
    attributes: [{ name: 'Ink colour', values: [{ value: 'Black' }, { value: 'Blue' }, { value: 'Green' }, { value: 'Red' }] }] }
  const v = (c: string, sku: string, extra: object = {}) => ({ values: { 'Ink colour': c }, sku, name: `Ball Pen 0.7 Faber Castell 1423 ${c}`, ...extra })
  await ok(req('POST', '/api/item-templates', OWN, { ...fam, variants: [v('Black', 'FC-1423-BK', { barcode: '777009' }), v('Blue', 'FC-1423-BL', { barcode: '777010' }), v('Green', 'FC-1423-GR'), v('Red', 'FC-1423-RD')] }))
  await ok(req('POST', '/api/items', OWN, { sku: 'PIL-BP-07-BL', name: 'Pilot Ball Pen 0.7 Blue', uom: 'PCS', brand: 'Pilot', catId: BALL, spec: { 'Ink colour': 'Blue', 'Tip size': '0.7' }, partNumber: 'BPS-GP-F', salePrice: '4' }))
  await ok(req('POST', '/api/items', OWN, { sku: 'A4-80', name: 'A4 Copy Paper 80 GSM', uom: 'PCS', brand: 'Double A', catId: PAPER, spec: { GSM: '80' }, oldCode: 'TALLY-A4', salePrice: '18',
    units: [{ uom: 'BOX', factor: 5, barcode: '880005' }] }))
  await ok(req('POST', '/api/items', OWN, { sku: 'HP-85A', name: 'HP 85A Black Toner', uom: 'PCS', brand: 'HP', barcode: '885085', salePrice: '210' }))
  await ok(req('POST', '/api/items', OWN, { sku: 'DELI-ST10', name: 'Deli Stapler No. 10', uom: 'PCS', brand: 'Deli', salePrice: '12' }))
  await ok(req('POST', '/api/items', OWN, { sku: 'SVC-DELIVERY', name: 'Delivery charge', uom: 'PCS', kind: 'service' }))
  await ok(req('POST', '/api/items', OWN, { sku: 'OLD-PEN', name: 'Old Ball Pen 0.7 Blue', uom: 'PCS', brand: 'Pilot' }))
  await ok(req('POST', '/api/items/OLD-PEN/active', OWN, { active: false })).catch(async () => {
    // switching off goes through the masters toggle on this build
    const it = await ok(req('GET', '/api/items/OLD-PEN', OWN))
    await ok(req('PUT', '/api/items/OLD-PEN', OWN, { ...it, active: false }))
  })
})

test('words in any order and case, across name, brand, attributes and category', async () => {
  assert.deepEqual(skus(await find(OWN, { q: 'ball pen' })).sort(), ['FC-1423-BK', 'FC-1423-BL', 'FC-1423-GR', 'FC-1423-RD', 'PIL-BP-07-BL'])
  assert.deepEqual(skus(await find(OWN, { q: '0.7 blue' })).sort(), ['FC-1423-BL', 'PIL-BP-07-BL'])
  assert.deepEqual(skus(await find(OWN, { q: 'Faber Castell 1423' })).sort(), ['FC-1423-BK', 'FC-1423-BL', 'FC-1423-GR', 'FC-1423-RD'])
  assert.deepEqual(skus(await find(OWN, { q: '  BLUE   faber  ' })), ['FC-1423-BL'], 'extra spaces and capitals do not matter')
  assert.deepEqual(skus(await find(OWN, { q: 'stationery 80' })), ['A4-80'], 'category path and attribute values are searched')
  assert.deepEqual(skus(await find(OWN, { q: 'ballpen pilot' })), ['PIL-BP-07-BL'], 'words run together still match')
  assert.deepEqual(skus(await find(OWN, { q: 'fc1423bl' })), ['FC-1423-BL'], 'a code without its dashes')
  assert.deepEqual(skus(await find(OWN, { q: 'BPS-GP-F' })), ['PIL-BP-07-BL'], 'the maker\'s code (alias)')
  assert.deepEqual(skus(await find(OWN, { q: 'tally-a4' })), ['A4-80'], 'the old code (alias)')
  assert.deepEqual(skus(await find(OWN, { q: '880005' })), ['A4-80'], 'a pack barcode')
  assert.equal((await find(OWN, { q: '%' })).total, 0, 'wildcards are taken literally')
})

test('18 Dec: the Deli pen as the client typed it, and the usual ways of typing (no spaces, plurals, a unit after a number)', async () => {
  await ok(req('POST', '/api/items', OWN, { sku: 'DELI-GP-07', name: 'Deli Gel Writer', uom: 'PCS', brand: 'Deli', catId: BALL, spec: { 'Ink colour': 'Blue', 'Tip size': '0.7' }, salePrice: '3' }))
  assert.deepEqual(skus(await find(OWN, { q: 'deli blue pen .7' })), ['DELI-GP-07'])
  assert.deepEqual(skus(await find(OWN, { q: 'deli ballpen' })), ['DELI-GP-07'], '"ballpen" finds the category Ball Pen')
  assert.deepEqual(skus(await find(OWN, { q: 'deli pens' })), ['DELI-GP-07'], 'a plural')
  assert.deepEqual(skus(await find(OWN, { q: 'deli 0.7mm' })), ['DELI-GP-07'], 'a unit after the number')
  assert.deepEqual(skus(await find(OWN, { q: 'deli 0.5mm' })), [])
  assert.deepEqual(skus(await find(OWN, { q: 'deli staplers' })), ['DELI-ST10'])
  assert.deepEqual(skus(await find(OWN, { q: 'papers 80gsm' })), ['A4-80'])
  // what was found before still is
  assert.deepEqual(skus(await find(OWN, { q: 'deli' })).sort(), ['DELI-GP-07', 'DELI-ST10', 'SVC-DELIVERY'])
  await owner.query(`UPDATE item SET active = false WHERE sku = 'DELI-GP-07'`)
})
test('exact codes and barcodes come first, and a pack barcode says which pack was scanned', async () => {
  const r = await find(OWN, { q: '777010' })
  assert.equal(r.items[0].sku, 'FC-1423-BL'); assert.equal(r.items[0].exact, true)
  const box = await find(OWN, { q: '880005' })
  assert.equal(box.items[0].exact, true); assert.equal(box.items[0].scannedUom, 'BOX')
  // HP-85A is an exact code; it ranks above anything else that merely contains it
  await ok(req('POST', '/api/items', OWN, { sku: 'HP-85A-COMPAT', name: 'Compatible toner for HP-85A', uom: 'PCS', brand: 'Generic' }))
  const hp = await find(OWN, { q: 'hp-85a' })
  assert.equal(hp.items[0].sku, 'HP-85A'); assert.equal(hp.items[0].exact, true); assert.equal(hp.items[1].exact, false)
})

test('only final active items the document may take', async () => {
  const all = skus(await find(OWN, { q: 'pen', limit: 100 }))
  assert.ok(!all.includes('FC-BP-1423'), 'a product family itself is never picked: its variants are')
  assert.ok(!all.includes('OLD-PEN'), 'a switched-off item is not offered')
  assert.ok(skus(await find(OWN, { q: 'delivery charge' })).includes('SVC-DELIVERY'), 'a service can go on a sales document')
  assert.equal((await find(OWN, { q: 'delivery charge', ctx: 'stock' })).total, 0, 'but not on a stock transfer')
})

test('filters come from what matched, apply in any order, and keep their own other values', async () => {
  const r = await find(OWN, { q: 'pen' })
  const brand = r.facets.find((f: any) => f.key === 'brand')
  assert.deepEqual(brand.values.map((v: any) => v.value).sort(), ['Faber Castell', 'Pilot'])
  const ink = r.facets.find((f: any) => f.key === 'a:Ink colour')
  assert.ok(ink, 'Ink colour is offered as a filter')
  assert.equal(ink.values.find((v: any) => v.value === 'Blue').count, 2)
  assert.ok(!r.facets.some((f: any) => f.key === 'a:Tip size'), 'an attribute with one value only is not a useful filter')
  // colour first, then brand; or brand first, then colour: the same result
  const a = await find(OWN, { q: 'pen', attrs: { 'Ink colour': ['Blue'] }, brands: ['Pilot'] })
  const b = await find(OWN, { q: 'pen', brands: ['pilot'], attrs: { 'Ink colour': ['blue'] } })
  assert.deepEqual(skus(a), ['PIL-BP-07-BL']); assert.deepEqual(skus(b), skus(a))
  // the brand filter still lists the other brand (its count with the colour filter), so the user can widen again
  const bf = a.facets.find((f: any) => f.key === 'brand')
  assert.deepEqual(bf.values.map((v: any) => [v.value, v.count]).sort(), [['Faber Castell', 1], ['Pilot', 1]])
  // two colours at once
  assert.equal((await find(OWN, { q: 'pen', attrs: { 'Ink colour': ['Blue', 'Red'] } })).total, 3)
  // no words at all: a category alone, with its subcategories
  const cat = await find(OWN, { cat: BALL })
  assert.equal(cat.total, 5)
  assert.ok(cat.facets.find((f: any) => f.key === 'cat').values.some((v: any) => v.value === BALL && v.label === 'Stationery › Pen › Ball Pen'))
})

test('stock of the document\'s store, or every store the user works in', async () => {
  const wh = await ok(req('GET', '/api/warehouses', OWN)).catch(() => null)
  const dxb = (wh?.rows ?? wh ?? []).find?.((w: any) => w.code === 'DXB-MAIN')?.id ?? 'WH-DXB-MAIN'
  assert.equal((await find(OWN, { q: 'LED-12', wh: dxb })).items[0].available, 84)
  assert.equal((await find(OWN, { q: 'LED-12' })).items[0].available, 84 + 6 + 18, 'the owner sees every store')
  assert.equal((await find(WH, { q: 'LED-12', ctx: 'stock' })).items[0].available, 6, 'the Sharjah storekeeper sees Sharjah only')
  assert.equal((await find(OWN, { q: 'delivery charge' })).items[0].available, null, 'a service has no stock')
})

test('pages keep the same order, and the count is the whole match', async () => {
  const p1 = await find(OWN, { q: 'pen', limit: 2 })
  const p2 = await find(OWN, { q: 'pen', limit: 2, offset: 2 })
  const p3 = await find(OWN, { q: 'pen', limit: 2, offset: 4 })
  assert.equal(p1.total, 5); assert.equal(p2.total, 5); assert.equal(p3.total, 5)
  assert.equal(new Set([...skus(p1), ...skus(p2), ...skus(p3)]).size, 5)
})

test('search text follows a new barcode and a renamed category', async () => {
  const it = await ok(req('GET', '/api/items/DELI-ST10', OWN))
  await ok(req('PUT', '/api/items/DELI-ST10', OWN, { ...it, barcode: '690000111' }))
  assert.deepEqual(skus(await find(OWN, { q: '690000111' })), ['DELI-ST10'])
  const t = await ok(req('GET', '/api/item-categories', OWN))
  const n = t.nodes.find((x: any) => x.id === PAPER)
  await ok(req('PUT', `/api/item-categories/${PAPER}`, OWN, { name: 'Printing Paper', parentId: n.parentId, version: n.version }))
  assert.deepEqual(skus(await find(OWN, { q: 'printing' })), ['A4-80'])
})

test('pasted rows: matched by code, barcode, alias or words; the rest say why', async () => {
  const r = await ok(req('POST', '/api/item-search/match', OWN, { ctx: 'sell', rows: [
    { code: 'FC-1423-BL', qty: 10 }, { code: '880005', qty: 2 }, { code: 'tally-a4', qty: 1, uom: 'box' }, { code: 'Deli Stapler No. 10', qty: 3 },
    { code: 'hp 85a toner' }, { code: 'ball pen' }, { code: 'NOTHING-LIKE-THIS' }, { code: 'FC-BP-1423' }, { code: 'OLD-PEN' }, { code: 'HP-85A', uom: 'CTN' }, { code: '' },
  ] }))
  const s = r.rows.map((x: any) => [x.status, x.sku ?? null, x.uom, x.qty])
  assert.deepEqual(s, [
    ['matched', 'FC-1423-BL', null, 10], ['matched', 'A4-80', 'BOX', 2], ['matched', 'A4-80', 'BOX', 1], ['matched', 'DELI-ST10', null, 3],
    ['several', null, null, 1], ['several', null, null, 1], ['notFound', null, null, 1], ['notAllowed', 'FC-BP-1423', null, 1], ['notAllowed', 'OLD-PEN', null, 1],
    ['badUnit', 'HP-85A', 'CTN', 1], ['notFound', null, null, 1],
  ])
  assert.ok(r.rows[4].candidates.some((c: any) => c.sku === 'HP-85A'))
  const st = await ok(req('POST', '/api/item-search/match', WH, { ctx: 'stock', rows: [{ code: 'SVC-DELIVERY' }] }))
  assert.equal(st.rows[0].status, 'notAllowed')
})

test('who may search: sales, purchasing and stores, not HR', async () => {
  await ok(search(SAL, { q: 'pen' }))
  await ok(search(WH, { q: 'pen', ctx: 'stock' }))
  const x = await search(HR, { q: 'pen' })
  assert.equal(x.statusCode, 403)
  assert.equal((await search(OWN, { q: 'x', limit: 500 })).statusCode, 400)
  assert.equal((await req('GET', '/api/item-search?s=%7Bnot-json', OWN)).statusCode, 400)
})

test('50,000 items: a typical search answers well within 3 seconds', async () => {
  await owner.query(`INSERT INTO item (company_id, sku, name, uom, brand, tax_code, spec)
    SELECT 'marwa', 'BULK-' || g, 'Bulk item ' || g || CASE g % 4 WHEN 0 THEN ' Red' WHEN 1 THEN ' Blue' WHEN 2 THEN ' Green' ELSE ' Black' END,
           'PCS', 'Brand ' || (g % 50), 'SR', jsonb_build_object('Size', (g % 9)::text)
      FROM generate_series(1, 50000) g`)
  for (const q of ['bulk blue 4999', 'brand 7 red', 'bulk', '']) {
    const t0 = Date.now()
    const r = await find(OWN, { q })
    const ms = Date.now() - t0
    console.log(`# 50k items: “${q}” ${r.total} found in ${ms} ms`)
    assert.ok(r.total > 0)
    assert.ok(ms < 3000, `“${q}” took ${ms} ms`)
  }
})

test('who each item was bought from and the prices paid: purchasing and finance only, never sales', async () => {
  // a bill straight from Coralline (s1) at 6, then a cheaper one at 5; an order from s3 not billed yet at 5.50; a draft order is left out
  await ok(req('POST', '/api/purchase-bills', OWN, { supplierId: 's1', supplierInvoiceNo: 'SP-1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'HP-85A', qty: 2, unitPrice: '200' }] }))
  await ok(req('POST', '/api/purchase-bills', OWN, { supplierId: 's1', supplierInvoiceNo: 'SP-2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'HP-85A', qty: 3, unitPrice: '190' }] }))
  const po = await ok(req('POST', '/api/purchase-orders', OWN, { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'HP-85A', qty: 4, unitPrice: '185.5' }] }))
  await ok(req('POST', `/api/purchase-orders/${po.id}/confirm`, OWN, {}))
  await ok(req('POST', '/api/purchase-orders', OWN, { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'HP-85A', qty: 1, unitPrice: '1' }] }))
  const r = await ok(req('GET', '/api/item-search/suppliers?skus=HP-85A,DELI-ST10', OWN))
  const hp = r.items['HP-85A']
  assert.equal(hp.length, 2, 'the draft order is not a purchase')
  const s1 = hp.find((x: any) => x.supplierId === 's1'), s3 = hp.find((x: any) => x.supplierId === 's3')
  assert.equal(Number(s1.lastPrice), 190); assert.equal(Number(s1.lowestPrice), 190); assert.equal(s1.times, 2); assert.equal(s1.lastDocType, 'purchase_bill')
  assert.equal(Number(s3.lastPrice), 185.5); assert.equal(s3.lastDocType, 'purchase_order'); assert.match(s3.lastDocNo, /^PO-/)
  assert.equal(r.items['DELI-ST10'], undefined, 'never bought: no suppliers')
  // the warehouse (purchasing view) reads them for its own branch only; sales and HR are refused
  const wh = await ok(req('GET', '/api/item-search/suppliers?skus=HP-85A', WH))
  assert.deepEqual(wh.items, {}, 'the Sharjah storekeeper does not see Dubai purchases')
  assert.equal((await req('GET', '/api/item-search/suppliers?skus=HP-85A', SAL)).statusCode, 403)
  assert.equal((await req('GET', '/api/item-search/suppliers?skus=HP-85A', HR)).statusCode, 403)
  assert.equal((await req('GET', `/api/item-search/suppliers?skus=${Array.from({ length: 101 }, (_, i) => `X${i}`).join(',')}`, OWN)).statusCode, 400)
})
