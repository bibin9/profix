import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* 31 Dec (customer feedback): a receipt or payment on account settles nothing when it is recorded, is listed on Customer or
   Supplier Advances, and is set against invoices or bills later, an older one too. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!
})
after(async () => teardown?.())
const get = (url: string, cookie = FIN) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie = FIN) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
type Row = Record<string, string>
const day = (n = 0) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10)
const bal = async (code: string) => { const r = (await get('/api/trial-balance')).json().rows.find((x: Row) => x.code === code); return r ? Math.round((Number(r.debit) - Number(r.credit)) * 100) / 100 : 0 }

let bill: { id: string; docNo: string }, pay: { id: string; docNo: string; allocated: string; advance: string }, adv: Row
test('a payment on account leaves the open bill alone and is listed once on Supplier Advances', async () => {
  const b = await send('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'OA-1', date: day(-5), branchId: 'BR-DXB', lines: [{ account: '6700', qty: '1', unitPrice: '1000' }] })
  assert.equal(b.statusCode, 200, b.body); bill = b.json()
  const held = await bal('1280'), ap = await bal('2100')
  const r = await send('/api/supplier-payments', { supplierId: 's3', date: day(), bankAccount: '1110', amount: '600', reference: 'TT 1', branchId: 'BR-DXB', allocations: [], payMethod: 'card' })
  assert.equal(r.statusCode, 200, r.body); pay = r.json()
  assert.deepEqual([pay.allocated, pay.advance], ['0.00', '600.00'])
  assert.equal(await bal('1280'), held + 600); assert.equal(await bal('2100'), ap)
  const mine = ((await get('/api/supplier-advances')).json() as Row[]).filter(a => a.ref === `Payment ${pay.docNo}`)
  assert.equal(mine.length, 1); adv = mine[0]!
  assert.deepEqual([adv.amount, adv.left, adv.bankAccount, adv.branchId, adv.note], ['600.00', '600.00', '1110', 'BR-DXB', `Payment ${pay.docNo} on account`])
})
test('part of it is set against the older bill, the rest stays free, and never more than is left', async () => {
  assert.equal((await send(`/api/supplier-advances/${adv.id}/apply`, { docId: bill.id, amount: '700' })).statusCode, 409)
  assert.equal((await send(`/api/supplier-advances/${adv.id}/apply`, { docId: bill.id, amount: '100' }, SAL)).statusCode, 403)
  const r = await send(`/api/supplier-advances/${adv.id}/apply`, { docId: bill.id, amount: '250.50' })
  assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().left, '349.50')
  const b = ((await get('/api/purchase-bills')).json() as Row[]).find(x => x.id === bill.id)!
  assert.equal(b.paid, '250.50')
})
test('the purchase register counts what was used since as settled, on the payment as on its advance', async () => {
  const j = (await get(`/api/registers/purchase?from=${day(-10)}&to=${day()}`)).json() as { rows: Row[] }
  const p = j.rows.find(x => x.type === 'supplier_payment' && x.id === pay.id)!, a = j.rows.find(x => x.type === 'supplier_advance' && x.id === adv.id)!
  assert.deepEqual([p.settled, a.settled], ['250.50', '250.50'])
})
test('the payment and its advance name each other, and the bill keeps how it was paid', async () => {
  const rel = (await get(`/api/related/payment/${pay.id}`)).json().rows as Row[], back = (await get(`/api/related/advance/${adv.id}`)).json().rows as Row[]
  assert.ok(rel.some(x => x.type === 'advance' && x.id === adv.id)); assert.ok(back.some(x => x.type === 'payment' && x.id === pay.id)); assert.ok(back.some(x => x.type === 'bill' && x.id === bill.id))
})
test('a payment above its bills lists only the part above; one that settles in full lists nothing', async () => {
  const b2 = (await send('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'OA-2', date: day(-1), branchId: 'BR-DXB', lines: [{ account: '6700', qty: '1', unitPrice: '100' }] })).json()
  const r = (await send('/api/supplier-payments', { supplierId: 's3', date: day(), bankAccount: '1110', amount: '150', allocations: [{ billId: b2.id, amount: String(b2.total) }] })).json()
  const list = ((await get('/api/supplier-advances')).json() as Row[]).filter(a => a.ref === `Payment ${r.docNo}`)
  assert.equal(list.length, 1); assert.equal(list[0]!.amount, (150 - Number(b2.total)).toFixed(2))
  const f = (await send('/api/supplier-payments', { supplierId: 's3', date: day(), bankAccount: '1110', amount: '10', allocations: [{ billId: bill.id, amount: '10' }] })).json()
  assert.ok(!((await get('/api/supplier-advances')).json() as Row[]).some(a => a.ref === `Payment ${f.docNo}`))
})
test('a receipt on account is kept for the customer, says so, and a user of another branch cannot take it', async () => {
  const r = await send('/api/customer-receipts', { customerId: 'c1', date: day(), bankAccount: '1110', amount: '500', branchId: 'BR-DXB', allocations: [] })
  assert.equal(r.statusCode, 200, r.body)
  const a = ((await get('/api/customer-advances')).json() as Row[]).find(x => x.ref === `Receipt ${r.json().docNo}`)!
  assert.deepEqual([a.left, a.note], ['500.00', `Receipt ${r.json().docNo} on account`])
  assert.equal((await send('/api/customer-receipts', { customerId: 'c1', date: day(), bankAccount: '1110', amount: '500', allocations: [] })).statusCode, 400) // the branch is asked for
  assert.equal((await send('/api/customer-receipts', { customerId: 'c1', date: day(), bankAccount: '1110', amount: '500', branchId: 'BR-DXB', allocations: [] }, SAL)).statusCode, 403)
  void OWN
})
