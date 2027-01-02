import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData, emptyData } from '../src/lib/seed'
import {
  addTemplate, advanceWhatsApp, clickToChat, connectWhatsApp, contactOf, disconnectWhatsApp, draftForInvoice, draftForQuote, draftForReminder, draftForStatement, fillTemplate,
  isUaeLandline, messagesFor, sendTest, sendWhatsApp, setContact, showNumber, templateFor, waNumber, waSummary,
} from '../src/lib/whatsapp'
import { sendReminder, dunning } from '../src/lib/reminders'
import type { Data } from '../src/lib/types'

const optedIn = (d: Data) => d.customers.find(c => contactOf(d, c.id).optIn)!
const notOpted = (d: Data) => d.customers.find(c => !c.internal && !contactOf(d, c.id).optIn && d.invoices.some(i => i.customerId === c.id && !i.opening))!
const invOf = (d: Data, customerId: string) => d.invoices.filter(i => i.customerId === customerId && !i.opening && !i.posShiftId).at(-1)!

test('numbers: local UAE, +, 00 and spaces become the international form; landlines are spotted', () => {
  assert.equal(waNumber('050 123 4567'), '971501234567')
  assert.equal(waNumber('+971 50 123 4567'), '971501234567')
  assert.equal(waNumber('00971-55-730-1142'), '971557301142')
  assert.equal(waNumber('+44 7700 900123'), '447700900123')
  assert.equal(waNumber('abc'), '')
  assert.equal(waNumber('12'), '')
  assert.equal(showNumber('971501234567'), '+971 50 123 4567')
  assert.ok(isUaeLandline('+971 4 555 0301'))
  assert.ok(!isUaeLandline('+971 50 123 4567'))
  assert.match(clickToChat('050 123 4567', 'Hi & bye'), /^https:\/\/wa\.me\/971501234567\?text=Hi%20%26%20bye$/)
  assert.match(clickToChat('050 123 4567', 'Hi', 'web'), /^https:\/\/web\.whatsapp\.com\/send\?phone=971501234567&text=Hi$/)
})

test('sample company: Cloud API sandbox, opted-in customers, read invoices and one failure in the log', () => {
  const d = seedData()
  assert.equal(d.whatsapp?.mode, 'cloud')
  assert.equal(d.whatsapp?.env, 'sandbox')
  const s = waSummary(d)
  assert.ok(s.total >= 6, `messages ${s.total}`)
  assert.ok(s.read >= 5, `read ${s.read}`)
  assert.equal(s.failed, 1)
  assert.equal(s.optIns, 5)
  assert.ok((d.waLog ?? []).some(l => l.method === 'POST' && l.path.endsWith('/messages')))
  // the invoice history shows it went on WhatsApp
  const m = d.waMessages!.find(x => x.status === 'Read')!
  assert.ok(d.audit.some(a => a.docId === m.docId && a.action === 'Sent on WhatsApp'))
})

test('Cloud API: sends an approved template with the PDF, then delivered and read; Graph API payload shape', () => {
  const d = seedData()
  const c = optedIn(d)
  const inv = invOf(d, c.id)
  const now = Date.now()
  const t = templateFor(d, 'invoice')!
  const m = sendWhatsApp(d, { draft: draftForInvoice(d, inv.id), to: contactOf(d, c.id).number, templateId: t.id }, 'u4', now)
  assert.equal(m.status, 'Sent'); assert.equal(m.via, 'cloud'); assert.equal(m.attachment, `${inv.no} - ${d.customers.find(c => c.id === inv.customerId)!.name}.pdf`)
  assert.ok(m.text.includes(inv.no))
  const call = d.waLog!.filter(l => l.method === 'POST').at(-1)!
  assert.equal(call.path, `/${d.whatsapp!.phoneNumberId}/messages`)
  const body = call.request as { messaging_product: string; type: string; to: string; template: { name: string; language: { code: string }; components: { type: string }[] } }
  assert.equal(body.messaging_product, 'whatsapp'); assert.equal(body.type, 'template'); assert.equal(body.to, m.to)
  assert.equal(body.template.name, 'invoice_issued'); assert.equal(body.template.language.code, 'en')
  assert.deepEqual(body.template.components.map(x => x.type), ['header', 'body'])
  advanceWhatsApp(d, now + 2500); assert.equal(m.status, 'Delivered')
  advanceWhatsApp(d, now + 7000); assert.equal(m.status, 'Read')
  assert.equal(messagesFor(d, 'invoice', inv.id)[0].status, 'Read')
})

