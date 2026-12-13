import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* Booking without a previous document, supporting documents, and inactive masters. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const onHand = async (sku: string, wh: string) => Number((await ok(get(`/api/stock?sku=${sku}`, OWN))).find((r: { wh: string }) => r.wh === wh)?.onHand ?? 0)
let supp = '', billId = ''

test('a purchase bill with items and no PO: the bill receives the stock at its cost; a service line is a cost; no store, no bill', async () => {
  supp = (await ok(get('/api/suppliers?active=all&limit=200', OWN))).rows.find((s: { vatTreatment: string; currency: string; active: boolean }) => s.vatTreatment === 'standard' && s.currency === 'AED' && s.active).id
  const svc = await ok(send('POST', '/api/items', { brand: 'Generic', sku: 'SVC-FREIGHT', name: 'Freight service', uom: 'PCS', kind: 'service' }, OWN))
  assert.ok(svc)
  const before = await onHand('LED-12', 'WH-DXB-MAIN')
  const body = { supplierId: supp, supplierInvoiceNo: 'DIRECT-1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 10, unitPrice: '7.50' }, { sku: 'SVC-FREIGHT', qty: 1, unitPrice: '40' }] }
  assert.match((await send('POST', '/api/purchase-bills', { ...body, wh: undefined }, FIN)).json().message, /store the goods arrive/)
  const b = await ok(send('POST', '/api/purchase-bills', body, FIN))
  billId = b.id
  assert.equal(b.subtotal, '115.00'); assert.equal(b.vat, '5.75'); assert.equal(b.total, '120.75')
  assert.equal(await onHand('LED-12', 'WH-DXB-MAIN'), before + 10)
  const moves = (await ok(get('/api/stock-moves?sku=LED-12', OWN))).rows.filter((m: { docNo: string }) => m.docNo === b.docNo)
  assert.equal(moves.length, 1); assert.equal(Number(moves[0].qtyIn), 10); assert.equal(Number(moves[0].unitCost), 7.5)
  const j = (await ok(get(`/api/journals?sourceId=${b.id}`, FIN)))
  const by = (a: string) => j.filter((l: { account: string }) => l.account === a).reduce((t: number, l: { debit: string; credit: string }) => t + Number(l.debit) - Number(l.credit), 0)
  assert.equal(by('1300'), 75, 'inventory'); assert.equal(by('5000'), 40, 'service to cost'); assert.equal(by('2100'), -120.75, 'payable')
  // the storekeeper has no right to record bills
  assert.equal((await send('POST', '/api/purchase-bills', { ...body, supplierInvoiceNo: 'DIRECT-2' }, WH)).statusCode, 403)
  // a store in a branch the user does not have
  assert.equal((await send('POST', '/api/purchase-bills', { ...body, supplierInvoiceNo: 'DIRECT-3', branchId: 'BR-SHJ' }, FIN)).statusCode, 400)
})

test('a sales invoice and a purchase order need nothing before them', async () => {
  const inv = await ok(send('POST', '/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, OWN))
  assert.ok(inv.docNo); assert.equal(inv.soId ?? null, null)
  const po = await ok(send('POST', '/api/purchase-orders', { supplierId: supp, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 5, unitPrice: '7' }] }, OWN))
  assert.ok(po.docNo)
})

// a 1x1 PNG and a tiny PDF
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64')

test('supporting documents: finance attaches the supplier invoice to the bill; others see it by role; checked by content; removed but kept', async () => {
  const a = await ok(send('POST', '/api/attachments', { docType: 'purchase_bill', docId: billId, fileName: 'supplier-invoice.pdf', content: PDF, note: 'Original invoice' }, FIN))
  assert.equal(a.mime, 'application/pdf')
  await ok(send('POST', '/api/attachments', { docType: 'purchase_bill', docId: billId, fileName: 'delivery.png', content: `data:image/png;base64,${PNG}` }, OWN))
  const list = await ok(get(`/api/attachments?docType=purchase_bill&docId=${billId}`, FIN))
  assert.deepEqual(list.map((x: { fileName: string }) => x.fileName), ['supplier-invoice.pdf', 'delivery.png'])
  assert.equal(list[0].uploadedBy, 'Arjun Menon'); assert.equal(list[0].canRemove, true)
  const f = await get(`/api/attachments/${a.id}/file`, OWN)
  assert.equal(f.statusCode, 200); assert.equal(f.headers['content-type'], 'application/pdf'); assert.equal(f.headers['x-content-type-options'], 'nosniff')
  assert.ok(f.rawPayload.subarray(0, 5).toString() === '%PDF-')
  // refused: a script, a file that is not what its name says, too big, a role without the right, a document that does not exist
  assert.equal((await send('POST', '/api/attachments', { docType: 'purchase_bill', docId: billId, fileName: 'x.html', content: Buffer.from('<script>').toString('base64') }, FIN)).statusCode, 400)
  assert.equal((await send('POST', '/api/attachments', { docType: 'purchase_bill', docId: billId, fileName: 'fake.pdf', content: PNG }, FIN)).statusCode, 400)
  assert.equal((await send('POST', '/api/attachments', { docType: 'purchase_bill', docId: billId, fileName: 'big.pdf', content: Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(5_300_000)]).toString('base64') }, FIN)).statusCode, 400)
  assert.equal((await send('POST', '/api/attachments', { docType: 'purchase_bill', docId: billId, fileName: 'x.pdf', content: PDF }, SAL)).statusCode, 403)
  assert.equal((await send('POST', '/api/attachments', { docType: 'purchase_bill', docId: 'nope', fileName: 'x.pdf', content: PDF }, FIN)).statusCode, 404)
  assert.equal((await get(`/api/attachments?docType=purchase_bill&docId=${billId}`, HR)).statusCode, 403)
  assert.equal((await get(`/api/attachments/${a.id}/file`, HR)).statusCode, 403)
  // removed: gone from the list and the download, kept in the database and the audit trail
  await ok(send('POST', `/api/attachments/${a.id}/remove`, {}, FIN))
  assert.deepEqual((await ok(get(`/api/attachments?docType=purchase_bill&docId=${billId}`, FIN))).map((x: { fileName: string }) => x.fileName), ['delivery.png'])
  assert.equal((await get(`/api/attachments/${a.id}/file`, FIN)).statusCode, 404)
  // on a sales invoice, sales may attach; on an item, the storekeeper
  const inv = (await ok(get('/api/sales-invoices', OWN))).rows?.[0] ?? (await ok(get('/api/sales-invoices', OWN)))[0]
  await ok(send('POST', '/api/attachments', { docType: 'sales_invoice', docId: inv.id, fileName: 'lpo.pdf', content: PDF }, OWN))
  assert.equal((await send('POST', '/api/attachments', { docType: 'item', docId: 'LED-12', fileName: 'datasheet.pdf', content: PDF }, WH)).statusCode, 200)
})

