import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { today } from '../src/stock.js'

/* Performance report, 25 Dec: the registers, the Delivery notes list and the Purchase register find a document's orders,
   invoices and receipts in a faster way. What they show must not change: one document over several orders, one order on
   several documents, documents without an order, and each link once only. */
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
let app: FastifyInstance, teardown: () => Promise<void>, OWN = '', WH = ''
before(async () => {
  ({ app, teardown } = await setup())
  OWN = await login(app, 'layla@marwacoast.example'); WH = await login(app, 'yousuf@marwacoast.example')
})
after(() => teardown())
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => Row }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const get = (url: string, cookie = OWN) => ok(app.inject({ url: `/api${url}`, headers: { cookie } }))
const send = (url: string, payload: object) => ok(app.inject({ method: 'POST', url: `/api${url}`, payload, headers: { cookie: OWN } }))
const P = `from=${today()}&to=${today()}`
const nos = (links: Row[] | null, type?: string) => (links ?? []).filter(l => !type || l.type === type).map(l => l.docNo as string).sort()

test('sales: two orders on one delivery and one invoice, one order in two parts, and documents without an order', async () => {
  const so = async (qty: number) => { const o = await send('/sales-orders', { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty, unitPrice: '50' }] }); await send(`/sales-orders/${o.id}/confirm`, {}); return o }
  const a = await so(5), b = await so(3), both = (qa: number, qb: number) => ({ orders: [{ soId: a.id, lines: [{ lineNo: 1, qty: qa }] }, { soId: b.id, lines: [{ lineNo: 1, qty: qb }] }] })
  await send('/sales-orders/deliver-many', both(3, 3)); await send(`/sales-orders/${a.id}/deliver`, { lines: [{ lineNo: 1, qty: 2 }] })
  await send('/sales-orders/invoice-many', both(3, 3)); await send(`/sales-orders/${a.id}/invoice`, {})
  await send('/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'LED-12', qty: 1, unitPrice: '50' }] })
  await send('/delivery-notes', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '50' }] })

  const r = await get(`/registers/sales?${P}`), invoices = r.rows.filter((x: Row) => x.type === 'sales_invoice') as Row[]
  const joint = invoices.find(x => nos(x.source, 'sales_order').length === 2)!, part = invoices.find(x => nos(x.source, 'sales_order').length === 1)!
  assert.ok(joint && part, 'one invoice over both orders, one over the first alone')
  assert.deepEqual(nos(joint.source, 'sales_order'), [a.docNo, b.docNo].sort())
  assert.deepEqual(nos(part.source, 'sales_order'), [a.docNo])
  assert.equal(invoices.filter(x => !nos(x.source, 'sales_order').length).length, 1, 'the direct invoice has no order')
  const order = (id: string) => r.rows.find((x: Row) => x.type === 'sales_order' && x.id === id) as Row
  assert.deepEqual(nos(order(a.id).next, 'sales_invoice'), [joint.docNo, part.docNo].sort())
  assert.deepEqual(nos(order(b.id).next, 'sales_invoice'), [joint.docNo])

  const list = await get('/delivery-notes'), today4 = list.rows as Row[]
  assert.equal(list.total, today4.length)
  const jointNote = today4.find(d => nos(d.orders).length === 2)!, partNote = today4.find(d => nos(d.orders).join() === a.docNo)!, none = today4.filter(d => !d.orders)
  assert.deepEqual(nos(jointNote.orders), [a.docNo, b.docNo].sort())
  assert.equal(Number(jointNote.qty), 6); assert.equal(jointNote.lines, 2); assert.equal(Number(partNote.qty), 2)
  assert.ok(nos(jointNote.invoices).includes(joint.docNo)); assert.ok(nos(partNote.invoices).length >= 1)
  // a delivery without an order makes its order behind it, so only the direct invoice's note has none
  assert.deepEqual(none.map(d => d.status), ['Invoiced'])
  // page by page is the same list in the same order, with the same number of notes in total, filtered or not
  for (const f of ['', '&status=Invoiced', `&q=${a.docNo}`]) {
    const all = await get(`/delivery-notes?limit=500${f}`), pages: Row[] = []
    for (let o = 0; o < all.total; o++) { const one = await get(`/delivery-notes?limit=1&offset=${o}${f}`); assert.equal(one.total, all.total); pages.push(...one.rows) }
    assert.deepEqual(pages, all.rows, f || 'all notes')
  }
  assert.equal((await get(`/delivery-notes?q=${a.docNo}`)).total, 2)
})

