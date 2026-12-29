import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { startSmtpSink } from './smtp-sink.js'

/* 29 Dec, Delmon's required reports: the documents behind the VAT return add up to it, and a report is emailed with its
   PDF and Excel file by the roles that may export reports. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', HR = '', WH = ''
let sink: Awaited<ReturnType<typeof startSmtpSink>>
const SMTP_PORT = 4131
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
const day = new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10), from = `${Number(day.slice(0, 4)) - 1}-01-01`
const Q = `from=${from}&to=${day}`
const vat = (l: R[]) => Math.round(l.reduce((s, r) => s + Number(r.vat), 0) * 100) / 100

test('VAT transaction details add up to the return: output to box 12, input to box 13', async () => {
  const inv = await ok(call('POST', '/api/sales-invoices', OWN, { customerId: 'c1', wh: 'WH-DXB-MAIN', deliver: true, riskReason: 'Regular customer', lines: [{ sku: 'LED-12', qty: 2 }] }))
  await ok(call('POST', `/api/sales-invoices/${inv.id}/credit-note`, OWN, { reason: 'One panel cracked', lines: [{ lineNo: 1, qty: '1', returnQty: '1' }] }))
  const { rows } = await ok(call('GET', `/api/reports/vat-transactions?${Q}`, FIN)) as { rows: R[] }
  const ret = await ok(call('GET', `/api/reports/vat-return?${Q}`, FIN))
  assert.equal(vat(rows.filter(r => r.side === 'output')), Number(ret.box12), JSON.stringify(ret).slice(0, 400))
  assert.equal(vat(rows.filter(r => r.side === 'input')), Number(ret.box13))
  assert.ok(rows.some(r => r.id === inv.id && r.side === 'output' && Number(r.vat) > 0))
  assert.ok(rows.some(r => Number(r.vat) < 0), 'the credit note takes VAT off')
})

test('VAT transaction details need Finance and every branch, and a period the right way round', async () => {
  for (const who of [SAL, HR, WH]) assert.equal((await call('GET', `/api/reports/vat-transactions?${Q}`, who)).statusCode, 403)
  assert.equal((await call('GET', `/api/reports/vat-transactions?from=${day}&to=${from}`, FIN)).statusCode, 400)
})

const PDF = Buffer.from('%PDF-1.4\n' + 'x'.repeat(200) + '\n%%EOF\n').toString('base64'), XLSX = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.alloc(200, 1)]).toString('base64')
const mail = (x: object = {}) => ({ title: 'By Customer', to: 'manager@gulfspark.example', subject: 'By Customer', body: 'Attached.', pdf: { filename: 'By Customer.pdf', content: PDF }, excel: { filename: 'By Customer.xlsx', content: XLSX }, ...x })

test('a report goes out with its PDF and Excel file, once email sending is set up, and is in the audit trail', async () => {
  const none = await call('POST', '/api/mail/report', OWN, mail())
  assert.equal(none.statusCode, 400); assert.match(none.body, /Email sending is not set up/)
  await ok(call('PUT', '/api/settings/mail', OWN, { enabled: true, host: '127.0.0.1', port: SMTP_PORT, secure: false, username: 'sales@marwacoast.example', password: 'right-pass',
    fromName: 'Marwa Coast', fromEmail: 'sales@marwacoast.example', replyTo: '', bcc: '' }))
  const r = await ok(call('POST', '/api/mail/report', FIN, mail({ cc: 'owner@gulfspark.example' })))
  assert.equal(r.sent, true)
  const m = sink.mails.at(-1)!
  assert.deepEqual(m.to.sort(), ['manager@gulfspark.example', 'owner@gulfspark.example'])
  assert.match(m.data, /filename="?By Customer\.pdf/); assert.match(m.data, /filename="?By Customer\.xlsx/)
  await ok(call('POST', '/api/mail/report', OWN, mail({ pdf: undefined })))
  assert.doesNotMatch(sink.mails.at(-1)!.data, /\.pdf/)
})

test('refused: no address, no file, a file that is not what it says, and a role that may not export reports', async () => {
  const no = async (who: string, x: object, status: number, msg?: RegExp) => { const n = sink.mails.length, r = await call('POST', '/api/mail/report', who, mail(x)); assert.equal(r.statusCode, status, r.body); if (msg) assert.match(r.body, msg); assert.equal(sink.mails.length, n) }
  await no(OWN, { to: '' }, 400)
  await no(OWN, { to: 'not an address' }, 400)
  await no(OWN, { pdf: undefined, excel: undefined }, 400, /PDF, an Excel file or both/)
  await no(OWN, { pdf: { filename: 'a.pdf', content: XLSX } }, 400, /not a PDF/)
  await no(OWN, { excel: { filename: 'a.xlsx', content: PDF } }, 400, /not an Excel file/)
  await no(OWN, { pdf: { filename: '../a.exe', content: PDF } }, 400)
  assert.equal((await call('POST', '/api/mail/report', '', mail())).statusCode, 401)
  const me = async (c: string) => (await ok(call('GET', '/api/auth/me', c))) as R
  for (const who of [SAL, HR, WH]) { const p = await me(who), can = JSON.stringify((p.perms ?? p.user?.perms ?? {}).reports ?? '').includes('export'); if (!can) await no(who, {}, 403, /cannot email reports/) }
})
