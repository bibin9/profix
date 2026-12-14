import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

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
type Row = Record<string, string>

// ---- Dropdown lists and "+ New" -------------------------------------------

test('every role can read the lists for dropdowns; "+ New" is offered only to roles that may add', async () => {
  const wh = (await get('/api/lists', WH)).json() as { list: string; canCreate: boolean }[]
  const sal = (await get('/api/lists', SAL)).json() as { list: string; canCreate: boolean }[]
  const can = (rows: { list: string; canCreate: boolean }[], l: string) => rows.find(r => r.list === l)!.canCreate
  assert.equal(can(wh, 'item_category'), true); assert.equal(can(wh, 'country'), false)
  assert.equal(can(sal, 'item_category'), false); assert.equal(can(sal, 'city'), true); assert.equal(can(sal, 'currency'), false)
  const cats = (await get('/api/lists/item_category', HR)).json()
  assert.equal(cats.canCreate, false)
  assert.deepEqual(cats.rows.map((r: Row) => r.code).sort(), ['Accessories', 'Cables & Wiring', 'Lighting', 'Switchgear'])
  const groups = (await get('/api/lists/item_group?parent=Lighting', HR)).json().rows.map((r: Row) => r.code)
  assert.deepEqual(groups.sort(), ['Indoor Lighting', 'Outdoor Lighting'])
  assert.ok((await get('/api/lists/currency', SAL)).json().rows.some((r: Row) => r.code === 'AED'))
  assert.equal((await get('/api/lists/nonsense', SAL)).statusCode, 404)
})

test('a value added from "+ New" can be used straight away; duplicates and roles without rights are refused', async () => {
  // The warehouse supervisor adds a category and a group under it while creating an item.
  const c = await send('POST', '/api/lists/item_category', { name: 'Solar' }, WH)
  assert.equal(c.statusCode, 200, c.body); assert.equal(c.json().code, 'Solar')
  assert.equal((await send('POST', '/api/lists/item_category', { name: 'solar' }, WH)).statusCode, 409)
  assert.equal((await send('POST', '/api/lists/item_group', { name: 'Solar Panels' }, WH)).statusCode, 400) // needs its category
  assert.equal((await send('POST', '/api/lists/item_group', { name: 'Solar Panels', parent: 'Solar' }, WH)).statusCode, 200)
  assert.equal((await send('POST', '/api/lists/item_category', { name: 'Tools' }, SAL)).statusCode, 403)
  assert.equal((await send('POST', '/api/lists/item_category', { name: 'Tools' }, HR)).statusCode, 403)
  const it = await send('POST', '/api/items', { brand: 'Generic', name: 'Solar Panel 450W', uom: 'PCS', category: 'Solar', group: 'Solar Panels', salePrice: '520' }, WH)
  assert.equal(it.statusCode, 200, it.body)
  // A value that is not on the list, or a group under another category, is refused.
  const bad = await send('POST', '/api/items', { brand: 'Generic', name: 'Drill', uom: 'PCS', category: 'Tools' }, WH)
  assert.equal(bad.statusCode, 400); assert.match(bad.json().message, /not in item categories. Add it with \+ New first/)
  assert.equal((await send('POST', '/api/items', { brand: 'Generic', name: 'Odd', uom: 'PCS', category: 'Lighting', group: 'Solar Panels' }, WH)).statusCode, 400)
  // Countries and currencies need their ISO code; finance adds a currency, sales adds a city.
  assert.equal((await send('POST', '/api/lists/currency', { name: 'Swiss Franc' }, FIN)).statusCode, 400)
  assert.equal((await send('POST', '/api/lists/currency', { code: 'chf', name: 'Swiss Franc' }, FIN)).json().code, 'CHF')
  assert.equal((await send('POST', '/api/lists/city', { name: 'Khor Fakkan', parent: 'AE' }, SAL)).statusCode, 200)
  const cust = await send('POST', '/api/customers', { name: 'Khor Fakkan Marine Services', city: 'khor fakkan' }, SAL)
  assert.equal(cust.statusCode, 200, cust.body); assert.equal(cust.json().city, 'Khor Fakkan')
  assert.equal((await send('POST', '/api/customers', { name: 'Nowhere LLC', city: 'Atlantis' }, SAL)).statusCode, 400)
  assert.equal((await send('POST', '/api/suppliers', { name: 'Zurich Tools AG', country: 'CH', currency: 'CHF' }, FIN)).statusCode, 400) // CH not on the list yet
})

