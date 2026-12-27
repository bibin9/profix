import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* 27 Dec (client: "why i dont have edit option", on an unpaid invoice made from its order; "all the screens as always"): Edit
   on a posted document made from its order, its invoice, its receipt or several orders. It keeps its number and date, the
   order's quantities follow, and the ledger moves by the difference only. Opening the form changes nothing, and what cannot
   be edited says why. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WHS = '', SAL = ''
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const today = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10), WH = 'WH-DXB-MAIN'
before(async () => {
  ({ app, teardown } = await setup())
  ;[OWN, FIN, WHS, SAL] = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string, string]
})
after(async () => teardown?.())

let customer: R, supplier: R
const post = async (docType: string, path: string, payload: R, form: R) => {
  const d = (await ok(req('POST', '/posting-drafts', OWN, { docType, path, payload, form, summary: { party: 'Test', text: 'x' } }))).draft
  return ok(req('POST', `/posting-drafts/${d.id}/submit`, OWN, {}))
}
const check = (type: string, id: string, cookie = OWN) => ok(req('GET', `/posted-amend/${type}/${id}`, cookie))
/** Edit as the screen does it: the check, the form when none was kept, and what the form reads. */
const open = async (type: string, id: string, cookie = OWN) => {
  const c = await check(type, id, cookie)
  assert.equal(c.available, true, JSON.stringify(c.problems))
  const draftId = c.draftId ?? (await ok(req('POST', `/posted-amend/${type}/${id}/form`, cookie, {}))).draftId
  const d = await ok(req('GET', `/posting-drafts/${draftId}`, cookie)), b = await ok(req('GET', `/posted-amend/${type}/${id}/read`, cookie))
  return { c, form: (b.form ?? d.form) as R, books: b }
}
const save = (type: string, id: string, docType: string, path: string, payload: R, form: R = {}, cookie = OWN) =>
  req('POST', `/posted-amend/${type}/${id}`, cookie, { docType, path, payload, form, reason: 'Entered wrong', summary: { party: 'Test', text: 'x' } })
const tb = async () => { const r = await ok(req('GET', '/trial-balance', OWN)); return Object.fromEntries(((r.rows ?? r) as R[]).map(x => [x.code, (Number(x.debit) - Number(x.credit)).toFixed(2)])) }
const stock = async (sku: string) => Number((await ok(req('GET', '/stock', OWN)) as unknown as R[]).find(r => r.sku === sku && r.wh === WH)?.onHand ?? 0)
const so = async (lines: R[], over: R = {}) => { const o = await ok(req('POST', '/sales-orders', OWN, { customerId: customer.id, wh: WH, date: today, lines, ...over })); await ok(req('POST', `/sales-orders/${o.id}/confirm`, OWN, {})); return o }
const po = async (lines: R[]) => { const o = await ok(req('POST', '/purchase-orders', OWN, { supplierId: supplier.id, wh: WH, date: today, lines })); await ok(req('POST', `/purchase-orders/${o.id}/confirm`, OWN, {})); return o }
const soLine = async (id: string, n = 1) => ((await ok(req('GET', `/sales-orders/${id}`, OWN))).lines as R[]).find(l => l.lineNo === n)!

test('setup', async () => {
  customer = await ok(req('POST', '/customers', OWN, { name: 'Company C Edit LLC', phone: '+971 4 555 0211', city: 'Dubai', creditDays: 30, creditLimit: '0' }))
  supplier = await ok(req('POST', '/suppliers', OWN, { name: 'Edit Supplies', phone: '+971 4 555 0212', city: 'Dubai', creditDays: 30 }))
  await ok(req('POST', '/items', OWN, { sku: 'SERV1', name: 'Service one', brand: 'Generic', kind: 'service', uom: 'PCS', salePrice: '100' }))
})

