import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// Client feedback 16 Dec: the customer's LPO number on the sales order, a deposit collected from the sales order with
// optional VAT, and an advance paid from the purchase order. The money is checked in the ledger and on the VAT return.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', WH = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!; WH = c[3]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const linesOf = async (sourceId: string, type?: string) => (await owner.query(`SELECT l.account, l.debit::float AS dr, l.credit::float AS cr FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id
  WHERE j.company_id='marwa' AND j.source_id=$1 AND ($2::text IS NULL OR j.source_type=$2) ORDER BY l.account, l.debit`, [sourceId, type ?? null])).rows as { account: string; dr: number; cr: number }[]
const today = new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10)
const vatReturn = () => ok(get(`/api/reports/vat-return?from=${today.slice(0, 8)}01&to=${today}`, OWN))

test('sales order: the customer LPO number is kept, changed with the order, and goes on its invoice', async () => {
  const so = await ok(send('/api/sales-orders', { customerId: 'c3', wh: 'WH-DXB-MAIN', customerRef: 'LPO-7781', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '100' }] }, SAL))
  await ok(send(`/api/sales-orders/${so.id}/confirm`, {}, SAL))
  let o = await ok(get(`/api/sales-orders/${so.id}`, SAL))
  assert.equal(o.customerRef, 'LPO-7781')
  const amended = await ok(send(`/api/sales-orders/${so.id}/amend`, { lines: [{ sku: 'LED-12', qty: 3, unitPrice: '100' }], version: o.version, customerRef: 'LPO-7781-R1' }, SAL))
  assert.ok(amended)
  o = await ok(get(`/api/sales-orders/${so.id}`, SAL))
  assert.equal(o.customerRef, 'LPO-7781-R1')
  // left out on a change: kept as it was
  await ok(send(`/api/sales-orders/${so.id}/amend`, { lines: [{ sku: 'LED-12', qty: 2, unitPrice: '100' }], version: o.version }, SAL))
  o = await ok(get(`/api/sales-orders/${so.id}`, SAL))
  assert.equal(o.customerRef, 'LPO-7781-R1')
  const inv = await ok(send(`/api/sales-orders/${so.id}/invoice`, { date: today, deliver: true }, OWN))
  assert.equal((await ok(get(`/api/sales-invoices/${inv.id}`, OWN))).customerRef, 'LPO-7781-R1')
  // too long is refused
  assert.equal((await send('/api/sales-orders', { customerId: 'c3', wh: 'WH-DXB-MAIN', customerRef: 'x'.repeat(61), lines: [{ sku: 'LED-12', qty: 1, unitPrice: '100' }] }, SAL)).statusCode, 400)
})

let so = '', dep = '', plainDep = ''
test('deposit with VAT on a sales order: Dr bank 1,050, Cr customer advance 1,050; VAT 50 due now (Dr 1415, Cr VAT Output)', async () => {
  const before = await vatReturn()
  so = (await ok(send('/api/sales-orders', { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 20, unitPrice: '100' }] }, OWN))).id
  await ok(send(`/api/sales-orders/${so}/confirm`, {}, OWN))
  // sales may not receive money; VAT only on a customer deposit
  assert.equal((await send('/api/customer-advances', { partyId: 'c2', orderId: so, amount: '1050', bankAccount: '1110', withVat: true }, SAL)).statusCode, 403)
  assert.equal((await send('/api/supplier-advances', { partyId: 's3', amount: '100', bankAccount: '1110', branchId: 'BR-DXB', withVat: true }, FIN)).statusCode, 400)
  const a = await ok(send('/api/customer-advances', { partyId: 'c2', orderId: so, amount: '1050', bankAccount: '1110', withVat: true, ref: 'TT 1', note: 'Deposit' }, FIN))
  dep = a.id
  assert.equal(a.vat, '50.00'); assert.equal(a.vatLeft, '50.00'); assert.equal(a.orderId, so)
  assert.deepEqual((await linesOf(a.id)).map(l => [l.account, l.dr, l.cr]), [['1110', 1050, 0], ['1415', 50, 0], ['2170', 0, 1050], ['2200', 0, 50]])
  const after = await vatReturn()
  assert.equal(Number(after.box8.vat) - Number(before.box8.vat), 50)
  assert.equal(Number(after.box8.amount) - Number(before.box8.amount), 1000)
  assert.equal(after.ledger.agrees, before.ledger.agrees)
  // without VAT: as before, no VAT lines
  const plain = await ok(send('/api/customer-advances', { partyId: 'c2', orderId: so, amount: '100', bankAccount: '1110' }, FIN))
  plainDep = plain.id
  assert.equal(plain.vat, '0.00')
  assert.deepEqual((await linesOf(plain.id)).map(l => l.account), ['1110', '2170'])
})

test('deposit set against the invoice in part, the rest refunded: its VAT is taken back in proportion, exactly once', async () => {
  const before = await vatReturn()
  // the order's own deposits are kept off this invoice (client 26 Dec: they go against it by themselves otherwise)
  const inv = await ok(send(`/api/sales-orders/${so}/invoice`, { date: today, deliver: true, advances: [{ id: dep, amount: '0' }, { id: plainDep, amount: 0 }] }, OWN)) // 2,000 + 100 VAT
  const a1 = await ok(send(`/api/customer-advances/${dep}/apply`, { docId: inv.id, amount: '630' }, FIN))
  assert.equal(a1.vatLeft, '20.00') // 50 × 630 / 1050 = 30 taken back
  const app1 = (await owner.query(`SELECT id FROM advance_application WHERE company_id='marwa' AND doc_no=$1`, [a1.applicationNo])).rows[0]!.id as string
  assert.deepEqual((await linesOf(app1)).map(l => [l.account, l.dr, l.cr]), [['1200', 0, 630], ['1415', 0, 30], ['2170', 630, 0], ['2200', 30, 0]])
  const r = await ok(send(`/api/customer-advances/${dep}/refund`, { amount: '420', bankAccount: '1110', reason: 'Order reduced' }, FIN))
  assert.equal(r.left, '0.00'); assert.equal(r.vatLeft, '0.00')
  const refundLines = (await linesOf(dep, 'customer_advance')).filter(l => l.account === '1415' && l.cr > 0)
  assert.deepEqual(refundLines.map(l => l.cr), [20])
  // 1415 is back to nothing for this deposit; the return took back 30 + 20 of its 50
  const held = (await owner.query(`SELECT COALESCE(sum(l.debit - l.credit),0)::float AS b FROM journal_line l WHERE l.company_id='marwa' AND l.account='1415'`)).rows[0]!.b
  assert.equal(held, 0)
  const after = await vatReturn()
  assert.equal(Math.round((Number(after.box8.vat) - Number(before.box8.vat)) * 100) / 100, 100 - 50) // the invoice's 100, less the deposit's 50
  assert.equal(after.ledger.agrees, before.ledger.agrees)
})

test('"Apply advance" on the invoice takes back the VAT of a deposit with VAT too', async () => {
  const s = (await ok(send('/api/sales-orders', { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 5, unitPrice: '100' }] }, OWN))).id
  await ok(send(`/api/sales-orders/${s}/confirm`, {}, OWN))
  // the earlier plain 100 deposit is used first (oldest first), then this one
  const d = await ok(send('/api/customer-advances', { partyId: 'c2', orderId: s, amount: '210', bankAccount: '1110', withVat: true }, FIN))
  assert.equal(d.vat, '10.00')
  const inv = await ok(send(`/api/sales-orders/${s}/invoice`, { date: today, deliver: true, advances: [{ id: d.id, amount: '0' }] }, OWN)) // 525
  const x = await ok(send(`/api/sales-invoices/${inv.id}/apply-advance`, {}, FIN))
  assert.equal(x.amount, '310.00')
  const aid = (await owner.query(`SELECT id FROM advance_application WHERE company_id='marwa' AND doc_no=$1`, [x.docNo])).rows[0]!.id as string
  assert.deepEqual((await linesOf(aid)).filter(l => ['1415', '2200'].includes(l.account)).map(l => [l.account, l.dr, l.cr]), [['1415', 0, 10], ['2200', 10, 0]])
  const after = (await ok(get('/api/customer-advances', FIN))).find((a: { id: string }) => a.id === d.id)
  assert.equal(after.vatLeft, '0.00')
})

test('advance paid from a purchase order: against that order, capped at its value; the warehouse may not pay', async () => {
  const po = (await ok(send('/api/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: 10, unitPrice: '25' }] }, FIN))).id // 262.50
  await ok(send(`/api/purchase-orders/${po}/confirm`, {}, FIN))
  assert.equal((await send('/api/supplier-advances', { partyId: 's3', orderId: po, amount: '50', bankAccount: '1110' }, WH)).statusCode, 403)
  assert.equal((await send('/api/supplier-advances', { partyId: 's3', orderId: po, amount: '262.51', bankAccount: '1110' }, FIN)).statusCode, 409)
  const a = await ok(send('/api/supplier-advances', { partyId: 's3', orderId: po, amount: '100', bankAccount: '1110', recoveryPct: 100 }, FIN))
  assert.equal(a.orderId, po); assert.equal(a.vat, '0.00')
  assert.deepEqual((await linesOf(a.id)).map(l => [l.account, l.dr, l.cr]), [['1110', 0, 100], ['1280', 100, 0]])
})
