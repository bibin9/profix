import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

/* Sales flow (9 Dec): sales order → delivery note → tax invoice → delivery receipt, each in part. The invoice bills only
   what was delivered; the customer's delivery receipt records what reached them. Counter sales, older invoice-first
   documents and services keep working. */

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (p: ReturnType<typeof send>) => { const r = await p; assert.equal(r.statusCode, 200, r.body); return r.json() as Row }
const onHand = async (sku: string, wh: string) => Number(((await get(`/api/stock?sku=${sku}&wh=${wh}`, OWN)).json() as Row[])[0]?.onHand ?? 0)
const order = async (cookie: string, wh: string, lines: { sku: string; qty: number }[], customerId = 'c5') => {
  const so = await ok(send('/api/sales-orders', { customerId, wh, lines }, cookie))
  return ok(send(`/api/sales-orders/${so.id}/confirm`, {}, cookie))
}

test('two part deliveries, then one invoice split over two: each invoice carries the cost of exactly what it bills', async () => {
  const o = await order(SAL, 'WH-DXB-MAIN', [{ sku: 'LED-12', qty: 10 }])
  const d1 = await ok(send(`/api/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 4 }] }, OWN))
  const d2 = await ok(send(`/api/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 3 }] }, OWN))
  assert.notEqual(d1.delivery.docNo, d2.delivery.docNo)
  assert.equal(d2.deliveries.length, 2); assert.equal(Number(d2.lines[0].toDeliver), 3); assert.equal(Number(d2.lines[0].toInvoice), 7)
  const i1 = await ok(send(`/api/sales-orders/${o.id}/invoice`, { lines: [{ lineNo: 1, qty: 5 }] }, SAL))
  const i2 = await ok(send(`/api/sales-orders/${o.id}/invoice`, { lines: [{ lineNo: 1, qty: 2 }] }, SAL))
  // the first invoice takes all of the first note and one of the second; the second invoice the other two
  assert.deepEqual(i1.deliveries.map((x: Row) => x.docNo), [d1.delivery.docNo, d2.delivery.docNo])
  assert.deepEqual(i2.deliveries.map((x: Row) => x.docNo), [d2.delivery.docNo])
  const cost = (await owner.query(`SELECT sum(value) AS v FROM delivery_note_line l JOIN delivery_note d ON d.company_id=l.company_id AND d.id=l.delivery_id WHERE d.so_id=$1`, [o.id])).rows[0].v
  const billed = (await owner.query(`SELECT sum(delivered_value) AS v FROM sales_invoice_line WHERE invoice_id = ANY($1)`, [[i1.id, i2.id]])).rows[0].v
  assert.equal(Number(billed), Number(cost))
  // the amounts add up to the order once the last part is invoiced
  await ok(send(`/api/sales-orders/${o.id}/deliver`, {}, OWN))
  const i3 = await ok(send(`/api/sales-orders/${o.id}/invoice`, {}, SAL))
  assert.equal(Math.round((Number(i1.total) + Number(i2.total) + Number(i3.total)) * 100), Math.round(Number(o.total) * 100))
  const after = (await get(`/api/sales-orders/${o.id}`, SAL)).json()
  assert.equal(after.status, 'invoiced'); assert.deepEqual(after.actions, [])
})

