/* 25 Dec: a customer's list of allowed currencies. With no list only the billing currency goes (client, 26 Dec). With a list, a new quotation,
 * order, delivery note, direct invoice or deal may only be in one of them (the billing currency always counts); what exists
 * already goes on in the currency it has, to the last receipt.
 * Layla (Owner), Arjun (Finance), Aisha (Sales, Dubai and Abu Dhabi), Yousuf (Warehouse, Sharjah), Omar (Branch Manager, Dubai). */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { today } from '../src/stock.js'
import { setup, login, PW } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
type R = Record<string, any>
const C: Record<string, string> = {}
const req = (method: 'GET' | 'POST' | 'PUT', url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const no = async (r: ReturnType<typeof req>, status: number, re?: RegExp) => { const x = await r; assert.equal(x.statusCode, status, x.body); if (re) assert.match(x.body, re) }
const fx = (currency: string, rate = currency === 'AED' ? '1' : '4') => ({ fx: { currency, rate } })
const line = { sku: 'LED-12', qty: '2', unitPrice: '100' }
const doc = (customerId: string, more: object = {}) => ({ customerId, wh: 'WH-DXB-MAIN', date: today(), lines: [line], ...more })
const quote = (customerId: string, more: object = {}) => ({ customerId, branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', date: today(), validDays: 30, lines: [line], ...more })
const deal = (customerId: string, more: object = {}) => ({ title: 'Fit-out', customerId, expectedClose: '2027-06-30', wh: 'WH-DXB-MAIN', lines: [line], ...more })
let n = 0
const customer = (extra: object = {}, who = 'aisha') => ok(req('POST', '/customers', who, { name: `Currency Customer ${++n}`, currency: 'EUR', creditDays: 30, ...extra }))
const change = async (id: string, extra: object, who = 'aisha') => { const cur = await ok(req('GET', `/customers/${id}`, who)); return req('PUT', `/customers/${id}`, who, { ...cur, ...extra }) }
const REFUSED = /not sold to in GBP\. Allowed currencies: EUR, USD\./

before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const u of ['layla', 'arjun', 'aisha', 'yousuf']) C[u] = await login(app, `${u}@marwacoast.example`)
  const r = await ok(req('POST', '/users', 'layla', { email: 'omar@marwacoast.example', name: 'Omar Farouk', roleId: 'branch_manager', branches: ['BR-DXB'], password: PW }))
  await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [r.id]); C.omar = await login(app, 'omar@marwacoast.example')
  for (const [currency, rate] of [['EUR', '4'], ['USD', '3.6725'], ['GBP', '4.7']]) await ok(req('PUT', '/fx-rates', 'arjun', { currency, date: today(), rate }))
})
after(async () => teardown?.())

test('no list: only the billing currency goes, and existing customers have none', async () => {
  const c = await customer()
  assert.deepEqual(c.allowedCurrencies, [])
  for (const cur of ['AED', 'USD', 'GBP']) await no(req('POST', '/sales-orders', 'aisha', doc(c.id, fx(cur))), 409, new RegExp(`not sold to in ${cur}\\. Allowed currencies: EUR\\.`))
  for (const more of [fx('EUR'), {}]) assert.equal((await ok(req('POST', '/sales-orders', 'aisha', doc(c.id, more)))).currency, 'EUR')
  const home = await customer({ currency: 'AED' }); assert.equal((await ok(req('POST', '/sales-orders', 'aisha', doc(home.id)))).currency ?? 'AED', 'AED')
  await no(req('POST', '/quotations', 'aisha', quote(home.id, fx('USD'))), 409, /not sold to in USD\. Allowed currencies: AED\./)
  assert.equal((await owner.query('SELECT count(*)::int AS n FROM party WHERE cardinality(allowed_currencies) > 0')).rows[0].n, 0)
})

