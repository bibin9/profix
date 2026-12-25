import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login, PW } from './helpers.js'
import type { Db } from '../src/db.js'
import { createCompany } from '../src/company.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })

test('sample company has the prototype items, customers, suppliers and the default masters', async () => {
  const items = (await get('/api/items?limit=500', OWN)).json()
  assert.equal(items.total, 16)
  const led = (await get('/api/items/led-12', OWN)).json()
  assert.equal(led.name, 'LED Panel 12W'); assert.equal(led.barcode, '100002')
  assert.equal(led.reorderLevel, '10.0000'); assert.equal(led.stdCost, '22.0000')
  assert.equal((await get('/api/customers', OWN)).json().total, 11)
  const sup = (await get('/api/suppliers', OWN)).json().rows
  assert.equal(sup.find((s: { code: string }) => s.code === 'S-001').vatTreatment, 'overseas')
  const tax = (await get('/api/tax-codes', OWN)).json()
  assert.deepEqual(tax.map((t: { code: string }) => t.code), ['EX', 'OS', 'RC', 'SR', 'UNREG', 'ZR'])
  assert.equal(tax.find((t: { code: string }) => t.code === 'SR').rate, '5.000')
  const acc = (await get('/api/accounts', FIN)).json()
  for (const purpose of ['ar', 'ap', 'inventory', 'grni', 'vat_in', 'vat_out', 'sales', 'cogs', 'transit'])
    assert.ok(acc.some((a: { purpose: string; system: boolean }) => a.purpose === purpose && a.system), purpose)
})

test('scanning a barcode finds the item; search finds by SKU, name or barcode', async () => {
  const b = (await get('/api/barcodes/100002', WH)).json()
  assert.equal(b.sku, 'LED-12'); assert.equal(b.uom, 'PCS'); assert.equal(b.factor, '1')
  assert.equal((await get('/api/barcodes/999999', WH)).statusCode, 404)
  assert.equal((await get('/api/items?q=panel', WH)).json().total, 3)
  assert.equal((await get('/api/items?q=100002', WH)).json().rows[0].sku, 'LED-12')
})

test('item with carton and box units: each unit barcode scans to its unit and factor', async () => {
  const r = await send('POST', '/api/items', { brand: 'Generic',
    sku: 'led-24', name: 'LED Panel 24W', barcode: '100004', uom: 'PCS', category: 'Lighting', group: 'Indoor Lighting',
    stdCost: '35.125', salePrice: '59.50', reorderLevel: '12',
    units: [{ uom: 'BOX', factor: '4', barcode: '100004-B' }, { uom: 'CTN', factor: '24', barcode: '100004-C' }],
  }, OWN)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().sku, 'LED-24'); assert.equal(r.json().stdCost, '35.1250'); assert.equal(r.json().units.length, 2)
  const c = (await get('/api/barcodes/100004-C', SAL)).json()
  assert.equal(c.uom, 'CTN'); assert.equal(c.factor, '24.000000'); assert.equal(c.stockUom, 'PCS')
})

test('a barcode can belong to only one item, and a SKU only once', async () => {
  const dupBarcode = await send('POST', '/api/items', { brand: 'Generic', sku: 'X-1', name: 'X', barcode: '100002', uom: 'PCS' }, OWN)
  assert.equal(dupBarcode.statusCode, 409); assert.match(dupBarcode.json().message, /LED-12/)
  const dupUnitBarcode = await send('POST', '/api/items', { brand: 'Generic', sku: 'X-2', name: 'X', uom: 'PCS', units: [{ uom: 'BOX', factor: 10, barcode: '100004-C' }] }, OWN)
  assert.equal(dupUnitBarcode.statusCode, 409)
  assert.equal((await send('POST', '/api/items', { brand: 'Generic', sku: 'LED-12', name: 'Again', uom: 'PCS' }, OWN)).statusCode, 409)
  // A failed save leaves nothing behind.
  assert.equal((await get('/api/items/X-1', OWN)).statusCode, 404)
})

