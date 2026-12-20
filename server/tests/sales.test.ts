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
type Row = Record<string, string>
const stock = async (sku: string, wh: string) => ((await get(`/api/stock?sku=${sku}&wh=${wh}`, OWN)).json() as Row[])[0] ?? { onHand: '0', reserved: '0', available: '0' }
const n = (v: string | undefined) => Number(v ?? 0)
const bal = async (code: string) => {
  const r = (await get('/api/trial-balance', FIN)).json().rows.find((x: Row) => x.code === code)
  return r ? Math.round((Number(r.debit) - Number(r.credit)) * 100) / 100 : 0
}
const sql = (q: string, p: unknown[] = []) => owner.query(q, p)

let quote = '', so = '', inv1 = ''

test('sales raises a Dubai quotation; VAT is 5% per line; only Edit, Send, Convert and Lost are offered; other roles and branches are refused', async () => {
  const r = await send('POST', '/api/quotations', {
    customerId: 'c1', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 100 }, { sku: 'MCB-32', qty: 10, discount: '5' }],
  }, SAL)
  assert.equal(r.statusCode, 200, r.body)
  quote = r.json().id
  assert.match(r.json().docNo, /^QT-\d{4}-00001$/)
  assert.equal(r.json().subtotal, '4105.00') // 100 × 38 + (10 × 31 − 5)
  assert.equal(r.json().vat, '205.25')
  assert.equal(r.json().total, '4310.25')
  assert.deepEqual(r.json().actions, ['edit', 'send', 'convert', 'lost'])
  // HR cannot sell; the Dubai and Abu Dhabi salesperson cannot quote for Sharjah.
  assert.equal((await send('POST', '/api/quotations', { customerId: 'c1', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 1 }] }, HR)).statusCode, 403)
  assert.equal((await send('POST', '/api/quotations', { customerId: 'c4', branchId: 'BR-SHJ', lines: [{ sku: 'LED-12', qty: 1 }] }, SAL)).statusCode, 403)
  // Whole units only for pieces; the same item twice is refused.
  assert.equal((await send('POST', '/api/quotations', { customerId: 'c1', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 1.5 }] }, SAL)).statusCode, 400)
  assert.equal((await send('POST', '/api/quotations', { customerId: 'c1', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 1 }, { sku: 'led-12', qty: 2 }] }, SAL)).statusCode, 400)
})

test('a lost quotation offers nothing more and cannot be converted', async () => {
  const q = (await send('POST', '/api/quotations', { customerId: 'c7', branchId: 'BR-DXB', lines: [{ sku: 'BLB-09', qty: 200 }] }, SAL)).json()
  const r = await send('POST', `/api/quotations/${q.id}/lost`, { reason: 'Price too high' }, SAL)
  assert.equal(r.statusCode, 200, r.body)
  const after = (await get(`/api/quotations/${q.id}`, SAL)).json()
  assert.equal(after.status, 'lost'); assert.deepEqual(after.actions, [])
  assert.equal((await send('POST', `/api/quotations/${q.id}/convert`, { wh: 'WH-DXB-MAIN' }, SAL)).statusCode, 409)
})

test('converting the quotation makes a draft order once; a stale edit is refused; a draft cannot be invoiced', async () => {
  const r = await send('POST', `/api/quotations/${quote}/convert`, { wh: 'WH-DXB-MAIN', customerRef: 'LPO-4471' }, SAL)
  assert.equal(r.statusCode, 200, r.body)
  so = r.json().id
  assert.equal(r.json().status, 'draft'); assert.match(r.json().docNo, /^SO-/); assert.equal(r.json().total, '4310.25')
  assert.deepEqual(r.json().actions, ['edit', 'confirm', 'cancel'])
  const q = (await get(`/api/quotations/${quote}`, SAL)).json()
  assert.equal(q.status, 'accepted'); assert.equal(q.salesOrderId, so); assert.deepEqual(q.actions, [])
  assert.equal((await send('POST', `/api/quotations/${quote}/convert`, { wh: 'WH-DXB-MAIN' }, SAL)).statusCode, 409)
  // Two people edit the same draft: the second save is refused.
  const o = (await get(`/api/sales-orders/${so}`, SAL)).json()
  const body = { customerId: 'c1', wh: 'WH-DXB-MAIN', customerRef: 'LPO-4471', lines: o.lines.map((l: Row) => ({ sku: l.sku, qty: l.qty, unitPrice: l.unitPrice, discount: l.discount })), version: o.version }
  assert.equal((await send('PUT', `/api/sales-orders/${so}`, body, SAL)).statusCode, 200)
  assert.equal((await send('PUT', `/api/sales-orders/${so}`, body, SAL)).statusCode, 409)
  assert.equal((await send('POST', `/api/sales-orders/${so}/invoice`, {}, SAL)).statusCode, 409)
})

