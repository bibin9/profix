import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// Client, 26 Dec: "while we are paying, the advance needs to be adjusted automatically. But if we have an advance on account,
// then tag the advance in the purchase screen". An advance on the bill's own order is set off as the bill is posted; an
// advance on account only when the bill names it.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const order = async (supplierId: string, wh: string, qty: number, price = '25', receive = qty) => {
  const id = (await ok(send('/api/purchase-orders', { supplierId, wh, lines: [{ sku: 'MCB-32', qty, unitPrice: price }] }, OWN))).id as string
  await ok(send(`/api/purchase-orders/${id}/confirm`, {}, OWN))
  if (receive) await ok(send(`/api/purchase-orders/${id}/receive`, { lines: [{ lineNo: 1, qty: receive }] }, OWN))
  return id
}
const pay = (supplierId: string, amount: string, x: object) => ok(send('/api/supplier-advances', { partyId: supplierId, amount, bankAccount: '1110', recoveryPct: 100, ...x }, FIN))
let n = 0
const bill = (supplierId: string, b: object, cookie = FIN) => send('/api/purchase-bills', { supplierId, supplierInvoiceNo: `BA-${++n}`, ...b }, cookie)
const left = async (id: string) => ((await ok(get('/api/supplier-advances', OWN))) as { id: string; left: string }[]).find(a => a.id === id)!.left
const openOf = async (id: string) => (await owner.query(`SELECT (total - paid)::float AS o FROM purchase_bill WHERE company_id='marwa' AND id=$1`, [id])).rows[0]!.o as number
/** Payables and advances agree with the documents: the ledger still balances. */
const balanced = async () => assert.equal((await owner.query(`SELECT COALESCE(sum(debit - credit),0)::float AS b FROM journal_line WHERE company_id='marwa'`)).rows[0]!.b, 0)

test("an order's own advance is set off as its bill is posted: Dr Payables, Cr Advances to Suppliers, marked automatic", async () => {
  const po = await order('s3', 'WH-DXB-MAIN', 40) // 1,000 + 50 VAT
  const a = await pay('s3', '400', { orderId: po })
  const b = await ok(bill('s3', { poId: po, lines: [{ poLineNo: 1, qty: 40 }] }))
  assert.deepEqual(b.advances, [{ no: a.docNo, amount: '400.00' }])
  assert.equal(await openOf(b.id), 650); assert.equal(await left(a.id), '0.00')
  const l = (await owner.query(`SELECT l.account, l.debit::float AS dr, l.credit::float AS cr, u.auto FROM party_advance_use u JOIN journal j ON j.company_id=u.company_id AND j.source_id=u.application_id
     JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id WHERE u.company_id='marwa' AND u.advance_id=$1 ORDER BY l.debit DESC`, [a.id])).rows
  assert.deepEqual(l.map(x => [x.dr, x.cr, x.auto]), [[400, 0, true], [0, 400, true]]); assert.equal(l[1]!.account, '1280')
  await balanced()
})

test('part bills: the recovery % of each bill, the rest from the next bill, never more than the bill', async () => {
  const po = await order('s3', 'WH-SHJ', 40)
  const a = await pay('s3', '400', { orderId: po, recoveryPct: 50 })
  const b1 = await ok(bill('s3', { poId: po, lines: [{ poLineNo: 1, qty: 10 }] })) // 262.50, half is 131.25
  assert.equal(b1.advances[0].amount, '131.25'); assert.equal(await left(a.id), '268.75')
  const b2 = await ok(bill('s3', { poId: po, lines: [{ poLineNo: 1, qty: 30 }] })) // 787.50, half is 393.75: only 268.75 is left
  assert.equal(b2.advances[0].amount, '268.75'); assert.equal(await left(a.id), '0.00')
  const po2 = await order('s3', 'WH-SHJ', 40)
  const c = await pay('s3', '1000', { orderId: po2 })
  const b3 = await ok(bill('s3', { poId: po2, lines: [{ poLineNo: 1, qty: 10 }] }))
  assert.equal(b3.advances[0].amount, '262.50'); assert.equal(await openOf(b3.id), 0); assert.equal(await left(c.id), '737.50')
})