test('the client\'s case: an unpaid invoice of a service at 10% off, made from its order, opens with Edit and is posted again on its number and date', async () => {
  const t0 = await tb(), o = await so([{ sku: 'SERV1', qty: '3', unitPrice: '100', discountPct: '10' }])
  const path = `/sales-orders/${o.id}/invoice`
  const i = await post('invoice', path, { date: today }, { from: 'so', fromId: o.id, mode: 'inv' })
  assert.equal(Number(i.result.total), 283.5)
  const t1 = await tb()
  const e = await open('sales_invoice', i.docId, FIN)
  // the form holds what was invoiced, though the draft had left the quantity unsaid, and its order is open again behind it
  assert.deepEqual([e.form.from, e.form.fromId, e.form.inv.qty, e.form.inv.price], ['so', o.id, { 1: '3' }, {}])
  assert.equal(Number(e.books.salesOrders[0].lines[0].toInvoice), 3)
  // opening it changed nothing
  assert.deepEqual(await tb(), t1)
  assert.equal(Number((await soLine(o.id)).toInvoice), 0)
  // posted again as it was: the books are the same to the fils
  const same = await ok(save('sales_invoice', i.docId, 'invoice', path, { date: '2020-01-01', deliver: false, lines: [{ lineNo: 1, qty: '3' }] }, e.form, FIN))
  assert.deepEqual([same.result.docNo, same.result.date, Number(same.result.total)], [i.docNo, i.result.date, 283.5])
  assert.deepEqual(await tb(), t1)
  // two of three: the third is still to invoice on the order
  const two = await ok(save('sales_invoice', same.result.id, 'invoice', path, { date: today, deliver: false, lines: [{ lineNo: 1, qty: '2' }] }, e.form, FIN))
  assert.deepEqual([two.result.docNo, Number(two.result.total)], [i.docNo, 189])
  assert.equal(Number((await soLine(o.id)).toInvoice), 1)
  // more than ordered is refused and nothing changes
  const t2 = await tb()
  assert.ok((await save('sales_invoice', two.result.id, 'invoice', path, { date: today, deliver: false, lines: [{ lineNo: 1, qty: '9' }] }, e.form, FIN)).statusCode >= 400)
  assert.deepEqual(await tb(), t2)
  // Sales and the warehouse are not offered it
  for (const c of [SAL, WHS]) for (const u of ['', '/read']) assert.equal((await req('GET', `/posted-amend/sales_invoice/${two.result.id}${u}`, c)).statusCode, 403)
  await ok(req('POST', `/posted-delete/sales_invoice/${two.result.id}`, FIN, { reason: 'Test done' }))
  assert.deepEqual(await tb(), t0)
})

test('an invoice of a part delivery keeps its own quantity when more has gone out since', async () => {
  const o = await so([{ sku: 'LED-12', qty: '5', unitPrice: '40' }])
  await ok(req('POST', `/sales-orders/${o.id}/deliver`, OWN, { date: today, lines: [{ lineNo: 1, qty: '2' }] }))
  const i = await post('invoice', `/sales-orders/${o.id}/invoice`, { date: today }, { from: 'so', fromId: o.id, mode: 'inv', inv: { qty: {} } })
  assert.equal(Number(i.result.total), 84)
  await ok(req('POST', `/sales-orders/${o.id}/deliver`, OWN, { date: today, lines: [{ lineNo: 1, qty: '3' }] }))
  const e = await open('sales_invoice', i.docId)
  assert.deepEqual(e.form.inv.qty, { 1: '2' })
  assert.equal(Number(e.books.salesOrders[0].lines[0].toInvoice), 5)
})

test('delivered and invoiced together: the goods go back and go out again at the new quantity; Finance, who cannot deliver, is told so', async () => {
  const q0 = await stock('LED-12'), o = await so([{ sku: 'LED-12', qty: '4', unitPrice: '40' }, { sku: 'SERV1', qty: '1', unitPrice: '100' }])
  const path = `/sales-orders/${o.id}/invoice`
  const i = await post('invoice', path, { date: today, deliver: true }, { from: 'so', fromId: o.id, mode: 'both', review: { qty: { 1: 4, 2: 1 } } })
  assert.equal(await stock('LED-12'), q0 - 4)
  const f = await check('sales_invoice', i.docId, FIN)
  assert.equal(f.available, false)
  assert.match(f.own[0].text, /your role cannot deliver goods/)
  const e = await open('sales_invoice', i.docId)
  assert.deepEqual([e.form.mode, e.form.inv.withGoods, e.form.inv.qty], ['inv', true, { 1: '4', 2: '1' }])
  const a = await ok(save('sales_invoice', i.docId, 'invoice', path, { date: today, deliver: true, sendRest: true, lines: [{ lineNo: 1, qty: '3' }, { lineNo: 2, qty: '1' }] }, e.form))
  assert.deepEqual([a.result.docNo, Number(a.result.total)], [i.docNo, 231])
  assert.equal(await stock('LED-12'), q0 - 3)
  const l = await soLine(o.id)
  assert.deepEqual([Number(l.toDeliver), Number(l.toInvoice)], [1, 0])
})

