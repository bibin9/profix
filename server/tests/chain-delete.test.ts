import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login, PW } from './helpers.js'
import type { Db } from '../src/db.js'

/* BR-106: the Owner deletes a whole transaction chain. Quotation → order → delivery → invoice → part receipt: after the
   delete, stock, the customer's balance, the ledger and VAT are back where they were before the quotation, the record
   under Deleted documents lists all five, and the numbers are not given out again. Partly deleting keeps the earlier
   documents right (the order back to confirmed, the invoice unpaid). Finance, Sales and the warehouse cannot. A filed VAT
   return, closed books, a wrong password and a return in the chain refuse it. The purchase chain goes the same way. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''

before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
})
after(async () => teardown?.())
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const today = () => new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const WHS = 'WH-DXB-MAIN'

const stockOf = async (sku: string) => { const r = (await ok(req('GET', `/api/stock?sku=${sku}&wh=${WHS}`, OWN))) as R[]; return r[0] ? { onHand: Number(r[0].onHand), reserved: Number(r[0].reserved), avg: Number(r[0].avgCost) } : { onHand: 0, reserved: 0, avg: 0 } }
const tb = async () => { const r = await ok(req('GET', '/api/trial-balance', OWN)); const rows = (r.rows ?? r) as R[]; return Object.fromEntries(rows.map(x => [x.code, (Number(x.debit) - Number(x.credit)).toFixed(2)])) }
const owed = async (party: string) => {
  const r = await ok(req('GET', `/api/statements/${party}?kind=customer&from=2000-01-01&to=2100-12-31`, OWN))
  return String(r.closing ?? r.closingBalance ?? r.balance ?? JSON.stringify(r).length)
}

let chainSo: R, inv: R, dn: R, rct: R, quote: R

test('build the chain: quotation → order → delivery → invoice → part receipt', async () => {
  quote = await ok(req('POST', '/api/quotations', OWN, { customerId: 'c1', branchId: 'BR-DXB', wh: WHS, date: today(), lines: [{ sku: 'LED-12', qty: 3, unitPrice: '50' }] }))
  chainSo = await ok(req('POST', `/api/quotations/${quote.id}/convert`, OWN, {}))
  await ok(req('POST', `/api/sales-orders/${chainSo.id}/confirm`, OWN, {}))
  dn = await ok(req('POST', `/api/sales-orders/${chainSo.id}/deliver`, OWN, { date: today() }))
  inv = await ok(req('POST', `/api/sales-orders/${chainSo.id}/invoice`, OWN, { date: today() }))
  rct = await ok(req('POST', '/api/customer-receipts', FIN, { customerId: 'c1', date: today(), bankAccount: '1110', amount: '50', allocations: [{ invoiceId: inv.id, amount: '50' }] }))
  assert.ok(quote.id && chainSo.id && dn.id && inv.id && rct.id)
})

test('only the Owner sees the chain; it lists all five in order with number, date, amount and status', async () => {
  for (const c of [FIN, SAL, WH]) assert.equal((await req('GET', `/api/chain-delete/sales_invoice/${inv.id}`, c)).statusCode, 403)
  for (const c of [FIN, SAL, WH]) assert.equal((await req('POST', `/api/chain-delete/sales_invoice/${inv.id}`, c, { ids: [inv.id], reason: 'test it', password: PW })).statusCode, 403)
  const ch = await ok(req('GET', `/api/chain-delete/sales_invoice/${inv.id}`, OWN))
  assert.deepEqual(ch.docs.map((d: R) => d.type), ['quotation', 'sales_order', 'delivery_note', 'sales_invoice', 'customer_receipt'])
  const i = ch.docs.find((d: R) => d.type === 'sales_invoice')
  assert.equal(i.amount, '157.50')
  assert.equal(i.status, 'part paid')
  assert.ok(ch.docs.every((d: R) => d.no && d.date))
})

test('ticking the invoice takes the receipt made from it too; the order and delivery stay; it says what changes', async () => {
  const pv = await ok(req('POST', `/api/chain-delete/sales_invoice/${inv.id}/preview`, OWN, { ids: [inv.id] }))
  assert.deepEqual(new Set(pv.selected), new Set([inv.id, rct.id]))
  assert.deepEqual(pv.problems, [])
  assert.equal(pv.impact.parties[0].change, '-107.50')
  assert.equal(pv.impact.vat.out, '7.50')
  assert.equal(pv.impact.stock.length, 0)
})

test('a wrong password, no reason: refused and nothing changes', async () => {
  assert.equal((await req('POST', `/api/chain-delete/sales_invoice/${inv.id}`, OWN, { ids: [inv.id], reason: 'Wrong entries', password: 'nope' })).statusCode, 400)
  assert.equal((await req('POST', `/api/chain-delete/sales_invoice/${inv.id}`, OWN, { ids: [inv.id], reason: '', password: PW })).statusCode, 400)
  assert.equal((await ok(req('GET', `/api/chain-delete/sales_invoice/${inv.id}`, OWN))).docs.length, 5)
})

let before0: { stock: Awaited<ReturnType<typeof stockOf>>; tb: Record<string, string>; owed: string }
let soNo = '', dnNo = '', invNo = '', rctNo = '', qNo = ''
test('the whole chain from the quotation: stock, customer balance, ledger and VAT are as before; all five are listed under Deleted documents', async () => {
  // a fresh chain, measured before it starts
  before0 = { stock: await stockOf('LED-18'), tb: await tb(), owed: await owed('c2') }
  const q = await ok(req('POST', '/api/quotations', OWN, { customerId: 'c2', branchId: 'BR-DXB', wh: WHS, date: today(), lines: [{ sku: 'LED-18', qty: 2, unitPrice: '80' }] }))
  const so = await ok(req('POST', `/api/quotations/${q.id}/convert`, OWN, {}))
  await ok(req('POST', `/api/sales-orders/${so.id}/confirm`, OWN, {}))
  const d = await ok(req('POST', `/api/sales-orders/${so.id}/deliver`, OWN, { date: today() }))
  const v = await ok(req('POST', `/api/sales-orders/${so.id}/invoice`, OWN, { date: today() }))
  const r = await ok(req('POST', '/api/customer-receipts', FIN, { customerId: 'c2', date: today(), bankAccount: '1110', amount: '60', allocations: [{ invoiceId: v.id, amount: '60' }] }))
  qNo = q.docNo; soNo = so.docNo; invNo = v.docNo; rctNo = r.docNo
  assert.notEqual((await stockOf('LED-18')).onHand, before0.stock.onHand)
  const nos = (await ok(req('GET', `/api/chain-delete/sales_order/${so.id}`, OWN))).docs.map((x: R) => x.no) as string[]
  assert.ok(nos.includes(qNo) && nos.includes(soNo) && nos.includes(invNo) && nos.includes(rctNo))
  dnNo = nos.find(n => n.startsWith('DN'))!
  void d
  const pv = await ok(req('POST', `/api/chain-delete/sales_order/${so.id}/preview`, OWN, { ids: [q.id] }))
  assert.equal(pv.selected.length, 5)
  assert.deepEqual(pv.impact.stock.map((s: R) => [s.sku, s.qty]), [['LED-18', '2']])
  const del = await ok(req('POST', `/api/chain-delete/sales_order/${so.id}`, OWN, { ids: [q.id], reason: 'Entered for the wrong customer', password: PW }))
  assert.deepEqual(del.deleted.map((x: R) => x.label), ['Customer receipt', 'Sales invoice', 'Delivery note', 'Sales order', 'Quotation'])
  const s = await stockOf('LED-18')
  assert.deepEqual(s, before0.stock)
  assert.deepEqual(await tb(), before0.tb)
  assert.equal(await owed('c2'), before0.owed)
  // gone from the lists and the screens
  assert.equal((await req('GET', `/api/sales-invoices/${v.id}`, OWN)).statusCode, 404)
  assert.equal((await req('GET', `/api/sales-orders/${so.id}`, OWN)).statusCode, 404)
  const list = await ok(req('GET', '/api/deleted-documents', OWN))
  const row = list.rows.find((x: R) => x.docNo === del.docNo)
  assert.equal(row.reason, 'Entered for the wrong customer')
  assert.deepEqual(row.docs.map((x: R) => x.no).sort(), [qNo, soNo, dnNo, invNo, rctNo].sort())
  assert.ok(row.deletedBy)
  // Finance sees the record; sales staff do not
  assert.equal((await req('GET', '/api/deleted-documents', FIN)).statusCode, 200)
  assert.equal((await req('GET', '/api/deleted-documents', SAL)).statusCode, 403)
  // numbers are not given out again
  const q2 = await ok(req('POST', '/api/quotations', OWN, { customerId: 'c2', branchId: 'BR-DXB', wh: WHS, date: today(), lines: [{ sku: 'LED-18', qty: 1, unitPrice: '80' }] }))
  assert.notEqual(q2.docNo, qNo)
})

test('only the receipt and invoice go: the order is confirmed again with what was delivered, the delivery stays, the stock stays out', async () => {
  const s0 = await stockOf('LED-12')
  await ok(req('POST', `/api/chain-delete/sales_invoice/${inv.id}`, OWN, { ids: [inv.id], reason: 'Invoice raised twice', password: PW }))
  const o = await ok(req('GET', `/api/sales-orders/${chainSo.id}`, OWN))
  assert.equal(o.status, 'confirmed')
  assert.equal(Number(o.lines[0].invoiced), 0)
  assert.equal(Number(o.lines[0].toInvoice), 3)
  assert.deepEqual(await stockOf('LED-12'), s0)
  const ch = await ok(req('GET', `/api/chain-delete/sales_order/${chainSo.id}`, OWN))
  assert.deepEqual(ch.docs.map((d: R) => d.type), ['quotation', 'sales_order', 'delivery_note'])
  // and it can be invoiced again
  await ok(req('POST', `/api/sales-orders/${chainSo.id}/invoice`, OWN, { date: today() }))
})

test('only a receipt goes: its invoice is unpaid again', async () => {
  const so = await ok(req('POST', '/api/sales-orders', OWN, { customerId: 'c1', wh: WHS, lines: [{ sku: 'LED-12', qty: 1, unitPrice: '50' }] }))
  await ok(req('POST', `/api/sales-orders/${so.id}/confirm`, OWN, {}))
  const v = await ok(req('POST', `/api/sales-orders/${so.id}/invoice`, OWN, { date: today(), deliver: true }))
  const r = await ok(req('POST', '/api/customer-receipts', FIN, { customerId: 'c1', date: today(), bankAccount: '1110', amount: '52.50', allocations: [{ invoiceId: v.id, amount: '52.50' }] }))
  await ok(req('POST', `/api/chain-delete/customer_receipt/${r.id}`, OWN, { ids: [r.id], reason: 'Bounced cheque entered as cash', password: PW }))
  const after1 = await ok(req('GET', `/api/sales-invoices/${v.id}`, OWN))
  assert.equal(Number(after1.paid), 0)
})

test('a return in the chain refuses it, naming why', async () => {
  const so = await ok(req('POST', '/api/sales-orders', OWN, { customerId: 'c1', wh: WHS, lines: [{ sku: 'LED-12', qty: 2, unitPrice: '50' }] }))
  await ok(req('POST', `/api/sales-orders/${so.id}/confirm`, OWN, {}))
  const v = await ok(req('POST', `/api/sales-orders/${so.id}/invoice`, OWN, { date: today(), deliver: true }))
  await ok(req('POST', `/api/sales-invoices/${v.id}/credit-note`, OWN, { date: today(), reason: 'Damaged', lines: [{ lineNo: 1, qty: 1 }] }))
  const pv = await ok(req('POST', `/api/chain-delete/sales_invoice/${v.id}/preview`, OWN, { ids: [v.id] }))
  assert.match(pv.problems.map((x: R) => x.text).join(' '), /is a return/)
  const r = await req('POST', `/api/chain-delete/sales_invoice/${v.id}`, OWN, { ids: [v.id], reason: 'test it', password: PW })
  assert.equal(r.statusCode, 409)
  assert.match(r.json().message, /is a return/)
})

test('the purchase chain: order → goods receipt → bill → payment; stock, cost and the supplier balance are as before', async () => {
  const s0 = await stockOf('TUB-T8'), t0 = await tb()
  const po = await ok(req('POST', '/api/purchase-orders', OWN, { supplierId: 's2', wh: WHS, lines: [{ sku: 'TUB-T8', qty: 6, unitPrice: '9' }] }))
  await ok(req('POST', `/api/purchase-orders/${po.id}/confirm`, OWN, {}))
  await ok(req('POST', `/api/purchase-orders/${po.id}/receive`, OWN, {}))
  const bill = await ok(req('POST', '/api/purchase-bills', FIN, { supplierId: 's2', supplierInvoiceNo: `CD-${Date.now()}`, poId: po.id, lines: [{ poLineNo: 1, qty: 6 }] }))
  const pay = await ok(req('POST', '/api/supplier-payments', FIN, { supplierId: 's2', date: today(), bankAccount: '1110', amount: '20', allocations: [{ billId: bill.id, amount: '20' }] }))
  assert.ok(pay.id)
  assert.equal((await stockOf('TUB-T8')).onHand, s0.onHand + 6)
  const ch = await ok(req('GET', `/api/chain-delete/purchase_bill/${bill.id}`, OWN))
  assert.deepEqual(ch.docs.map((d: R) => d.type), ['purchase_order', 'goods_receipt', 'purchase_bill', 'supplier_payment'])
  await ok(req('POST', `/api/chain-delete/purchase_bill/${bill.id}`, OWN, { ids: [po.id], reason: 'Duplicate order', password: PW }))
  assert.deepEqual(await stockOf('TUB-T8'), s0)
  assert.deepEqual(await tb(), t0)
})

test('goods already sold cannot be taken back: deleting their goods receipt is refused', async () => {
  const sku = 'LED-06'
  const s0 = await stockOf(sku)
  const po = await ok(req('POST', '/api/purchase-orders', OWN, { supplierId: 's2', wh: WHS, lines: [{ sku, qty: 2, unitPrice: '10' }] }))
  await ok(req('POST', `/api/purchase-orders/${po.id}/confirm`, OWN, {}))
  await ok(req('POST', `/api/purchase-orders/${po.id}/receive`, OWN, {}))
  // sell everything there is
  const all = s0.onHand - s0.reserved + 2
  const so = await ok(req('POST', '/api/sales-orders', OWN, { customerId: 'c1', wh: WHS, lines: [{ sku, qty: all, unitPrice: '30' }] }))
  await ok(req('POST', `/api/sales-orders/${so.id}/confirm`, OWN, {}))
  await ok(req('POST', `/api/sales-orders/${so.id}/invoice`, OWN, { date: today(), deliver: true }))
  const pv = await ok(req('POST', `/api/chain-delete/purchase_order/${po.id}/preview`, OWN, { ids: [po.id] }))
  assert.match(pv.problems.map((x: R) => x.text).join(' '), /would be taken back out, but only 0 is free/)
})

test('a return request waiting for approval on the invoice refuses it, naming the request', async () => {
  await ok(req('GET', '/api/process/setup', OWN))
  const draft = async (definition: object) => { await ok(req('PUT', '/api/process/templates/pt-sales/draft', OWN, { definition })); await ok(req('POST', '/api/process/templates/pt-sales/publish', OWN, { note: 'chain delete test' })) }
  await draft({ steps: { sales_return_request: 'mandatory' } })
  try {
    const so = await ok(req('POST', '/api/sales-orders', OWN, { customerId: 'c1', wh: WHS, lines: [{ sku: 'LED-12', qty: 2, unitPrice: '40' }] }))
    await ok(req('POST', `/api/sales-orders/${so.id}/confirm`, OWN, {}))
    const inv = await ok(req('POST', `/api/sales-orders/${so.id}/invoice`, OWN, { date: today(), deliver: true }))
    const r = await ok(req('POST', `/api/sales-invoices/${inv.id}/credit-note`, FIN, { reason: 'Damaged on arrival', lines: [{ lineNo: 1, qty: 1, returnQty: 1 }] }))
    assert.ok(r.returnRequest?.docNo, 'kept as a request')
    const pv = await ok(req('POST', `/api/chain-delete/sales_invoice/${inv.id}/preview`, OWN, { ids: [inv.id] }))
    assert.match(pv.problems.map((x: R) => x.text).join(' '), new RegExp(`Return request ${r.returnRequest.docNo} on Sales invoice ${inv.docNo} is waiting for approval`))
    assert.equal((await req('POST', `/api/chain-delete/sales_invoice/${inv.id}`, OWN, { ids: [inv.id], reason: 'Duplicate', password: PW })).statusCode, 409)
  } finally { await draft({}) }
})

test('Cancelled Invoices: only the invoices, and a branch manager sees only those of their own branches (29 Dec)', async () => {
  const sale = async (wh: string) => { const v = await ok(req('POST', '/api/sales-invoices', OWN, { customerId: 'c1', wh, date: today(), lines: [{ sku: 'LED-12', qty: 1, unitPrice: '100' }] }))
    await ok(req('POST', `/api/chain-delete/sales_invoice/${v.id}`, OWN, { ids: [v.id], reason: 'Entered twice', password: PW })); return v.docNo as string }
  const dxb = await sale(WHS), shj = await sale('WH-SHJ')
  const nos = async (c: string) => { const r = await ok(req('GET', '/api/deleted-documents?of=invoices', c)); assert.ok(r.rows.every((x: R) => x.docs.every((d: R) => d.type === 'sales_invoice'))); return r.rows.flatMap((x: R) => x.docs.map((d: R) => d.no)) as string[] }
  const all = await nos(FIN); assert.ok(all.includes(dxb) && all.includes(shj))
  const u = await ok(req('POST', '/api/users', OWN, { name: 'Sharjah Manager', email: 'shj.mgr@marwacoast.example', roleId: 'branch_manager', password: 'Quiet-lantern-2026', allBranches: false, branches: ['BR-SHJ'] }))
  assert.ok(u.id); await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [u.id])
  const MGR = await login(app, 'shj.mgr@marwacoast.example', 'Quiet-lantern-2026'), mine = await nos(MGR)
  assert.ok(mine.includes(shj) && !mine.includes(dxb)); assert.equal((await req('GET', '/api/deleted-documents?of=invoices', SAL)).statusCode, 403)
})

test('a document in a filed VAT return is refused (Q4); last, since the return closes that day for everyone', async () => {
  const d = new Date(Date.now() + 4 * 3600000 - 3 * 86400000).toISOString().slice(0, 10)
  const v = await ok(req('POST', '/api/sales-invoices', OWN, { customerId: 'c1', wh: WHS, date: d, lines: [{ sku: 'SVC-INSTALL', qty: 1, unitPrice: '100' }] }).then(async x => x.statusCode === 200 ? x : req('POST', '/api/sales-invoices', OWN, { customerId: 'c1', wh: WHS, date: d, lines: [{ sku: 'LED-12', qty: 1, unitPrice: '100' }] })))
  await ok(req('POST', '/api/vat-returns', FIN, { periodId: `T${Date.now() % 100000}`, label: 'Test day', from: d, to: d }))
  const pv = await ok(req('POST', `/api/chain-delete/sales_invoice/${v.id}/preview`, OWN, { ids: [v.id] }))
  assert.match(pv.problems.map((x: R) => x.text).join(' '), /which is filed/)
})
