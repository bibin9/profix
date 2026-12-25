import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { DOC_TEMPLATE, TEMPLATES, hook, startMetaSink, WA_SECRET, WA_TOKEN, type SunkWa } from './meta-sink.js'

/* WhatsApp on a document (acceptance test 25 Dec, QAF-125 and QAF-126): invoices, quotations, statements and payment reminders from the
   company's own number with the PDF, Meta's rules on templates, what became of each message, and who may send what. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>, wa: SunkWa[] = [], files: { id: string; name: string; bytes: string }[] = [], closeWa = async () => {}
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
const META = 41000 + process.pid % 20000, PHONE = '109876543210987'
before(async () => {
  process.env.PROFIX_WA_LOCAL = `http://127.0.0.1:${META}`
  ;({ app, owner, teardown } = await setup())
  const m = await startMetaSink(META, [...TEMPLATES, DOC_TEMPLATE]); wa = m.sent; files = m.files; closeWa = m.close
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => { await closeWa(); await teardown?.() })
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof get>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const no = async (r: ReturnType<typeof get>, status: number, words?: RegExp) => { const x = await r; assert.equal(x.statusCode, status, x.body); if (words) assert.match(x.body, words) }
const pdf = Buffer.from('%PDF-1.4\n' + 'x'.repeat(200)).toString('base64')
let inv: { id: string; no: string; party: string }, cust = ''
const url = (t: string, id: string, to = '') => `/api/documents/whatsapp?docType=${t}&docId=${id}${to ? `&to=${encodeURIComponent(to)}` : ''}`

test('not connected: the popup is told so, and a message opened in the own WhatsApp is noted on the document', async () => {
  cust = (await ok(send('/api/customers', { name: 'Palm Interiors LLC', city: 'Dubai', creditDays: 30, contact: 'Huda', phone: '050 111 7788', email: 'huda@palm.example', address: 'Office 2, Al Barsha 1', state: 'Dubai', trn: '100555444300003' }, OWN))).id
  await owner.query(`INSERT INTO sales_invoice (company_id, id, doc_no, doc_date, due_date, customer_id, branch_id, wh, subtotal, vat, total, posted_by, customer_ref)
    SELECT 'marwa','wi1','INV-WA-1',(now()-interval '40 days')::date,(now()-interval '10 days')::date,$1,'BR-DXB',(SELECT id FROM warehouse WHERE company_id='marwa' AND branch_id='BR-DXB' LIMIT 1),100,5,105,(SELECT id FROM app_user WHERE company_id='marwa' LIMIT 1),''`, [cust])
  inv = { id: 'wi1', no: 'INV-WA-1', party: cust }
  const s = await ok(get(url('invoice', inv.id), SAL))
  assert.equal(s.ready, false); assert.equal(s.to, '971501117788'); assert.equal(s.name, 'Huda')
  await no(send('/api/documents/whatsapp', { docType: 'invoice', docId: inv.id, to: '0501117788', how: 'send', text: 'Hi' }, SAL), 400, /not connected/)
  const m = await ok(send('/api/documents/whatsapp', { docType: 'invoice', docId: inv.id, to: '0501117788', how: 'opened', text: 'Hi', filename: 'INV.pdf' }, SAL))
  assert.equal(m.status, 'opened')
  const h = await ok(get(url('invoice', inv.id), FIN)); assert.equal(h.sent.length, 1); assert.equal(h.sent[0].by, 'Aisha Karim')
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM audit_log WHERE company_id='marwa' AND entity='sales_invoice' AND entity_id=$1 AND action='whatsapp_opened'`, [inv.id])).rows[0].n, 1)
})

test('connected: an approved template with its PDF goes out, and the ticks come back to the document', async () => {
  await ok(send('/api/settings/whatsapp', { enabled: true, phoneNumberId: PHONE, wabaId: '55667788990', token: WA_TOKEN, secret: WA_SECRET }, OWN, 'PUT'))
  const state = await ok(get(url('invoice', inv.id), SAL)); assert.equal(state.ready, true); assert.equal(state.open, false); assert.equal(state.templates.length, 0)
  await no(send('/api/documents/whatsapp', { docType: 'invoice', docId: inv.id, to: '0501117788', how: 'send', text: 'Hi', filename: 'INV.pdf', pdf }, SAL), 400, /24 hours/)
  const t = await ok(send('/api/crm-templates', { name: 'Invoice', channel: 'WhatsApp', subject: '', body: 'Dear {contact}, invoice {docNo} for {amount} is attached.', waName: 'invoice_ready', waLang: 'en', kind: 'invoice', docFile: true }, OWN))
  await no(send('/api/crm-templates', { name: 'Bad', channel: 'WhatsApp', subject: '', body: 'Pay {payBy}', waName: 'invoice_ready', waLang: 'en', kind: 'invoice' }, OWN), 400)
  const base = { docType: 'invoice', docId: inv.id, to: '0501117788', how: 'send', templateId: t.id, values: { docNo: inv.no, amount: 'AED 105.00', contact: 'someone else' } }
  await no(send('/api/documents/whatsapp', base, SAL), 400, /PDF/)
  await no(send('/api/documents/whatsapp', { ...base, filename: 'INV.pdf', pdf: Buffer.from('<html>'.repeat(50)).toString('base64') }, SAL), 400, /not a PDF/)
  const m = await ok(send('/api/documents/whatsapp', { ...base, filename: 'INV-WA-1.pdf', pdf }, SAL))
  assert.equal(m.status, 'sent', JSON.stringify(m)); assert.equal(m.body, 'Dear Huda, invoice INV-WA-1 for AED 105.00 is attached.')
  const sent = wa.at(-1)!; assert.equal(sent.to, '971501117788'); assert.equal(sent.template!.name, 'invoice_ready')
  assert.deepEqual(sent.template!.components!.map(c => c.type), ['header', 'body']); assert.deepEqual(sent.template!.components![1]!.parameters.map(p => p.text), ['Huda', 'INV-WA-1', 'AED 105.00'])
  assert.equal(files.at(-1)!.name, 'INV-WA-1.pdf'); assert.ok(files.at(-1)!.bytes.startsWith('%PDF-1.4'))
  const h = hook(PHONE, { statuses: [{ id: sent.id, status: 'read', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: sent.to }] })
  const r = await app.inject({ method: 'POST', url: `/api/public/whatsapp`, payload: h.body, headers: h.headers }); assert.equal(r.statusCode, 200, r.body)
  assert.equal((await ok(get(`/api/documents/whatsapp/${m.id}`, SAL))).status, 'read')
  await no(get(`/api/documents/whatsapp/${m.id}`, FIN), 404)
  const bad = await ok(send('/api/documents/whatsapp', { ...base, to: '+971501112000', filename: 'INV-WA-1.pdf', pdf }, SAL)); assert.equal(bad.status, 'failed'); assert.ok(bad.error)
  await no(send('/api/documents/whatsapp', { ...base, to: '04 555 1000', filename: 'INV-WA-1.pdf', pdf }, SAL), 400, /landline/)
})

test('bringing in from Meta: a template with a document in its heading is known by its name, and goes with the PDF', async () => {
  const r = await ok(send('/api/crm-templates/from-meta', {}, OWN)); assert.ok(r.added >= 1, JSON.stringify(r))
  const t = ((await ok(get('/api/crm-templates', OWN))).rows as R[]).filter(x => x.waName === 'invoice_ready'); assert.ok(t.every(x => x.kind === 'invoice' && x.docFile), JSON.stringify(t))
})

test('a reminder is sent and recorded in one step; a failed one is not recorded; who may do it', async () => {
  const t = await ok(send('/api/crm-templates', { name: 'Reminder 1', channel: 'WhatsApp', subject: '', body: 'Dear {contact}, {overdue} is overdue. Please pay by {payBy}.', waName: 'rem_1', waLang: 'en', kind: 'reminder_1' }, OWN))
  const b = (to: string) => ({ docType: 'reminder', docId: cust, to, how: 'send', templateId: t.id, values: { overdue: 'AED 105.00', payBy: '01 Jan 2027' }, record: { stop: false } })
  const count = async () => (await owner.query(`SELECT count(*)::int AS n FROM payment_reminder WHERE company_id='marwa' AND customer_id=$1`, [cust])).rows[0].n
  for (const c of [SAL, WH, HR]) await no(send('/api/documents/whatsapp', b('0501117788'), c), 403)
  assert.equal((await ok(send('/api/documents/whatsapp', b('+971501112000'), FIN))).reminder, undefined); assert.equal(await count(), 0)
  const m = await ok(send('/api/documents/whatsapp', b('0501117788'), FIN)); assert.equal(m.reminder.level, 1); assert.equal(await count(), 1)
  await no(send('/api/documents/whatsapp', b('0501117788'), FIN), 409)
})

test('a statement in own words within 24 hours of the customer writing; settings: the test message and the list', async () => {
  const at = hook(PHONE, { contacts: [{ wa_id: '971501117788', profile: { name: 'Huda' } }], messages: [{ id: 'in1', from: '971501117788', timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Send my statement' } }] })
  assert.equal((await app.inject({ method: 'POST', url: '/api/public/whatsapp', payload: at.body, headers: at.headers })).statusCode, 200)
  assert.equal((await ok(get(url('statement', cust), FIN))).open, true); assert.equal((await ok(get(url('statement', cust, '+971509999999'), FIN))).open, false)
  const m = await ok(send('/api/documents/whatsapp', { docType: 'statement', docId: cust, to: '0501117788', how: 'send', text: 'Your statement', filename: 'S.pdf', pdf }, FIN))
  assert.equal(m.status, 'sent'); assert.equal(wa.at(-1)!.document!.caption, 'Your statement'); assert.equal(wa.at(-1)!.document!.filename, 'S.pdf')
  for (const c of [WH, HR]) await no(get(url('statement', cust), c), 403)
  await no(send('/api/settings/whatsapp/test', { to: '0505550123' }, SAL), 403)
  assert.equal((await ok(send('/api/settings/whatsapp/test', { to: '0505550123' }, OWN))).status, 'sent'); assert.equal(wa.at(-1)!.template!.name, 'hello_world')
  const l = (await ok(get('/api/settings/whatsapp/messages', OWN))) as unknown as R[]; assert.equal(l[0]!.docType, 'test'); assert.ok(l.length >= 5)
  // the same messages stay out of conversations of people who cannot see the document
  const seen = async (c: string) => (await ok(get(`/api/messages?partyId=${cust}`, c)).catch(() => ({}))) as R
  assert.ok(!JSON.stringify(await seen(WH)).includes('Your statement'))
})
