// Financial review 9 Dec: a save sent twice is posted once (Idempotency-Key), and one advance cannot be applied twice
// when two invoices or bills of the same party are settled at the same moment.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', FIN2 = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'layla'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; FIN2 = c[2]!
})
after(async () => teardown?.())

type Res = { statusCode: number; body: string; headers: Record<string, unknown>; json: () => any }
const send = (url: string, payload: object, cookie: string, key?: string) =>
  app.inject({ method: 'POST', url, payload, headers: { cookie, ...(key ? { 'idempotency-key': key } : {}) } }) as unknown as Promise<Res>
const ok = async (r: Promise<Res>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const count = async (sql: string, args: unknown[]) => Number((await owner.query(sql, args)).rows[0].n)
const receipts = (ref: string) => count(`SELECT count(*) AS n FROM customer_receipt WHERE company_id='marwa' AND reference=$1`, [ref])
const journalsFor = (table: string, ref: string) => count(`SELECT count(*) AS n FROM journal j JOIN ${table} r ON r.company_id=j.company_id AND r.id=j.source_id WHERE j.company_id='marwa' AND r.reference=$1`, [ref])
const advance = async (party: string, kind: 'customer' | 'supplier') => (await owner.query(
  `SELECT COALESCE(sum(${kind === 'customer' ? 'l.credit - l.debit' : 'l.debit - l.credit'}), 0)::numeric(18,2)::text AS v FROM journal_line l
     JOIN account a ON a.company_id=l.company_id AND a.code=l.account AND a.purpose=$2 WHERE l.company_id='marwa' AND l.party_id=$1`,
  [party, kind === 'customer' ? 'customer_advance' : 'supplier_advance'])).rows[0].v as string

test('the same receipt sent twice with one save key is posted once; the repeat gets the first answer', async () => {
  const body = { customerId: 'c3', bankAccount: '1110', amount: '250', branchId: 'BR-SHJ', reference: 'ONCE-1' }
  const a = await send('/api/customer-receipts', body, FIN, 'key-once-0001')
  const b = await send('/api/customer-receipts', body, FIN, 'key-once-0001')
  assert.equal(a.statusCode, 200, a.body)
  assert.equal(b.statusCode, 200, b.body)
  assert.equal(b.headers['idempotent-replay'], 'true')
  assert.equal(b.json().docNo, a.json().docNo)
  assert.equal(await receipts('ONCE-1'), 1)
  assert.equal(await journalsFor('customer_receipt', 'ONCE-1'), 1, 'one journal')
})

test('the same save arriving twice at the same moment is posted once', async () => {
  const body = { customerId: 'c3', bankAccount: '1110', amount: '75.50', branchId: 'BR-SHJ', reference: 'ONCE-2' }
  const rs = await Promise.all([send('/api/customer-receipts', body, FIN, 'key-once-0002'), send('/api/customer-receipts', body, FIN, 'key-once-0002')])
  assert.ok(rs.some(r => r.statusCode === 200), rs.map(r => r.body).join(' | '))
  for (const r of rs) assert.ok(r.statusCode === 200 || (r.statusCode === 409 && r.json().error === 'in_progress'), r.body)
  assert.equal(await receipts('ONCE-2'), 1)
})

test('a save key used again with a different body is refused, and nothing is posted', async () => {
  await ok(send('/api/customer-receipts', { customerId: 'c3', bankAccount: '1110', amount: '10', branchId: 'BR-SHJ', reference: 'ONCE-3' }, FIN, 'key-once-0003'))
  const r = await send('/api/customer-receipts', { customerId: 'c3', bankAccount: '1110', amount: '11', branchId: 'BR-SHJ', reference: 'ONCE-3' }, FIN, 'key-once-0003')
  assert.equal(r.statusCode, 409, r.body)
  assert.match(r.json().message, /different request/)
  assert.equal(await receipts('ONCE-3'), 1)
})

test('a save that fails gives its key back: a retry is checked again, not refused as still running', async () => {
  const inv = await ok(send('/api/sales-invoices', { customerId: 'c3', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '100' }] }, OWN))
  const body = { customerId: 'c3', bankAccount: '1110', amount: '500', reference: 'ONCE-4', allocations: [{ invoiceId: inv.id, amount: '400' }] }
  const a = await send('/api/customer-receipts', body, FIN, 'key-once-0004')
  assert.equal(a.statusCode, 409, a.body)
  assert.match(a.json().message, /outstanding/)
  const b = await send('/api/customer-receipts', body, FIN, 'key-once-0004')
  assert.equal(b.statusCode, 409)
  assert.match(b.json().message, /outstanding/, 'the same business answer, not "still being processed"')
  assert.equal(await receipts('ONCE-4'), 0)
})