test('item checks: unknown unit or VAT code, minimum above sale price, too many decimals, negative values, service with reorder level', async () => {
  const bad = async (body: object) => (await send('POST', '/api/items', { brand: 'Generic', sku: 'BAD-1', name: 'Bad', uom: 'PCS', ...body }, OWN)).statusCode
  assert.equal(await bad({ uom: 'XYZ' }), 400)
  assert.equal(await bad({ taxCode: 'NOPE' }), 400)
  assert.equal(await bad({ salePrice: '10', minPrice: '12' }), 400)
  assert.equal(await bad({ stdCost: '1.12345' }), 400)
  assert.equal(await bad({ salePrice: '-5' }), 400)
  assert.equal(await bad({ kind: 'service', reorderLevel: '5' }), 400)
  assert.equal(await bad({ units: [{ uom: 'PCS', factor: 1 }] }), 400)
  assert.equal(await bad({ units: [{ uom: 'BOX', factor: 0 }] }), 400)
  // A service (non-stock) item is fine without a reorder level.
  assert.equal((await send('POST', '/api/items', { brand: 'Generic', sku: 'SVC-INST', name: 'Installation service', uom: 'PCS', kind: 'service', salePrice: '150' }, OWN)).statusCode, 200)
})

test('two people editing the same item: the second save is refused, not lost', async () => {
  const it = (await get('/api/items/LED-06', OWN)).json()
  const { sku: _s, version, ...rest } = it
  const first = await send('PUT', '/api/items/LED-06', { ...rest, salePrice: '25', version }, OWN)
  assert.equal(first.statusCode, 200); assert.equal(first.json().version, version + 1)
  const second = await send('PUT', '/api/items/LED-06', { ...rest, salePrice: '26', version }, WH)
  assert.equal(second.statusCode, 409)
  assert.equal((await get('/api/items/LED-06', OWN)).json().salePrice, '25.0000')
  const log = (await get('/api/audit?entity=item&entityId=LED-06', OWN)).json()
  assert.equal(log[0].action, 'update'); assert.equal(log[0].before.salePrice, '24.0000')
})

test('item permissions: sales and finance view but cannot add; HR cannot even view', async () => {
  assert.equal((await send('POST', '/api/items', { brand: 'Generic', sku: 'S-1', name: 'S', uom: 'PCS' }, SAL)).statusCode, 403)
  assert.equal((await send('POST', '/api/items', { brand: 'Generic', sku: 'S-1', name: 'S', uom: 'PCS' }, FIN)).statusCode, 403)
  assert.equal((await get('/api/items', SAL)).statusCode, 200)
  assert.equal((await get('/api/items', HR)).statusCode, 403)
  assert.equal((await get('/api/barcodes/100002', HR)).statusCode, 403)
})

test('customers: next code follows the samples, TRN must be 15 digits, export customers are zero rated', async () => {
  const r = await send('POST', '/api/customers', { name: 'Marina Lights LLC', contact: 'Sam', city: 'Dubai', trn: '100123456700003', creditDays: 30, creditLimit: '50000.50' }, SAL)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().code, 'C-012'); assert.equal(r.json().stage, 'Customer'); assert.equal(r.json().creditLimit, '50000.50')
  assert.equal((await send('POST', '/api/customers', { name: 'Bad TRN', trn: '12345' }, SAL)).statusCode, 400)
  assert.equal((await send('POST', '/api/customers', { name: 'Bad limit', creditLimit: '10.555' }, SAL)).statusCode, 400)
  assert.equal((await send('POST', '/api/customers', { name: 'Wrong VAT', vatTreatment: 'overseas' }, SAL)).statusCode, 400)
  const exp = await send('POST', '/api/customers', { name: 'Manama Traders WLL', country: 'BH', vatTreatment: 'zero', currency: 'BHD' }, SAL)
  assert.equal(exp.statusCode, 200); assert.equal(exp.json().code, 'C-013')
  assert.equal((await get('/api/customers?q=marina', SAL)).json().rows[0].code, 'C-012')
})

test('suppliers: procurement or CRM roles only; overseas suppliers allowed; no lead stage', async () => {
  assert.equal((await send('POST', '/api/suppliers', { name: 'Shenzhen Optics', country: 'CN', vatTreatment: 'overseas', currency: 'USD' }, FIN)).statusCode, 200)
  assert.equal((await send('POST', '/api/suppliers', { name: 'Lead supplier', stage: 'Lead' }, FIN)).statusCode, 400)
  assert.equal((await get('/api/suppliers', HR)).statusCode, 403)
  assert.equal((await send('POST', '/api/suppliers', { name: 'X' }, SAL)).statusCode, 200) // Sales has CRM create
  assert.equal((await send('POST', '/api/suppliers', { name: 'X' }, WH)).statusCode, 403)
  assert.equal((await get('/api/suppliers', WH)).statusCode, 200)
  const s = (await get('/api/suppliers?q=Shenzhen', FIN)).json().rows[0]
  assert.equal(s.code, 'S-005'); assert.equal((await get('/api/suppliers?q=X&limit=500', FIN)).json().rows.length >= 1, true); assert.equal(s.stage, null)
})

