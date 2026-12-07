import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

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
type Row = Record<string, any>
const daysAgo = (n: number) => new Date(Date.now() + 4 * 3600000 - n * 86400000).toISOString().slice(0, 10)
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }

let supp = '' // Al Majaz Electrical Works as a supplier
test('a customer is marked as also a supplier: one click, same name, contacts, address and TRN, its own code and terms', async () => {
  assert.equal((await send('POST', '/api/customers/c4/link', {}, WH)).statusCode, 403)
  assert.equal((await send('POST', '/api/customers/c4/link', {}, HR)).statusCode, 403)
  const c0 = await ok(get('/api/customers/c4', OWN))
  assert.equal(c0.counterpartId, null)
  const r = await ok(send('POST', '/api/customers/c4/link', {}, OWN))
  supp = r.supplier.id
  assert.match(r.supplier.code, /^S-\d{3}$/)
  for (const f of ['name', 'contact', 'phone', 'email', 'address', 'city', 'country', 'trn']) assert.equal(r.supplier[f], c0[f], f)
  assert.equal(r.supplier.vatTreatment, 'standard'); assert.equal(r.supplier.creditDays, 0); assert.equal(r.supplier.stage, null)
  assert.equal(r.customer.counterpartId, supp); assert.equal(r.customer.counterpartCode, r.supplier.code)
  assert.equal(r.supplier.counterpartId, 'c4'); assert.equal(r.supplier.counterpartCode, c0.code)
  // Still two separate lists, like Tally's Sundry Debtors and Sundry Creditors.
  assert.ok((await ok(get('/api/suppliers?q=Al Majaz', OWN))).rows.some((s: Row) => s.id === supp))
  assert.ok((await ok(get('/api/customers?q=Al Majaz', OWN))).rows.some((s: Row) => s.id === 'c4'))
  // Only once.
  assert.equal((await send('POST', '/api/customers/c4/link', {}, OWN)).statusCode, 409)
  assert.equal((await send('POST', `/api/suppliers/${supp}/link`, {}, OWN)).statusCode, 409)
})

test('editing the name, contacts or address on one side updates the other; terms stay per side', async () => {
  const c = await ok(get('/api/customers/c4', SAL))
  await ok(send('PUT', '/api/customers/c4', { ...c, name: 'Al Majaz Electrical Works LLC', phone: '+971 6 555 0999', area: 'Industrial Area 13', creditDays: 60 }, SAL))
  const s = await ok(get(`/api/suppliers/${supp}`, OWN))
  assert.equal(s.name, 'Al Majaz Electrical Works LLC'); assert.equal(s.phone, '+971 6 555 0999'); assert.equal(s.area, 'Industrial Area 13')
  assert.equal(s.creditDays, 0) // the customer's terms are not the supplier's
  // And back the other way.
  await ok(send('PUT', `/api/suppliers/${supp}`, { ...s, email: 'accounts@majazworks.example', creditDays: 30 }, OWN))
  const c2 = await ok(get('/api/customers/c4', SAL))
  assert.equal(c2.email, 'accounts@majazworks.example'); assert.equal(c2.creditDays, 60)
})

test('an existing supplier can be linked to an existing customer entered twice before; an export customer becomes an overseas supplier', async () => {
  assert.equal((await send('POST', '/api/suppliers/s3/link', { counterpartId: 'c4' }, OWN)).statusCode, 409) // c4 is taken
  assert.equal((await send('POST', '/api/suppliers/s3/link', { counterpartId: 's4' }, OWN)).statusCode, 400) // not a customer
  const r = await ok(send('POST', '/api/suppliers/s3/link', { counterpartId: 'c6' }, OWN))
  assert.equal(r.supplier.counterpartId, 'c6'); assert.equal(r.customer.counterpartId, 's3')
  assert.equal(r.customer.name, 'Mussafah Industrial Services') // linking does not rename either
  const un = await ok(send('POST', '/api/customers/c6/unlink', {}, OWN))
  assert.equal(un.counterpartId, null); assert.equal((await ok(get('/api/suppliers/s3', OWN))).counterpartId, null)
  assert.equal((await send('POST', '/api/customers/c6/unlink', {}, OWN)).statusCode, 409)
  await owner.query(`UPDATE party SET vat_treatment='zero' WHERE company_id='marwa' AND id='c11'`)
  assert.equal((await ok(send('POST', '/api/customers/c11/link', {}, SAL))).supplier.vatTreatment, 'overseas')
})