test('renaming keeps the code, so items keep their category; a deactivated value leaves dropdowns but existing records keep it', async () => {
  const v = (await get('/api/lists/item_category?q=Solar', WH)).json().rows[0]
  const r = await send('PUT', '/api/lists/item_category/Solar', { name: 'Solar Energy', version: v.version }, WH)
  assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().code, 'Solar'); assert.equal(r.json().name, 'Solar Energy')
  assert.equal((await send('PUT', '/api/lists/item_category/Solar', { name: 'Solar Power', version: v.version }, WH)).statusCode, 409) // stale
  const off = await send('PUT', '/api/lists/item_category/Solar', { name: 'Solar Energy', active: false, version: r.json().version }, WH)
  assert.equal(off.statusCode, 200)
  assert.ok(!(await get('/api/lists/item_category', WH)).json().rows.some((x: Row) => x.code === 'Solar'))
  assert.ok((await get('/api/lists/item_category?active=all', WH)).json().rows.some((x: Row) => x.code === 'Solar'))
  assert.equal((await send('POST', '/api/items', { brand: 'Generic', name: 'Solar Panel 550W', uom: 'PCS', category: 'Solar' }, WH)).statusCode, 400)
  // The existing solar item can still be edited without changing its category.
  const item = (await get('/api/items?q=Solar Panel 450W', WH)).json().rows[0]
  const full = (await get(`/api/items/${item.sku}`, WH)).json()
  const e = await send('PUT', `/api/items/${item.sku}`, { ...full, sku: undefined, salePrice: '510' }, WH)
  assert.equal(e.statusCode, 200, e.body)
})

// ---- Item code, old code, barcode -----------------------------------------

test('item code is generated when left blank; the client\'s old code is kept, unique, searchable and scannable', async () => {
  const a = await send('POST', '/api/items', { brand: 'Generic', name: 'Cable Tie 300mm (100 pack)', uom: 'BOX', category: 'Accessories', oldCode: 'CT-300-OLD', barcode: '400099', salePrice: '12' }, WH)
  assert.equal(a.statusCode, 200, a.body)
  assert.match(a.json().sku, /^ITM-\d{5}$/)
  assert.equal(a.json().oldCode, 'CT-300-OLD')
  const b = await send('POST', '/api/items', { brand: 'Generic', name: 'Cable Tie 200mm (100 pack)', uom: 'BOX', category: 'Accessories', salePrice: '9' }, WH)
  assert.notEqual(b.json().sku, a.json().sku)
  // An item code typed by hand is still accepted.
  assert.equal((await send('POST', '/api/items', { brand: 'Generic', sku: 'CT-150', name: 'Cable Tie 150mm (100 pack)', uom: 'BOX', category: 'Accessories' }, WH)).json().sku, 'CT-150')
  const dup = await send('POST', '/api/items', { brand: 'Generic', name: 'Another tie', uom: 'BOX', oldCode: 'ct-300-old' }, WH)
  assert.equal(dup.statusCode, 409); assert.match(dup.json().message, /already used by ITM-/)
  // Search finds it by the old code; one lookup box finds it by item code, barcode or old code.
  assert.equal((await get('/api/items?q=CT-300', WH)).json().rows[0].sku, a.json().sku)
  for (const [code, by] of [[a.json().sku, 'sku'], ['400099', 'barcode'], ['ct-300-old', 'oldCode']] as const) {
    const r = await get(`/api/items/lookup/${code}`, SAL)
    assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().sku, a.json().sku); assert.equal(r.json().matchedBy, by)
  }
  assert.equal((await get('/api/items/lookup/NOPE-1', SAL)).statusCode, 404)
  assert.equal((await get('/api/items/lookup/400099', HR)).statusCode, 403)
})

// ---- Last price to this customer ------------------------------------------

