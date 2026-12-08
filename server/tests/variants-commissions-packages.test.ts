import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { commissionOn } from '../src/routes/commissions.js'

/* Functionality list item 6: item variants, sales commissions, packages and shipments. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
let aishaId = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
  aishaId = (await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: SAL } })).json().user.id
})
after(async () => teardown?.())

type Row = Record<string, any>
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
const month = day(0).slice(0, 7)

const TEMPLATE = {
  sku: 'LSP', name: 'LED slim panel', cost: '20', price: '40', reorderLevel: '5',
  attributes: [
    { name: 'Wattage', values: [{ value: '12W', code: '12W' }, { value: '18W', code: '18W', priceDelta: '6' }] },
    { name: 'Colour', values: [{ value: 'Warm white', code: 'WW' }, { value: 'Cool white', code: 'CW' }, { value: 'Daylight', code: 'DL', priceDelta: '2' }] },
  ],
}

test('variants: the storekeeper makes a template with two attributes; each combination is its own item with price, cost and barcode; Sales cannot make one', async () => {
  assert.equal((await send('/api/item-templates', TEMPLATE, SAL)).statusCode, 403)
  assert.equal((await send('/api/item-templates', { ...TEMPLATE, price: '0' }, WH)).statusCode, 400)
  assert.equal((await send('/api/item-templates', { ...TEMPLATE, attributes: [{ name: 'Wattage', values: [{ value: '12W', code: 'A' }, { value: '18W', code: 'a' }] }] }, WH)).statusCode, 400) // same code typed twice
  // codes made from the names: initials for several words, numbered apart when they clash
  const auto = await ok(send('/api/item-templates', { sku: 'TBL', name: 'Track light', cost: '10', price: '20', attributes: [{ name: 'Finish', values: [{ value: 'Warm white' }, { value: 'White wash' }, { value: 'Daylight' }] }] }, WH))
  assert.deepEqual(auto.variants.map((v: Row) => v.sku).sort(), ['TBL-DAYL', 'TBL-WW', 'TBL-WW2'])
  assert.equal((await send('/api/item-templates', { ...TEMPLATE, sku: 'LED-12' }, WH)).statusCode, 409) // an item already
  const t = await ok(send('/api/item-templates', TEMPLATE, WH))
  assert.equal(t.made.length, 6); assert.equal(t.variants.length, 6); assert.equal(t.missing, 0)
  assert.deepEqual(t.cols, ['Warm white', 'Cool white', 'Daylight']); assert.deepEqual(t.rows.map((r: Row) => r.value), ['12W', '18W'])
  const v = Object.fromEntries(t.variants.map((x: Row) => [x.sku, x]))
  assert.equal(Number(v['LSP-12W-WW'].price), 40); assert.equal(Number(v['LSP-18W-DL'].price), 48); assert.equal(Number(v['LSP-18W-CW'].price), 46)
  assert.equal(Number(v['LSP-18W-DL'].cost), 24) // the template's 50% margin is kept
  assert.deepEqual(v['LSP-18W-WW'].values, { Wattage: '18W', Colour: 'Warm white' })
  const codes = t.variants.map((x: Row) => x.barcode)
  assert.equal(new Set(codes).size, 6); assert.ok(codes.every((c: string) => /^5\d{5}$/.test(c)))
  // making them again finds nothing new
  assert.equal((await send('/api/item-templates/LSP/variants', {}, WH)).statusCode, 409)
  // Sales sees the matrix but cannot edit it
  const seen = await ok(get('/api/item-templates/LSP', SAL))
  assert.equal(seen.canEdit, false); assert.equal(seen.total, 0)
  assert.equal((await get('/api/item-templates', HR)).statusCode, 403)
})

test('variants: the template itself can never be sold or stocked; a variant sells at its own price; a new base price keeps each surcharge', async () => {
  const tmpl = await send('/api/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LSP', qty: 1 }] }, OWN)
  assert.equal(tmpl.statusCode, 400, tmpl.body); assert.match(tmpl.json().message, /variant template/)
  const bill = await send('/api/purchase-bills', { supplierId: 's1', wh: 'WH-DXB-MAIN', supplierInvoiceNo: 'T-1', lines: [{ sku: 'LSP', qty: 1, unitPrice: '10' }] }, FIN)
  assert.equal(bill.statusCode, 400, bill.body); assert.match(bill.json().message, /variant template/) // nor bought
  const inv = await ok(send('/api/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LSP-18W-DL', qty: 2 }] }, OWN))
  assert.equal(inv.subtotal, '96.00')
  assert.equal((await send('/api/item-templates/LSP/reprice', { price: '44' }, SAL)).statusCode, 403)
  const r = await ok(send('/api/item-templates/LSP/reprice', { price: '44' }, WH))
  const v = Object.fromEntries(r.variants.map((x: Row) => [x.sku, x]))
  assert.equal(Number(v['LSP-12W-WW'].price), 44); assert.equal(Number(v['LSP-18W-DL'].price), 52); assert.equal(Number(r.price), 44)
})

let invId = '', invTotal = ''
test('commissions: Finance sets Aisha\'s plan; she earns her rate on what her customers pay, net of VAT, with the higher rate above target', async () => {
  assert.equal((await send(`/api/commission-plans/${aishaId}`, { rate: '2' }, SAL, 'PUT')).statusCode, 403)
  assert.equal((await send(`/api/commission-plans/${aishaId}`, { rate: '3', bonusRate: '2' }, FIN, 'PUT')).statusCode, 400) // above target below normal
  assert.equal((await send('/api/commission-plans/nobody', { rate: '3' }, FIN, 'PUT')).statusCode, 400)
  await ok(send(`/api/commission-plans/${aishaId}`, { rate: '2', target: '1000', bonusRate: '3' }, FIN, 'PUT'))
  const before = await ok(get(`/api/commissions?month=${month}`, FIN))
  const mine0 = before.lines.find((l: Row) => l.userId === aishaId)
  assert.ok(mine0, JSON.stringify(before.lines))
  // Aisha sells 50 panels to a Dubai customer; Finance takes the money
  const inv = await ok(send('/api/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 50 }] }, SAL))
  invId = inv.id; invTotal = inv.total
  const mid = (await ok(get(`/api/commissions?month=${month}`, FIN))).lines.find((l: Row) => l.userId === aishaId)
  assert.equal(mid.collected, mine0.collected) // invoiced, not yet paid: nothing earned
  await ok(send('/api/customer-receipts', { customerId: 'c1', bankAccount: '1110', amount: invTotal, allocations: [{ invoiceId: invId, amount: invTotal }] }, FIN))
  const after = await ok(get(`/api/commissions?month=${month}`, FIN))
  const mine = after.lines.find((l: Row) => l.userId === aishaId)
  assert.equal(+(Number(mine.collected) - Number(mine0.collected)).toFixed(2), Number(inv.subtotal))
  assert.equal(mine.commission, commissionOn({ rate: '2', target: '1000', bonusRate: '3' }, (await import('../src/money.js')).D(mine.collected)).toFixed(2))
  assert.ok(mine.invoices.some((i: Row) => i.invoiceId === invId))
  assert.deepEqual(after.actions, ['approve', 'plans'])
  // Sales can see it but neither approve nor change plans; HR cannot see it
  const forAisha = await ok(get(`/api/commissions?month=${month}`, SAL))
  assert.deepEqual(forAisha.actions, []); assert.deepEqual(forAisha.users, [])
  assert.deepEqual(forAisha.lines.map((l: Row) => l.userId), [aishaId]); assert.equal(forAisha.total, mine.commission) // her own only
  assert.ok(after.lines.length >= 1)
  assert.equal((await get(`/api/commissions?month=${month}`, HR)).statusCode, 403)
})

test('commissions: approving a month books Dr Sales Commission / Cr Commissions Payable once; the approved run no longer changes', async () => {
  assert.equal((await send('/api/commissions/approve', { month }, SAL)).statusCode, 403)
  assert.equal((await send('/api/commissions/approve', { month: '2099-01' }, FIN)).statusCode, 400)
  const cur = await ok(get(`/api/commissions?month=${month}`, FIN))
  const run = await ok(send('/api/commissions/approve', { month }, FIN))
  assert.match(run.docNo, /^COM-/); assert.equal(run.total, cur.total)
  assert.equal((await send('/api/commissions/approve', { month }, FIN)).statusCode, 409)
  const lines = (await ok(get(`/api/journals?sourceId=${run.id}&limit=50`, OWN))) as Row[]
  const dr = lines.filter(l => l.account === '6450' || l.accountCode === '6450').reduce((s, l) => s + Number(l.debit), 0)
  const cr = lines.filter(l => l.account === '2190' || l.accountCode === '2190').reduce((s, l) => s + Number(l.credit), 0)
  assert.equal(dr.toFixed(2), run.total); assert.equal(cr.toFixed(2), run.total)
  const after = await ok(get(`/api/commissions?month=${month}`, FIN))
  assert.equal(after.run.docNo, run.docNo); assert.deepEqual(after.actions, ['plans'])
  // a month with nothing collected cannot be approved
  assert.equal((await send('/api/commissions/approve', { month: '2020-01' }, FIN)).statusCode, 409)
})

let pkgId = '', dnId = ''
test('packages: the Sharjah storekeeper packs a posted delivery, ships it by courier with the airway bill, and records who signed; other branches and Sales cannot', async () => {
  const inv = await ok(send('/api/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', deliver: true, lines: [{ sku: 'LED-12', qty: 3 }] }, OWN))
  dnId = inv.delivery.id
  const q = await ok(get('/api/packages', WH))
  assert.ok(q.queue.some((d: Row) => d.deliveryId === dnId)); assert.equal(q.canPack, true)
  assert.ok(!(await ok(get('/api/packages', SAL))).queue.some((d: Row) => d.deliveryId === dnId)) // Dubai and Abu Dhabi only
  assert.equal((await send('/api/packages', { deliveryId: dnId, boxes: 1, weightKg: 4 }, SAL)).statusCode, 403) // sales cannot post
  assert.equal((await send('/api/packages', { deliveryId: dnId, boxes: 0, weightKg: 4 }, WH)).statusCode, 400)
  assert.equal((await send('/api/packages', { deliveryId: dnId, boxes: 1, weightKg: 4, date: day(3) }, WH)).statusCode, 400)
  const k = await ok(send('/api/packages', { deliveryId: dnId, boxes: 2, weightKg: 6.5, dims: '60x40x30 cm', notes: 'Fragile' }, WH))
  pkgId = k.id
  assert.match(k.docNo, /^PKG-/); assert.equal(k.status, 'Packed'); assert.deepEqual(k.actions, ['ship', 'unpack'])
  assert.equal(k.lines[0].sku, 'LED-12'); assert.equal(Number(k.lines[0].qty), 3)
  assert.equal((await send('/api/packages', { deliveryId: dnId, boxes: 1, weightKg: 4 }, WH)).statusCode, 409) // once
  assert.ok(!(await ok(get('/api/packages', WH))).queue.some((d: Row) => d.deliveryId === dnId))
  assert.equal((await send(`/api/packages/${pkgId}/deliver`, { receivedBy: 'Omar' }, WH)).statusCode, 409) // ship first
  assert.equal((await send(`/api/packages/${pkgId}/ship`, { carrier: 'Aramex' }, WH)).statusCode, 400) // airway bill needed
  assert.equal((await send(`/api/packages/${pkgId}/ship`, { carrier: 'Own van' }, WH)).statusCode, 400) // driver needed
  assert.equal((await send(`/api/packages/${pkgId}/ship`, { carrier: 'Aramex', tracking: 'AWB 4411', expected: day(-1) }, WH)).statusCode, 400)
  const s = await ok(send(`/api/packages/${pkgId}/ship`, { carrier: 'Aramex', tracking: 'AWB 4411 2290', charge: 35, expected: day(2) }, WH))
  assert.equal(s.status, 'Shipped'); assert.match(s.shipNo, /^SHP-/); assert.deepEqual(s.actions, ['deliver']); assert.equal(s.late, false)
  assert.equal((await send(`/api/packages/${pkgId}/unpack`, {}, WH)).statusCode, 409) // shipped
  assert.equal((await send(`/api/packages/${pkgId}/ship`, { carrier: 'DHL Express', tracking: 'X' }, WH)).statusCode, 409)
  assert.equal((await send(`/api/packages/${pkgId}/deliver`, { receivedBy: '' }, WH)).statusCode, 400)
  const d = await ok(send(`/api/packages/${pkgId}/deliver`, { receivedBy: 'Omar Haddad (site store)' }, WH))
  assert.equal(d.status, 'Delivered'); assert.deepEqual(d.actions, []); assert.equal(d.receivedBy, 'Omar Haddad (site store)')
  assert.equal((await send(`/api/packages/${pkgId}/deliver`, { receivedBy: 'Again' }, WH)).statusCode, 409)
})

test('packages: a wrong packing is undone before it ships and the delivery goes back to the queue; own van needs the driver; the package posts nothing', async () => {
  const inv = await ok(send('/api/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', deliver: true, lines: [{ sku: 'LED-12', qty: 1 }] }, OWN))
  const id = inv.delivery.id
  const jBefore = ((await ok(get('/api/journals?limit=500', OWN))) as Row[]).length
  const k = await ok(send('/api/packages', { deliveryId: id, boxes: 1, weightKg: 2 }, WH))
  await ok(send(`/api/packages/${k.id}/unpack`, {}, WH))
  assert.ok((await ok(get('/api/packages', WH))).queue.some((d: Row) => d.deliveryId === id))
  const k2 = await ok(send('/api/packages', { deliveryId: id, boxes: 1, weightKg: 2 }, OWN))
  const s = await ok(send(`/api/packages/${k2.id}/ship`, { carrier: 'Own van', driver: 'Rafiq / SHJ-3391' }, OWN))
  assert.equal(s.carrier, 'Own van'); assert.equal(s.driver, 'Rafiq / SHJ-3391')
  assert.equal(((await ok(get('/api/journals?limit=500', OWN))) as Row[]).length, jBefore)
  // Finance has no sales posting: it sees nothing to do on the package
  const f = await ok(get('/api/packages', FIN))
  assert.deepEqual(f.packages.find((x: Row) => x.id === k2.id).actions, [])
})