test('confirming reserves what Dubai Main has and reports the shortage; Sharjah stock is not touched', async () => {
  const shjBefore = await stock('LED-12', 'WH-SHJ')
  const r = await send('POST', `/api/sales-orders/${so}/confirm`, {}, SAL)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().status, 'confirmed')
  assert.deepEqual(r.json().shortages, ['LED-12 (16 short)'])
  // 9 Dec: nothing is delivered yet, so there is nothing to invoice; sales cannot deliver (the warehouse does)
  assert.deepEqual(r.json().actions, ['cancel'])
  assert.deepEqual((await get(`/api/sales-orders/${so}`, OWN)).json().actions, ['deliver', 'cancel'])
  const led = await stock('LED-12', 'WH-DXB-MAIN')
  assert.equal(n(led.onHand), 84); assert.equal(n(led.reserved), 84); assert.equal(n(led.available), 0)
  assert.equal(n((await stock('MCB-32', 'WH-DXB-MAIN')).reserved), 10)
  assert.deepEqual(await stock('LED-12', 'WH-SHJ'), shjBefore)
  assert.equal((await send('POST', `/api/sales-orders/${so}/confirm`, {}, SAL)).statusCode, 409)
  // Another order cannot take the reserved stock: it confirms with the whole quantity short.
  const o2 = (await send('POST', '/api/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 5 }] }, SAL)).json()
  const c2 = (await send('POST', `/api/sales-orders/${o2.id}/confirm`, {}, SAL)).json()
  assert.deepEqual(c2.shortages, ['LED-12 (5 short)'])
  const cancel = await send('POST', `/api/sales-orders/${o2.id}/cancel`, {}, SAL)
  assert.equal(cancel.statusCode, 200); assert.equal(cancel.json().status, 'cancelled'); assert.deepEqual(cancel.json().actions, [])
})

test('the delivery note comes first: 60 of 100 panels and all the breakers go out; sales cannot invoice before it, nor deliver', async () => {
  const early = await send('POST', `/api/sales-orders/${so}/invoice`, { lines: [{ lineNo: 1, qty: 60 }] }, SAL)
  assert.equal(early.statusCode, 409); assert.match(early.json().message, /Send the delivery note first/)
  assert.equal((await send('POST', `/api/sales-orders/${so}/deliver`, { lines: [{ lineNo: 1, qty: 60 }] }, SAL)).statusCode, 403)
  const over = await send('POST', `/api/sales-orders/${so}/deliver`, { lines: [{ lineNo: 1, qty: 101 }] }, OWN)
  assert.equal(over.statusCode, 409); assert.match(over.json().message, /only 100 is left to deliver/)
  const d = await send('POST', `/api/sales-orders/${so}/deliver`, { vehicle: 'DXB-K-2231', lines: [{ lineNo: 1, qty: 60 }, { lineNo: 2, qty: 10 }] }, OWN)
  assert.equal(d.statusCode, 200, d.body)
  assert.match(d.json().delivery.docNo, /^DN-/)
  assert.equal(await bal('5000'), 1500) // 60 × 22.00 + 10 × 18.00, the order's reservation first
  const led = await stock('LED-12', 'WH-DXB-MAIN')
  assert.equal(n(led.onHand), 24); assert.equal(n(led.reserved), 24) // still held for the 40 not yet delivered
  assert.equal(n((await stock('MCB-32', 'WH-DXB-MAIN')).reserved), 0)
  const l1 = d.json().lines[0]
  assert.equal(n(l1.delivered), 60); assert.equal(n(l1.toDeliver), 40); assert.equal(n(l1.toInvoice), 60)
  assert.deepEqual(d.json().actions, ['deliver', 'invoice']) // goods are out: no cancel
  assert.equal((await send('POST', `/api/sales-orders/${so}/cancel`, {}, SAL)).statusCode, 409)
  assert.equal(await bal('1200'), 0) // nothing billed yet
})

test('the invoice bills what was delivered, in part; the warehouse cannot invoice; the books show the sale', async () => {
  assert.equal((await send('POST', `/api/sales-orders/${so}/invoice`, { lines: [{ lineNo: 1, qty: 60 }] }, WH)).statusCode, 403)
  const over = await send('POST', `/api/sales-orders/${so}/invoice`, { lines: [{ lineNo: 1, qty: 61 }] }, SAL)
  assert.equal(over.statusCode, 409); assert.match(over.json().message, /only 60 is delivered and not yet invoiced/)
  const r = await send('POST', `/api/sales-orders/${so}/invoice`, { lines: [{ lineNo: 1, qty: 60 }, { lineNo: 2, qty: 10 }] }, SAL)
  assert.equal(r.statusCode, 200, r.body)
  inv1 = r.json().id
  assert.match(r.json().docNo, /^INV-\d{4}-00001$/)
  assert.equal(r.json().subtotal, '2585.00'); assert.equal(r.json().vat, '129.25'); assert.equal(r.json().total, '2714.25')
  assert.equal(r.json().lines[0].delivered, '60.0000'); assert.equal(r.json().lines[0].toDeliver, '0.0000')
  assert.deepEqual(r.json().deliveries.map((x: Row) => x.fromOrder), [true])
  assert.deepEqual(r.json().actions, ['print', 'delivery_receipt']) // sales cannot take payment or credit; nothing left to deliver
  const o = (await get(`/api/sales-orders/${so}`, SAL)).json()
  assert.equal(o.status, 'partly_invoiced'); assert.deepEqual(o.actions, ['close']) // the 40 left must go out before they are invoiced
  assert.deepEqual((await get(`/api/sales-orders/${so}`, OWN)).json().actions, ['deliver', 'close'])
  const again = await send('POST', `/api/sales-orders/${so}/invoice`, { lines: [{ lineNo: 1, qty: 1 }] }, SAL)
  assert.equal(again.statusCode, 409); assert.match(again.json().message, /nothing is delivered and not yet invoiced/)
  assert.ok((await get(`/api/sales-invoices/${inv1}`, FIN)).json().actions.includes('receive_payment'))
  assert.ok(!(await get(`/api/sales-invoices/${inv1}`, OWN)).json().actions.includes('deliver'))
  assert.equal((await get(`/api/sales-invoices/${inv1}`, WH)).statusCode, 404) // Sharjah warehouse cannot see a Dubai invoice
  assert.equal(await bal('1200'), 2714.25); assert.equal(await bal('4000'), -2585); assert.equal(await bal('2200'), -129.25)
  assert.equal(await bal('5000'), 1500) // cost was booked by the delivery note, once
})

test('delivery receipt: the customer signs for part, the rest stays open, then the button goes', async () => {
  assert.equal((await send('POST', `/api/sales-invoices/${inv1}/delivery-receipt`, { lines: [{ lineNo: 1, qty: 50 }] }, SAL)).statusCode, 400) // who signed
  const tooMany = await send('POST', `/api/sales-invoices/${inv1}/delivery-receipt`, { receivedBy: 'Rashid (site store)', lines: [{ lineNo: 1, qty: 61 }] }, SAL)
  assert.equal(tooMany.statusCode, 409); assert.match(tooMany.json().message, /only 60 is delivered and not yet signed for/)
  const a = await send('POST', `/api/sales-invoices/${inv1}/delivery-receipt`, { receivedBy: 'Rashid (site store)', note: '10 panels still on the van', lines: [{ lineNo: 1, qty: 50 }, { lineNo: 2, qty: 10 }] }, SAL)
  assert.equal(a.statusCode, 200, a.body)
  assert.match(a.json().receipt.docNo, /^DRC-/)
  assert.deepEqual(a.json().short, ['LED-12 (10 not signed for)'])
  assert.equal(a.json().lines[0].received, '50.0000'); assert.equal(a.json().lines[0].toReceive, '10.0000')
  assert.ok(a.json().actions.includes('delivery_receipt'))
  assert.equal(await bal('5000'), 1500) // nothing posted
  const b = await send('POST', `/api/sales-invoices/${inv1}/delivery-receipt`, { receivedBy: 'Rashid (site store)' }, OWN)
  assert.equal(b.statusCode, 200, b.body)
  assert.equal(b.json().lines[0].toReceive, '0.0000'); assert.equal(b.json().receipts.length, 2)
  assert.ok(!b.json().actions.includes('delivery_receipt'))
  const done = await send('POST', `/api/sales-invoices/${inv1}/delivery-receipt`, { receivedBy: 'Rashid' }, OWN)
  assert.equal(done.statusCode, 409); assert.match(done.json().message, /Everything delivered on this invoice has been signed for/)
  assert.equal((await send('POST', `/api/sales-invoices/${inv1}/delivery-receipt`, { receivedBy: 'Rashid' }, HR)).statusCode, 403)
})

test('closing the order releases the rest of the reservation and stops further delivery and invoicing', async () => {
  const r = await send('POST', `/api/sales-orders/${so}/close`, {}, SAL)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().status, 'closed'); assert.deepEqual(r.json().actions, [])
  const led = await stock('LED-12', 'WH-DXB-MAIN')
  assert.equal(n(led.reserved), 0); assert.equal(n(led.available), 24)
  assert.equal((await send('POST', `/api/sales-orders/${so}/invoice`, {}, SAL)).statusCode, 409)
  assert.equal((await send('POST', `/api/sales-orders/${so}/deliver`, {}, OWN)).statusCode, 409)
  assert.equal((await send('POST', `/api/sales-orders/${so}/cancel`, {}, SAL)).statusCode, 409)
})

