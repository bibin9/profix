import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* BRD v1.3, BR-79: the documents dropbox on enquiries, delivery notes, goods receipts, manual journals and returns, with an
   optional document type, a download that saves the file, and the same role and branch rules as the documents themselves. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64')
const attach = (docType: string, docId: string, who: string, extra: object = {}) => send('/api/attachments', { docType, docId, fileName: `${docType}.pdf`, content: PDF, ...extra }, who)
const list = (docType: string, docId: string, who: string) => get(`/api/attachments?docType=${docType}&docId=${encodeURIComponent(docId)}`, who)
let supp = ''

test('an enquiry takes files with a document type; sales adds, finance only views, HR sees nothing', async () => {
  const e = await ok(send('/api/enquiries', { customerId: 'c3', source: 'Phone', subject: 'LED panels', owner: 'Aisha', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '5', unitPrice: '10' }] }, SAL))
  const a = await ok(attach('enquiry', e.id, SAL, { fileName: 'customer-LPO.pdf', kind: 'lpo' }))
  assert.equal(a.kind, 'lpo')
  const rows = await ok(list('enquiry', e.id, FIN))
  assert.equal(rows.length, 1); assert.equal(rows[0].kind, 'lpo'); assert.equal(rows[0].fileName, 'customer-LPO.pdf'); assert.equal(rows[0].uploadedBy, 'Aisha Karim')
  assert.equal(rows[0].canRemove, false, 'finance only views the enquiry documents')
  assert.equal((await attach('enquiry', e.id, FIN)).statusCode, 403)
  assert.equal((await list('enquiry', e.id, HR)).statusCode, 403)
  // no type is fine; an unknown type is refused
  assert.equal((await ok(attach('enquiry', e.id, SAL))).kind, null)
  assert.equal((await attach('enquiry', e.id, SAL, { kind: 'passport' })).statusCode, 400)
  // an enquiry in a branch the warehouse supervisor (Sharjah only) does not have
  assert.equal((await list('enquiry', e.id, WH)).statusCode, 403)
})

test('a delivery note: the Sharjah storekeeper adds the signed note to a Sharjah delivery, not to a Dubai one', async () => {
  const shj = await ok(send('/api/delivery-notes', { customerId: 'c3', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: '1', unitPrice: '10' }] }, OWN))
  const dxb = await ok(send('/api/delivery-notes', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '1', unitPrice: '10' }] }, OWN))
  const a = await ok(attach('delivery_note', shj.id, WH, { fileName: 'signed-DN.pdf', kind: 'other' }))
  assert.ok(a.id)
  assert.equal((await attach('delivery_note', dxb.id, WH)).statusCode, 403)
  // Sales works in Dubai and Abu Dhabi only: the Sharjah note's documents are not theirs to see
  assert.equal((await list('delivery_note', shj.id, SAL)).statusCode, 403)
  assert.equal((await ok(list('delivery_note', shj.id, WH))).length, 1)
})

test('a delivery note in Dubai: sales adds and sees it; the warehouse of another branch is refused', async () => {
  const dxb = await ok(send('/api/delivery-notes', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '1', unitPrice: '10' }] }, OWN))
  await ok(attach('delivery_note', dxb.id, SAL))
  assert.equal((await ok(list('delivery_note', dxb.id, SAL))).length, 1)
  assert.equal((await list('delivery_note', dxb.id, WH)).statusCode, 403)
  assert.equal((await attach('delivery_note', 'nope', SAL)).statusCode, 404)
})

test('a goods receipt and a purchase return without an order take documents; finance views', async () => {
  supp = (await ok(get('/api/suppliers?active=all&limit=200', OWN))).rows.find((s: { vatTreatment: string; currency: string; active: boolean }) => s.vatTreatment === 'standard' && s.currency === 'AED' && s.active).id
  const g = await ok(send('/api/goods-receipts', { supplierId: supp, wh: 'WH-DXB-MAIN', deliveryNote: 'SUP-DN-1', lines: [{ sku: 'LED-12', qty: '3', unitCost: '7' }] }, OWN))
  await ok(attach('goods_receipt', g.id, OWN, { fileName: 'supplier-DN.pdf' }))
  assert.equal((await ok(list('goods_receipt', g.id, FIN))).length, 1)
  const r = await ok(send('/api/purchase-returns', { supplierId: supp, wh: 'WH-DXB-MAIN', reason: 'Damaged in transit', lines: [{ sku: 'LED-12', qty: '1', unitPrice: '7' }] }, OWN))
  await ok(attach('purchase_return', r.id, FIN, { fileName: 'return-authorisation.pdf', kind: 'other' }))
  const rows = await ok(list('purchase_return', r.id, OWN))
  assert.equal(rows.length, 1); assert.equal(rows[0].kind, 'other'); assert.equal(rows[0].canRemove, true)
  assert.equal((await attach('purchase_return', r.id, SAL)).statusCode, 403)
})

test('a manual journal is found by the id its screen opens it with; only finance and the owner', async () => {
  const j = await ok(send('/api/journals', { date: new Date().toISOString().slice(0, 10), branchId: 'BR-DXB', narration: 'DEWA accrual', lines: [{ account: '6300', debit: '100' }, { account: '1110', credit: '100' }] }, FIN))
  await ok(attach('journal', j.sourceId, FIN, { fileName: 'DEWA-bill.pdf' }))
  assert.equal((await ok(list('journal', j.sourceId, OWN))).length, 1)
  assert.equal((await list('journal', j.sourceId, SAL)).statusCode, 403)
})

test('open shows a PDF in the browser; download saves it; remove keeps it for the audit trail', async () => {
  const e = await ok(send('/api/enquiries', { customerId: 'c3', source: 'Email', subject: 'Download check', owner: 'Aisha', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '1', unitPrice: '10' }] }, SAL))
  const a = await ok(attach('enquiry', e.id, SAL, { kind: 'trade_licence' }))
  assert.match(String((await get(`/api/attachments/${a.id}/file`, SAL)).headers['content-disposition']), /^inline/)
  assert.match(String((await get(`/api/attachments/${a.id}/file?download=1`, SAL)).headers['content-disposition']), /^attachment/)
  await ok(send(`/api/attachments/${a.id}/remove`, {}, SAL))
  assert.equal((await ok(list('enquiry', e.id, SAL))).length, 0)
  // the attach and the removal are both on the enquiry's audit trail
  const trail = JSON.stringify(await ok(get(`/api/history/enquiry/${e.id}`, OWN)))
  assert.equal(trail.split('enquiry.pdf').length - 1 >= 2, true, trail.slice(0, 400))
})