test('the list: billing currency first and always in it, no doubles, only currencies on the master, suppliers have one too', async () => {
  const c = await customer({ allowedCurrencies: ['usd', 'USD'] })
  assert.deepEqual(c.allowedCurrencies, ['EUR', 'USD'])
  await no(change(c.id, { allowedCurrencies: ['XXZ'] }), 400)
  await no(change(c.id, { allowedCurrencies: ['US'] }), 400)
  const { allowedCurrencies: _a, ...rest } = await ok(req('GET', `/customers/${c.id}`, 'aisha'))
  assert.deepEqual((await ok(req('PUT', `/customers/${c.id}`, 'aisha', { ...rest, contact: 'Lena' }))).allowedCurrencies, ['EUR', 'USD'], 'left out = unchanged')
  assert.deepEqual((await ok(change(c.id, { currency: 'SAR' }) as never)).allowedCurrencies, ['SAR', 'EUR', 'USD'], 'a new billing currency joins the list')
  assert.deepEqual((await ok(change(c.id, { allowedCurrencies: [] }) as never)).allowedCurrencies, [])
  assert.deepEqual((await ok(change(c.id, { allowedCurrencies: ['SAR'] }) as never)).allowedCurrencies, ['SAR'], 'the billing currency alone')
  const s = await ok(req('POST', '/suppliers', 'layla', { name: 'Supplier with a list', currency: 'EUR', allowedCurrencies: ['USD'] }))
  assert.deepEqual(s.allowedCurrencies, ['EUR', 'USD'])
})

test('every role that may save a customer may set it; the storekeeper may not', async () => {
  const c = await customer()
  for (const who of ['layla', 'aisha', 'omar']) { assert.deepEqual((await ok(change(c.id, { allowedCurrencies: ['USD'] }, who) as never)).allowedCurrencies, ['EUR', 'USD'], who); await ok(change(c.id, { allowedCurrencies: [] }, who) as never) }
  await no(req('PUT', `/customers/${c.id}`, 'yousuf', { ...c, allowedCurrencies: ['USD'] }), 403)
})