test('a sales line shows what this customer last paid for the item, newest first, within the user\'s branches', async () => {
  const none = (await get('/api/sales/last-prices?customerId=c1&sku=LED-12', SAL)).json()
  assert.equal(none.last, null)
  assert.equal((await send('POST', '/api/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 10, unitPrice: '36' }] }, SAL)).statusCode, 200)
  assert.equal((await send('POST', '/api/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 4, unitPrice: '37', discount: '2' }] }, SAL)).statusCode, 200)
  assert.equal((await send('POST', '/api/sales-invoices', { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '30' }] }, SAL)).statusCode, 200)
  assert.equal((await send('POST', '/api/sales-invoices', { customerId: 'c1', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '35' }] }, FIN)).statusCode, 200)
  const r = (await get('/api/sales/last-prices?customerId=c1&sku=led-12', SAL)).json()
  assert.equal(r.last.unitPrice, '37.0000'); assert.equal(r.last.netUnitPrice, '36.5000') // (148 − 2) / 4
  assert.deepEqual(r.history.map((h: Row) => h.unitPrice), ['37.0000', '36.0000']) // not c2's price, not the Sharjah invoice
  const all = (await get('/api/sales/last-prices?customerId=c1&sku=LED-12', FIN)).json()
  assert.equal(all.last.unitPrice, '35.0000'); assert.equal(all.history.length, 3)
  assert.equal((await get('/api/sales/last-prices?customerId=c1&sku=LED-12', HR)).statusCode, 403)
})

// ---- Customer and supplier addresses --------------------------------------

test('customers and suppliers carry a full address and any number of delivery addresses; the invoice shows the address', async () => {
  const c = await send('POST', '/api/customers', {
    name: 'Bay Square Fit-Out LLC', contact: 'Nadia Farouk', phone: '+971 4 555 0190',
    address: 'Office 1204, Bay Square Building 7', address2: 'Al Abraj Street', area: 'Business Bay', city: 'Dubai', state: 'Dubai', poBox: '123456', country: 'AE',
  }, SAL)
  assert.equal(c.statusCode, 200, c.body)
  const id = c.json().id
  assert.equal(c.json().area, 'Business Bay'); assert.equal(c.json().poBox, '123456'); assert.equal(c.json().address2, 'Al Abraj Street')
  const site = await send('POST', `/api/customers/${id}/addresses`, { label: 'Site: Marina Heights tower', address: 'Plot 39, Al Marsa Street', area: 'Dubai Marina', city: 'Dubai', contact: 'Site engineer', phone: '+971 50 555 0111', defaultDelivery: true }, SAL)
  assert.equal(site.statusCode, 200, site.body); assert.equal(site.json().defaultDelivery, true)
  const store = await send('POST', `/api/customers/${id}/addresses`, { label: 'Store: Al Quoz', address: 'Warehouse 14, Street 8', area: 'Al Quoz Industrial 3', city: 'Dubai', defaultDelivery: true }, SAL)
  assert.equal(store.statusCode, 200)
  const all = (await get(`/api/customers/${id}/addresses`, SAL)).json() as { label: string; defaultDelivery: boolean }[]
  assert.equal(all.length, 2); assert.deepEqual(all.filter(a => a.defaultDelivery).map(a => a.label), ['Store: Al Quoz']) // only one default
  assert.equal((await send('POST', `/api/customers/${id}/addresses`, { label: 'X', address: 'Y', city: 'Gotham' }, SAL)).statusCode, 400)
  assert.equal((await send('POST', `/api/customers/${id}/addresses`, { label: 'X', address: 'Y' }, WH)).statusCode, 403)
  const off = await send('PUT', `/api/customers/${id}/addresses/${site.json().id}`, { ...site.json(), active: false, defaultDelivery: false }, SAL)
  assert.equal(off.statusCode, 200, off.body); assert.equal(off.json().active, false)
  assert.equal((await send('PUT', `/api/customers/${id}/addresses/${site.json().id}`, { ...site.json(), active: false }, SAL)).statusCode, 409) // stale version
  assert.equal((await get(`/api/suppliers/${id}/addresses`, FIN)).statusCode, 404) // a customer is not a supplier
  const s = await send('POST', '/api/suppliers', { name: 'Ningbo Lumen Co.', address: 'No. 88 Jiangnan Road', area: 'Beilun', city: 'Shenzhen', state: 'Guangdong', postalCode: '315800', country: 'CN', vatTreatment: 'overseas' }, FIN)
  assert.equal(s.statusCode, 200, s.body); assert.equal(s.json().postalCode, '315800')
  const inv = await send('POST', '/api/sales-invoices', { customerId: id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, SAL)
  assert.equal(inv.statusCode, 200, inv.body)
  assert.equal(inv.json().customerAddress.area, 'Business Bay'); assert.equal(inv.json().customerAddress.poBox, '123456')
})

test('a currency added from a "+ New" popup keeps the symbol and decimal places given, else the ISO standard (round 5, 14 Dec)', async () => {
  const cur = async (code: string) => ((await get('/api/currencies', FIN)).json().currencies as { code: string; symbol: string; decimals: number }[]).find(c => c.code === code)!
  // a code the server has no standard for (JOD) keeps the 3 decimal places the popup sends, not a silent 2
  assert.equal((await send('POST', '/api/lists/currency', { code: 'JOD', name: 'Jordanian Dinar', decimals: 3 }, FIN)).statusCode, 200)
  assert.equal((await cur('JOD')).decimals, 3)
  // with none given, the ISO standard as before
  assert.equal((await send('POST', '/api/lists/currency', { code: 'TRY', name: 'Turkish Lira' }, FIN)).statusCode, 200)
  assert.equal((await cur('TRY')).decimals, 2); assert.equal((await cur('TRY')).symbol, '₺')
  // one call carries the master's fields: no second request that another permission could refuse
  const r = await send('POST', '/api/lists/currency', { code: 'XAU', name: 'Gold ounce', symbol: 'oz', decimals: 3 }, FIN)
  assert.equal(r.statusCode, 200, r.body)
  const x = await cur('XAU'); assert.equal(x.symbol, 'oz'); assert.equal(x.decimals, 3)
  assert.equal((await send('POST', '/api/lists/currency', { code: 'XAG', name: 'Silver ounce', decimals: 7 }, FIN)).statusCode, 400)
})
