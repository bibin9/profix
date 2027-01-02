import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { startSmtpSink } from './smtp-sink.js'

/* BR-108 (20 Dec): email from PROfixs on every customer and supplier document with a PDF: sales order, delivery note,
   credit note and purchase order too, with copies (Cc). Each is sent by the roles that see it, kept to their branches,
   logged on the document and in the audit trail. */

let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', HR = '', WH = ''
let sink: Awaited<ReturnType<typeof startSmtpSink>>
const SMTP_PORT = 4128
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha', 'mariam', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!; HR = c[3]!; WH = c[4]!
  sink = await startSmtpSink(SMTP_PORT)
  await ok(call('PUT', '/api/settings/mail', OWN, { enabled: true, host: '127.0.0.1', port: SMTP_PORT, secure: false, username: 'sales@marwacoast.example', password: 'right-pass',
    fromName: 'Marwa Coast', fromEmail: 'sales@marwacoast.example', replyTo: '', bcc: '' }))
})
after(async () => { await sink?.close(); await teardown?.() })

type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const call = (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof call>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const PDF = Buffer.from('%PDF-1.4\n' + 'x'.repeat(200) + '\n%%EOF\n').toString('base64')
const mail = (docType: string, docId: string, docNo: string, extra: object = {}) =>
  ({ docType, docId, to: 'buyer@gulfspark.example', subject: `${docType} ${docNo}`, body: 'Please find attached.', filename: `${docNo}.pdf`, pdf: PDF, ...extra })

let so: R, dn: R, cn: R, po: R
test('setup: an order delivered and invoiced, a credit note on it, and a purchase order (Dubai)', async () => {
  so = await ok(call('POST', '/api/sales-orders', OWN, { customerId: 'c1', wh: 'WH-DXB-MAIN', riskReason: 'Regular customer', lines: [{ sku: 'LED-12', qty: 3 }] }))
  so = so.so ?? so
  await ok(call('POST', `/api/sales-orders/${so.id}/confirm`, OWN, {})).catch(() => null)
  const d = await ok(call('POST', `/api/sales-orders/${so.id}/deliver`, OWN, { date: String(so.date ?? so.docDate ?? '').slice(0, 10) || undefined }))
  dn = d.delivery
  const inv = await ok(call('POST', '/api/sales-invoices', OWN, { customerId: 'c1', wh: 'WH-DXB-MAIN', deliver: true, riskReason: 'Regular customer', lines: [{ sku: 'LED-12', qty: 2 }] }))
  const c = await ok(call('POST', `/api/sales-invoices/${inv.id}/credit-note`, OWN, { reason: 'One panel cracked', lines: [{ lineNo: 1, qty: '1', returnQty: '1' }] }))
  cn = c.creditNote
  po = await ok(call('POST', '/api/purchase-orders', OWN, { supplierId: 's1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 5, unitPrice: '20' }] }))
  for (const x of [so, dn, cn, po]) assert.ok(x?.id && x?.docNo, JSON.stringify(x))
})

test('each document is emailed with its PDF and the copies; the log on the document says to whom', async () => {
  for (const [t, x, who] of [['sales_order', so, SAL], ['delivery_note', dn, OWN], ['credit_note', cn, FIN], ['purchase_order', po, FIN]] as const) {
    const n0 = sink.mails.length
    const r = await ok(call('POST', '/api/mail/send', who, mail(t, x.id, x.docNo, { cc: 'manager@gulfspark.example, stores@gulfspark.example' })))
    assert.equal(r.sent, true)
    assert.equal(sink.mails.length, n0 + 1, t)
    const m = sink.mails.at(-1)!
    assert.deepEqual(m.to.sort(), ['buyer@gulfspark.example', 'manager@gulfspark.example', 'stores@gulfspark.example'], `${t}: to and Cc`)
    assert.match(m.data, /Cc: manager@gulfspark\.example, stores@gulfspark\.example/)
    assert.match(m.data, new RegExp(`filename=${x.docNo}\\.pdf`))
    const log = await ok(call('GET', `/api/mail/log?docType=${t}&docId=${x.id}`, who)) as unknown as R[]
    assert.equal(log[0]!.to, 'buyer@gulfspark.example')
    assert.equal(log[0]!.cc, 'manager@gulfspark.example, stores@gulfspark.example')
    assert.equal(log[0]!.status, 'sent')
  }
  // no Cc: sent to the address alone
  const n0 = sink.mails.length
  await ok(call('POST', '/api/mail/send', SAL, mail('sales_order', so.id, so.docNo)))
  assert.deepEqual(sink.mails.at(-1)!.to, ['buyer@gulfspark.example']); assert.equal(sink.mails.length, n0 + 1)
})

test('refused: roles that do not see the document, a bad Cc address, a document of another kind or missing', async () => {
  const no = async (who: string, b: object, status: number, msg?: RegExp) => { const r = await call('POST', '/api/mail/send', who, b); assert.equal(r.statusCode, status, r.body); if (msg) assert.match(r.body, msg) }
  await no(HR, mail('sales_order', so.id, so.docNo), 403)
  await no(HR, mail('purchase_order', po.id, po.docNo), 403)
  await no(SAL, mail('purchase_order', po.id, po.docNo), 403)
  // the Sharjah storekeeper does not see Dubai's documents
  await no(WH, mail('delivery_note', dn.id, dn.docNo), 404, /Delivery note not found/)
  await no(WH, mail('credit_note', cn.id, cn.docNo), 404)
  await no(SAL, mail('sales_order', so.id, so.docNo, { cc: 'not an address' }), 400, /Cc: .{0,3}not an address.{0,3} is not an email address/)
  await no(SAL, mail('sales_order', po.id, po.docNo), 404, /Sales order not found/)
  await no(FIN, mail('delivery_note', 'nope', 'X'), 404, /Delivery note not found/)
  assert.equal((await call('GET', `/api/mail/log?docType=purchase_order&docId=${po.id}`, HR)).statusCode, 403)
})
