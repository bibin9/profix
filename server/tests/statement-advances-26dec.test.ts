import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

/* Client, 26 Dec. An advance set against an invoice or bill shows once on the statement and does not swell its totals; an
   order's own advance goes against its invoice by itself; an advance received on account is used when it is named on the invoice. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
  for (const wh of ['WH-DXB-MAIN', 'WH-AUH-MUS']) await ok(send('/api/adjustments', { wh, reason: 'found', lines: [{ sku: 'LED-12', qty: 200, unitCost: '22' }] }, OWN))
})
after(async () => teardown?.())

type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof send>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const today = new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10)
const customer = async (name: string) => (await ok(send('/api/customers', { name, creditDays: 30, creditLimit: '0', contact: 'Rana', email: 'ap@qa.example' }, OWN))).id as string
const advance = (partyId: string, amount: string, extra: object = {}, kind = 'customer') => ok(send(`/api/${kind}-advances`, { partyId, amount, bankAccount: '1110', branchId: 'BR-DXB', ...extra }, FIN))
const statement = (id: string, kind = 'customer', cookie = FIN) => ok(get(`/api/statements/${id}?kind=${kind}&from=2020-01-01&to=${today}`, cookie))
const byCurrency = (id: string, kind = 'customer') => ok(get(`/api/statements/${id}/currency?kind=${kind}&from=2020-01-01&to=${today}`, FIN))
const order = async (customerId: string, qty: number, wh = 'WH-DXB-MAIN') => {
  const o = await ok(send('/api/sales-orders', { customerId, wh, lines: [{ sku: 'LED-12', qty, unitPrice: '100' }] }, OWN))
  await ok(send(`/api/sales-orders/${o.id}/confirm`, {}, OWN)); return o.id as string
}
const paid = async (id: string) => Number((await ok(get(`/api/sales-invoices/${id}`, FIN))).paid)
const left = async (id: string) => Number(((await get('/api/customer-advances', FIN)).json() as R[]).find(a => a.id === id)!.left)
const usable = async (customerId: string, soIds: string[] = [], cookie = SAL, branchId = 'BR-DXB') => (await ok(get(`/api/sales-invoices/usable-advances?customerId=${customerId}&branchId=${branchId}&soIds=${soIds.join(',')}`, cookie))).rows as R[]

test('the client\'s statement: advance 100, invoice 231, the advance applied; one row for it, 231 debited, 100 credited, 131 owed', async () => {
  const c = await customer('Customer Company A LLC')
  const a = await advance(c, '100')
  const inv = await ok(send('/api/sales-invoices', { customerId: c, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '110' }] }, OWN)) // 220 + 11
  await ok(send(`/api/customer-advances/${a.id}/apply`, { docId: inv.id, amount: '100' }, FIN))
  const s = await statement(c)
  assert.deepEqual([s.debits, s.credits, s.closing], ['231.00', '100.00', '131.00'])
  assert.equal(s.lines.length, 3)
  const row = s.lines.find((l: R) => l.sourceType === 'advance_application')
  assert.deepEqual([row.debit, row.credit, row.balance, row.applied], ['0.00', '0.00', '131.00', '100.00'])
  assert.match(row.memo, /AED 100\.00 used, already counted when the advance was received/)
  const cur = await byCurrency(c)
  assert.equal(cur.entries.length, 3); assert.equal(cur.closing, '131.00'); assert.equal(cur.consolidatedBase, '131.00')
  const e = cur.entries.find((l: R) => l.sourceType === 'advance_application')
  assert.deepEqual([e.debit, e.credit, e.baseAmount], ['0.00', '0.00', '100.00'])
  // Sales sees the same statement; the storekeeper none
  assert.equal((await statement(c, 'customer', SAL)).debits, '231.00')
  assert.equal((await get(`/api/statements/${c}?kind=customer&from=2020-01-01&to=${today}`, WH)).statusCode, 403)
  // taken back: one row again, and the invoice is owed while the advance is free
  const use = ((await get('/api/customer-advances', FIN)).json() as R[]).find(x => x.id === a.id)!.uses[0]
  await ok(send(`/api/customer-advances/${a.id}/release`, { useId: use.id, reason: 'Wrong invoice' }, FIN))
  const t = await statement(c)
  assert.deepEqual([t.debits, t.credits, t.closing, t.lines.length], ['231.00', '100.00', '131.00', 4])
  assert.match(t.lines.at(-1).memo, /is on the advance again/)
})

test('an advance held at another branch: the whole statement shows it once; a Dubai-only reader sees what their branch\'s balance moved by', async () => {
  const c = await customer('Two Branch Trading')
  const a = await advance(c, '60', { branchId: 'BR-SHJ' })
  const inv = await ok(send('/api/sales-invoices', { customerId: c, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '100' }] }, OWN))
  await ok(send(`/api/customer-advances/${a.id}/apply`, { docId: inv.id, amount: '60' }, FIN))
  const all = await statement(c)
  assert.deepEqual([all.debits, all.credits, all.closing], ['105.00', '60.00', '45.00'])
  const dxb = await statement(c, 'customer', SAL) // Dubai and Abu Dhabi: the advance itself is not theirs to see
  assert.deepEqual([dxb.debits, dxb.credits, dxb.closing], ['105.00', '60.00', '45.00'])
  assert.equal(dxb.lines.find((l: R) => l.sourceType === 'advance_application').applied, undefined)
})

test('the supplier statement is the same: the advance paid, the bill, and one row for setting them off', async () => {
  const s = (await ok(send('/api/suppliers', { name: 'Advance Test Supplies' }, OWN))).id as string
  const a = await advance(s, '40', {}, 'supplier')
  const g = await ok(send('/api/goods-receipts', { supplierId: s, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 4, unitCost: '25' }] }, OWN))
  const bill = await ok(send('/api/purchase-bills', { supplierId: s, supplierInvoiceNo: 'AT-1', lines: [{ receiptId: g.id, receiptLineNo: 1, qty: 4, unitPrice: '25' }] }, FIN))
  if (Number(bill.paid ?? 0) === 0) await ok(send(`/api/supplier-advances/${a.id}/apply`, { docId: bill.id, amount: '40' }, FIN))
  const st = await statement(s, 'supplier')
  assert.deepEqual([st.debits, st.credits, st.closing, st.lines.length], ['40.00', '105.00', '65.00', 3])
  assert.match(st.lines.find((l: R) => l.sourceType === 'advance_application').memo, /when the advance was paid/)
})

test('an order\'s advance goes against its invoice by itself, for Sales too; an advance on account waits until it is named', async () => {
  const c = await customer('Auto Advance LLC')
  const o = await order(c, 5), other = await order(c, 1)
  const own = await advance(c, '300', { orderId: o }), kept = await advance(c, '50', { orderId: other }), acct = await advance(c, '80')
  const list = await usable(c, [o])
  assert.deepEqual(list.map(x => [x.id, x.own, x.auto]), [[own.id, true, true], [acct.id, false, false]], 'the other open order\'s advance is not offered')
  assert.equal((await get(`/api/sales-invoices/usable-advances?customerId=${c}&branchId=BR-DXB`, WH)).statusCode, 403)
  assert.equal((await get(`/api/sales-invoices/usable-advances?customerId=${c}&branchId=BR-SHJ`, SAL)).statusCode, 403)
  // part invoice: 210 of the 300, automatically
  const i1 = await ok(send(`/api/sales-orders/${o}/invoice`, { lines: [{ lineNo: 1, qty: 2 }], deliver: true }, OWN))
  assert.equal(await paid(i1.id), 210); assert.equal(await left(own.id), 90); assert.equal(await left(acct.id), 80)
  // the rest: 315, of which 80 on account named by Sales goes first and the order's 90 still follows by itself
  await ok(send(`/api/sales-orders/${o}/deliver`, {}, OWN))
  const over = await send(`/api/sales-orders/${o}/invoice`, { advances: [{ id: acct.id, amount: '80.01' }] }, SAL)
  assert.equal(over.statusCode, 409, over.body); assert.match(over.json().message, /is left/)
  assert.equal((await send(`/api/sales-orders/${o}/invoice`, { advances: [{ id: kept.id, amount: '10' }] }, SAL)).statusCode, 409, 'kept for its own open order')
  assert.equal((await send(`/api/sales-orders/${o}/invoice`, { advances: [{ id: acct.id, amount: '10' }, { id: acct.id, amount: '10' }] }, SAL)).statusCode, 400)
  const i2 = await ok(send(`/api/sales-orders/${o}/invoice`, { advances: [{ id: acct.id, amount: '80' }] }, SAL))
  assert.deepEqual(i2.deposits.map((d: R) => d.amount), ['80.00', '90.00'])
  assert.equal(await paid(i2.id), 170); assert.equal(await left(own.id), 0); assert.equal(await left(acct.id), 0); assert.equal(await left(kept.id), 50)
  const s = await statement(c)
  assert.equal(s.closing, '95.00') // 525 - 300 - 80 - 50
  assert.equal(s.credits, '430.00'); assert.equal(s.debits, '525.00')
})

test('an order\'s advance can be left alone, or used in part; more than the invoice owes is refused and nothing is saved', async () => {
  const c = await customer('Leave Alone LLC')
  const o = await order(c, 2), a = await advance(c, '150', { orderId: o }), acct = await advance(c, '500')
  await ok(send(`/api/sales-orders/${o}/deliver`, {}, OWN))
  const n = async () => Number((await owner.query(`SELECT count(*) AS n FROM sales_invoice WHERE company_id='marwa' AND customer_id=$1`, [c])).rows[0]!.n)
  const bad = await send(`/api/sales-orders/${o}/invoice`, { advances: [{ id: acct.id, amount: '210.01' }] }, SAL)
  assert.equal(bad.statusCode, 409); assert.match(bad.json().message, /left to pay/); assert.equal(await n(), 0)
  const i1 = await ok(send(`/api/sales-orders/${o}/invoice`, { lines: [{ lineNo: 1, qty: 1 }], advances: [{ id: a.id, amount: '0' }] }, SAL))
  assert.equal(await paid(i1.id), 0); assert.equal(await left(a.id), 150)
  const i2 = await ok(send(`/api/sales-orders/${o}/invoice`, { advances: [{ id: a.id, amount: '20' }] }, SAL))
  assert.equal(await paid(i2.id), 20); assert.equal(await left(a.id), 130)
  // the order is invoiced in full: what is left of its advance may now be used on another invoice
  assert.ok((await usable(c)).some(x => x.id === a.id))
})

test('a counter invoice and one invoice of several orders take a named advance; another customer\'s is refused', async () => {
  const c = await customer('Direct Buyer LLC'), d = await customer('Somebody Else LLC')
  const acct = await advance(c, '100'), theirs = await advance(d, '100')
  const line = { customerId: c, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '100' }] }
  assert.equal((await send('/api/sales-invoices', { ...line, advances: [{ id: theirs.id, amount: '10' }] }, SAL)).statusCode, 409)
  const plain = await ok(send('/api/sales-invoices', line, SAL))
  assert.equal(await paid(plain.id), 0, 'on account: not by itself')
  const i = await ok(send('/api/sales-invoices', { ...line, advances: [{ id: acct.id, amount: '40' }] }, SAL))
  assert.equal(await paid(i.id), 40); assert.equal(i.deposits[0].amount, '40.00')
  const [o1, o2] = [await order(c, 1), await order(c, 1)]
  const own = await advance(c, '30', { orderId: o2 })
  const many = await ok(send('/api/sales-orders/invoice-many', { deliver: true, advances: [{ id: acct.id, amount: '60' }], orders: [{ soId: o1, lines: [{ lineNo: 1, qty: 1 }] }, { soId: o2, lines: [{ lineNo: 1, qty: 1 }] }] }, OWN))
  assert.equal(await paid(many.id), 90); assert.equal(await left(own.id), 0); assert.equal(await left(acct.id), 0)
  const t = (await get('/api/trial-balance', FIN)).json().totals; assert.equal(t.debit, t.credit)
})

test('kept as a draft, the invoice uses its advances when it is submitted, and only then', async () => {
  const c = await customer('Draft Buyer LLC'), acct = await advance(c, '100')
  const payload = { customerId: c, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '100' }], advances: [{ id: acct.id, amount: '25' }] }
  const k = await ok(send('/api/posting-drafts', { docType: 'invoice', path: '/sales-invoices', payload, form: {}, summary: { party: 'Draft Buyer LLC', amount: 105, date: today, text: '' } }, SAL))
  assert.equal(await left(acct.id), 100)
  const r = await ok(send(`/api/posting-drafts/${k.draft.id}/submit`, {}, SAL))
  assert.equal(r.submitted, true, JSON.stringify(r)); assert.equal(await paid(r.docId), 25); assert.equal(await left(acct.id), 75)
})