test('a delivery note made from its order, and one made from its invoice', async () => {
  const q0 = await stock('LED-12'), o = await so([{ sku: 'LED-12', qty: '5', unitPrice: '40' }]), path = `/sales-orders/${o.id}/deliver`
  const d = await post('delivery', path, { date: today, lines: [{ lineNo: 1, qty: '2' }] }, { from: 'so', fromId: o.id, mode: 'dn', review: { qty: { 1: 2 }, cost: {}, note: '' } })
  const e = await open('delivery_note', d.docId)
  assert.equal(Number(e.books.salesOrders[0].lines[0].toDeliver), 5)
  const a = await ok(save('delivery_note', d.docId, 'delivery', path, { date: today, lines: [{ lineNo: 1, qty: '4' }] }, e.form))
  assert.equal(a.result.delivery.docNo, d.docNo)
  assert.equal(await stock('LED-12'), q0 - 4)
  const v = await ok(req('POST', '/sales-invoices', OWN, { customerId: customer.id, wh: WH, date: today, deliver: false, lines: [{ sku: 'LED-12', qty: 3, unitPrice: '40' }] }))
  const p2 = `/sales-invoices/${v.id}/deliver`
  const d2 = await ok(req('POST', p2, OWN, { date: today, lines: [{ lineNo: 1, qty: '3' }] }))
  const e2 = await open('delivery_note', d2.delivery.id)
  assert.deepEqual([e2.form.from, e2.form.review.qty], ['invoice', { 1: 3 }])
  // what is left to deliver on the invoice, without this delivery
  const r = await ok(req('GET', `/posted-amend/delivery_note/${d2.delivery.id}/read?path=${encodeURIComponent(`/sales-invoices/${v.id}`)}`, OWN))
  assert.equal(Number(r.lines[0].toDeliver), 3)
  const a2 = await ok(save('delivery_note', d2.delivery.id, 'delivery', p2, { date: today, lines: [{ lineNo: 1, qty: '1' }] }, e2.form))
  assert.equal(a2.result.delivery.docNo, d2.delivery.docNo)
  assert.equal(await stock('LED-12'), q0 - 5)
})

test('several orders on one delivery note, and on one invoice', async () => {
  const a = await so([{ sku: 'LED-12', qty: '2', unitPrice: '40' }]), b = await so([{ sku: 'LED-12', qty: '3', unitPrice: '40' }])
  const take = (x: string, y: string) => ({ date: today, orders: [{ soId: a.id, lines: [{ lineNo: 1, qty: x }] }, { soId: b.id, lines: [{ lineNo: 1, qty: y }] }] })
  const d = await ok(req('POST', '/sales-orders/deliver-many', OWN, take('2', '3')))
  const e = await open('delivery_note', d.id)
  assert.deepEqual([e.form.multi, e.form.qty], [true, { [`${a.id}:1`]: '2', [`${b.id}:1`]: '3' }])
  const dn = await ok(save('delivery_note', d.id, 'delivery', '/sales-orders/deliver-many', take('2', '1'), e.form))
  assert.equal(dn.result.docNo, d.docNo)
  assert.equal(Number((await soLine(b.id)).toDeliver), 2)
  const i = await ok(req('POST', '/sales-orders/invoice-many', OWN, take('2', '1')))
  // invoiced now: the delivery note names the invoice and is not changed under it
  const held = await check('delivery_note', dn.result.id)
  assert.ok(!held.available && held.problems.some((x: R) => x.text.includes(i.docNo)), JSON.stringify(held.problems))
  const e2 = await open('sales_invoice', i.id)
  const list = await ok(req('GET', `/posted-amend/sales_invoice/${i.id}/read?path=${encodeURIComponent(`/sales-orders/open-lines?customerId=${customer.id}&for=invoice`)}`, OWN))
  assert.ok(JSON.stringify(list).includes(a.id) && JSON.stringify(list).includes(b.id), 'both orders are open to pick again')
  const v = await ok(save('sales_invoice', i.id, 'invoice', '/sales-orders/invoice-many', take('1', '1'), e2.form))
  assert.deepEqual([v.result.docNo, Number(v.result.total)], [i.docNo, 84])
  assert.equal(Number((await soLine(a.id)).toInvoice), 1)
})