test('an advance on account is never taken by itself; named on the bill it is, beside the automatic one', async () => {
  const po = await order('s1', 'WH-DXB-MAIN', 40)
  const acc = await pay('s1', '300', { branchId: 'BR-DXB' }), own = await pay('s1', '900', { orderId: po })
  const b1 = await ok(bill('s1', { poId: po, lines: [{ poLineNo: 1, qty: 4 }] })) // 100: an overseas supplier charges no VAT
  assert.deepEqual(b1.advances, [{ no: own.docNo, amount: '100.00' }]); assert.equal(await left(acc.id), '300.00')
  // what the user tagged comes first, the automatic one takes what is still owed
  const b2 = await ok(bill('s1', { poId: po, lines: [{ poLineNo: 1, qty: 36 }], advances: [{ id: acc.id, amount: '250' }] })) // 900
  assert.deepEqual(b2.advances, [{ no: acc.docNo, amount: '250.00' }, { no: own.docNo, amount: '650.00' }])
  assert.equal(await openOf(b2.id), 0); assert.equal(await left(acc.id), '50.00'); assert.equal(await left(own.id), '150.00')
  // a bill without an order: nothing by itself, the rest of the advance on account when named
  const exp = { lines: [{ account: '6200', description: 'Cleaning', qty: '1', unitPrice: '100' }], branchId: 'BR-DXB' }
  const e1 = await ok(bill('s1', exp)); assert.equal(e1.advances, undefined)
  const e2 = await ok(bill('s1', { ...exp, advances: [{ id: acc.id, amount: '50' }] })); assert.equal(e2.advances[0].amount, '50.00')
  await balanced()
})

test("the user's own amount, or 0, replaces the automatic one on the order's advance", async () => {
  const po = await order('s3', 'WH-DXB-MAIN', 40), a = await pay('s3', '400', { orderId: po })
  const b1 = await ok(bill('s3', { poId: po, lines: [{ poLineNo: 1, qty: 20 }], advances: [{ id: a.id, amount: '0' }] }))
  assert.equal(b1.advances, undefined); assert.equal(await left(a.id), '400.00')
  const b2 = await ok(bill('s3', { poId: po, lines: [{ poLineNo: 1, qty: 20 }], advances: [{ id: a.id, amount: '100' }] }))
  assert.equal(b2.advances[0].amount, '100.00'); assert.equal(await left(a.id), '300.00')
})

test('a bill over several orders takes the advance of each of them, not of an order it does not cover', async () => {
  const p1 = await order('s3', 'WH-DXB-MAIN', 10), p2 = await order('s3', 'WH-DXB-MAIN', 10), p3 = await order('s3', 'WH-DXB-MAIN', 10)
  const a1 = await pay('s3', '100', { orderId: p1 }), a2 = await pay('s3', '60', { orderId: p2 }), a3 = await pay('s3', '70', { orderId: p3 })
  const b = await ok(bill('s3', { poIds: [p1, p2], lines: [{ poId: p1, poLineNo: 1, qty: 10 }, { poId: p2, poLineNo: 1, qty: 10 }] }))
  assert.deepEqual((b.advances as { no: string }[]).map(x => x.no).sort(), [a1.docNo, a2.docNo].sort()); assert.equal(await openOf(b.id), 365)
  assert.equal(await left(a3.id), '70.00')
  const other = await order('s3', 'WH-DXB-MAIN', 4)
  assert.equal((await bill('s3', { poId: other, lines: [{ poLineNo: 1, qty: 4 }], advances: [{ id: a3.id, amount: '10' }] })).statusCode, 400)
})

test("refused with nothing posted: more than is left, another supplier's, named twice, or a role that may not post in Finance", async () => {
  const po = await order('s3', 'WH-DXB-MAIN', 40), acc = await pay('s3', '50', { branchId: 'BR-DXB' }), others = await pay('s1', '50', { branchId: 'BR-DXB' })
  const count = async () => (await owner.query(`SELECT count(*)::int AS c FROM purchase_bill WHERE company_id='marwa'`)).rows[0]!.c
  const before = await count(), at = (advances: object[], c = FIN) => bill('s3', { poId: po, lines: [{ poLineNo: 1, qty: 40 }], advances }, c)
  const over = await at([{ id: acc.id, amount: '50.01' }]); assert.equal(over.statusCode, 409); assert.match(over.body, /Only AED 50.00/)
  assert.equal((await at([{ id: others.id, amount: '10' }])).statusCode, 400)
  assert.equal((await at([{ id: acc.id, amount: '10' }, { id: acc.id, amount: '10' }])).statusCode, 400)
  assert.equal((await at([{ id: acc.id, amount: '-5' }])).statusCode, 400)
  assert.equal((await at([{ id: acc.id, amount: '10' }], SAL)).statusCode, 403)
  assert.equal(await count(), before); assert.equal(await left(acc.id), '50.00')
  await balanced()
})
