import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// Supplier advances and customer advances as their own documents (the two screens that only saved in the demo).
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
type Row = Record<string, string>
const linesOf = async (sourceId: string) => (await owner.query(`SELECT l.account, l.branch_id AS branch, l.party_id AS party, l.debit::float AS dr, l.credit::float AS cr FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id
  WHERE j.company_id='marwa' AND j.source_id=$1 ORDER BY l.account`, [sourceId])).rows as { account: string; branch: string; party: string | null; dr: number; cr: number }[]

/* ---------------- supplier advances ---------------- */
let sadv = '', po = ''
test('supplier advance: finance pays it against an order; Dr Advances to Suppliers, Cr bank; capped at the order value', async () => {
  po = (await ok(send('/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 40, unitPrice: '25' }] }, FIN))).id // 1,000 + VAT = 1,050
  await ok(send(`/api/purchase-orders/${po}/confirm`, {}, FIN))
  const over = await send('/api/supplier-advances', { partyId: 's3', orderId: po, amount: '1050.01', bankAccount: '1110', recoveryPct: 100 }, FIN)
  assert.equal(over.statusCode, 409); assert.match(over.body, /more than the order is worth/)
  const a = await ok(send('/api/supplier-advances', { partyId: 's3', orderId: po, amount: '400', bankAccount: '1110', recoveryPct: 50, note: 'Deposit on import order' }, FIN))
  sadv = a.id
  assert.match(a.docNo, /^SADV-\d{4}-\d{5}$/)
  assert.equal(a.branchId, 'BR-SHJ') // the order's branch
  assert.equal(a.left, '400.00'); assert.equal(a.recoveryPct, '50.00'); assert.ok(a.orderNo)
  assert.deepEqual((await linesOf(a.id)).map(l => [l.account, l.dr, l.cr]), [['1110', 0, 400], ['1280', 400, 0]])
  assert.equal((await ok(get('/api/advances/s3', FIN))).supplier, '400.00')
})

test('supplier advance: refused for sales, warehouse and HR; bad recovery %, missing branch, a bank that is not a bank', async () => {
  const b = { partyId: 's3', amount: '10', bankAccount: '1110', branchId: 'BR-DXB' }
  for (const c of [SAL, WH, HR]) assert.equal((await send('/api/supplier-advances', b, c)).statusCode, 403)
  assert.equal((await send('/api/supplier-advances', { ...b, recoveryPct: 0 }, FIN)).statusCode, 400)
  assert.equal((await send('/api/supplier-advances', { ...b, recoveryPct: 101 }, FIN)).statusCode, 400)
  assert.equal((await send('/api/supplier-advances', { ...b, branchId: undefined }, FIN)).statusCode, 400)
  assert.equal((await send('/api/supplier-advances', { ...b, bankAccount: '6100' }, FIN)).statusCode, 400)
  assert.equal((await send('/api/supplier-advances', { ...b, amount: '0' }, FIN)).statusCode, 400)
})

test('supplier advances list: finance and warehouse (procurement view, own branch) see it; sales and HR do not', async () => {
  assert.ok(((await ok(get('/api/supplier-advances', FIN))) as Row[]).some(a => a.id === sadv))
  assert.ok(((await ok(get('/api/supplier-advances', WH))) as Row[]).some(a => a.id === sadv)) // Sharjah
  assert.equal((await get('/api/supplier-advances', SAL)).statusCode, 403)
  assert.equal((await get('/api/supplier-advances', HR)).statusCode, 403)
})

test('supplier advance recovered from their bill: Dr Payables, Cr Advances to Suppliers; never more than left on either; once per bill', async () => {
  await ok(send(`/api/purchase-orders/${po}/receive`, {}, WH))
  const bill = await ok(send('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: `ADV-T-${Date.now()}`, poId: po, lines: [{ poLineNo: 1, qty: 40 }],
    advances: [{ id: sadv, amount: '0' }] /* 26 Dec: left alone on the bill, so it is set off by hand below */ }, FIN))
  assert.equal(bill.total, '1050.00')
  assert.equal((await send(`/api/supplier-advances/${sadv}/apply`, { docId: bill.id, amount: '400.01' }, FIN)).statusCode, 409)
  assert.equal((await send(`/api/supplier-advances/${sadv}/apply`, { docId: bill.id, amount: '100' }, SAL)).statusCode, 403)
  const a = await ok(send(`/api/supplier-advances/${sadv}/apply`, { docId: bill.id, amount: '400' }, FIN))
  assert.equal(a.left, '0.00'); assert.equal(a.uses.length, 1); assert.equal(a.uses[0].docNo, bill.docNo)
  assert.match(a.applicationNo, /^ADV-/)
  const appRow = ((await ok(get('/api/advance-applications', FIN))) as Row[]).find(x => x.docNo === a.applicationNo)!
  assert.deepEqual((await linesOf(appRow.id!)).map(l => [l.account, l.dr, l.cr]), [['1280', 0, 400], ['2100', 400, 0]])
  const after = ((await ok(get('/api/purchase-bills', FIN))) as Row[]).find(x => x.id === bill.id)!
  assert.equal(after.outstanding, '650.00')
  assert.equal((await send(`/api/supplier-advances/${sadv}/apply`, { docId: bill.id, amount: '1' }, FIN)).statusCode, 409)
  assert.equal((await ok(get('/api/advances/s3', FIN))).supplier, '0.00')
})

test('supplier advance on one order cannot be set against another order\'s bill; another supplier\'s bill is refused', async () => {
  const a = await ok(send('/api/supplier-advances', { partyId: 's3', orderId: po, amount: '50', bankAccount: '1110' }, FIN))
  const po2 = (await ok(send('/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 2, unitPrice: '25' }] }, FIN))).id
  await ok(send(`/api/purchase-orders/${po2}/confirm`, {}, FIN)); await ok(send(`/api/purchase-orders/${po2}/receive`, {}, WH))
  const bill2 = await ok(send('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: `ADV-T2-${Date.now()}`, poId: po2, lines: [{ poLineNo: 1, qty: 2 }] }, FIN))
  assert.equal((await send(`/api/supplier-advances/${a.id}/apply`, { docId: bill2.id, amount: '10' }, FIN)).statusCode, 400)
  const other = await ok(send('/api/purchase-bills', { supplierId: 's1', supplierInvoiceNo: `ADV-T3-${Date.now()}`, branchId: 'BR-DXB', lines: [{ account: '6200', unitPrice: 100 }] }, FIN))
  assert.equal((await send(`/api/supplier-advances/${a.id}/apply`, { docId: other.id, amount: '10' }, FIN)).statusCode, 400)
})

/* ---------------- customer advances ---------------- */
let cadv = ''
test('customer advance: finance receives it; Dr bank, Cr Advances from Customers; sales may not', async () => {
  assert.equal((await send('/api/customer-advances', { partyId: 'c3', amount: '500', bankAccount: '1110', branchId: 'BR-DXB' }, SAL)).statusCode, 403)
  const a = await ok(send('/api/customer-advances', { partyId: 'c3', amount: '500', bankAccount: '1110', branchId: 'BR-DXB', ref: 'TT 88412', note: '30% deposit' }, FIN))
  cadv = a.id
  assert.match(a.docNo, /^CADV-/); assert.equal(a.ref, 'TT 88412'); assert.equal(a.left, '500.00'); assert.equal(a.recoveryPct, null)
  assert.deepEqual((await linesOf(a.id)).map(l => [l.account, l.dr, l.cr]), [['1110', 500, 0], ['2170', 0, 500]])
  assert.equal((await get('/api/customer-advances', SAL)).statusCode, 403)
  assert.equal((await get('/api/customer-advances', WH)).statusCode, 403)
  assert.ok(((await ok(get('/api/customer-advances', OWN))) as Row[]).some(x => x.id === cadv))
})

test('customer advance applied to their invoice, then the rest refunded; nothing more can be used', async () => {
  const inv = await ok(send('/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '100' }] }, OWN))
  assert.equal(inv.total, '210.00')
  assert.equal((await send(`/api/customer-advances/${cadv}/apply`, { docId: inv.id, amount: '210.01' }, FIN)).statusCode, 409)
  const a = await ok(send(`/api/customer-advances/${cadv}/apply`, { docId: inv.id, amount: '210' }, FIN))
  assert.equal(a.left, '290.00')
  const invAfter = await ok(get(`/api/sales-invoices/${inv.id}`, FIN))
  assert.equal(invAfter.outstanding, '0.00')
  assert.equal((await send(`/api/customer-advances/${cadv}/refund`, { amount: '290', bankAccount: '1110', reason: '' }, FIN)).statusCode, 400)
  assert.equal((await send(`/api/customer-advances/${cadv}/refund`, { amount: '290.01', bankAccount: '1110', reason: 'Order cancelled' }, FIN)).statusCode, 409)
  const r = await ok(send(`/api/customer-advances/${cadv}/refund`, { amount: '290', bankAccount: '1110', reason: 'Order cancelled' }, FIN))
  assert.equal(r.left, '0.00'); assert.deepEqual(r.uses.map((u: Row) => u.kind), ['apply', 'refund'])
  assert.equal((await ok(get('/api/advances/c3', FIN))).customer, '0.00')
  assert.equal((await send(`/api/customer-advances/${cadv}/refund`, { amount: '1', bankAccount: '1110', reason: 'x' }, FIN)).statusCode, 409)
})

test('customer advance against a sales order takes its branch; a sales order of another customer is refused', async () => {
  const so = await ok(send('/api/sales-orders', { customerId: 'c2', wh: 'WH-AUH-MUS', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '50' }] }, OWN))
  assert.equal((await send('/api/customer-advances', { partyId: 'c3', orderId: so.id, amount: '10', bankAccount: '1110' }, FIN)).statusCode, 400)
  const a = await ok(send('/api/customer-advances', { partyId: 'c2', orderId: so.id, amount: '10', bankAccount: '1110' }, FIN))
  assert.equal(a.branchId, 'BR-AUH'); assert.equal(a.orderNo, so.docNo)
})