test('Cloud API rules: opt-in needed, landlines and bad numbers refused, template must be approved, unreachable numbers fail', () => {
  const d = seedData()
  const c = notOpted(d)
  const inv = invOf(d, c.id)
  const draft = draftForInvoice(d, inv.id)
  assert.throws(() => sendWhatsApp(d, { draft, to: '+971 50 111 2233', templateId: 'wt-inv' }, 'u4'), /agreed to get WhatsApp/)
  assert.throws(() => sendWhatsApp(d, { draft, to: '+971 4 555 0301', templateId: 'wt-inv', optIn: true }, 'u4'), /landline/)
  assert.throws(() => sendWhatsApp(d, { draft, to: '12', templateId: 'wt-inv', optIn: true }, 'u4'), /not a WhatsApp number/)
  assert.throws(() => sendWhatsApp(d, { draft, to: '+971 50 111 2233' }, 'u4'), /approved templates only/)
  // ticking opt-in in the popup records it with the date and user
  sendWhatsApp(d, { draft, to: '+971 50 111 2233', templateId: 'wt-inv', optIn: true }, 'u4')
  assert.equal(contactOf(d, c.id).optIn, true); assert.equal(contactOf(d, c.id).optInBy, 'u4'); assert.equal(contactOf(d, c.id).number, '971501112233')
  // a template still in review cannot be used until Meta approves it
  const t = addTemplate(d, { label: 'Order confirmation', kind: 'invoice', body: 'Dear {{1}}, invoice {{2}} is ready.', vars: ['contact', 'docNo'], language: 'en', pdf: false }, 'u1', 1000)
  assert.equal(t.status, 'In review')
  assert.throws(() => sendWhatsApp(d, { draft, to: '+971 50 111 2233', templateId: t.id }, 'u4'), /still in review/)
  advanceWhatsApp(d, 6000)
  assert.equal(d.waTemplates!.find(x => x.id === t.id)!.status, 'Approved')
  assert.equal(sendWhatsApp(d, { draft, to: '+971 50 111 2233', templateId: t.id }, 'u4').status, 'Sent')
  // the sandbox reports numbers ending 0000 as not on WhatsApp
  const f = sendWhatsApp(d, { draft, to: '+971 50 999 0000', templateId: 'wt-inv' }, 'u4')
  assert.equal(f.status, 'Failed'); assert.match(f.error ?? '', /131026/)
  assert.ok(d.audit.some(a => a.docId === inv.id && a.action === 'WhatsApp failed'))
})

test('templates: names follow Meta rules, values fill in order, invalid bodies refused', () => {
  const d = seedData()
  assert.throws(() => addTemplate(d, { label: 'X', kind: 'invoice', body: '{{1}} is due', vars: ['docNo'], language: 'en', pdf: false }, 'u1'), /starts or ends/)
  assert.throws(() => addTemplate(d, { label: 'Y', kind: 'invoice', body: 'Dear {{1}}, {{2}} now.', vars: ['contact'], language: 'en', pdf: false }, 'u1'), /\{\{2\}\}/)
  assert.throws(() => addTemplate(d, { label: 'Invoice issued', kind: 'invoice', body: 'Hi {{1}}.', vars: ['contact'], language: 'en', pdf: false }, 'u1'), /already exists/)
  const t = addTemplate(d, { label: 'Thank you note!', kind: 'quotation', body: 'Thanks {{1}} for {{2}}.', vars: ['contact', 'docNo', 'amount'], language: 'en', pdf: true }, 'u1')
  assert.equal(t.name, 'thank_you_note'); assert.deepEqual(t.vars, ['contact', 'docNo'])
  assert.equal(fillTemplate(t, { contact: 'Omar', docNo: 'QT-1' }), 'Thanks Omar for QT-1.')
  assert.equal(templateFor(d, 'reminder', 3)?.name, 'payment_final_notice')
})