test('deliver and invoice together: the delivery note first, then the invoice, in one step; a service line is invoiced without delivery', async () => {
  const svc = await send('/api/items', { sku: 'SRV-FIT', name: 'Fitting on site', uom: 'PCS', kind: 'service', salePrice: '120' }, OWN)
  assert.equal(svc.statusCode, 200, svc.body)
  const o = await order(SAL, 'WH-DXB-MAIN', [{ sku: 'SWT-1G', qty: 6 }, { sku: 'SRV-FIT', qty: 1 }])
  // a service line alone can be invoiced straight away; the stock line waits for its delivery note
  const svcLine = o.lines.find((l: Row) => l.sku === 'SRV-FIT')
  assert.equal(svcLine.toDeliver, '0.0000'); assert.equal(Number(svcLine.toInvoice), 1)
  assert.equal((await send(`/api/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: svcLine.lineNo, qty: 1 }] }, OWN)).statusCode, 400)
  const both = await ok(send(`/api/sales-orders/${o.id}/invoice`, { deliver: true }, OWN))
  assert.match(both.delivery.docNo, /^DN-/)
  assert.equal(both.lines.length, 2)
  assert.ok(both.lines.every((l: Row) => l.toDeliver === '0.0000'))
  const after = (await get(`/api/sales-orders/${o.id}`, OWN)).json()
  assert.equal(after.status, 'invoiced'); assert.deepEqual(after.actions, [])
  // the sales role may invoice but not send goods, so Deliver and invoice together is refused for them
  const o2 = await order(SAL, 'WH-DXB-MAIN', [{ sku: 'SWT-1G', qty: 1 }])
  assert.equal((await send(`/api/sales-orders/${o2.id}/invoice`, { deliver: true }, SAL)).statusCode, 403)
})

test('an order delivered but not invoiced cannot be cancelled or closed; once invoiced it closes and frees the rest', async () => {
  const o = await order(SAL, 'WH-DXB-MAIN', [{ sku: 'LED-06', qty: 8 }])
  await ok(send(`/api/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 3 }] }, OWN))
  const cancel = await send(`/api/sales-orders/${o.id}/cancel`, {}, SAL)
  assert.equal(cancel.statusCode, 409); assert.match(cancel.json().message, /delivered/)
  assert.deepEqual((await get(`/api/sales-orders/${o.id}`, SAL)).json().actions, ['invoice'])
  await ok(send(`/api/sales-orders/${o.id}/invoice`, {}, SAL))
  const closed = await ok(send(`/api/sales-orders/${o.id}/close`, {}, SAL))
  assert.equal(closed.status, 'closed')
})

test('the Sharjah storekeeper delivers a Sharjah order; Dubai sales cannot see it; finance invoices; stock cannot go negative; the storekeeper records the receipt', async () => {
  const free = Number((await owner.query(`SELECT on_hand - reserved AS f FROM stock_balance WHERE company_id='marwa' AND sku='MCB-32' AND wh='WH-SHJ'`)).rows[0]?.f ?? 0)
  assert.ok(free >= 2, 'Sharjah needs some breakers for this test')
  const o = await order(OWN, 'WH-SHJ', [{ sku: 'MCB-32', qty: free + 5 }], 'c4')
  assert.equal((await get(`/api/sales-orders/${o.id}`, SAL)).statusCode, 404)
  assert.deepEqual((await get(`/api/sales-orders/${o.id}`, WH)).json().actions, ['deliver'])
  const before = await onHand('MCB-32', 'WH-SHJ')
  const short = await send(`/api/sales-orders/${o.id}/deliver`, {}, WH)
  assert.equal(short.statusCode, 409); assert.match(short.json().message, /Not enough stock of MCB-32/)
  assert.equal(await onHand('MCB-32', 'WH-SHJ'), before)
  await ok(send(`/api/sales-orders/${o.id}/deliver`, { vehicle: 'SHJ-V-11', lines: [{ lineNo: 1, qty: 2 }] }, WH))
  assert.equal(await onHand('MCB-32', 'WH-SHJ'), before - 2)
  assert.equal((await send(`/api/sales-orders/${o.id}/invoice`, {}, WH)).statusCode, 403) // the storekeeper does not bill
  const v = await ok(send(`/api/sales-orders/${o.id}/invoice`, {}, FIN))
  assert.equal(Number(v.lines[0].qty), 2)
  // the storekeeper records the customer's receipt: one of the two signed for
  const rc = await ok(send(`/api/sales-invoices/${v.id}/delivery-receipt`, { receivedBy: 'Khalid', lines: [{ lineNo: 1, qty: 1 }] }, WH))
  assert.deepEqual(rc.short, ['MCB-32 (1 not signed for)'])
  assert.ok(rc.actions.includes('delivery_receipt'))
})

test('a return on a credit note after delivery-first takes the goods back at the cost they left at', async () => {
  const o = await order(SAL, 'WH-DXB-MAIN', [{ sku: 'LED-18', qty: 4 }])
  await ok(send(`/api/sales-orders/${o.id}/deliver`, {}, OWN))
  const v = await ok(send(`/api/sales-orders/${o.id}/invoice`, {}, SAL))
  const unit = Number(v.lines[0].deliveredValue) / 4
  const stockBefore = await onHand('LED-18', 'WH-DXB-MAIN')
  const cn = await ok(send(`/api/sales-invoices/${v.id}/credit-note`, { reason: 'One faulty', lines: [{ lineNo: 1, qty: 1, returnQty: 1 }] }, FIN))
  assert.equal(await onHand('LED-18', 'WH-DXB-MAIN'), stockBefore + 1)
  const back = (await owner.query(`SELECT sum(qty_in * unit_cost) AS v FROM stock_move WHERE doc_id=$1`, [cn.creditNote.id])).rows[0].v
  assert.equal(Math.round(Number(back) * 100), Math.round(unit * 100))
  // returned goods are not waiting to be signed for: 3 left to sign for
  assert.equal(cn.lines[0].toReceive, '3.0000')
})