test('customer edit uses the version; deactivated customers drop out of the active list', async () => {
  const c = (await get('/api/customers/c9', SAL)).json()
  const { id: _i, kind: _k, code: _c, version, ...rest } = c
  assert.equal((await send('PUT', '/api/customers/c9', { ...rest, stage: 'Qualified', version }, SAL)).statusCode, 200)
  assert.equal((await send('PUT', '/api/customers/c9', { ...rest, active: false, version }, SAL)).statusCode, 409)
  assert.equal((await send('PUT', '/api/customers/c9', { ...rest, stage: 'Qualified', active: false, version: version + 1 }, SAL)).statusCode, 200)
  const active = (await get('/api/customers?limit=500', SAL)).json().rows.map((x: { id: string }) => x.id)
  assert.ok(!active.includes('c9'))
  assert.ok((await get('/api/customers?active=all&limit=500', SAL)).json().rows.some((x: { id: string }) => x.id === 'c9'))
})

test('chart of accounts: finance adds accounts; system accounts can be renamed but not retyped or switched off', async () => {
  assert.equal((await send('POST', '/api/accounts', { code: '1115', name: 'Mashreq Current Account', type: 'Asset', bank: true }, FIN)).statusCode, 200)
  assert.equal((await send('POST', '/api/accounts', { code: '2999', name: 'Bad Bank', type: 'Liability', bank: true }, FIN)).statusCode, 400)
  assert.equal((await send('POST', '/api/accounts', { code: '1116', name: 'mashreq current account', type: 'Asset' }, FIN)).statusCode, 409)
  assert.equal((await send('POST', '/api/accounts', { code: '1115', name: 'Other', type: 'Asset' }, FIN)).statusCode, 409)
  const ar = (await get('/api/accounts', FIN)).json().find((a: { code: string }) => a.code === '1200')
  assert.equal((await send('PUT', '/api/accounts/1200', { name: 'Trade Debtors', type: 'Asset', version: ar.version }, FIN)).statusCode, 200)
  assert.equal((await send('PUT', '/api/accounts/1200', { name: 'Trade Debtors', type: 'Expense', version: ar.version + 1 }, FIN)).statusCode, 409)
  assert.equal((await send('PUT', '/api/accounts/1200', { name: 'Trade Debtors', type: 'Asset', active: false, version: ar.version + 1 }, FIN)).statusCode, 409)
  assert.equal((await get('/api/accounts', SAL)).statusCode, 403)
  assert.equal((await send('POST', '/api/accounts', { code: '6999', name: 'X', type: 'Expense' }, WH)).statusCode, 403)
})

test('a new company starts with its own units, VAT codes and accounts, and never sees another company\'s items', async () => {
  await createCompany(owner, { id: 'fresh', name: 'Fresh Trading', owner: { email: 'boss@fresh.example', name: 'Boss', password: PW } })
  const c = await login(app, 'boss@fresh.example')
  assert.equal((await get('/api/items', c)).json().total, 0)
  assert.equal((await get('/api/items/LED-12', c)).statusCode, 404)
  assert.equal((await get('/api/barcodes/100002', c)).statusCode, 404)
  assert.equal((await get('/api/customers', c)).json().total, 0)
  assert.ok((await get('/api/uoms', c)).json().length >= 10)
  assert.equal((await get('/api/tax-codes', c)).json().length, 6)
  // The same SKU and barcode can exist in two companies.
  assert.equal((await send('POST', '/api/items', { brand: 'Generic', sku: 'LED-12', name: 'Their own panel', barcode: '100002', uom: 'PCS' }, c)).statusCode, 200)
  assert.equal((await get('/api/items/LED-12', OWN)).json().name, 'LED Panel 12W')
  const cust = await send('POST', '/api/customers', { name: 'First customer' }, c)
  assert.equal(cust.json().code, 'C-001')
})

test('customers read a page at a time: those of the same name each come once, and a page may hold 5,000', async () => {
  const ids: string[] = []
  for (let i = 0; i < 6; i++) ids.push((await send('POST', '/api/customers', { name: 'Same Name Trading' }, OWN)).json().id)
  const seen: string[] = []
  for (let offset = 0; offset < 6; offset++) seen.push(...(await get(`/api/customers?q=Same%20Name&limit=1&offset=${offset}`, OWN)).json().rows.map((r: { id: string }) => r.id))
  assert.deepEqual([...seen].sort(), [...ids].sort())
  assert.equal((await get('/api/customers?limit=5000', OWN)).statusCode, 200)
  assert.equal((await get('/api/suppliers?limit=5001', OWN)).statusCode, 400)
})
