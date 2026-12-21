import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { startSmtpSink } from './smtp-sink.js'

/* 21 Dec, the stationery wholesaler's checklist: customer special rates (2.2), default discount (2.6) and email from
   PROfix with the PDF attached (8.8), at the API, as each role they concern. */

let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', HR = '', WH = ''
let sink: Awaited<ReturnType<typeof startSmtpSink>>
const SMTP_PORT = 4126
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha', 'mariam', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!; HR = c[3]!; WH = c[4]!
  sink = await startSmtpSink(SMTP_PORT)
})
after(async () => { await sink?.close(); await teardown?.() })

type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const call = (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof call>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const PDF = Buffer.from('%PDF-1.4\n' + 'x'.repeat(200) + '\n%%EOF\n').toString('base64')

test('special rates: Sales sets one, it is refused below cost and for another role; Finance reads; HR may not', async () => {
  const r = await ok(call('PUT', '/api/customers/c1/rates', SAL, { sku: 'LED-12', price: '31.50' }))
  assert.equal(r.price, '31.50')
  const low = await call('PUT', '/api/customers/c1/rates', SAL, { sku: 'BLB-09', price: '0.50' })
  assert.equal(low.statusCode, 400); assert.match(low.body, /below the cost of BLB-09/)
  assert.equal((await call('PUT', '/api/customers/c1/rates', FIN, { sku: 'LED-12', price: '30' })).statusCode, 403)
  const list = await ok(call('GET', '/api/customer-rates?customerId=c1', FIN)) as unknown as R[]
  assert.ok(list.some(x => x.sku === 'LED-12' && x.price === '31.50'))
  assert.equal((await call('GET', '/api/customer-rates', HR)).statusCode, 403)
  await ok(call('POST', '/api/customers/c1/rates/remove', SAL, { sku: 'LED-12' }))
  assert.ok(!((await ok(call('GET', '/api/customer-rates?customerId=c1', SAL))) as unknown as R[]).some(x => x.sku === 'LED-12'))
})

test('email settings: only an administrator sees and changes them; the password is never returned', async () => {
  assert.equal((await call('GET', '/api/settings/mail', SAL)).statusCode, 403)
  assert.equal((await call('PUT', '/api/settings/mail', FIN, { enabled: false, host: '', port: 587, secure: false, username: '', fromName: '', fromEmail: '', replyTo: '', bcc: '' })).statusCode, 403)
  const off = await ok(call('GET', '/api/mail/status', SAL))
  assert.equal(off.ready, false)
  // turning it on needs the server, the sender and the password
  const noFrom = await call('PUT', '/api/settings/mail', OWN, { enabled: true, host: '127.0.0.1', port: SMTP_PORT, secure: false, username: 'sales@marwacoast.example', fromName: 'Marwa Coast', fromEmail: '', replyTo: '', bcc: '' })
  assert.equal(noFrom.statusCode, 400)
  const s = await ok(call('PUT', '/api/settings/mail', OWN, { enabled: true, host: '127.0.0.1', port: SMTP_PORT, secure: false, username: 'sales@marwacoast.example', password: 'right-pass',
    fromName: 'Marwa Coast', fromEmail: 'sales@marwacoast.example', replyTo: '', bcc: 'records@marwacoast.example' }))
  assert.equal(s.ready, true); assert.equal(s.hasPassword, true); assert.equal(s.password, undefined); assert.ok(!JSON.stringify(s).includes('right-pass'))
  const got = await ok(call('GET', '/api/settings/mail', OWN))
  assert.ok(!JSON.stringify(got).includes('right-pass') && !JSON.stringify(got).includes('passwordEnc'))
  const audit = await ok(call('GET', '/api/audit?entity=mail_settings', OWN)).catch(() => null)
  if (audit) assert.ok(!JSON.stringify(audit).includes('right-pass'), 'the audit trail never holds the password')
  // the test email arrives at the stand-in mail server, logged in with the account
  const before = sink.mails.length
  await ok(call('POST', '/api/settings/mail/test', OWN, { to: 'layla@marwacoast.example' }))
  assert.equal(sink.mails.length, before + 1)
  assert.equal(sink.mails.at(-1)!.user, 'sales@marwacoast.example')
  assert.ok(sink.mails.at(-1)!.to.includes('layla@marwacoast.example'))
})

test('email a document: the right role sends it with its PDF; others are refused; a refusal by the mail server is shown and logged', async () => {
  const inv = await ok(call('POST', '/api/sales-invoices', OWN, { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }))
  const body = { docType: 'invoice', docId: inv.id, to: 'buyer@gulfspark.example', subject: `Tax invoice ${inv.docNo}`, body: 'Please find attached.', filename: `${inv.docNo}.pdf`, pdf: PDF }
  const before = sink.mails.length
  const sent = await ok(call('POST', '/api/mail/send', FIN, body))
  assert.equal(sent.sent, true)
  const m = sink.mails.at(-1)!
  assert.equal(sink.mails.length, before + 1)
  assert.deepEqual(m.to.sort(), ['buyer@gulfspark.example', 'records@marwacoast.example'], 'to the customer, with the blind copy')
  assert.match(m.data, new RegExp(`Subject: Tax invoice ${inv.docNo}`))
  assert.match(m.data, new RegExp(`filename=${inv.docNo}\\.pdf`))
  assert.match(m.data, /Content-Type: application\/pdf/)
  assert.match(m.data, /From: Marwa Coast <sales@marwacoast\.example>/)
  // HR cannot email an invoice; Sales cannot email a statement; Warehouse cannot email a quotation
  assert.equal((await call('POST', '/api/mail/send', HR, body)).statusCode, 403)
  assert.equal((await call('POST', '/api/mail/send', SAL, { ...body, docType: 'statement', docId: 'c1' })).statusCode, 403)
  assert.equal((await call('POST', '/api/mail/send', WH, { ...body, docType: 'quotation', docId: 'x' })).statusCode, 403)
  // not a PDF, a bad address, an unknown document
  assert.equal((await call('POST', '/api/mail/send', FIN, { ...body, pdf: Buffer.from('hello world'.repeat(20)).toString('base64') })).statusCode, 400)
  assert.equal((await call('POST', '/api/mail/send', FIN, { ...body, to: 'not-an-address' })).statusCode, 400)
  assert.equal((await call('POST', '/api/mail/send', FIN, { ...body, docId: 'nope' })).statusCode, 404)
  // the mail server refuses the mailbox: the user sees why, and it is logged as failed
  const refused = await call('POST', '/api/mail/send', FIN, { ...body, to: 'reject@gulfspark.example' })
  assert.equal(refused.statusCode, 502); assert.match(refused.body, /refused/i)
  const log = await ok(call('GET', `/api/mail/log?docType=invoice&docId=${inv.id}`, FIN)) as unknown as R[]
  assert.deepEqual(log.map(x => x.status).sort(), ['failed', 'sent'])
  // a statement goes for Finance
  await ok(call('POST', '/api/mail/send', FIN, { ...body, docType: 'statement', docId: 'c1', subject: 'Statement of account', filename: 'Statement.pdf' }))
  // a wrong password: the user is told to check the account
  const cur = await ok(call('GET', '/api/settings/mail', OWN))
  await ok(call('PUT', '/api/settings/mail', OWN, { enabled: true, host: cur.host, port: cur.port, secure: false, username: cur.username, password: 'wrong', fromName: cur.fromName, fromEmail: cur.fromEmail, replyTo: '', bcc: '' }))
  const bad = await call('POST', '/api/mail/send', FIN, body)
  assert.equal(bad.statusCode, 502); assert.match(bad.body, /user name or password/)
  // switched off: nothing goes, the popup falls back to the user's own email program
  await ok(call('PUT', '/api/settings/mail', OWN, { enabled: false, host: cur.host, port: cur.port, secure: false, username: cur.username, fromName: cur.fromName, fromEmail: cur.fromEmail, replyTo: '', bcc: '' }))
  assert.equal((await ok(call('GET', '/api/mail/status', FIN))).ready, false)
  assert.equal((await call('POST', '/api/mail/send', FIN, body)).statusCode, 400)
})

test('Tally sales history: a Day Book export comes in as read-only history matched by name; it shows in price history; only once; administrators only', async () => {
  const { readFile } = await import('node:fs/promises')
  const xml = await readFile(new URL('./fixtures/tally-daybook-sales.xml', import.meta.url), 'utf8')
  assert.equal((await call('POST', '/api/import/tally-sales/preview', SAL, { xml })).statusCode, 403)
  assert.equal((await call('POST', '/api/import/tally-sales/preview', OWN, { xml: '<ENVELOPE><LEDGER NAME="x"/></ENVELOPE>' })).statusCode, 400)
  const pre = await ok(call('POST', '/api/import/tally-sales/preview', OWN, { xml }))
  assert.deepEqual(pre.counts, { vouchers: 3, lines: 4, customers: 2, items: 2, skippedLines: 2, otherVouchers: 2 })
  assert.equal(pre.from, '2026-03-10'); assert.equal(pre.to, '2026-05-16')
  assert.deepEqual(pre.unmatchedCustomers, ['Old Customer Trading LLC']); assert.deepEqual(pre.unmatchedItems, ['Stapler HD-45'])
  assert.ok(pre.warnings.some((w: string) => /cancelled/.test(w)))
  assert.equal(pre.rows, undefined, 'the preview does not send every row back')
  // the import posts nothing: no invoices, no journal
  const invBefore = (await ok(call('GET', '/api/report-data/sales', OWN)) as unknown as R[]).length
  const r = await ok(call('POST', '/api/import/tally-sales', OWN, { xml }))
  assert.equal(r.counts.lines, 4)
  assert.equal((await ok(call('GET', '/api/report-data/sales', OWN)) as unknown as R[]).length, invBefore)
  // the same file again is refused
  assert.equal((await call('POST', '/api/import/tally-sales', OWN, { xml })).statusCode, 409)
  // Sales and Finance read it; HR may not
  const h = await ok(call('GET', '/api/sales-history?customerId=c1', SAL)) as unknown as R[]
  assert.deepEqual(h.map(x => `${x.voucherNo}:${x.sku}:${Number(x.qty)}:${Number(x.amount)}`).sort(), ['S-1001:LED-12:10:360', 'S-1002:BLB-09:100:875', 'S-1002:LED-12:20:720'])
  assert.equal((await call('GET', '/api/sales-history', HR)).statusCode, 403)
  assert.equal((await ok(call('GET', '/api/sales-history?customerId=c3', FIN)) as unknown as R[]).length, 1)
  // the line's price history lists the Tally sales after the PROfix invoices, net of the Tally discount
  const ph = await ok(call('GET', '/api/price-history?side=sales&sku=LED-12&party=c1', SAL))
  const tally = (ph.rows as R[]).filter(x => x.docType === 'tally_history')
  assert.deepEqual(tally.map(x => [x.docNo, x.net, x.gross]), [['S-1002', '36.0000', '37.5000'], ['S-1001', '36.0000', '36.0000']])
})
