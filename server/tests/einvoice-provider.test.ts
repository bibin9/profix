import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { startMockAsp } from '../mock/asp.js'
import { sweepEInvoices, RETRY_MIN } from '../src/einvWork.js'
import { parseXml, readEInvoice, XmlError } from '../src/ublRead.js'

/* 25 Dec: the e-invoicing connection made ready for any provider, against a stand-in one (mock/asp.ts): the provider's own web
   API set up in Setup, sandbox and live, every way of signing in, a send that gets no answer tried again without sending
   twice, status checks by the server, a rejection told to Finance, and suppliers' e-invoices received and turned into draft
   bills. Also what must never happen: the key going to another address, a private network being reached, a test status
   counting once live, a document leaving twice. */
/* eslint-disable @typescript-eslint/no-explicit-any */
let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>, asp: Awaited<ReturnType<typeof startMockAsp>>
let FIN = '', LAYLA = '', AISHA = '', YOUSUF = '', MARIAM = ''
const KEY = 'mock-key-1234'
before(async () => {
  process.env.PROFIX_LINKS_LOCAL = '1'
  asp = await startMockAsp()
  ;({ app, db, owner, teardown } = await setup())
  ;[FIN, LAYLA, AISHA, YOUSUF, MARIAM] = await Promise.all(['arjun', 'layla', 'aisha', 'yousuf', 'mariam'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string, string, string]
  await owner.query(`UPDATE company SET trn='100111222300003' WHERE id='marwa'`)
  await owner.query(`UPDATE party SET trn='100234567800003', city='Dubai', state='', country='AE', vat_treatment='standard', peppol=NULL, peppol_id='', address='Shop 4, Al Quoz', address2='', area='', postal_code='' WHERE company_id='marwa' AND id='c2'`)
  await settings()
})
after(async () => { await teardown?.(); await asp?.close(); delete process.env.PROFIX_LINKS_LOCAL })
beforeEach(() => { Object.assign(asp.state, { mode: 'ok', reject: '', waits: 0, key: KEY }) })

const req = (method: 'GET' | 'PUT' | 'POST', url: string, cookie: string, payload?: object) => app.inject({ method, url: `/api${url}`, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const code = async (r: Promise<{ statusCode: number; body: string }>, want: number, msg?: RegExp) => { const x = await r; assert.equal(x.statusCode, want, x.body); if (msg) assert.match(x.body, msg) }
const settings = (extra: object = {}) => ok(req('PUT', '/einvoicing/settings', FIN, { asp: 'flick', appointed: true, licenceNo: 'CN-1234567', legalName: 'Marwa Coast Trading LLC', address: 'Office 12, Al Quoz 3', city: 'Dubai', emirate: 'DXB', goLive: '2020-01-01', ...extra }))
const provider = (config: object = {}, extra: object = {}, who = FIN) => req('PUT', '/einvoicing/connection/provider', who, { provider: 'http', name: 'Stand-in ASP', environment: 'sandbox', config: { baseUrl: asp.url, ...config }, ...extra })
const key = (k = KEY) => req('PUT', '/einvoicing/connection/key', FIN, { key: k })
const check = () => ok(req('POST', '/einvoicing/connection/test', FIN))
const sending = (on: boolean) => req('PUT', '/einvoicing/connection', FIN, { sending: on })
const receiving = (on: boolean) => req('PUT', '/einvoicing/connection/receiving', FIN, { on })
/** The provider set up, tested and switched on. */
const ready = async (config: object = {}, extra: object = {}, k = KEY) => { await ok(provider(config, extra)); await ok(key(k)); assert.equal((await check()).ok, true); return ok(sending(true)) }
const invoice = () => ok(req('POST', '/sales-invoices', LAYLA, { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 2 }] }))
const act = (step: 'send' | 'status' | 'retry', id: string, who = FIN) => req('POST', `/einvoicing/invoice/${id}/${step}`, who)
const panel = (id: string) => ok(req('GET', `/einvoicing/invoice/${id}`, FIN))
const row = async (id: string) => (await owner.query(`SELECT *, einv_uuid::text AS uuid, extract(epoch FROM next_try_at - now())/60 AS wait FROM einv_doc WHERE company_id='marwa' AND doc_id=$1`, [id])).rows[0]!
const due = (id: string) => owner.query(`UPDATE einv_doc SET next_try_at=now() - interval '1 second' WHERE company_id='marwa' AND doc_id=$1`, [id])
const told = async (id: string) => (await owner.query(`SELECT n.event, n.title, n.body, u.email FROM notification n JOIN app_user u ON u.company_id=n.company_id AND u.id=n.user_id WHERE n.company_id='marwa' AND n.doc_id=$1 ORDER BY u.email`, [id])).rows
const sentTo = (id: string) => asp.state.calls.filter(c => c.method === 'POST' && c.path === '/documents' && c.body && c.idempotency === id).length

test('a provider is set up in Setup: checked address, tested before it can be switched on, and a sandbox stays a test', async () => {
  for (const [bad, why] of [[{ baseUrl: '' }, /API address/], [{ baseUrl: 'http://api.example.com' }, /https/], [{ baseUrl: 'https://10.0.0.5' }, /public name/], [{ baseUrl: 'https://asp.internal' }, /public name/],
    [{ baseUrl: `${asp.url}?a=1` }, /from the \?/], [{ submitPath: '//evil.example/x' }, /starts with \//], [{ submitPath: '@evil.example' }, /starts with \//], [{ statusPath: '/documents' }, /\{ref\}/], [{ auth: 'oauth' }, /token/], [{ acceptedWords: '' }, /accepted and rejected/]] as const)
    await code(provider(bad), 400, why)
  await code(provider({}, { name: '' }), 400, /name/)
  const v = await ok(provider())
  assert.deepEqual([v.provider, v.providerName, v.environment, v.test, v.sending, v.config.baseUrl], ['http', 'Stand-in ASP', 'sandbox', true, false, asp.url])
  await code(sending(true), 400, /Save the connection key/)
  await ok(key('wrong-key-0000'))
  await code(sending(true), 400, /Test the connection first/)
  const no = await check()
  assert.equal(no.ok, false)
  assert.match(no.message, /did not accept the key \(401\)/)
  await code(sending(true), 400, /Test the connection first/)
  await code(receiving(true), 400, /Test the connection first/)
  await ok(key())
  assert.equal((await check()).ok, true)
  const on = await ok(sending(true))
  assert.equal(on.sending, true)
  const list = await ok(req('GET', '/einvoicing', FIN))
  assert.equal(list.connected, false, 'a sandbox is not a real connection')
  assert.ok(!JSON.stringify(list).includes(KEY))
})

test('roles: only Finance and the owner change the provider, send, receive or see what came', async () => {
  const inv = await invoice()
  for (const who of [AISHA, YOUSUF, MARIAM]) {
    await code(provider({}, {}, who), 403)
    await code(req('PUT', '/einvoicing/connection/receiving', who, { on: true }), 403)
    await code(req('POST', '/einvoicing/receive', who), 403)
    await code(req('GET', '/einvoicing/received', who), 403)
    await code(act('retry', inv.id, who), 403)
  }
  await ok(req('GET', '/einvoicing/received', LAYLA))
})

test('sent to the provider: the XML as kept, once; its answer decides, asked by the server itself', async () => {
  const inv = await invoice()
  const s = await ok(act('send', inv.id))
  assert.equal(s.state.label, 'Sent (test)')
  assert.match(s.state.aspRef, /^ASP-/)
  const r = await row(inv.id), at = asp.state.docs.find(d => d.uuid === r.uuid)!
  assert.equal(at.xml, r.xml)
  assert.equal(at.type, 'invoice')
  assert.equal(at.number, inv.docNo)
  assert.equal(sentTo(r.uuid), 1)
  assert.ok(Math.abs(Number(r.wait) - 2) < 0.2, 'asked about again in two minutes')
  // nothing is due yet
  await sweepEInvoices(db)
  assert.equal((await row(inv.id)).status, 'sent')
  asp.state.waits = 1
  await due(inv.id); await sweepEInvoices(db)
  const w = await row(inv.id)
  assert.deepEqual([w.status, w.checks], ['sent', 1])
  assert.ok(Math.abs(Number(w.wait) - 5) < 0.2)
  await due(inv.id); await sweepEInvoices(db)
  const p = await panel(inv.id)
  assert.equal(p.send.label, 'Accepted (test)')
  assert.deepEqual([p.send.canSend, p.send.canSendAgain, p.send.canRetry, p.send.canCheck], [false, false, false, false])
  const tries = await ok(req('GET', `/einvoicing/invoice/${inv.id}/attempts`, FIN))
  assert.deepEqual(tries.map((x: any) => `${x.by}:${x.action}:${x.result}`), ['PROfixs:status:accepted', 'Arjun Menon:send:sent', 'Arjun Menon:send:queued'])
  assert.equal((await told(inv.id)).length, 0, 'an accepted one needs nobody')
})

test('no answer: tried again by the server with longer waits, then Finance is told once, and "Try again now" sends it', async () => {
  asp.state.mode = 'down'
  const inv = await invoice(), s = await ok(act('send', inv.id))
  assert.equal(s.result, 'queued')
  assert.match(s.error, /has a problem at the moment \(503\)/)
  assert.deepEqual([s.state.status, s.state.fails, s.state.canRetry, s.state.canSend, s.state.canCheck], ['queued', 1, true, false, false])
  assert.ok(s.state.nextTryAt)
  for (let i = 1; i < RETRY_MIN.length; i++) {
    const r = await row(inv.id)
    assert.ok(Math.abs(Number(r.wait) - RETRY_MIN[i - 1]!) < 0.2, `wait ${r.wait}`)
    await due(inv.id); await sweepEInvoices(db)
  }
  assert.equal((await told(inv.id)).length, 0)
  await due(inv.id); await sweepEInvoices(db)
  const end = await row(inv.id)
  assert.equal(end.next_try_at, null, 'it has stopped')
  const t = await told(inv.id)
  assert.ok(t.length >= 2 && t.every(x => x.event === 'einvoice.stuck'))
  assert.ok(t.some(x => x.email.startsWith('arjun')) && !t.some(x => /aisha|yousuf|mariam/.test(x.email)))
  assert.match(t[0]!.title, new RegExp(`E-invoice not sent: ${inv.docNo} \\(test\\)`))
  await sweepEInvoices(db)
  assert.equal((await told(inv.id)).length, t.length, 'told once')
  asp.state.mode = 'ok'
  const again = await ok(act('retry', inv.id))
  assert.equal(again.state.label, 'Sent (test)')
  assert.deepEqual([again.state.fails, again.state.canRetry, again.state.canCheck], [0, false, true])
  await code(act('retry', inv.id), 409, /with the ASP already/)
})

test('the answer was lost on the way: the provider is asked first, so the document never goes twice', async () => {
  asp.state.mode = 'lose'
  const inv = await invoice(), s = await ok(act('send', inv.id))
  assert.equal(s.state.status, 'queued')
  asp.state.mode = 'ok'
  const { uuid } = await row(inv.id)
  // the reference never came back, so with a status path by reference it is offered again under the same ID and refused as known
  await due(inv.id); await sweepEInvoices(db)
  const r = await row(inv.id)
  assert.equal(r.status, 'sent')
  assert.equal(r.asp_ref, asp.state.docs.find(d => d.uuid === uuid)!.ref, 'the reference is known now')
  assert.equal(asp.state.docs.filter(d => d.uuid === uuid).length, 1)
  // a provider that is asked by the ID says so without a second send
  await ready({ statusPath: '/documents/{uuid}' })
  asp.state.mode = 'lose'
  const two = await invoice(); await ok(act('send', two.id)); asp.state.mode = 'ok'
  const u2 = (await row(two.id)).uuid as string
  await due(two.id); await sweepEInvoices(db)
  assert.equal((await row(two.id)).status, 'accepted')
  assert.equal(sentTo(u2), 1)
})

test('two servers, or a server and a person, at the same moment: one hands it over', async () => {
  asp.state.mode = 'down'
  const inv = await invoice(); await ok(act('send', inv.id)); asp.state.mode = 'ok'
  await due(inv.id)
  const uuid = (await row(inv.id)).uuid as string, n = sentTo(uuid)
  const [, , p] = await Promise.all([sweepEInvoices(db), sweepEInvoices(db), act('retry', inv.id)])
  assert.ok([200, 409].includes(p!.statusCode), p!.body)
  assert.equal(sentTo(uuid), n + 1)
})

test('rejected by the provider: the reason, Finance told, sent again under a new ID, and the download carries that ID', async () => {
  asp.state.reject = 'Buyer 0235:1002345678 is not registered'
  const inv = await invoice(); await ok(act('send', inv.id))
  const first = (await row(inv.id)).uuid as string
  await due(inv.id); await sweepEInvoices(db)
  const p = await panel(inv.id)
  assert.equal(p.send.label, 'Rejected (test)')
  assert.equal(p.send.reason, 'BR-AE-01: Buyer 0235:1002345678 is not registered')
  assert.equal(p.send.canSendAgain, true, 'the buyer may be registered by now, with nothing changed here')
  assert.ok((await told(inv.id)).every(x => x.event === 'einvoice.rejected' && x.body.includes('is not registered')))
  asp.state.reject = ''
  const s = await ok(act('send', inv.id))
  assert.deepEqual([s.state.label, s.state.attempts], ['Sent (test)', 2])
  const r = await row(inv.id)
  assert.notEqual(r.uuid, first)
  const xml = await req('GET', `/einvoicing/invoice/${inv.id}/xml`, FIN)
  assert.equal(xml.body, r.xml)
  assert.match(xml.body, new RegExp(r.uuid))
  assert.equal((await ok(act('status', inv.id))).state.status, 'accepted')
})

test('refused at the door (422) is a rejection; 429 and a redirect are not an answer', async () => {
  const inv = await invoice()
  await ok(provider({ statusPath: '/documents/{uuid}', submitPath: '/documents', xmlField: 'other' }))
  await check(); await ok(sending(true))
  const s = await ok(act('send', inv.id))
  assert.deepEqual([s.state.status, s.state.reason], ['rejected', 'XML: This is not an invoice'])
  await ready()
  for (const [mode, why] of [['slow-down', /too many requests/], ['moved', /has moved \(302\)/]] as const) {
    asp.state.mode = mode
    const x = await ok(act('send', (await invoice()).id))
    assert.equal(x.state.status, 'queued'); assert.match(x.error, why)
  }
})

test('every way of signing in, and the XML as it is', async () => {
  for (const [config, k, auth] of [[{ auth: 'header', headerName: 'X-Api-Key' }, KEY, KEY], [{ auth: 'basic' }, `me:${KEY}`, `Basic ${Buffer.from(`me:${KEY}`).toString('base64')}`],
    [{ auth: 'oauth', tokenUrl: `${asp.url}/token` }, `me:${KEY}`, `Bearer token-${KEY}`], [{ submitAs: 'xml' }, KEY, `Bearer ${KEY}`]] as const) {
    await ready(config, {}, k)
    const inv = await invoice()
    assert.equal((await ok(act('send', inv.id))).result, 'sent')
    assert.equal(asp.state.calls.at(-1)!.auth, auth)
  }
  assert.match(asp.state.calls.at(-1)!.body, /^<\?xml/)
  await ok(provider({ auth: 'basic' }))
  await code(key('nocolon'), 400, /ID:secret/)
})

test('another address or system never gets the saved key; a change of the API details needs a new test', async () => {
  await ready()
  let v = await ok(provider({ reasonField: 'why' }))
  assert.deepEqual([v.sending, v.testOk, v.keyHint], [false, null, '…1234'], 'same address: the key stays, untested')
  await check(); await ok(sending(true))
  v = await ok(provider({ reasonField: 'why' }, { name: 'Renamed' }))
  assert.deepEqual([v.sending, v.providerName], [true, 'Renamed'], 'a new name changes nothing else')
  v = await ok(provider({ baseUrl: 'https://api.other-asp.example.com' }))
  assert.deepEqual([v.keyHint, v.sending], [null, false])
  await ready()
  v = await ok(provider({}, { environment: 'live' }))
  assert.deepEqual([v.keyHint, v.test], [null, false], 'the live system has a key of its own')
  const a = (await owner.query(`SELECT before, after FROM audit_log WHERE company_id='marwa' AND entity='einvoice_connection' AND action='provider' ORDER BY id`)).rows
  assert.ok(a.at(-1)!.after.keyRemoved && !JSON.stringify(a).includes(KEY))
})

test('live: only for an appointed provider; what was sent as a test counts as not sent, and a real one is never sent twice or tested over', async () => {
  await ready()
  const inv = await invoice()
  await ok(act('send', inv.id)); await ok(act('status', inv.id))
  assert.equal((await panel(inv.id)).send.label, 'Accepted (test)')
  await ok(provider({}, { environment: 'live' })); await ok(key()); await check()
  await settings({ appointed: false })
  await code(sending(true), 400, /appointed provider/)
  await settings()
  assert.equal((await ok(sending(true))).test, false)
  const p = await panel(inv.id)
  assert.equal(p.connected, true)
  assert.deepEqual([p.send.label, p.send.canSend], ['Not sent', true])
  assert.ok(!(await ok(req('GET', '/einvoicing/statuses', FIN))).docs.some((d: any) => d.id === inv.id))
  const nu = asp.state.docs.length; asp.state.docs = []
  assert.ok(nu)
  const s = await ok(act('send', inv.id))
  assert.deepEqual([s.state.label, s.state.test, s.state.attempts], ['Sent', false, 1])
  // while it waits, the provider cannot be changed, and the invoice cannot be deleted
  await code(req('PUT', '/einvoicing/connection/provider', FIN, { provider: 'test' }), 409, new RegExp(`${inv.docNo} is still waiting`))
  await code(req('POST', `/posted-delete/sales_invoice/${inv.id}`, FIN, { reason: 'Wrong customer' }), 409, /as an e-invoice/)
  assert.equal((await ok(act('status', inv.id))).state.label, 'Accepted')
  // back on the test connection, the real status stays and nothing can be done to it
  await ok(req('PUT', '/einvoicing/connection/provider', FIN, { provider: 'test' })); await ok(key('sk_test_ABCDEFGH12345678wxyz')); await ok(sending(true))
  const b = await panel(inv.id)
  assert.deepEqual([b.send.label, b.send.canSend, b.send.canSendAgain, b.send.canCheck, b.connected], ['Accepted', false, false, false, false])
  await code(act('send', inv.id), 409, /sent for real/)
})

test('sending switched off: nothing goes out, what was sent is still asked about, and what waited goes on when it is on again', async () => {
  await ready()
  asp.state.mode = 'down'
  const wait = await invoice(); await ok(act('send', wait.id)); asp.state.mode = 'ok'
  const sent = await invoice(); await ok(act('send', sent.id))
  await ok(sending(false))
  const uuid = (await row(wait.id)).uuid as string, n = sentTo(uuid)
  await due(wait.id); await due(sent.id); await sweepEInvoices(db)
  assert.equal((await row(sent.id)).status, 'accepted')
  const w = await row(wait.id)
  assert.deepEqual([w.status, w.fails, sentTo(uuid)], ['queued', 1, n], 'not sent, and not counted as a failed try')
  await code(act('retry', wait.id), 409, /switched off/)
  assert.deepEqual([(await panel(wait.id)).send.canRetry, (await panel(wait.id)).send.canCheck], [false, true])
  await ok(sending(true)); await sweepEInvoices(db)
  assert.equal((await row(wait.id)).status, 'sent')
})

test('the test connection can stand in for a provider that does not answer', async () => {
  await ok(req('PUT', '/einvoicing/connection/provider', FIN, { provider: 'test' })); await ok(key('sk_test_offline_1234')); await ok(sending(true))
  const inv = await invoice(), s = await ok(act('send', inv.id))
  assert.deepEqual([s.state.label, s.state.canRetry], ['Queued (test)', true])
  await ok(key('sk_test_ABCDEFGH12345678wxyz')); await ok(sending(true)); await sweepEInvoices(db)
  assert.equal((await panel(inv.id)).send.label, 'Sent (test)')
  await sweepEInvoices(db)
  assert.equal((await row(inv.id)).status, 'sent', 'the test connection answers when Check status is pressed')
})

/* ---- received ---- */
const UBL = (o: { no: string; name?: string; trn?: string; order?: string; lines: [string, string, number, number][]; credit?: string; to?: string; pdf?: string }) => {
  const net = o.lines.reduce((t, l) => t + l[2] * l[3], 0), vat = Math.round(net * 5) / 100, r = o.credit ? 'CreditNote' : 'Invoice', q = o.credit ? 'CreditedQuantity' : 'InvoicedQuantity'
  // written with other prefixes than PROfixs writes, as other systems do
  return `<?xml version="1.0"?><!-- made elsewhere --><inv:${r} xmlns:inv="urn:oasis:names:specification:ubl:schema:xsd:${r}-2" xmlns:a="x" xmlns:b="y"><b:ID>${o.no}</b:ID><b:IssueDate>2026-01-05</b:IssueDate><b:DueDate>2026-02-04</b:DueDate><b:DocumentCurrencyCode>AED</b:DocumentCurrencyCode>
  ${o.order ? `<a:OrderReference><b:ID>${o.order}</b:ID></a:OrderReference>` : ''}${o.credit ? `<a:BillingReference><a:InvoiceDocumentReference><b:ID>${o.credit}</b:ID></a:InvoiceDocumentReference></a:BillingReference>` : ''}
  ${o.pdf ? `<a:AdditionalDocumentReference><b:ID>copy</b:ID><a:Attachment><b:EmbeddedDocumentBinaryObject mimeCode="application/pdf" filename="../../${o.no}.pdf">${o.pdf}</b:EmbeddedDocumentBinaryObject></a:Attachment></a:AdditionalDocumentReference>` : ''}
  <a:AccountingSupplierParty><a:Party><a:PartyTaxScheme><b:CompanyID>${o.trn ?? '100999888700003'}</b:CompanyID></a:PartyTaxScheme><a:PartyLegalEntity><b:RegistrationName>${o.name ?? 'Desert &amp; Sea Cleaning LLC'}</b:RegistrationName></a:PartyLegalEntity></a:Party></a:AccountingSupplierParty>
  <a:AccountingCustomerParty><a:Party><a:PartyTaxScheme><b:CompanyID>${o.to ?? '100111222300003'}</b:CompanyID></a:PartyTaxScheme><a:PartyLegalEntity><b:RegistrationName>Marwa Coast</b:RegistrationName></a:PartyLegalEntity></a:Party></a:AccountingCustomerParty>
  <a:TaxTotal><b:TaxAmount currencyID="AED">${vat.toFixed(2)}</b:TaxAmount></a:TaxTotal><a:LegalMonetaryTotal><b:TaxExclusiveAmount currencyID="AED">${net.toFixed(2)}</b:TaxExclusiveAmount><b:PayableAmount currencyID="AED">${(net + vat).toFixed(2)}</b:PayableAmount></a:LegalMonetaryTotal>
  ${o.lines.map((l, i) => `<a:${r}Line><b:ID>${i + 1}</b:ID><b:${q} unitCode="C62">${l[2]}</b:${q}><b:LineExtensionAmount currencyID="AED">${(l[2] * l[3]).toFixed(2)}</b:LineExtensionAmount><a:Item><b:Name><![CDATA[${l[1]}]]></b:Name><a:SellersItemIdentification><b:ID>${l[0]}</b:ID></a:SellersItemIdentification></a:Item><a:Price><b:PriceAmount currencyID="AED">${l[3]}</b:PriceAmount></a:Price></a:${r}Line>`).join('')}</inv:${r}>`
}
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64')
const post = (id: string, xml: string) => asp.state.inbox.push({ id, xml, taken: false })
const list = (who = FIN) => ok(req('GET', '/einvoicing/received', who)) as Promise<any[]>
const got = async (no: string, who = FIN) => (await list(who)).find(x => x.no === no)
const handled = (id: string, as: 'done' | 'aside' | null, note = '', who = FIN) => req('POST', `/einvoicing/received/${id}/handled`, who, { as, note })
const fillOf = (id: string, who = FIN) => req('POST', `/einvoicing/received/${id}/fill`, who)

test('the reader of a supplier\'s XML: any prefixes, and nothing dangerous', () => {
  const e = readEInvoice(UBL({ no: 'A-1', order: 'PO-1', lines: [['X1', 'Tape <2 in> & glue', 2, 10]], pdf: PDF }))
  assert.deepEqual([e.kind, e.no, e.date, e.dueDate, e.supplier.name, e.supplier.trn, e.orderRef, e.net, e.vat, e.total], ['invoice', 'A-1', '2026-01-05', '2026-02-04', 'Desert & Sea Cleaning LLC', '100999888700003', 'PO-1', '20.00', '1.00', '21.00'])
  assert.deepEqual(e.lines[0], { code: 'X1', description: 'Tape <2 in> & glue', qty: '2', unit: 'C62', price: '10', amount: '20.00', vatPercent: '' })
  assert.equal(e.pdf!.name, '....A-1.pdf')
  for (const bad of ['', 'not xml', '<a><b></a>', '<a>', '<a/><b/>', '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>', `${'<a>'.repeat(60)}${'</a>'.repeat(60)}`, '<Order/>']) assert.throws(() => readEInvoice(bad), XmlError)
  assert.equal(parseXml('<a x="1>2">&#65;&amp;lt;&nope;</a>').text, 'A&lt;&nope;', 'an entity is never opened twice')
})

test('received by the server: kept once, confirmed at the provider, unreadable ones kept with the reason, Finance told', async () => {
  await ready()
  post('in-1', UBL({ no: 'DSC-77', lines: [['', 'Office cleaning January', 1, 400]], pdf: PDF }))
  post('in-2', 'garbage')
  post('in-3', UBL({ no: 'DSC-78', credit: 'DSC-77', lines: [['', 'Two days missed', 1, 40]] }))
  await sweepEInvoices(db)
  assert.equal((await list()).length, 0, 'receiving is off')
  await code(req('POST', '/einvoicing/receive', FIN), 409, /switched off/)
  assert.equal((await ok(receiving(true))).receiving, true)
  await sweepEInvoices(db)
  let l = await list()
  assert.deepEqual(l.map(x => `${x.no}:${x.kind}:${x.status}`).sort(), [':unreadable:unreadable', 'DSC-77:invoice:new', 'DSC-78:credit-note:new'])
  assert.match(l.find(x => x.kind === 'unreadable').problem, /could not be read: it is not XML/)
  assert.ok(asp.state.inbox.every(x => x.taken))
  const n = (await owner.query(`SELECT title, body FROM notification WHERE company_id='marwa' AND event='einvoice.received'`)).rows
  assert.ok(n.length && n[0]!.title === '3 supplier e-invoices received (test)' && n[0]!.body === 'Desert & Sea Cleaning LLC')
  // the confirmation got lost: listed again, not kept twice, confirmed again
  asp.state.inbox[0]!.taken = false
  assert.deepEqual(await ok(req('POST', '/einvoicing/receive', FIN)), { count: 0, error: '' })
  assert.equal(asp.state.inbox[0]!.taken, true)
  l = await list(); assert.equal(l.length, 3)
  asp.state.mode = 'down'
  assert.match((await ok(req('POST', '/einvoicing/receive', FIN))).error, /503/)
  assert.match((await ok(req('GET', '/einvoicing', FIN))).connection.receiveNote, /503/)
})

test('an e-invoice becomes a draft bill, then the bill; the list follows it, and it is not entered twice', async () => {
  const x = await got('DSC-77')
  assert.deepEqual([x.canBill, x.canAside, x.canDone, x.canBack], [true, true, false, false])
  await code(fillOf(x.id, AISHA), 403)
  const f = await ok(fillOf(x.id))
  assert.deepEqual([f.fill.mode, f.fill.ref, f.fill.net, f.fill.total, f.fill.newSupplier.trn, f.pdf.content], ['expense', 'DSC-77', '400', '420', '100999888700003', PDF])
  assert.ok(f.fill.flags.some((g: any) => g.code === 'test_einvoice'), 'a test one says so')
  const detail = await ok(req('GET', `/einvoicing/received/${x.id}`, FIN))
  assert.deepEqual([detail.lines.length, detail.hasPdf], [1, true])
  const sup = await ok(req('POST', '/suppliers', FIN, { name: 'Desert & Sea Cleaning LLC', trn: '100999888700003', city: 'Dubai', country: 'AE' }))
  assert.equal((await ok(fillOf(x.id))).fill.supplierId, sup.id)
  const payload = { supplierId: sup.id, supplierInvoiceNo: 'DSC-77', date: '2026-01-05', branchId: 'BR-DXB', lines: [{ account: '6200', description: 'Cleaning', qty: '1', unitPrice: '400' }] }
  const save = await req('POST', '/posting-drafts', FIN, { docType: 'bill', path: '/purchase-bills', payload, form: { aiRead: { file: 'E-invoice DSC-77', einv: x.id, open: [], checked: [] } }, summary: { party: sup.name, text: 'DSC-77' } })
  assert.equal(save.statusCode, 200, save.body)
  let y = await got('DSC-77')
  assert.deepEqual([y.status, !!y.draft.no, y.canBill, y.canAside], ['draft', true, false, false])
  await code(fillOf(x.id), 409, /on draft/)
  const id = save.json().id ?? save.json().draft?.id
  const sub = await req('POST', `/posting-drafts/${id}/submit`, FIN, { version: 1 })
  assert.equal(sub.statusCode, 200, sub.body)
  y = await got('DSC-77')
  assert.equal(y.status, 'billed')
  assert.ok(y.bill.no)
  await code(fillOf(x.id), 409, /in the books already/)
  // the credit note points to that bill, and is marked as dealt with, and back
  const c = await got('DSC-78')
  assert.equal(c.credited.no, y.bill.no)
  await code(fillOf(c.id), 409)
  assert.equal((await ok(handled(c.id, 'done'))).status, 'done')
  await code(handled(c.id, 'done'), 409)
  assert.equal((await ok(handled(c.id, null))).status, 'new')
  await code(handled(c.id, 'aside'), 409, /why/)
  const s = await ok(handled(c.id, 'aside', 'Not ours'))
  assert.deepEqual([s.status, s.handledNote, s.handledBy, s.canBack, s.canDone], ['aside', 'Not ours', 'Arjun Menon', true, false])
})

test('a bill typed in by hand counts too, and other branches do not see each other\'s', async () => {
  await owner.query(`UPDATE party SET trn='100777666500003' WHERE company_id='marwa' AND id='s1'`)
  const made = await ok(req('POST', '/purchase-orders', LAYLA, { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 5, unitPrice: 60 }] }))
  if (made.status === 'draft') await ok(req('POST', `/purchase-orders/${made.id}/confirm`, LAYLA, {}))
  const b = (await owner.query(`SELECT b.doc_no, b.supplier_invoice_no AS ref, s.name, s.trn, b.branch_id FROM purchase_bill b JOIN party s ON s.company_id=b.company_id AND s.id=b.supplier_id WHERE b.company_id='marwa' LIMIT 1`)).rows[0]
  const po = (await owner.query(`SELECT doc_no, branch_id FROM purchase_order WHERE company_id='marwa' AND id='${made.id}'`)).rows[0]
  if (b) post('in-4', UBL({ no: b.ref.toLowerCase(), name: b.name, trn: b.trn?.replace(/\D/g, '') || '', lines: [['', 'x', 1, 1]] }))
  if (po) post('in-5', UBL({ no: 'OTHER-1', order: po.doc_no, lines: [['', 'x', 1, 1]] }))
  post('in-6', UBL({ no: 'WRONG-1', to: '100000000000003', lines: [['', 'x', 1, 1]] }))
  assert.equal((await ok(req('POST', '/einvoicing/receive', FIN))).count, 1 + Number(!!b) + Number(!!po))
  if (b) assert.equal((await got(b.ref.toLowerCase())).bill.no, b.doc_no)
  assert.ok((await ok(fillOf((await got('WRONG-1')).id))).fill.flags.some((g: any) => g.code === 'other_company'))
  assert.ok(po, 'the sample has an order')
  const u = (await owner.query(`SELECT id FROM app_user WHERE company_id='marwa' AND email LIKE 'arjun@%'`)).rows[0]!.id
  await owner.query(`UPDATE app_user SET all_branches=false WHERE company_id='marwa' AND id=$1`, [u])
  await owner.query(`INSERT INTO user_branch (company_id, user_id, branch_id) VALUES ('marwa',$1,'BR-SHJ') ON CONFLICT DO NOTHING`, [u])
  const shj = await login(app, 'arjun@marwacoast.example'), id = (await got('OTHER-1', LAYLA)).id
  assert.equal(await got('OTHER-1', shj), undefined)
  await code(req('GET', `/einvoicing/received/${id}`, shj), 404)
  await code(req('GET', `/einvoicing/received/${id}/xml`, shj), 404)
  await code(fillOf(id, shj), 404)
  await owner.query(`UPDATE app_user SET all_branches=true WHERE company_id='marwa' AND id=$1`, [u])
  await owner.query(`DELETE FROM user_branch WHERE company_id='marwa' AND user_id=$1`, [u])
})

test('the test connection brings samples when asked: one for an open order, an expense and a credit note', async () => {
  const po = (await owner.query(`SELECT id FROM purchase_order WHERE company_id='marwa' AND supplier_id='s3' ORDER BY doc_no DESC LIMIT 1`)).rows[0]!.id
  await ok(req('POST', `/purchase-orders/${po}/receive`, LAYLA, { lines: [{ lineNo: 1, qty: 3 }] }))
  await ok(req('PUT', '/einvoicing/connection/provider', FIN, { provider: 'test' })); await ok(key('sk_test_ABCDEFGH12345678wxyz')); await ok(receiving(true))
  await sweepEInvoices(db)
  assert.equal(await got('SAMPLE-0001'), undefined, 'only when asked')
  assert.equal((await ok(req('POST', '/einvoicing/receive', FIN))).count, 3)
  const first = await got('SAMPLE-0001')
  const f = await ok(fillOf(first.id))
  assert.deepEqual([f.fill.mode, f.fill.poId, f.fill.orders[0].lines[0].qty], ['po', po, '3'], 'only what was received and not billed')
  assert.deepEqual(f.fill.flags.map((x: any) => x.code), ['test_einvoice'])
  assert.equal((await got('SAMPLE-0003')).billingRef, 'SAMPLE-0002')
  assert.equal((await ok(req('POST', '/einvoicing/receive', FIN))).count, 1)
  await settings({ asp: 'tally' })
  await code(receiving(true), 400, /TallyPrime/)
  await settings()
})