test('save keys belong to their user; without a key a save works as before; a bad key is refused', async () => {
  const body = { customerId: 'c3', bankAccount: '1110', amount: '5', branchId: 'BR-SHJ', reference: 'ONCE-5' }
  await ok(send('/api/customer-receipts', body, FIN, 'key-once-0005'))
  await ok(send('/api/customer-receipts', body, OWN, 'key-once-0005'))
  assert.equal(await receipts('ONCE-5'), 2, 'another user with the same key is a different save')
  await ok(send('/api/customer-receipts', body, FIN))
  await ok(send('/api/customer-receipts', body, FIN))
  assert.equal(await receipts('ONCE-5'), 4, 'no key: each request is its own save, as before')
  const bad = await send('/api/customer-receipts', body, FIN, 'x y')
  assert.equal(bad.statusCode, 400)
  assert.equal(await receipts('ONCE-5'), 4)
})

test('a repeat after signing in again (a new session of the same user) still gets the first answer', async () => {
  const body = { customerId: 'c3', bankAccount: '1110', amount: '6', branchId: 'BR-SHJ', reference: 'ONCE-6' }
  const a = await ok(send('/api/customer-receipts', body, OWN, 'key-once-0006'))
  const b = await send('/api/customer-receipts', body, FIN2, 'key-once-0006')
  assert.equal(b.statusCode, 200)
  assert.equal(b.json().docNo, a.docNo)
  assert.equal(await receipts('ONCE-6'), 1)
})

test('two invoices of one customer applied together use the advance once', async () => {
  await ok(send('/api/customer-receipts', { customerId: 'c4', bankAccount: '1110', amount: '100', branchId: 'BR-SHJ', reference: 'ADV-RACE' }, FIN))
  const start = await advance('c4', 'customer')
  const i1 = await ok(send('/api/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '200' }] }, OWN))
  const i2 = await ok(send('/api/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '200' }] }, OWN))
  const rs = await Promise.all([send(`/api/sales-invoices/${i1.id}/apply-advance`, {}, FIN), send(`/api/sales-invoices/${i2.id}/apply-advance`, {}, FIN)])
  const applied = rs.filter(r => r.statusCode === 200).reduce((s, r) => s + Number(r.json().amount), 0)
  assert.equal(applied.toFixed(2), Number(start).toFixed(2), rs.map(r => r.body).join(' | '))
  for (const r of rs) assert.ok(r.statusCode === 200 || r.statusCode === 409, r.body)
  assert.equal(await advance('c4', 'customer'), '0.00', 'the advance is used up, never below zero')
  const paid = await count(`SELECT sum(paid) AS n FROM sales_invoice WHERE company_id='marwa' AND id = ANY($1)`, [[i1.id, i2.id]])
  assert.equal(paid.toFixed(2), Number(start).toFixed(2), 'the invoices are cleared by exactly the advance')
})

test('two bills of one supplier applied together use our advance once', async () => {
  await ok(send('/api/supplier-payments', { supplierId: 's3', bankAccount: '1110', amount: '300', branchId: 'BR-AUH' }, FIN))
  const start = await advance('s3', 'supplier')
  assert.ok(Number(start) >= 300)
  const b1 = await ok(send('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'RACE-1', branchId: 'BR-AUH', lines: [{ account: '6100', description: 'Rent', unitPrice: Number(start) }] }, FIN))
  const b2 = await ok(send('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'RACE-2', branchId: 'BR-AUH', lines: [{ account: '6100', description: 'Rent', unitPrice: Number(start) }] }, FIN))
  const rs = await Promise.all([send(`/api/purchase-bills/${b1.id}/apply-advance`, {}, FIN), send(`/api/purchase-bills/${b2.id}/apply-advance`, {}, FIN)])
  const applied = rs.filter(r => r.statusCode === 200).reduce((s, r) => s + Number(r.json().amount), 0)
  assert.equal(applied.toFixed(2), Number(start).toFixed(2), rs.map(r => r.body).join(' | '))
  assert.equal(await advance('s3', 'supplier'), '0.00')
})

test('an advance document and the invoice "Apply advance" used together, with a refund at the same time, never take more than is held', async () => {
  const start = Number(await advance('c5', 'customer'))
  const adv = await ok(send('/api/customer-advances', { partyId: 'c5', amount: '150', bankAccount: '1110', branchId: 'BR-SHJ', ref: 'RACE-MIX' }, FIN))
  const held = start + 150
  const i1 = await ok(send('/api/sales-invoices', { customerId: 'c5', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 1, unitPrice: String(held) }] }, OWN))
  const i2 = await ok(send('/api/sales-invoices', { customerId: 'c5', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 1, unitPrice: String(held) }] }, OWN))
  const rs = await Promise.all([
    send(`/api/customer-advances/${adv.id}/apply`, { docId: i1.id, amount: '150' }, FIN),
    send(`/api/sales-invoices/${i2.id}/apply-advance`, {}, FIN),
    send(`/api/customer-advances/${adv.id}/refund`, { amount: '150', bankAccount: '1110', reason: 'Order cancelled' }, FIN),
  ])
  for (const r of rs) assert.ok(r.statusCode === 200 || r.statusCode === 409, r.body)
  assert.ok(Number(await advance('c5', 'customer')) >= 0, `advance left ${await advance('c5', 'customer')}; answers ${rs.map(r => r.statusCode).join(',')}`)
})
