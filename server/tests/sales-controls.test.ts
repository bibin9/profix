import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

/* Settings › Sales & Stock Controls (UAT, 26 Dec: "This step is not connected to the server yet"): every control saves, and
   is what a sale, an order or a delivery is checked against. */
let app: FastifyInstance, teardown: () => Promise<void>, owner: Db
let OWN = '', FIN = '', WH = '', SAL = ''
const day = (k: number) => new Date(Date.now() + 4 * 3600000 + k * 86400000).toISOString().slice(0, 10)
before(async () => {
  ({ app, teardown, owner } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
})
after(async () => teardown?.())
const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload: object | undefined, cookie: string) => app.inject({ method, url: `/api${url}`, ...(payload ? { payload } : {}), headers: { cookie } })
const ok = async (r: ReturnType<typeof call>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const set = (c: object, cookie = OWN) => call('PUT', '/company/controls', c, cookie)
const controls = async (cookie = OWN) => (await ok(call('GET', '/company', undefined, cookie))).controls
let n = 0
const customer = async (more: object = {}) => (await ok(call('POST', '/customers', { name: `Controls Customer ${++n}`, city: 'Dubai', creditDays: 0, ...more }, OWN))).id as string
const order = (customerId: string, line: object = {}, wh = 'WH-DXB-MAIN') => call('POST', '/sales-orders', { customerId, wh, lines: [{ sku: 'LED-12', qty: 1, unitPrice: '30', ...line }] }, SAL)
const confirm = (id: string, body: object = {}, cookie = SAL) => call('POST', `/sales-orders/${id}/confirm`, body, cookie)
const late = async (days: number, more: object = {}) => { const c = await customer(more); await ok(call('POST', '/sales-invoices', { customerId: c, wh: 'WH-DXB-MAIN', date: day(-days), lines: [{ sku: 'LED-12', qty: 1 }] }, OWN)); return c }

test('a company that never set them works as before, and every signed-in role reads the same controls', async () => {
  for (const c of [OWN, FIN, WH, SAL]) assert.deepEqual(await controls(c), { bottomPrice: 'block', creditDays: 'off', graceDays: 0, maxLineDiscount: 100, customerRisk: 'warn', freezeAfter: 60, creditLimit: 'hold', negativeStock: 'block' })
})

test('each control saves on its own, keeps the others, is in the audit log, and only an administrator may change them', async () => {
  for (const c of [FIN, WH, SAL]) assert.equal((await set({ graceDays: 5 }, c)).statusCode, 403)
  for (const [k, v] of Object.entries({ bottomPrice: 'warn', creditDays: 'warn', graceDays: 7, maxLineDiscount: 12.5, customerRisk: 'block', creditLimit: 'warn', negativeStock: 'allow' })) {
    const was = await controls(); await ok(set({ [k]: v })); assert.deepEqual(await controls(), { ...was, [k]: v })
  }
  for (const bad of [{ graceDays: -1 }, { graceDays: 2.5 }, { graceDays: 121 }, { maxLineDiscount: 101 }, { creditDays: 'maybe' }, { other: 1 }]) assert.equal((await set(bad)).statusCode, 400, JSON.stringify(bad))
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM audit_log WHERE entity='company_controls'`)).rows[0].n, 7)
  await ok(set({ bottomPrice: 'block', creditDays: 'off', graceDays: 0, maxLineDiscount: 100, customerRisk: 'warn', creditLimit: 'hold', negativeStock: 'block' }))
})

test('changing the industry or the theme keeps the controls', async () => {
  await ok(set({ graceDays: 9 }))
  await ok(call('PUT', '/company/theme', { theme: 'teal' }, OWN))
  assert.equal((await controls()).graceDays, 9); await ok(set({ graceDays: 0 }))
})

test('highest line discount: more is refused on a quotation, an order and an invoice; an older quotation still converts', async () => {
  const c = await customer()
  const q = await ok(call('POST', '/quotations', { customerId: c, branchId: 'BR-DXB', validUntil: day(20), lines: [{ sku: 'LED-12', qty: 2, unitPrice: '40', discountPct: '20' }] }, SAL))
  await ok(set({ maxLineDiscount: 10 }))
  const over = await order(c, { discountPct: '10.5' }); assert.equal(over.statusCode, 409); assert.match(over.json().message, /10\.5% is above the highest allowed, 10%/)
  assert.equal((await order(c, { qty: 2, discount: '7' })).statusCode, 409, 'the same given as an amount')
  assert.equal((await call('POST', '/sales-invoices', { customerId: c, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '40', discountPct: '15' }] }, OWN)).statusCode, 409)
  await ok(order(c, { discountPct: '10' }))
  await ok(call('POST', `/quotations/${q.id}/convert`, { wh: 'WH-DXB-MAIN' }, SAL))
  await ok(set({ maxLineDiscount: 100 }))
})

test('bottom price: refused, allowed with the form flagging it, or not checked', async () => {
  const c = await customer({ allowedCurrencies: ['AED', 'USD'] })
  await ok(call('POST', '/items', { sku: 'FLOOR-1', name: 'Bottom price item', brand: 'Generic', uom: 'PCS', salePrice: '100', minPrice: '80' }, OWN))
  const sell = () => order(c, { sku: 'FLOOR-1', unitPrice: '70' }), abroad = () => call('POST', '/quotations', { customerId: c, branchId: 'BR-DXB', validUntil: day(20), fx: { currency: 'USD', rate: '3.6725' }, lines: [{ sku: 'FLOOR-1', qty: 1, unitPrice: '15' }] }, SAL)
  assert.equal((await sell()).statusCode, 409); assert.equal((await abroad()).statusCode, 409)
  await ok(set({ bottomPrice: 'warn' })); await ok(sell()); await ok(abroad())
  await ok(set({ bottomPrice: 'off' })); await ok(sell())
  await ok(set({ bottomPrice: 'block' })); assert.equal((await sell()).statusCode, 409)
})

test('credit days: hold keeps the order for Finance to release, refuse cannot be released, warn goes ahead, grace days count', async () => {
  const c = await late(20)
  const first = await ok(order(c)); await ok(confirm(first.id)) // off: as before
  await ok(set({ creditDays: 'hold' }))
  const so = await ok(order(c)), held = await confirm(so.id)
  assert.equal(held.statusCode, 409); assert.equal(held.json().error, 'credit_limit'); assert.match(held.json().message, /past their credit days.*20 days after its due date/)
  assert.equal((await ok(call('GET', `/sales-orders/${so.id}`, undefined, SAL))).creditHeld, true)
  assert.equal((await confirm(so.id, { release: 'Cheque promised' })).statusCode, 403)
  assert.equal((await ok(confirm(so.id, { release: 'Cheque received' }, FIN))).status, 'confirmed')
  const direct = await call('POST', '/sales-invoices', { customerId: c, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, OWN)
  assert.equal(direct.statusCode, 409); assert.match(direct.json().message, /Raise a sales order instead/)
  await ok(set({ creditDays: 'block' }))
  const no = await ok(order(c)), refused = await confirm(no.id); assert.equal(refused.json().error, 'credit_days')
  assert.equal((await confirm(no.id, { release: 'Cheque received' }, FIN)).statusCode, 409)
  assert.equal((await ok(call('GET', `/sales-orders/${no.id}`, undefined, SAL))).creditHeld, false)
  await ok(set({ graceDays: 20 })); await ok(confirm(no.id)) // 20 days late is inside 20 days of grace
  await ok(set({ graceDays: 19, creditDays: 'warn' }))
  assert.match((await ok(confirm((await ok(order(c))).id))).creditWarning, /past their credit days/)
  assert.equal((await ok(confirm((await ok(order(await customer()))).id))).creditWarning, undefined, 'nothing overdue, nothing said')
  await ok(set({ graceDays: 0, creditDays: 'off' }))
})

test('credit limit: hold, refuse, warn and off; the same rule shows in Process Setup and an order in progress keeps its own', async () => {
  const c = await customer({ creditLimit: '50' }), big = { qty: 5 }
  const old = await ok(order(c, big))
  await ok(set({ creditLimit: 'block' }))
  const setupRule = async () => { const s = await ok(call('GET', '/process/setup', undefined, OWN)); return JSON.stringify(s).includes('"creditLimit":"refuse"') }
  assert.ok(await setupRule())
  const so = await ok(order(c, big)), r = await confirm(so.id); assert.equal(r.statusCode, 409); assert.equal(r.json().error, 'credit_refused')
  assert.equal((await confirm(so.id, { release: 'Owner agreed' }, FIN)).statusCode, 409, 'refused means refused')
  assert.equal((await confirm(old.id)).json().error, 'credit_limit', 'saved under Hold: still held')
  await ok(confirm(old.id, { release: 'Owner agreed' }, FIN))
  await ok(set({ creditLimit: 'warn' })); assert.match((await ok(confirm((await ok(order(c, big))).id))).creditWarning, /over their credit limit/)
  assert.match((await ok(call('POST', '/sales-invoices', { customerId: c, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, OWN))).creditWarning, /over their credit limit/)
  await ok(set({ creditLimit: 'off' })); assert.equal((await ok(confirm((await ok(order(c, big))).id))).creditWarning, undefined)
  await ok(set({ creditLimit: 'hold' })); assert.equal((await confirm((await ok(order(c, big))).id)).json().error, 'credit_limit')
})

test('negative stock: a delivery beyond the stock is refused, then allowed for the Owner', async () => {
  const c = await customer(), sell = () => call('POST', '/sales-invoices', { customerId: c, wh: 'WH-SHJ', deliver: true, lines: [{ sku: 'LED-12', qty: 900 }] }, OWN)
  assert.equal((await sell()).statusCode, 409); await ok(set({ negativeStock: 'allow' })); await ok(sell()); await ok(set({ negativeStock: 'block' })); assert.equal((await sell()).statusCode, 409)
})

test('a draft being worked on in Process Setup is kept, with the control in it; one that changes the rule itself is left alone', async () => {
  const tpl = async () => (await owner.query(`SELECT id FROM process_template WHERE flow='sales' AND scope_kind='company' AND company_id='marwa'`)).rows[0].id as string
  const rows = async () => (await owner.query(`SELECT status, version_no, definition FROM process_version WHERE template_id=$1 AND company_id='marwa' ORDER BY version_no`, [await tpl()])).rows
  const live = (await rows()).find(r => r.status === 'published').definition
  await ok(call('PUT', `/process/templates/${await tpl()}/draft`, { definition: { ...live, rules: { ...live.rules, partialDelivery: false } } }, OWN))
  await ok(set({ creditLimit: 'warn' }))
  let r = await rows(); const d = r.find(x => x.status === 'draft'), p = r.find(x => x.status === 'published')
  assert.equal(d.definition.rules.partialDelivery, false); assert.equal(d.definition.rules.creditLimit, 'warn'); assert.ok(d.version_no > p.version_no)
  assert.notEqual(p.definition.rules.partialDelivery, false); assert.equal(p.definition.rules.creditLimit, 'warn')
  await ok(call('PUT', `/process/templates/${await tpl()}/draft`, { definition: { ...d.definition, rules: { ...d.definition.rules, creditLimit: 'off' } } }, OWN))
  await ok(set({ creditLimit: 'hold' })); r = await rows()
  assert.equal(r.find(x => x.status === 'draft').definition.rules.creditLimit, 'off')
  assert.equal(r.filter(x => x.status === 'published').length, 1)
})

test('a branch with its own rule is named, and keeps it', async () => {
  const t = await ok(call('POST', '/process/templates', { flow: 'sales', scopeKind: 'branch', branchId: 'BR-SHJ' }, OWN))
  await ok(call('PUT', `/process/templates/${t.id}/draft`, { definition: { rules: { creditLimit: 'off' } } }, OWN)); await ok(call('POST', `/process/templates/${t.id}/publish`, { note: 'Sharjah has no limit' }, OWN))
  assert.equal((await controls()).own.creditLimit.length, 1)
  const c = await customer({ creditLimit: '50' })
  await ok(confirm((await ok(call('POST', '/sales-orders', { customerId: c, wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 5, unitPrice: '30' }] }, OWN))).id, {}, OWN))
  assert.equal((await confirm((await ok(order(c, { qty: 5 }))).id)).json().error, 'credit_limit')
})
