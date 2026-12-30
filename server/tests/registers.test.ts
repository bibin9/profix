import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { today } from '../src/stock.js'

/*
 * BRD 20 Dec, BR-111: the sales register and the purchase register list every document type of the module on one page,
 * with links to the source and next documents, filters, totals by type, a by-line view, and the role rules (sales sees
 * no purchase register, the storekeeper sees only delivery notes and goods receipts without prices, HR sees neither).
 */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

type Row = Record<string, any>
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const day = (offset: number) => { const d = new Date(`${today()}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10) }
const P = `from=${day(-30)}&to=${day(0)}`

let enq: Row, q: Row, so: Row, inv: Row, rc: Row, po: Row, bill: Row, pay: Row
test('a sales flow: enquiry, quotation, order, delivery, invoice, receipt', async () => {
  enq = await ok(send('/api/enquiries', { customerId: 'c3', source: 'Phone', subject: 'Register check', owner: 'Aisha', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 4 }] }, SAL))
  q = await ok(send('/api/quotations', { customerId: 'c3', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: '4', unitPrice: '50' }] }, SAL))
  so = await ok(send(`/api/quotations/${q.id}/convert`, { wh: 'WH-DXB-MAIN' }, SAL))
  if (so.status === 'draft') so = await ok(send(`/api/sales-orders/${so.id}/confirm`, {}, SAL))
  await ok(send(`/api/sales-orders/${so.id}/deliver`, {}, OWN))
  inv = await ok(send(`/api/sales-orders/${so.id}/invoice`, {}, SAL))
  rc = await ok(send('/api/customer-receipts', { customerId: 'c3', date: day(0), bankAccount: '1110', amount: '100', allocations: [{ invoiceId: inv.id, amount: '100' }] }, FIN))
})

test('a purchase flow: order, goods receipt, bill, payment', async () => {
  po = await ok(send('/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', supplierRef: 'REG-Q1', lines: [{ sku: 'MCB-32', qty: 10, unitPrice: '20' }] }, FIN))
  if (po.status === 'draft') po = await ok(send(`/api/purchase-orders/${po.id}/confirm`, {}, FIN))
  await ok(send(`/api/purchase-orders/${po.id}/receive`, {}, WH))
  bill = await ok(send('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'REG-INV-1', poId: po.id, lines: [{ poLineNo: 1, qty: 10 }] }, FIN))
  pay = await ok(send('/api/supplier-payments', { supplierId: 's3', bankAccount: '1110', amount: '50', allocations: [{ billId: bill.id, amount: '50' }] }, FIN))
})

test('BR-111: the owner sees every sales document type with links, totals by type and statuses', async () => {
  const r = await ok(get(`/api/registers/sales?${P}`, OWN))
  assert.deepEqual(r.types.map((t: Row) => t.id), ['enquiry', 'quotation', 'sales_order', 'delivery_note', 'sales_invoice', 'credit_note', 'customer_receipt', 'customer_deposit'])
  const by = (type: string, id: string) => r.rows.find((x: Row) => x.type === type && x.id === id)
  const qr = by('quotation', q.id), sr = by('sales_order', so.id), ir = by('sales_invoice', inv.id), rr = by('customer_receipt', rc.receipt?.id ?? rc.id)
  assert.ok(by('enquiry', enq.id), 'the enquiry is listed')
  assert.ok(qr && sr && ir && rr, 'quotation, order, invoice and receipt are listed')
  assert.ok(r.rows.some((x: Row) => x.type === 'delivery_note'), 'the delivery note is listed')
  assert.ok(qr.next.some((l: Row) => l.id === so.id), 'the quotation links to its order')
  assert.ok(sr.source.some((l: Row) => l.id === q.id) && sr.next.some((l: Row) => l.id === inv.id), 'the order links back and forward')
  assert.ok(ir.next.some((l: Row) => l.type === 'customer_receipt'), 'the invoice links to its receipt')
  assert.equal(ir.status, 'partly_paid'); assert.equal(ir.settled, '100.00'); assert.equal(ir.balance, (Number(ir.total) - 100).toFixed(2))
  assert.equal(ir.personName.length > 0, true)
  // a type's total adds its rows
  const t = r.types.find((x: Row) => x.id === 'sales_invoice')
  assert.equal(t.total, r.rows.filter((x: Row) => x.type === 'sales_invoice').reduce((a: number, x: Row) => a + Number(x.total), 0).toFixed(2))
  // the register's invoices agree with the existing invoice list
  const invoices = (await ok(get('/api/sales-invoices', OWN))) as Row[]
  const mine = invoices.filter(x => x.date >= day(-30) && x.date <= day(0))
  assert.equal(t.count, mine.length)
  assert.ok(r.statuses.includes('partly_paid'))
})

test('UAT 28 Dec: money received or paid before its invoice or bill is listed as an advance, tied to its order, and only for those who see advances', async () => {
  const c = await ok(send('/api/customer-advances', { partyId: 'c3', orderId: undefined, amount: '100', bankAccount: '1110', branchId: 'BR-DXB', ref: 'TT-28' }, FIN))
  const s = await ok(send('/api/supplier-advances', { partyId: 's3', amount: '60', bankAccount: '1110', branchId: 'BR-SHJ', recoveryPct: 100 }, FIN))
  const sales = await ok(get(`/api/registers/sales?${P}`, FIN)), row = sales.rows.find((x: Row) => x.id === c.id)
  assert.deepEqual([row.type, row.total, row.settled, row.balance, row.status, row.ref], ['customer_deposit', '100.00', '0.00', '100.00', 'Unallocated', 'TT-28'])
  assert.equal(sales.types.find((t: Row) => t.id === 'customer_deposit').total, '100.00')
  const buys = await ok(get(`/api/registers/purchase?${P}&type=supplier_advance`, FIN))
  assert.deepEqual(buys.rows.map((x: Row) => [x.id, x.total]), [[s.id, '60.00']])
  // an item filter leaves money documents out, and the sales role, which has no advances screen, does not get them
  assert.ok(!(await ok(get(`/api/registers/sales?${P}&sku=LED-12`, FIN))).rows.some((x: Row) => x.type === 'customer_deposit'))
  const seen = await ok(get(`/api/registers/sales?${P}`, SAL))
  assert.ok(!seen.types.some((t: Row) => t.id === 'customer_deposit') && !seen.rows.some((x: Row) => x.type === 'customer_deposit'))
  assert.ok(!(await ok(get(`/api/registers/purchase?${P}`, WH))).types.some((t: Row) => t.id === 'supplier_advance'))
})

test('BR-111: filters by type, status, party, text anywhere, amount, item, and the by-line view', async () => {
  const only = await ok(get(`/api/registers/sales?${P}&type=quotation`, OWN))
  assert.ok(only.rows.length >= 1 && only.rows.every((x: Row) => x.type === 'quotation'))
  const st = await ok(get(`/api/registers/sales?${P}&status=partly_paid`, OWN))
  assert.ok(st.rows.every((x: Row) => x.status === 'partly_paid') && st.rows.some((x: Row) => x.id === inv.id))
  const party = await ok(get(`/api/registers/sales?${P}&partyId=c3`, OWN))
  assert.ok(party.rows.length >= 5 && party.rows.every((x: Row) => x.partyId === 'c3'))
  const text = await ok(get(`/api/registers/sales?${P}&q=${encodeURIComponent(so.docNo.slice(-3))}`, OWN))
  assert.ok(text.rows.some((x: Row) => x.id === so.id))
  const amt = await ok(get(`/api/registers/sales?${P}&min=1000000`, OWN))
  assert.equal(amt.rows.length, 0)
  const item = await ok(get(`/api/registers/sales?${P}&sku=LED-12&detail=1`, OWN))
  assert.ok(item.rows.some((x: Row) => x.id === inv.id))
  assert.ok(item.lines.length > 0 && item.lines.every((l: Row) => l.sku === 'LED-12'))
  assert.ok(item.lines.some((l: Row) => l.type === 'sales_invoice' && l.rate !== null && l.net !== null))
  assert.equal((await get(`/api/registers/sales?from=${day(0)}&to=${day(-1)}`, OWN)).statusCode, 400)
  assert.equal((await get(`/api/registers/sales?${P}&type=purchase_bill`, OWN)).statusCode, 400)
})

test('30 Dec: several types at once, the invoices and returns a register opens on, and none the role may not open', async () => {
  const both = await ok(get(`/api/registers/sales?${P}&type=sales_invoice,credit_note`, OWN)), all = await ok(get(`/api/registers/sales?${P}`, OWN))
  const want = all.rows.filter((x: Row) => ['sales_invoice', 'credit_note'].includes(x.type)).map((x: Row) => x.id)
  assert.ok(want.includes(inv.id)); assert.deepEqual(both.rows.map((x: Row) => x.id), want)
  assert.equal(both.types.length, all.types.length)
  const buys = await ok(get(`/api/registers/purchase?${P}&type=purchase_bill,purchase_return`, FIN))
  assert.ok(buys.rows.some((x: Row) => x.id === bill.id) && buys.rows.every((x: Row) => ['purchase_bill', 'purchase_return'].includes(x.type)))
  assert.equal((await get(`/api/registers/sales?${P}&type=sales_invoice,purchase_bill`, OWN)).statusCode, 400)
  assert.equal((await get(`/api/registers/purchase?${P}&type=goods_receipt,purchase_bill`, WH)).statusCode, 400)
})

test('BR-111: the purchase register lists orders, receipts, bills and payments with their links', async () => {
  const r = await ok(get(`/api/registers/purchase?${P}`, FIN))
  assert.deepEqual(r.types.map((t: Row) => t.id), ['material_request', 'rfq', 'purchase_order', 'goods_receipt', 'purchase_bill', 'purchase_return', 'landed_voucher', 'supplier_payment', 'supplier_advance'])
  const pr = r.rows.find((x: Row) => x.type === 'purchase_order' && x.id === po.id)
  const br = r.rows.find((x: Row) => x.type === 'purchase_bill' && x.id === bill.id)
  assert.ok(pr && br)
  assert.equal(pr.ref, 'REG-Q1')
  assert.ok(pr.next.some((l: Row) => l.type === 'goods_receipt') && pr.next.some((l: Row) => l.id === bill.id))
  assert.ok(br.next.some((l: Row) => l.type === 'supplier_payment'))
  assert.equal(br.status, 'partly_paid')
  assert.ok(r.rows.some((x: Row) => x.type === 'supplier_payment' && x.total === '50.00'))
  // bills agree with the existing purchase register
  const old = await ok(get(`/api/reports/purchase-register?${P}&returns=exclude`, FIN))
  assert.equal(r.types.find((t: Row) => t.id === 'purchase_bill').total, old.totals.total)
})

test('BR-111: roles: sales has no purchase register and no receipts; the storekeeper sees stock documents only, without prices; HR sees neither', async () => {
  const s = await ok(get(`/api/registers/sales?${P}`, SAL))
  assert.ok(!s.types.some((t: Row) => t.id === 'customer_receipt'), 'sales does not see customer receipts (a finance screen)')
  assert.ok(s.rows.every((x: Row) => ['BR-DXB', 'BR-AUH'].includes(x.branchId)), 'sales sees its branches only')
  assert.equal((await get(`/api/registers/purchase?${P}`, SAL)).statusCode, 403)
  const w = await ok(get(`/api/registers/purchase?${P}`, WH))
  assert.deepEqual(w.types.map((t: Row) => t.id), ['goods_receipt'])
  assert.equal(w.prices, false)
  assert.ok(w.rows.length >= 1 && w.rows.every((x: Row) => x.total === null && x.net === null))
  assert.ok(w.rows.every((x: Row) => x.next.every((l: Row) => l.type !== 'purchase_bill')), 'no link to a bill the storekeeper cannot open')
  assert.ok(w.rows.some((x: Row) => x.source.some((l: Row) => l.type === 'purchase_order')), 'the order a receipt came from is linked: the storekeeper opens orders')
  const wd = await ok(get(`/api/registers/purchase?${P}&detail=1`, WH))
  assert.ok(wd.lines.every((l: Row) => l.rate === null && l.net === null))
  const ws = await ok(get(`/api/registers/sales?${P}`, WH))
  assert.deepEqual(ws.types.map((t: Row) => t.id), ['delivery_note'])
  assert.equal((await get(`/api/registers/purchase?${P}&type=purchase_bill`, WH)).statusCode, 400)
  assert.equal((await get(`/api/registers/sales?${P}`, HR)).statusCode, 403)
  assert.equal((await get(`/api/registers/purchase?${P}`, HR)).statusCode, 403)
  assert.equal((await get(`/api/registers/sales?${P}&branchId=BR-SHJ`, SAL)).statusCode, 400)
})