let invA: Row, invB: Row, bill: Row
test('the combined balance shows what they owe us, what we owe them, and the net', async () => {
  invA = await ok(send('POST', '/api/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', date: daysAgo(30), lines: [{ sku: 'LED-12', qty: 10 }] }, OWN))
  invB = await ok(send('POST', '/api/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', date: daysAgo(10), lines: [{ sku: 'LED-12', qty: 10 }] }, OWN))
  bill = await ok(send('POST', '/api/purchase-bills', { supplierId: supp, supplierInvoiceNo: 'AMEW-7781', date: daysAgo(20), branchId: 'BR-SHJ',
    lines: [{ account: '6200', description: 'Electrical repairs, Sharjah warehouse', unitPrice: '500' }] }, FIN))
  assert.equal(invA.total, '399.00'); assert.equal(bill.total, '525.00')
  const b = await ok(get('/api/parties/c4/balance', FIN))
  assert.deepEqual([b.receivable, b.payable, b.net, b.position, b.canSetOff], ['798.00', '525.00', '273.00', 'they_owe_us', '525.00'])
  assert.match(b.summary, /Al Majaz Electrical Works LLC owes us AED 273\.00 after setting off what we owe them/)
  assert.deepEqual(b.actions, ['contra'])
  assert.deepEqual(b.openInvoices.map((x: Row) => x.id), [invA.id, invB.id]); assert.deepEqual(b.openBills.map((x: Row) => x.id), [bill.id])
  // The same from the supplier side; only finance sees balances; an unlinked party has none.
  assert.equal((await ok(get(`/api/parties/${supp}/balance`, FIN))).net, '273.00')
  assert.equal((await get('/api/parties/c4/balance', SAL)).statusCode, 403)
  assert.equal((await get('/api/parties/c1/balance', FIN)).statusCode, 409)
})

test('a contra sets off invoices against bills, oldest first, and posts Dr Payables, Cr Receivables', async () => {
  assert.equal((await send('POST', '/api/contras', { partyId: 'c4' }, SAL)).statusCode, 403)
  assert.equal((await send('POST', '/api/contras', { partyId: 'c4', amount: '600' }, FIN)).statusCode, 409) // more than we owe them
  const k = await ok(send('POST', '/api/contras', { partyId: 'c4', notes: 'Agreed with Faisal by phone' }, FIN))
  assert.match(k.docNo, /^CTR-\d{4}-\d{5}$/); assert.equal(k.amount, '525.00'); assert.ok(k.journal)
  assert.deepEqual(k.invoices.map((x: Row) => [x.invoiceId, x.amount]), [[invA.id, '399.00'], [invB.id, '126.00']])
  assert.deepEqual(k.bills.map((x: Row) => [x.billId, x.amount]), [[bill.id, '525.00']])
  // Only the difference is left to collect; the bill is settled.
  const b = await ok(get('/api/parties/c4/balance', FIN))
  assert.deepEqual([b.receivable, b.payable, b.net, b.canSetOff, b.actions], ['273.00', '0.00', '273.00', '0.00', []])
  assert.equal((await ok(get('/api/receivables', FIN))).rows.find((x: Row) => x.customerId === 'c4').outstanding, '273.00')
  assert.ok(!(await ok(get('/api/payables', FIN))).rows.some((x: Row) => x.supplierId === supp && Number(x.outstanding) > 0))
  assert.equal((await ok(get(`/api/sales-invoices/${invA.id}`, FIN))).outstanding, '0.00')
  // The books still balance.
  const tb = (await ok(get('/api/trial-balance', FIN))).rows as Row[]
  assert.equal(Math.round(tb.reduce((x, y) => x + Number(y.debit), 0) * 100), Math.round(tb.reduce((x, y) => x + Number(y.credit), 0) * 100))
  // Nothing more to set off.
  assert.equal((await send('POST', '/api/contras', { partyId: supp }, FIN)).statusCode, 409)
  // Listed and readable; the link cannot be undone once balances were set off.
  assert.equal((await ok(get(`/api/contras?partyId=${supp}`, FIN))).length, 1)
  // each contra names the journal it posted
  assert.match((await ok(get(`/api/contras?partyId=${supp}`, FIN)))[0].journalNo, /^JV-/)
  assert.equal((await ok(get(`/api/contras/${k.id}`, OWN))).notes, 'Agreed with Faisal by phone')
  assert.equal((await send('POST', '/api/customers/c4/unlink', {}, OWN)).statusCode, 409)
  // A contra counts as settling the invoice in the customer's rating.
  assert.equal((await ok(get('/api/customers/c4/rating', FIN))).stats.settledInvoices, 1)
})

test('a contra can be allocated by hand; the allocations must match the amount', async () => {
  const bill2 = await ok(send('POST', '/api/purchase-bills', { supplierId: supp, supplierInvoiceNo: 'AMEW-7790', date: daysAgo(2), branchId: 'BR-SHJ',
    lines: [{ account: '6200', unitPrice: '100' }] }, FIN))
  const body = (inv: string) => ({ partyId: 'c4', amount: '50', invoices: [{ invoiceId: invB.id, amount: inv }], bills: [{ billId: bill2.id, amount: '50' }] })
  assert.equal((await send('POST', '/api/contras', body('40'), FIN)).statusCode, 400)
  assert.equal((await send('POST', '/api/contras', { ...body('50'), invoices: [{ invoiceId: invA.id, amount: '50' }] }, FIN)).statusCode, 400) // already settled
  const k = await ok(send('POST', '/api/contras', body('50'), FIN))
  assert.equal(k.amount, '50.00')
  const b = await ok(get('/api/parties/c4/balance', FIN))
  assert.deepEqual([b.receivable, b.payable, b.net], ['223.00', '55.00', '168.00'])
})