test('a counter sale keeps billing and delivering in one go and has no delivery receipt; an older invoice-first order still delivers from its invoice', async () => {
  const c = await ok(send('/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'SWT-1G', qty: 2 }], deliver: true, saleType: 'cash' }, OWN))
  assert.match(c.delivery.docNo, /^DN-/)
  assert.ok(!c.actions.includes('delivery_receipt'))
  assert.equal((await send(`/api/sales-invoices/${c.id}/delivery-receipt`, { receivedBy: 'Walk-in' }, OWN)).statusCode, 409)
  // an order invoiced the old way (before this change): its invoice still sends the goods, and the order does not send them twice
  const o = await order(SAL, 'WH-DXB-MAIN', [{ sku: 'SWT-1G', qty: 5 }])
  const id = 'legacy-inv-' + o.id.slice(0, 8)
  await owner.query(`INSERT INTO sales_invoice (company_id, id, doc_no, doc_date, due_date, customer_id, so_id, wh, branch_id, subtotal, vat, total, posted_by)
                     SELECT company_id, $2, 'INV-LEGACY-1', doc_date, doc_date, customer_id, id, wh, branch_id, 0, 0, 0, created_by FROM sales_order WHERE id=$1`, [o.id, id])
  await owner.query(`INSERT INTO sales_invoice_line (company_id, invoice_id, line_no, so_line_no, sku, stock, qty, unit_price, tax_code, vat_rate, net, vat)
                     VALUES ('marwa', $1, 1, 1, 'SWT-1G', true, 3, 0, 'SR', 0.05, 0, 0)`, [id])
  await owner.query(`UPDATE sales_line SET invoiced_qty = 3 WHERE doc_id=$1 AND line_no=1`, [o.id])
  await owner.query(`UPDATE sales_order SET status='partly_invoiced' WHERE id=$1`, [o.id])
  const lo = (await get(`/api/sales-orders/${o.id}`, OWN)).json()
  assert.equal(Number(lo.lines[0].toDeliver), 2); assert.equal(Number(lo.lines[0].toInvoice), 0)
  const li = (await get(`/api/sales-invoices/${id}`, OWN)).json()
  assert.ok(li.actions.includes('deliver'))
  await ok(send(`/api/sales-invoices/${id}/deliver`, {}, OWN))
  const after = (await get(`/api/sales-orders/${o.id}`, OWN)).json()
  assert.equal(Number(after.lines[0].delivered), 3); assert.equal(Number(after.lines[0].toDeliver), 2)
  assert.ok(after.actions.includes('deliver') && !after.actions.includes('invoice'))
})

test('order delivery notes can be packed before the invoice and are found by search; HR cannot deliver', async () => {
  const o = await order(SAL, 'WH-DXB-MAIN', [{ sku: 'LED-06', qty: 2 }])
  assert.equal((await send(`/api/sales-orders/${o.id}/deliver`, {}, HR)).statusCode, 403)
  const d = await ok(send(`/api/sales-orders/${o.id}/deliver`, {}, OWN))
  const q = (await get('/api/packages', OWN)).json()
  const row = q.queue.find((x: Row) => x.deliveryNo === d.delivery.docNo)
  assert.ok(row, 'the order delivery waits to be packed'); assert.equal(row.invoiceId, null); assert.equal(row.soNo, o.docNo)
  const pk = await ok(send('/api/packages', { deliveryId: row.deliveryId, boxes: 1, weightKg: 3 }, OWN))
  assert.equal(pk.soNo, o.docNo)
  const s = (await get(`/api/search?q=${encodeURIComponent(d.delivery.docNo)}`, SAL)).json()
  const hit = s.groups?.flatMap?.((g: Row) => g.hits) ?? (s as Row[]).flatMap((g: Row) => g.hits)
  assert.ok(hit.some((h: Row) => h.title === d.delivery.docNo && h.ref === `so:${o.id}`))
})