test('new documents: refused outside the list, taken inside it, in the billing currency when none is given', async () => {
  const c = await customer({ allowedCurrencies: ['USD'] })
  for (const [url, body] of [['/quotations', quote], ['/sales-orders', doc], ['/sales-invoices', doc], ['/delivery-notes', doc], ['/deals', deal]] as const) {
    const who = url === '/delivery-notes' ? 'layla' : 'aisha'
    await no(req('POST', url, who, body(c.id, fx('GBP'))), 409, REFUSED)
    await no(req('POST', url, who, body(c.id, fx('AED'))), 409, /not sold to in AED/)
    await ok(req('POST', url, who, body(c.id, fx('USD'))))
    await ok(req('POST', url, who, body(c.id, fx('EUR'))))
    if (url !== '/deals') await ok(req('POST', url, who, body(c.id)))
  }
  const so = await ok(req('POST', '/sales-orders', 'aisha', doc(c.id))); assert.equal(so.currency, 'EUR')
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM sales_order WHERE customer_id=$1 AND (currency IS NULL OR currency NOT IN ('EUR','USD'))`, [c.id])).rows[0].n, 0, 'nothing of a refused document stays')
})

test('service and non-stock lines, and another branch, follow the same list', async () => {
  const c = await customer({ allowedCurrencies: ['USD'] })
  const svc = await ok(req('POST', '/items', 'layla', { name: 'Site survey', uom: 'PCS', kind: 'service', salePrice: '250' })), non = await ok(req('POST', '/items', 'layla', { name: 'Cable ties', uom: 'PCS', kind: 'nonstock', salePrice: '5' }))
  const lines = [{ sku: svc.sku, qty: '1', unitPrice: '250' }, { sku: non.sku, qty: '3', unitPrice: '5' }]
  await no(req('POST', '/sales-orders', 'aisha', { ...doc(c.id, fx('GBP')), wh: 'WH-AUH-MUS', lines }), 409, REFUSED)
  assert.equal((await ok(req('POST', '/sales-orders', 'aisha', { ...doc(c.id, fx('USD')), wh: 'WH-AUH-MUS', lines }))).currency, 'USD')
})

test('a document made before the list goes on: edit, submit, accept, deliver in part, invoice, receive', async () => {
  const c = await customer({ allowedCurrencies: ['GBP'] })
  const q = await ok(req('POST', '/quotations', 'aisha', quote(c.id, { ...fx('GBP', '4.7'), draft: true }))), draft = await ok(req('POST', '/sales-orders', 'aisha', doc(c.id, { ...fx('GBP', '4.7') })))
  const d = await ok(req('POST', '/deals', 'aisha', deal(c.id, fx('GBP'))))
  await ok(change(c.id, { allowedCurrencies: ['USD'] }) as never)
  const q2 = await ok(req('PUT', `/quotations/${q.id}`, 'aisha', { ...quote(c.id, fx('GBP', '4.7')), lines: [{ ...line, qty: '4' }], version: q.version }))
  assert.equal(q2.currency, 'GBP')
  await no(req('PUT', `/quotations/${q.id}`, 'aisha', { ...quote(c.id, fx('SAR', '0.98')), version: q2.version }), 409, /not sold to in SAR/)
  assert.equal((await ok(req('PUT', `/sales-orders/${draft.id}`, 'aisha', { ...doc(c.id, fx('GBP', '4.7')), version: draft.version }))).currency, 'GBP')
  const dl = ((await req('GET', '/deals', 'aisha')).json() as R[]).find(x => x.id === d.id)!
  await ok(req('PUT', `/deals/${d.id}`, 'aisha', { ...deal(c.id, fx('GBP')), title: 'Fit-out, phase 2', version: dl.version }))
  assert.equal((await ok(req('POST', '/quotations', 'aisha', quote(c.id, { ...fx('GBP'), dealId: d.id, draft: true })))).currency, 'GBP', 'a quotation from the deal')
  await no(req('POST', '/quotations', 'aisha', quote(c.id, fx('GBP'))), 409, REFUSED)
  // to the end
  const s = await ok(req('POST', `/quotations/${q.id}/submit`, 'aisha', {})); assert.equal(s.status, 'ready')
  const so = await ok(req('POST', `/quotations/${q.id}/convert`, 'aisha', { wh: 'WH-DXB-MAIN' })); assert.equal(so.currency, 'GBP')
  const cur = await ok(req('GET', `/sales-orders/${so.id}`, 'aisha')); if (cur.status === 'draft') await ok(req('POST', `/sales-orders/${so.id}/confirm`, 'aisha', {}))
  await ok(req('POST', `/sales-orders/${so.id}/deliver`, 'layla', { lines: [{ lineNo: 1, qty: '1' }] }))
  const inv = await ok(req('POST', `/sales-orders/${so.id}/invoice`, 'layla', { lines: [{ lineNo: 1, qty: '1' }] }))
  const iv = await ok(req('GET', `/sales-invoices/${inv.id}`, 'arjun')); assert.equal(iv.currency, 'GBP')
  const bank = (await owner.query(`SELECT b.account FROM bank_account b JOIN company c ON c.id=b.company_id WHERE b.currency=c.base_currency LIMIT 1`)).rows[0].account
  await ok(req('POST', '/customer-receipts/foreign', 'arjun', { invoiceId: inv.id, date: today(), bankAccount: bank, amount: '10', rate: '4.7' }))
})

test('a delivery note from a quotation made before the list; a new version of that quotation', async () => {
  const c = await customer({ allowedCurrencies: ['GBP'] })
  const q = await ok(req('POST', '/quotations', 'layla', quote(c.id, fx('GBP')))), v = await ok(req('POST', '/quotations', 'layla', quote(c.id, fx('GBP'))))
  await ok(change(c.id, { allowedCurrencies: ['USD'] }) as never)
  await ok(req('POST', '/delivery-notes', 'layla', doc(c.id, { ...fx('GBP'), quotationId: q.id })))
  await ok(req('POST', `/quotations/${v.id}/sent`, 'layla', { via: 'hand' }))
  await no(req('POST', '/quotations', 'layla', quote(c.id, { ...fx('SAR', '0.98'), revises: v.id })), 409, /not sold to in SAR/)
  assert.equal((await ok(req('POST', '/quotations', 'layla', quote(c.id, { ...fx('GBP'), revises: v.id })))).currency, 'GBP')
})

test('a draft order moved to another customer follows that customer\'s list', async () => {
  const a = await customer({ allowedCurrencies: ['GBP'] }), b = await customer({ allowedCurrencies: ['USD'] })
  const so = await ok(req('POST', '/sales-orders', 'aisha', doc(a.id, fx('GBP'))))
  await no(req('PUT', `/sales-orders/${so.id}`, 'aisha', { ...doc(b.id, fx('GBP')), version: so.version }), 409, REFUSED)
  assert.equal((await ok(req('PUT', `/sales-orders/${so.id}`, 'aisha', { ...doc(b.id, fx('USD')), version: so.version }))).currency, 'USD')
})

test('a currency since switched off may stay on a list, but not be added to one', async () => {
  const c = await customer({ allowedCurrencies: ['OMR'] }), other = await customer()
  await ok(req('PUT', '/currencies/OMR', 'arjun', { active: false }))
  assert.deepEqual((await ok(change(c.id, { contact: 'Lena' }) as never)).allowedCurrencies, ['EUR', 'OMR'])
  await no(change(other.id, { allowedCurrencies: ['OMR'] }), 400)
  await ok(req('PUT', '/currencies/OMR', 'arjun', { active: true }))
})

test('where a changed customer needs approval, the list in use stays until then and the approver reads it in words', async () => {
  const users = (await req('GET', '/users', 'layla')).json() as R[], arjun = users.find(u => String(u.email).startsWith('arjun'))!.id
  const c = await customer()
  await ok(req('GET', '/process/setup', 'layla')) // makes the starting setup
  await ok(req('PUT', '/process/templates/pt-masters/draft', 'layla', { definition: { approvals: [{ id: 'r-c', name: 'customer check', gate: 'customer.save', conditions: {}, levels: [{ name: '', need: 'any', users: [arjun] }] }] } }))
  await ok(req('POST', '/process/templates/pt-masters/publish', 'layla', { note: 'test' }))
  await ok(change(c.id, { allowedCurrencies: ['USD'] }) as never)
  assert.deepEqual((await ok(req('GET', `/customers/${c.id}`, 'aisha'))).allowedCurrencies, [])
  const w = (await ok(req('GET', `/master-approvals/customer/${c.id}`, 'arjun'))).change
  const l = w.lines.find((x: R) => x.label === 'Allowed currencies'); assert.deepEqual([l.from, l.to], ['Billing currency only', 'EUR, USD'])
  await ok(req('POST', `/approvals/${w.requestId}/approve`, 'arjun', {}))
  assert.deepEqual((await ok(req('GET', `/customers/${c.id}`, 'aisha'))).allowedCurrencies, ['EUR', 'USD'])
})

test('the undo script takes the column out and the migration puts it back', async () => {
  await owner.query(await readFile(new URL('../db/undo/296_customer_currencies_undo.sql', import.meta.url), 'utf8'))
  assert.equal((await owner.query(`SELECT 1 FROM information_schema.columns WHERE table_name='party' AND column_name='allowed_currencies'`)).rowCount, 0)
  await owner.query(await readFile(new URL('../migrations/296_customer_currencies.sql', import.meta.url), 'utf8'))
  await customer({ allowedCurrencies: ['USD'] }, 'layla')
})