test('a goods receipt on its order, and the bill of that order, each on its number; the receipt says why once it is billed', async () => {
  const q0 = await stock('SWT-1G'), o = await po([{ sku: 'SWT-1G', qty: '10', unitPrice: '9' }]), path = `/purchase-orders/${o.id}/receive`
  const g = await post('grn', path, { date: today, lines: [{ lineNo: 1, qty: '6' }] }, { from: 'po', fromId: o.id, review: { qty: { 1: 6 }, cost: {}, note: '' } })
  const e = await open('goods_receipt', g.docId)
  assert.equal(Number(e.books.purchaseOrders[0].lines[0].received ?? e.books.purchaseOrders[0].lines[0].receivedQty ?? 0), 0)
  const a = await ok(save('goods_receipt', g.docId, 'grn', path, { date: today, lines: [{ lineNo: 1, qty: '4' }] }, e.form))
  const grn = a.result.receipt
  assert.equal(grn.docNo, g.docNo)
  assert.equal(await stock('SWT-1G'), q0 + 4)
  const bill = (qty: string) => ({ supplierId: supplier.id, poId: o.id, supplierInvoiceNo: 'ED-1', date: today, lines: [{ poLineNo: 1, qty, unitPrice: '9' }] })
  const b = await ok(req('POST', '/purchase-bills', OWN, bill('4')))
  const f = await open('purchase_bill', b.id, FIN)
  assert.deepEqual([f.form.mode, f.form.po, f.form.bq], ['po', o.id, { 1: '4' }])
  const b2 = await ok(save('purchase_bill', b.id, 'bill', '/purchase-bills', bill('3'), f.form, FIN))
  assert.deepEqual([b2.result.docNo, Number(b2.result.total)], [b.docNo, 28.35])
  const no = await check('goods_receipt', grn.id)
  assert.equal(no.available, false)
  assert.ok(no.problems.some((x: R) => x.text.includes(b.docNo)), JSON.stringify(no.problems))
  // less than was billed would leave the bill ahead of the goods
  assert.equal((await save('goods_receipt', grn.id, 'grn', path, { date: today, lines: [{ lineNo: 1, qty: '2' }] })).statusCode, 409)
})

test('a paid invoice names the receipt; once the receipt is changed or deleted it can be edited. The receipt itself is edited too', async () => {
  const o = await so([{ sku: 'SERV1', qty: '1', unitPrice: '100' }])
  const i = await ok(req('POST', `/sales-orders/${o.id}/invoice`, OWN, { date: today }))
  const pay = (amount: string) => ({ customerId: customer.id, date: today, bankAccount: '1110', amount, allocations: [{ invoiceId: i.id, amount }] })
  const r = await ok(req('POST', '/customer-receipts', FIN, pay('100')))
  const c = await check('sales_invoice', i.id, FIN)
  assert.equal(c.available, false)
  assert.ok(c.problems.some((x: R) => x.text.includes(r.docNo)))
  assert.equal((await req('GET', `/posted-amend/sales_invoice/${i.id}/read`, FIN)).statusCode, 409)
  const e = await open('customer_receipt', r.id, FIN)
  assert.deepEqual([e.form.cust, e.form.amt, e.form.ticked], [customer.id, '100.00', [i.id]])
  const r2 = await ok(save('customer_receipt', r.id, 'receipt', '/customer-receipts', pay('60'), e.form, FIN))
  assert.equal(r2.result.docNo, r.docNo)
  assert.equal(Number((await ok(req('GET', `/sales-invoices/${i.id}`, OWN))).outstanding), 45)
  await ok(req('POST', `/posted-delete/customer_receipt/${r2.result.id}`, FIN, { reason: 'Entered wrong' }))
  assert.equal((await check('sales_invoice', i.id, FIN)).available, true)
  // only the form's own reads are answered
  assert.equal((await req('GET', `/posted-amend/sales_invoice/${i.id}/read?path=${encodeURIComponent('/users')}`, FIN)).statusCode, 400)
})