test('manual: no account needed; message logged as opened in WhatsApp with the signature, any wording', () => {
  const d = emptyData()
  d.customers.push({ id: 'cx', code: 'C-X', name: 'Test Buyer', contact: 'Sam', phone: '050 222 3344', email: '', city: 'Dubai', trn: '', creditDays: 30 })
  const m = sendWhatsApp(d, { draft: { kind: 'statement', docId: 'soa-cx', docNo: 'Statement', customerId: 'cx', values: {} }, to: '050 222 3344', text: 'Your statement is attached.' }, 'u1')
  assert.equal(m.via, 'manual'); assert.equal(m.status, 'Opened in WhatsApp'); assert.equal(m.to, '971502223344')
  connectWhatsApp(d, { mode: 'manual', number: '+971 50 555 0100', profileName: 'Test Co', openWith: 'web', signature: 'Test Co accounts' }, 'u1')
  const m2 = sendWhatsApp(d, { draft: { kind: 'statement', customerId: 'cx', values: {} }, to: '050 222 3344', text: 'Hello' }, 'u1')
  assert.equal(m2.text, 'Hello\n\nTest Co accounts')
  // manual mode never needs opt-in or approved templates
  assert.equal(advanceWhatsApp(d), false)
})

test('connection: Cloud API checks the ids and token, keeps only a hint, and live tokens stay off the browser', () => {
  const d = seedData(); disconnectWhatsApp(d, 'u1')
  assert.equal(d.whatsapp, undefined)
  assert.ok((d.waMessages ?? []).length > 0, 'the log is kept')
  const base = { mode: 'cloud' as const, number: '+971 50 555 0100', profileName: 'Marwa', phoneNumberId: '106540352242922', wabaId: '102290129340398' }
  assert.throws(() => connectWhatsApp(d, { ...base, number: 'x' }, 'u1'), /country code/)
  assert.throws(() => connectWhatsApp(d, { ...base, phoneNumberId: '0501234567x' }, 'u1'), /Phone number ID/)
  assert.throws(() => connectWhatsApp(d, { ...base, token: 'abc' }, 'u1'), /EAA/)
  assert.throws(() => connectWhatsApp(d, { ...base, token: 'EAAliveTokenABCDEFGHIJKLMNOP' }, 'u1'), /server/)
  const s = connectWhatsApp(d, { ...base, token: 'EAAdemoSandboxToken7Q2mXk91Lz0p' }, 'u1')
  assert.equal(s.tokenHint, '…Lz0p'); assert.ok(!JSON.stringify(d.whatsapp).includes('EAAdemoSandboxToken7Q2'))
  const m = sendTest(d, '+971 50 123 4567', 'u1')
  assert.equal(m.kind, 'test'); assert.equal(m.status, 'Sent')
})

test('statement, quotation and reminder drafts carry the right values; a WhatsApp reminder is recorded like any other', () => {
  const d = seedData()
  const c = optedIn(d)
  const st = draftForStatement(d, c.id, '2026-01-01', '2026-12-05', 1234.5)
  assert.equal(st.values.balance, 'AED 1,234.50'); assert.ok(st.attachment?.startsWith('Statement-'))
  const q = d.quotations[0]
  assert.equal(draftForQuote(d, q.id, 105).values.amount, 'AED 105.00')
  const row = dunning(d).find(r => r.due)!
  const rd = draftForReminder(d, row.customer.id, row.next!, row.invoices.map(x => x.inv.no), row.amount, '2026-12-12')
  const t = templateFor(d, 'reminder', row.next!)!
  assert.ok(fillTemplate(t, rd.values).includes(row.invoices[0].inv.no))
  setContact(d, row.customer.id, { number: '+971 50 333 4455', optIn: true }, 'u2')
  assert.equal(sendWhatsApp(d, { draft: rd, to: '+971 50 333 4455', templateId: t.id }, 'u2').status, 'Sent')
  const r = sendReminder(d, row.customer.id, { channel: 'WhatsApp' }, 'u2')
  assert.equal(r.channel, 'WhatsApp')
  assert.throws(() => setContact(d, row.customer.id, { number: '12', optIn: true }, 'u2'), /not a WhatsApp number/)
})
