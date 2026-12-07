import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* The data behind the report screens: every invoice with lines, salesman and cash/credit; receipts and payments with what they settled. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }

test('sales report data: lines, salesman and cash or credit on every invoice; the sales role sees its own branches; HR none', async () => {
  const users = await ok(get('/api/users', OWN))
  const aisha = users.find((u: { email: string }) => u.email.startsWith('aisha')).id
  // stock in first, then a cash sale credited to the salesman, and a credit sale in Sharjah
  await ok(send('/api/purchase-bills', { supplierId: 's1', supplierInvoiceNo: 'RD-1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 20, unitPrice: '6' }] }, FIN))
  await ok(send('/api/purchase-bills', { supplierId: 's1', supplierInvoiceNo: 'RD-2', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 20, unitPrice: '6' }] }, FIN))
  const cash = await ok(send('/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', saleType: 'cash', salesmanId: aisha, lines: [{ sku: 'LED-12', qty: 3, unitPrice: '12', discount: '10' }] }, OWN))
  const shj = await ok(send('/api/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '12' }] }, OWN))
  const all = await ok(get('/api/report-data/sales', OWN))
  const c = all.find((i: { id: string }) => i.id === cash.id)
  assert.equal(c.saleType, 'cash'); assert.equal(c.salesmanId, aisha); assert.equal(c.branchId, 'BR-DXB')
  assert.equal(c.lines.length, 1); assert.equal(Number(c.lines[0].qty), 3); assert.equal(Number(c.lines[0].discount), 10)
  assert.ok(all.some((i: { id: string }) => i.id === shj.id))
  // a date range
  const none = await ok(get('/api/report-data/sales?from=2000-01-01&to=2000-12-31', OWN))
  assert.equal(none.length, 0)
  // the sales role: Dubai and Abu Dhabi only
  const mine = await ok(get('/api/report-data/sales', SAL))
  assert.ok(mine.some((i: { id: string }) => i.id === cash.id))
  assert.ok(!mine.some((i: { id: string }) => i.id === shj.id), 'no Sharjah invoices for the sales role')
  assert.equal((await get('/api/report-data/sales', HR)).statusCode, 403)
  // the Sharjah storekeeper (views sales to deliver them): Sharjah only
  const shjOnly = await ok(get('/api/report-data/sales', WH))
  assert.ok(shjOnly.some((i: { id: string }) => i.id === shj.id)); assert.ok(shjOnly.every((i: { branchId: string }) => i.branchId === 'BR-SHJ'))
})

test('receipts and supplier payments list what they settled; the sales role sees receipts but not supplier payments', async () => {
  const inv = (await ok(get('/api/report-data/sales', OWN))).find((i: { saleType: string }) => i.saleType === 'cash')
  const r = await ok(send('/api/customer-receipts', { customerId: inv.customerId, bankAccount: '1110', amount: inv.total, allocations: [{ invoiceId: inv.id, amount: inv.total }] }, FIN))
  const list = await ok(get('/api/customer-receipts', FIN))
  const got = list.find((x: { id: string }) => x.id === r.id)
  assert.equal(got.allocations.length, 1); assert.equal(got.allocations[0].invoiceId, inv.id); assert.equal(Number(got.amount), Number(inv.total))
  assert.ok((await ok(get('/api/customer-receipts', SAL))).some((x: { id: string }) => x.id === r.id))
  const bill = (await ok(get('/api/purchase-bills', FIN))).find((b: { supplierInvoiceNo: string }) => b.supplierInvoiceNo === 'RD-1')
  const pay = await ok(send('/api/supplier-payments', { supplierId: 's1', bankAccount: '1110', amount: '50', allocations: [{ billId: bill.id, amount: '50' }] }, FIN))
  const pays = await ok(get('/api/supplier-payments', FIN))
  assert.equal(pays.find((x: { id: string }) => x.id === pay.id).allocations[0].billId, bill.id)
  assert.equal((await get('/api/supplier-payments', SAL)).statusCode, 403)
  assert.equal((await get('/api/customer-receipts', HR)).statusCode, 403)
})

test('report attributes: business type, customer type and slab on a customer; brand, division, department and type on an item; a screen that does not send them keeps them', async () => {
  const put = (url: string, payload: object, cookie: string) => app.inject({ method: 'PUT', url, payload, headers: { cookie } })
  const c = await ok(get('/api/customers/c3', OWN))
  await ok(put('/api/customers/c3', { ...c, category: 'Contractor', customerType: 'Key account', slab: 'A' }, OWN))
  let c2 = await ok(get('/api/customers/c3', OWN))
  assert.equal(c2.category, 'Contractor'); assert.equal(c2.customerType, 'Key account'); assert.equal(c2.slab, 'A')
  const { category, customerType, slab, ...without } = c2
  await ok(put('/api/customers/c3', { ...without, phone: '+971 4 000 0000' }, OWN))
  c2 = await ok(get('/api/customers/c3', OWN))
  assert.equal(c2.category, 'Contractor', 'kept when not sent'); assert.equal(c2.phone, '+971 4 000 0000')
  const it = await ok(get('/api/items/LED-12', OWN))
  await ok(put('/api/items/LED-12', { ...it, brand: 'Lumina', division: 'Lighting', department: 'Indoor', itemType: 'Panel' }, OWN))
  const it2 = await ok(get('/api/items/LED-12', OWN))
  assert.equal(it2.brand, 'Lumina'); assert.equal(it2.division, 'Lighting'); assert.equal(it2.department, 'Indoor'); assert.equal(it2.itemType, 'Panel')
  // a new customer with them
  const n = await ok(send('/api/customers', { name: 'Slab Test Trading', category: 'Retailer', slab: 'C' }, OWN))
  assert.equal(n.category, 'Retailer'); assert.equal(n.slab, 'C')
})

test('salesmen and targets: the manager sets area, branch and targets; the sales role reads them but cannot change them; HR cannot read', async () => {
  const put = (url: string, payload: object, cookie: string) => app.inject({ method: 'PUT', url, payload, headers: { cookie } })
  const users = await ok(get('/api/users', OWN))
  const aisha = users.find((u: { email: string }) => u.email.startsWith('aisha')).id
  await ok(put(`/api/salesmen/${aisha}`, { code: 'SM-01', area: 'Dubai projects', branchId: 'BR-DXB', target: '50000' }, OWN))
  await ok(put('/api/salesman-targets', { salesmanId: aisha, month: '2026-12', amount: '65000' }, OWN))
  await ok(put('/api/salesman-targets', { salesmanId: aisha, month: '2026-12', amount: '70000.50' }, OWN))
  const sm = (await ok(get('/api/salesmen', SAL))).find((s: { id: string }) => s.id === aisha)
  assert.equal(sm.area, 'Dubai projects'); assert.equal(sm.code, 'SM-01'); assert.equal(Number(sm.target), 50000); assert.equal(sm.branchId, 'BR-DXB'); assert.equal(sm.profile, true); assert.equal(sm.sold, true)
  const t = await ok(get('/api/salesman-targets?from=2026-12&to=2026-12', SAL))
  assert.deepEqual(t.map((x: { amount: string }) => Number(x.amount)), [70000.5])
  // not a manager
  assert.equal((await put(`/api/salesmen/${aisha}`, { area: 'x' }, SAL)).statusCode, 403)
  assert.equal((await put('/api/salesman-targets', { salesmanId: aisha, month: '2026-12', amount: '1' }, SAL)).statusCode, 403)
  assert.equal((await put('/api/salesman-targets', { salesmanId: aisha, month: '2026-12', amount: '1' }, FIN)).statusCode, 403)
  assert.equal((await get('/api/salesmen', HR)).statusCode, 403)
  // bad values
  assert.equal((await put('/api/salesman-targets', { salesmanId: aisha, month: 'Dec', amount: '1' }, OWN)).statusCode, 400)
  assert.equal((await put('/api/salesman-targets', { salesmanId: aisha, month: '2026-12', amount: '-5' }, OWN)).statusCode, 400)
  assert.equal((await put(`/api/salesmen/${aisha}`, { branchId: 'BR-NOPE' }, OWN)).statusCode, 400)
})