test('purchase: two orders on one receipt and one bill, a part receipt, and documents without an order', async () => {
  const po = async (sku: string) => { const o = await send('/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku, qty: 5, unitPrice: '9' }] }); await send(`/purchase-orders/${o.id}/confirm`, {}); return o }
  const a = await po('SWT-1G'), b = await po('SKT-13A')
  await send('/goods-receipts', { poIds: [a.id, b.id], deliveryNote: 'BOTH', lines: [{ poId: a.id, lineNo: 1, qty: '3' }, { poId: b.id, lineNo: 1, qty: '5' }] })
  await send(`/purchase-orders/${a.id}/receive`, { lines: [{ lineNo: 1, qty: 2 }] })
  await send('/goods-receipts', { supplierId: 's3', wh: 'WH-SHJ', deliveryNote: 'ALONE', lines: [{ sku: 'SWT-1G', qty: '1', unitCost: '9' }] })
  await send('/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'LINK-1', poId: b.id, lines: [{ poLineNo: 1, qty: 5 }] })
  await send('/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'LINK-2', branchId: 'BR-SHJ', lines: [{ account: '6200', qty: '1', unitPrice: '10' }] })

  const r = await get(`/registers/purchase?${P}`), of = (type: string) => r.rows.filter((x: Row) => x.type === type) as Row[]
  const grns = of('goods_receipt'), joint = grns.find(g => nos(g.source, 'purchase_order').length === 2)!, part = grns.find(g => nos(g.source, 'purchase_order').length === 1)!, alone = grns.find(g => !nos(g.source, 'purchase_order').length)!
  assert.ok(joint && part && alone)
  assert.deepEqual(nos(joint.source, 'purchase_order'), [a.docNo, b.docNo].sort()); assert.deepEqual(nos(part.source, 'purchase_order'), [a.docNo])
  const order = (id: string) => of('purchase_order').find(x => x.id === id)!
  assert.deepEqual(nos(order(a.id).next, 'goods_receipt'), [joint.docNo, part.docNo].sort()); assert.deepEqual(nos(order(b.id).next, 'goods_receipt'), [joint.docNo])
  assert.equal(nos(order(b.id).next, 'purchase_bill').length, 1); assert.equal(nos(order(a.id).next, 'purchase_bill').length, 0)
  // the storekeeper's register names the same orders
  const w = (await get(`/registers/purchase?${P}`, WH)).rows as Row[]
  assert.deepEqual(nos(w.find(x => x.id === joint.id)!.source, 'purchase_order'), [a.docNo, b.docNo].sort())

  const bills = (await get(`/reports/purchase-register?${P}`)).rows as Row[]
  const ordered = bills.find(x => x.supplierRef === 'LINK-1')!, direct = bills.find(x => x.supplierRef === 'LINK-2')!
  assert.deepEqual(ordered.receiptNos, [joint.docNo], 'the receipt of its order, once'); assert.equal((direct.receiptNos ?? []).length, 0)

  const g = await get(`/reports/grn-register?${P}&detail=1`), row = (id: string) => g.rows.find((x: Row) => x.id === id) as Row
  assert.equal(row(joint.id).lines, 2); assert.equal(row(joint.id).multiOrder, true); assert.equal(Number(row(joint.id).billedQty), 5); assert.equal(row(joint.id).billing, 'partly_billed')
  assert.equal(row(part.id).billing, 'unbilled'); assert.equal(Number(g.control.difference), 0); assert.equal(g.lines.length, g.rows.reduce((t: number, x: Row) => t + x.lines, 0))
})