test('inactive item and customer: refused on new documents and hidden from active lists; history, stock and receipts still work; active again', async () => {
  const it = await ok(get('/api/items/LED-18', OWN))
  await ok(send('PUT', '/api/items/LED-18', { ...it, active: false }, OWN))
  assert.ok(!(await ok(get('/api/items?limit=500', OWN))).rows.some((x: { sku: string }) => x.sku === 'LED-18'))
  assert.ok((await ok(get('/api/items?active=all&limit=500', OWN))).rows.some((x: { sku: string; active: boolean }) => x.sku === 'LED-18' && !x.active))
  assert.match((await send('POST', '/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 1 }] }, OWN)).json().message, /inactive/)
  // its stock and movements still report
  assert.ok((await ok(get('/api/stock?sku=LED-18', OWN))).length > 0)
  // a customer with money owing goes inactive: no new sales, but the receipt still goes through
  const inv = await ok(send('POST', '/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, OWN))
  const c = await ok(get('/api/customers/c3', OWN))
  await ok(send('PUT', '/api/customers/c3', { ...c, active: false }, OWN))
  assert.match((await send('POST', '/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, OWN)).json().message, /inactive/)
  const rc = await send('POST', '/api/customer-receipts', { customerId: 'c3', bankAccount: '1110', amount: inv.total, allocations: [{ invoiceId: inv.id, amount: inv.total }] }, FIN)
  assert.equal(rc.statusCode, 200, rc.body)
  assert.ok((await ok(get('/api/sales-invoices', OWN))).some((x: { customerId: string }) => x.customerId === 'c3'), 'its invoices still list')
  // back to active
  await ok(send('PUT', '/api/customers/c3', { ...(await ok(get('/api/customers/c3', OWN))), active: true }, OWN))
  await ok(send('PUT', '/api/items/LED-18', { ...(await ok(get('/api/items/LED-18', OWN))), active: true }, OWN))
  await ok(send('POST', '/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 1 }] }, OWN))
})