let inv2 = ''
test('credit limit: an invoice or order that takes the customer over the limit is refused', async () => {
  await sql(`UPDATE party SET credit_limit=1000 WHERE company_id='marwa' AND id='c2'`)
  const over = await send('POST', '/api/sales-invoices', { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 40 }] }, SAL)
  assert.equal(over.statusCode, 409); assert.match(over.json().message, /over their credit limit of AED 1000.00/)
  const ok = await send('POST', '/api/sales-invoices', { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 30 }] }, SAL)
  assert.equal(ok.statusCode, 200, ok.body)
  inv2 = ok.json().id
  assert.equal(ok.json().total, '756.00')
  const o = (await send('POST', '/api/sales-orders', { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'SWT-1G', qty: 20 }] }, SAL)).json()
  const c = await send('POST', `/api/sales-orders/${o.id}/confirm`, {}, SAL)
  assert.equal(c.statusCode, 409); assert.match(c.json().message, /AED 756.00 is already open/)
  assert.equal((await get(`/api/sales-orders/${o.id}`, SAL)).json().status, 'draft') // refused confirm leaves it a draft
})

test('minimum price after discount is enforced; a discount above the line amount is refused', async () => {
  await sql(`UPDATE item SET min_price=45 WHERE company_id='marwa' AND sku='LED-18'`)
  const low = await send('POST', '/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 2, unitPrice: '44' }] }, SAL)
  assert.equal(low.statusCode, 409); assert.match(low.json().message, /cannot be sold below AED 45.00/)
  const disc = await send('POST', '/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 2, discount: '10' }] }, SAL)
  assert.equal(disc.statusCode, 409) // (98 − 10) / 2 = 44 a unit
  assert.equal((await send('POST', '/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 2, discount: '99' }] }, SAL)).statusCode, 400)
  assert.equal((await send('POST', '/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 2, unitPrice: '45' }] }, SAL)).statusCode, 200)
})

test('an export customer is zero rated; reverse charge cannot be used on a sale', async () => {
  await sql(`UPDATE party SET vat_treatment='zero' WHERE company_id='marwa' AND id='c11'`)
  const r = await send('POST', '/api/sales-invoices', { customerId: 'c11', wh: 'WH-DXB-MAIN', lines: [{ sku: 'FLD-50', qty: 2 }] }, SAL)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().subtotal, '190.00'); assert.equal(r.json().vat, '0.00'); assert.equal(r.json().lines[0].taxCode, 'ZR')
  const rc = await send('POST', '/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'FLD-50', qty: 1, taxCode: 'RC' }] }, SAL)
  assert.equal(rc.statusCode, 400); assert.match(rc.json().message, /Reverse charge is for purchases/)
})

test('a service line needs no delivery: only the panel goes out, then Deliver disappears', async () => {
  const it = await send('POST', '/api/items', { brand: 'Generic', sku: 'SRV-INST', name: 'Installation and testing', uom: 'PCS', kind: 'service', salePrice: '150' }, OWN)
  assert.equal(it.statusCode, 200, it.body)
  const r = await send('POST', '/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 1 }, { sku: 'SRV-INST', qty: 1 }] }, SAL)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().total, '208.95') // (49 + 150) × 1.05
  assert.equal(r.json().lines[1].toDeliver, '0.0000')
  const svc = await send('POST', `/api/sales-invoices/${r.json().id}/deliver`, { lines: [{ lineNo: 2, qty: 1 }] }, OWN)
  assert.equal(svc.statusCode, 400); assert.match(svc.json().message, /not a stock item/)
  const d = await send('POST', `/api/sales-invoices/${r.json().id}/deliver`, {}, OWN)
  assert.equal(d.statusCode, 200, d.body)
  assert.ok(!d.json().actions.includes('deliver'))
})

let shj = ''
test('Sharjah: finance invoices, the Sharjah warehouse delivers, Dubai sales cannot see it; stock cannot go negative', async () => {
  assert.equal((await send('POST', '/api/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 5 }] }, WH)).statusCode, 403)
  const r = await send('POST', '/api/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 5 }] }, FIN)
  assert.equal(r.statusCode, 200, r.body)
  shj = r.json().id
  assert.deepEqual(r.json().actions, ['print', 'receive_payment', 'credit_note'])
  assert.deepEqual((await get(`/api/sales-invoices/${shj}`, WH)).json().actions, ['print', 'deliver'])
  assert.equal((await get(`/api/sales-invoices/${shj}`, SAL)).statusCode, 404)
  const d = await send('POST', `/api/sales-invoices/${shj}/deliver`, {}, WH)
  assert.equal(d.statusCode, 200, d.body)
  assert.equal(n((await stock('LED-12', 'WH-SHJ')).onHand), 1)
  assert.deepEqual(d.json().actions, ['print'])
  // Only one panel is left in Sharjah: delivering five more is refused and nothing moves.
  const more = (await send('POST', '/api/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 5 }] }, FIN)).json()
  const short = await send('POST', `/api/sales-invoices/${more.id}/deliver`, {}, WH)
  assert.equal(short.statusCode, 409); assert.match(short.json().message, /Not enough stock of LED-12/)
  assert.equal(n((await stock('LED-12', 'WH-SHJ')).onHand), 1)
  // Partial delivery of what is there works.
  assert.equal((await send('POST', `/api/sales-invoices/${more.id}/deliver`, { lines: [{ lineNo: 1, qty: 1 }] }, WH)).statusCode, 200)
  assert.equal(n((await stock('LED-12', 'WH-SHJ')).onHand), 0)
})

test('credit note with a return puts the panels back at the cost they left at; only finance can issue it', async () => {
  const body = { reason: 'Damaged in transit', lines: [{ lineNo: 1, qty: 10, returnQty: 10 }] }
  assert.equal((await send('POST', `/api/sales-invoices/${inv1}/credit-note`, body, SAL)).statusCode, 403)
  assert.equal((await send('POST', `/api/sales-invoices/${inv1}/credit-note`, body, WH)).statusCode, 403)
  const cogs = await bal('5000')
  const r = await send('POST', `/api/sales-invoices/${inv1}/credit-note`, body, FIN)
  assert.equal(r.statusCode, 200, r.body)
  assert.match(r.json().creditNote.docNo, /^CN-/)
  assert.equal(r.json().creditNote.total, '399.00'); assert.equal(r.json().creditNote.refundDue, '0.00')
  assert.equal(r.json().outstanding, '2315.25')
  assert.equal(n((await stock('LED-12', 'WH-DXB-MAIN')).onHand), 34)
  assert.equal(await bal('5000'), cogs - 220)
  const tooMany = await send('POST', `/api/sales-invoices/${inv1}/credit-note`, { reason: 'Again', lines: [{ lineNo: 2, qty: 11 }] }, FIN)
  assert.equal(tooMany.statusCode, 409); assert.match(tooMany.json().message, /only 10 can still be credited/)
  const backTooMany = await send('POST', `/api/sales-invoices/${inv1}/credit-note`, { reason: 'Again', lines: [{ lineNo: 1, qty: 2, returnQty: 3 }] }, FIN)
  assert.equal(backTooMany.statusCode, 400)
  // the credit notes list, with lines, for the screens; HR (no sales or finance view) cannot read it
  const list = (await get('/api/credit-notes', FIN)).json() as { docNo: string; invoiceId: string; reason: string; total: string; lines: { lineNo: number; qty: string; returnedQty: string }[] }[]
  const cn = list.find(x => x.docNo === r.json().creditNote.docNo)!
  assert.equal(cn.invoiceId, inv1); assert.equal(cn.reason, 'Damaged in transit'); assert.equal(cn.total, '399.00')
  assert.equal(Number(cn.lines[0]!.returnedQty), 10)
  assert.equal((await get('/api/credit-notes', HR)).statusCode, 403)
})

test('credit without a return on goods not yet delivered cancels them, and Deliver disappears', async () => {
  const v = (await send('POST', '/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 10 }] }, FIN)).json()
  assert.equal((await send('POST', `/api/sales-invoices/${v.id}/deliver`, { lines: [{ lineNo: 1, qty: 6 }] }, OWN)).statusCode, 200)
  const r = await send('POST', `/api/sales-invoices/${v.id}/credit-note`, { reason: 'Customer cancelled the rest', lines: [{ lineNo: 1, qty: 4 }] }, FIN)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().lines[0].toDeliver, '0.0000')
  assert.equal(r.json().outstanding, '151.20') // 6 × 24 × 1.05
  const own = (await get(`/api/sales-invoices/${v.id}`, OWN)).json()
  assert.ok(!own.actions.includes('deliver'))
  assert.equal((await send('POST', `/api/sales-invoices/${v.id}/deliver`, {}, OWN)).statusCode, 409)
})

test('receipt: allocation to the invoice, the rest held as an advance; over-allocation refused; sales cannot record receipts', async () => {
  assert.equal((await send('POST', '/api/customer-receipts', { customerId: 'c1', bankAccount: '1110', amount: '100' }, SAL)).statusCode, 403)
  const over = await send('POST', '/api/customer-receipts', { customerId: 'c1', bankAccount: '1110', amount: '3000', allocations: [{ invoiceId: inv1, amount: '2315.26' }] }, FIN)
  assert.equal(over.statusCode, 409)
  assert.equal((await send('POST', '/api/customer-receipts', { customerId: 'c1', bankAccount: '4000', amount: '10', allocations: [{ invoiceId: inv1, amount: '10' }] }, FIN)).statusCode, 400)
  assert.equal((await send('POST', '/api/customer-receipts', { customerId: 'c2', bankAccount: '1110', amount: '10', allocations: [{ invoiceId: inv1, amount: '10' }] }, FIN)).statusCode, 400)
  const r = await send('POST', '/api/customer-receipts', { customerId: 'c1', bankAccount: '1110', amount: '3000', reference: 'CHQ 000781', allocations: [{ invoiceId: inv1, amount: '2315.25' }] }, FIN)
  assert.equal(r.statusCode, 200, r.body)
  assert.match(r.json().docNo, /^RCT-/); assert.equal(r.json().advance, '684.75')
  const v = (await get(`/api/sales-invoices/${inv1}`, FIN)).json()
  assert.equal(v.outstanding, '0.00'); assert.deepEqual(v.actions, ['print', 'credit_note'])
  assert.equal(await bal('2170'), -684.75)
})

test('a credit note on a paid invoice is owed back to the customer as an advance', async () => {
  // Price allowance on two breakers the customer keeps.
  const r = await send('POST', `/api/sales-invoices/${inv1}/credit-note`, { reason: 'Agreed price allowance', lines: [{ lineNo: 2, qty: 2 }] }, FIN)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().creditNote.total, '64.05'); assert.equal(r.json().creditNote.refundDue, '64.05')
  assert.equal(await bal('2170'), -748.8)
  assert.equal(n((await stock('MCB-32', 'WH-DXB-MAIN')).onHand), 110) // nothing came back
})

test('a lead becomes a customer with their first invoice', async () => {
  assert.equal((await sql(`SELECT stage FROM party WHERE company_id='marwa' AND id='c9'`)).rows[0].stage, 'Lead')
  assert.equal((await send('POST', '/api/sales-invoices', { customerId: 'c9', wh: 'WH-DXB-MAIN', lines: [{ sku: 'BLB-09', qty: 20 }] }, SAL)).statusCode, 200)
  assert.equal((await sql(`SELECT stage FROM party WHERE company_id='marwa' AND id='c9'`)).rows[0].stage, 'Customer')
})

test('receivables: aging by due date, limited to the branches the user can see; AR in the books equals open invoices; the books balance', async () => {
  const all = (await get('/api/receivables', FIN)).json()
  const total = all.rows.reduce((s: number, r: Row) => s + Number(r.outstanding), 0)
  assert.equal(Math.round(total * 100) / 100, await bal('1200'))
  assert.ok(all.rows.some((r: Row) => r.customerId === 'c4')) // Sharjah invoices
  assert.ok(!all.rows.some((r: Row) => r.customerId === 'c1')) // paid in full
  const mine = (await get('/api/receivables', SAL)).json()
  assert.ok(!mine.rows.some((r: Row) => r.customerId === 'c4'))
  assert.equal((await get('/api/receivables', HR)).statusCode, 403)
  // Gulf c2 has 45 credit days: 100 days on, the invoice is 55 days past due.
  const later = new Date(Date.now() + 100 * 86400000).toISOString().slice(0, 10)
  const c2 = (await get(`/api/receivables?asOf=${later}`, FIN)).json().rows.find((r: Row) => r.customerId === 'c2')
  assert.equal(c2.outstanding, '756.00'); assert.equal(c2.d31_60, '756.00'); assert.equal(c2.current, '0.00')
  const tb = (await get('/api/trial-balance', FIN)).json().rows as Row[]
  const dr = tb.reduce((s, r) => s + Number(r.debit), 0), cr = tb.reduce((s, r) => s + Number(r.credit), 0)
  assert.equal(Math.round(dr * 100), Math.round(cr * 100))
  void inv2
})

test('posted sales documents cannot be changed or deleted, even directly in the database', async () => {
  await assert.rejects(sql(`UPDATE sales_invoice SET total=1 WHERE company_id='marwa' AND id=$1`, [inv1]))
  await assert.rejects(sql(`DELETE FROM sales_invoice WHERE company_id='marwa' AND id=$1`, [inv1]))
  await assert.rejects(sql(`UPDATE delivery_note_line SET qty=1 WHERE company_id='marwa'`))
  await assert.rejects(sql(`DELETE FROM customer_receipt WHERE company_id='marwa'`))
})
