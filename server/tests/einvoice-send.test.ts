import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

/* Report step 3B (21 Dec, e-invoicing design PR 2): the connection layer, a status for every document, and Send, on the
   test connection, which never leaves PROfixs. Each test names a rule in the design: off by default, the key never shown
   or logged, Accepted only on the ASP's answer, one document per press, Send again only once a rejection is fixed, the
   switch that stops all sending, roles and branches, and the audit log. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let FIN = '', LAYLA = '', AISHA = '', YOUSUF = ''
const KEY = 'sk_test_ABCDEFGH12345678wxyz'
before(async () => {
  ({ app, owner, teardown } = await setup())
  ;[FIN, LAYLA, AISHA, YOUSUF] = await Promise.all(['arjun', 'layla', 'aisha', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string, string]
  await owner.query(`UPDATE company SET trn='100111222300003' WHERE id='marwa'`)
  await owner.query(`UPDATE party SET trn='100234567800003', city='Dubai', state='', country='AE', vat_treatment='standard', peppol=NULL, peppol_id='', address='Shop 4, Al Quoz', address2='', area='', postal_code='' WHERE company_id='marwa' AND id='c2'`)
})
after(async () => teardown?.())
const req = (method: 'GET' | 'PUT' | 'POST', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const code = async (r: Promise<{ statusCode: number; body: string }>, want: number, msg?: RegExp) => { const x = await r; assert.equal(x.statusCode, want, x.body); if (msg) assert.match(x.body, msg); return x }
const invoice = (extra: object = {}) => ok(req('POST', '/api/sales-invoices', LAYLA, { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 2 }], ...extra }))
const panel = (kind: string, id: string, who = FIN) => ok(req('GET', `/api/einvoicing/${kind}/${id}`, who))
const send = (kind: string, id: string, who = FIN) => req('POST', `/api/einvoicing/${kind}/${id}/send`, who)
const status = (kind: string, id: string, who = FIN) => req('POST', `/api/einvoicing/${kind}/${id}/status`, who)
const setup3a = () => ok(req('PUT', '/api/einvoicing/settings', FIN, { asp: 'wafeq', appointed: true, licenceNo: 'CN-1234567', legalName: 'Marwa Coast Trading LLC', address: 'Office 12, Al Quoz 3', city: 'Dubai', emirate: 'DXB', goLive: '2020-01-01' }))
const audits = async (entity: string) => (await owner.query(`SELECT action, before, after FROM audit_log WHERE company_id='marwa' AND entity=$1 ORDER BY id`, [entity])).rows

test('off by default: no connection, no Send, and the Send call is refused with the reason', async () => {
  await setup3a()
  const inv = await invoice()
  const c = await panel('invoice', inv.id)
  assert.equal(c.ready, true, JSON.stringify(c.issues))
  assert.equal(c.send.status, null)
  assert.equal(c.send.label, 'Not sent')
  assert.equal(c.send.canSend, false)
  assert.equal(c.connection.sending, false)
  assert.equal(c.connection.blocked, 'Save the connection key first.')
  assert.equal(c.connected, false, 'no real ASP is connected')
  await code(send('invoice', inv.id), 409, /Save the connection key first/)
  // sending cannot be switched on without a key
  await code(req('PUT', '/api/einvoicing/connection', FIN, { sending: true }), 400, /Save the connection key/)
  const list = await ok(req('GET', '/api/einvoicing', FIN))
  assert.equal(list.connection.sending, false)
  assert.equal(list.docs.find((d: { id: string }) => d.id === inv.id).send.canSend, false)
  assert.deepEqual(await ok(req('GET', '/api/einvoicing/statuses', FIN)), { used: false, docs: [] })
})

test('the key is sealed: only its last four characters are ever returned, and the audit log never holds it', async () => {
  const v = await ok(req('PUT', '/api/einvoicing/connection/key', FIN, { key: KEY }))
  assert.equal(v.keyHint, '…wxyz')
  assert.ok(!JSON.stringify(v).includes(KEY))
  const stored = (await owner.query(`SELECT key_enc FROM einv_connection WHERE company_id='marwa'`)).rows[0]!.key_enc as string
  assert.ok(stored && !stored.includes(KEY) && !stored.includes('ABCDEFGH'), 'stored sealed, not in plain text')
  const all = await ok(req('GET', '/api/einvoicing', FIN))
  assert.ok(!JSON.stringify(all).includes(KEY) && !JSON.stringify(all).includes(stored))
  const a = await audits('einvoice_connection')
  assert.equal(a.at(-1).action, 'save-key')
  assert.ok(!JSON.stringify(a).includes(KEY) && !JSON.stringify(a).includes(stored))
  await code(req('PUT', '/api/einvoicing/connection/key', FIN, { key: 'two words' }), 400, /no spaces/)
  // the test: a short key fails, the saved one passes, and the result is kept
  const t = await ok(req('POST', '/api/einvoicing/connection/test', FIN))
  assert.equal(t.ok, true)
  assert.equal(t.connection.testOk, true)
  assert.match(t.connection.testNote, /Nothing leaves PROfixs/)
})

test('roles: Sales, Warehouse and HR cannot change the connection or send; Sales cannot see the panel; the owner can', async () => {
  const inv = await invoice()
  for (const who of [AISHA, YOUSUF]) {
    await code(req('PUT', '/api/einvoicing/connection/key', who, { key: KEY }), 403)
    await code(req('PUT', '/api/einvoicing/connection', who, { sending: true }), 403)
    await code(send('invoice', inv.id, who), 403)
    await code(status('invoice', inv.id, who), 403)
  }
  await code(req('GET', `/api/einvoicing/${'invoice'}/${inv.id}`, AISHA), 403)
  const own = await panel('invoice', inv.id, LAYLA)
  assert.equal(own.send.canSend, false, 'sending is still off')
})

test('switched on: Send hands the document over (Sent), and only the ASP\'s answer makes it Accepted; one press is one document', async () => {
  const on = await ok(req('PUT', '/api/einvoicing/connection', FIN, { sending: true }))
  assert.equal(on.sending, true)
  assert.equal(on.blocked, '')
  const inv = await invoice()
  const before = await panel('invoice', inv.id)
  assert.equal(before.send.canSend, true)
  assert.equal(before.send.canCheck, false)
  // two presses at once: one document goes, the other is told it is already with the ASP
  const [a, b] = await Promise.all([send('invoice', inv.id), send('invoice', inv.id)])
  const codes = [a.statusCode, b.statusCode].sort()
  assert.deepEqual(codes, [200, 409], `${a.body} ${b.body}`)
  const sent = await panel('invoice', inv.id)
  assert.equal(sent.send.status, 'sent')
  assert.equal(sent.send.label, 'Sent (test)')
  assert.equal(sent.send.test, true)
  assert.match(sent.send.aspRef, /^TEST-[0-9A-F]{10}$/)
  assert.equal(sent.send.canSend, false, 'Send is gone once it is sent')
  assert.equal(sent.send.canSendAgain, false)
  assert.equal(sent.send.canCheck, true)
  assert.equal((await owner.query(`SELECT count(*)::int n FROM einv_doc WHERE company_id='marwa' AND doc_id=$1`, [inv.id])).rows[0]!.n, 1)
  // the e-invoice ID is the one the XML download carries
  const xml = await req('GET', `/api/einvoicing/invoice/${inv.id}/xml`, FIN)
  const uuid = /<cbc:UUID>([^<]+)<\/cbc:UUID>/.exec(xml.body)![1]
  const row = (await owner.query(`SELECT einv_uuid::text u, xml, status FROM einv_doc WHERE company_id='marwa' AND doc_id=$1`, [inv.id])).rows[0]!
  assert.equal(row.u, uuid)
  assert.equal(row.xml, xml.body, 'the XML kept is exactly what was sent')
  await code(send('invoice', inv.id), 409, /with the ASP already/)
  const s = await ok(status('invoice', inv.id))
  assert.equal(s.result, 'accepted')
  assert.equal(s.state.label, 'Accepted (test)')
  assert.equal(s.state.canCheck, false, 'Check status is gone once decided')
  assert.equal(s.state.canSend, false)
  await code(send('invoice', inv.id), 409, /accepted already/)
  await code(status('invoice', inv.id), 409, /accepted already/)
  const attempts = await ok(req('GET', `/api/einvoicing/invoice/${inv.id}/attempts`, FIN))
  assert.deepEqual(attempts.map((x: { action: string; result: string }) => `${x.action}:${x.result}`), ['status:accepted', 'send:sent', 'send:queued'])
  const au = (await audits('einvoice')).filter(x => x.after?.document === inv.docNo || x.after?.document)
  assert.ok(au.some(x => x.action === 'send' && x.after.status === 'sent' && x.after.test === true))
  assert.ok(au.some(x => x.action === 'status' && x.after.status === 'accepted'))
  const st = await ok(req('GET', '/api/einvoicing/statuses', FIN))
  assert.equal(st.used, true)
  assert.equal(st.docs.find((d: { id: string }) => d.id === inv.id).label, 'Accepted (test)')
})

test('a rejection keeps the ASP\'s reason; Send again shows only once the document has changed, and the second send is the same e-invoice', async () => {
  // a Peppol ID typed by hand that is not the one the TRN gives: well formed, so the check passes, but the network rejects it
  await owner.query(`UPDATE party SET peppol_id='0235:1999999999' WHERE company_id='marwa' AND id='c2'`)
  const inv = await invoice()
  assert.equal((await panel('invoice', inv.id)).ready, true)
  await ok(send('invoice', inv.id))
  const r = await ok(status('invoice', inv.id))
  assert.equal(r.result, 'rejected')
  assert.equal(r.state.label, 'Rejected (test)')
  assert.match(r.state.reason, /0235:1999999999 is not in the Peppol directory.*0235:1002345678/)
  assert.equal(r.state.canSendAgain, false, 'nothing has changed yet')
  assert.equal(r.state.canSend, false)
  await code(send('invoice', inv.id), 409, /has not changed since it was rejected/)
  // fixed: the Peppol ID cleared, so the one from the TRN is used
  await owner.query(`UPDATE party SET peppol_id='' WHERE company_id='marwa' AND id='c2'`)
  const fixed = await panel('invoice', inv.id)
  assert.equal(fixed.send.changedSinceRejection, true)
  assert.equal(fixed.send.canSendAgain, true)
  const uuid = (await owner.query(`SELECT einv_uuid::text u FROM einv_doc WHERE company_id='marwa' AND doc_id=$1`, [inv.id])).rows[0]!.u
  const again = await ok(send('invoice', inv.id))
  assert.equal(again.result, 'sent')
  assert.equal(again.state.reason, null)
  assert.equal(again.state.attempts, 2)
  assert.equal(again.state.canSendAgain, false)
  const row = (await owner.query(`SELECT einv_uuid::text u, attempts FROM einv_doc WHERE company_id='marwa' AND doc_id=$1`, [inv.id])).rows[0]!
  assert.equal(row.u, uuid, 'the same e-invoice ID')
  assert.equal((await ok(status('invoice', inv.id))).result, 'accepted')
  assert.ok((await audits('einvoice')).some(x => x.action === 'send-again'))
})

test('a document that is not ready, or dated before go-live, is not sent', async () => {
  await owner.query(`UPDATE party SET trn='12345' WHERE company_id='marwa' AND id='c2'`)
  const bad = await invoice()
  const c = await panel('invoice', bad.id)
  assert.equal(c.ready, false)
  assert.equal(c.send.canSend, false)
  await code(send('invoice', bad.id), 409, /Fix these first: BT-48 Buyer TRN/)
  await owner.query(`UPDATE party SET trn='100234567800003' WHERE company_id='marwa' AND id='c2'`)
  const inv = await invoice()
  await owner.query(`UPDATE einv_settings SET go_live='2099-01-01' WHERE company_id='marwa'`)
  const early = await panel('invoice', inv.id)
  assert.equal(early.beforeGoLive, true)
  assert.equal(early.send.canSend, false)
  await code(send('invoice', inv.id), 409, /before e-invoicing goes live/)
  await owner.query(`UPDATE einv_settings SET go_live='2020-01-01' WHERE company_id='marwa'`)
})

test('a credit note is sent as a credit note, naming the invoice it credits', async () => {
  const inv = await invoice({ deliver: true })
  await ok(req('POST', `/api/sales-invoices/${inv.id}/credit-note`, FIN, { reason: 'One panel returned', lines: [{ lineNo: 1, qty: 1, returnQty: 1 }] }))
  const id = (await owner.query(`SELECT id FROM credit_note WHERE company_id='marwa' AND invoice_id=$1`, [inv.id])).rows[0]!.id as string
  const c = await panel('credit-note', id)
  assert.equal(c.send.canSend, true, JSON.stringify(c))
  const r = await ok(send('credit-note', id))
  assert.equal(r.result, 'sent')
  const xml = (await owner.query(`SELECT xml FROM einv_doc WHERE company_id='marwa' AND kind='credit-note' AND doc_id=$1`, [id])).rows[0]!.xml as string
  assert.match(xml, /^<\?xml[\s\S]*<CreditNote /)
  assert.match(xml, /<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>/)
})

test('the switch stops all sending at once; status checks still answer; removing the key switches sending off', async () => {
  const inv = await invoice()
  await ok(req('PUT', '/api/einvoicing/connection', FIN, { sending: false }))
  const c = await panel('invoice', inv.id)
  assert.equal(c.send.canSend, false)
  assert.equal(c.connection.blocked, 'Sending is switched off.')
  await code(send('invoice', inv.id), 409, /switched off/)
  await ok(req('PUT', '/api/einvoicing/connection', FIN, { sending: true }))
  await ok(send('invoice', inv.id))
  await ok(req('PUT', '/api/einvoicing/connection', FIN, { sending: false }))
  assert.equal((await ok(status('invoice', inv.id))).result, 'accepted', 'a status check is not a send')
  const a = (await audits('einvoice_connection')).map(x => x.action)
  assert.ok(a.includes('sending-on') && a.includes('sending-off'))
  await ok(req('PUT', '/api/einvoicing/connection', FIN, { sending: true }))
  const v = await ok(req('POST', '/api/einvoicing/connection/key/remove', FIN))
  assert.equal(v.sending, false)
  assert.equal(v.keyHint, null)
  assert.equal(v.blocked, 'Save the connection key first.')
  await ok(req('PUT', '/api/einvoicing/connection/key', FIN, { key: KEY }))
})

test('TallyPrime sends for a company that chose it, so PROfixs never sends there', async () => {
  await ok(req('PUT', '/api/einvoicing/settings', FIN, { asp: 'tally', appointed: true, licenceNo: 'CN-1234567', legalName: 'Marwa Coast Trading LLC', address: 'Office 12, Al Quoz 3', city: 'Dubai', emirate: 'DXB', goLive: '2020-01-01', tallySalesLedger: 'Sales', tallyVatLedger: 'Output VAT @ 5%' }))
  const inv = await invoice()
  const c = await panel('invoice', inv.id)
  assert.equal(c.tally, true)
  assert.equal(c.send.canSend, false)
  await code(send('invoice', inv.id), 409, /TallyPrime sends/)
  await code(req('PUT', '/api/einvoicing/connection', FIN, { sending: true }), 400, /TallyPrime/)
  await setup3a()
})

test('another branch: a user limited to branches cannot reach a document outside them', async () => {
  // Yousuf (Warehouse, Sharjah only) has no finance rights at all; a Finance user limited to Sharjah is made here
  await owner.query(`UPDATE app_user SET all_branches=false WHERE company_id='marwa' AND email='arjun@marwacoast.example'`)
  const u = (await owner.query(`SELECT id FROM app_user WHERE company_id='marwa' AND email='arjun@marwacoast.example'`)).rows[0]!.id as string
  await owner.query(`DELETE FROM user_branch WHERE company_id='marwa' AND user_id=$1`, [u])
  await owner.query(`INSERT INTO user_branch (company_id, user_id, branch_id) VALUES ('marwa',$1,'BR-SHJ')`, [u])
  const inv = await invoice()
  await ok(req('PUT', '/api/einvoicing/connection', LAYLA, { sending: true }))
  const FIN2 = await login(app, 'arjun@marwacoast.example')
  await code(send('invoice', inv.id, FIN2), 404)
  await code(req('GET', `/api/einvoicing/invoice/${inv.id}/attempts`, FIN2), 404)
  await owner.query(`UPDATE app_user SET all_branches=true WHERE company_id='marwa' AND id=$1`, [u])
  await owner.query(`DELETE FROM user_branch WHERE company_id='marwa' AND user_id=$1`, [u])
})

test('the connection stays through a factory reset with the rest of the setup', async () => {
  const kept = (await owner.query(`SELECT factory_reset_kept() k`)).rows[0]!.k as string[]
  assert.ok(kept.includes('einv_connection') && kept.includes('einv_settings') && kept.includes('mail_settings'))
  assert.ok(!kept.includes('einv_doc') && !kept.includes('einv_attempt'))
})

test('a sent e-invoice cannot be deleted or amended (it is corrected with a credit note); a test send does not hold the invoice', async () => {
  const inv = await invoice()
  const e = /as an e-invoice/
  const has = (x: { problems: { text: string }[] }) => x.problems.some(q => e.test(q.text))
  // a test send never left PROfixs: the invoice can still be deleted as before
  await owner.query(`INSERT INTO einv_doc (company_id, kind, doc_id, doc_no, einv_uuid, provider, test, status, xml_hash, xml) VALUES ('marwa','invoice',$1,$2,gen_random_uuid(),'test',true,'accepted','h','<x/>')`, [inv.id, inv.docNo])
  assert.equal(has(await ok(req('GET', `/api/posted-delete/sales_invoice/${inv.id}`, FIN))), false)
  // sent for real: delete and amend name the reason, and the delete is refused
  await owner.query(`UPDATE einv_doc SET test=false, status='sent' WHERE company_id='marwa' AND doc_id=$1`, [inv.id])
  const held = await ok(req('GET', `/api/posted-delete/sales_invoice/${inv.id}`, FIN))
  assert.ok(has(held), JSON.stringify(held.problems))
  assert.match(held.problems.find((q: { text: string }) => e.test(q.text)).text, /was sent to the ASP as an e-invoice\. A sent e-invoice cannot be deleted or changed: issue a credit note instead\./)
  await code(req('POST', `/api/posted-delete/sales_invoice/${inv.id}`, FIN, { reason: 'Wrong customer' }), 409, e)
  const am = await ok(req('GET', `/api/posted-amend/sales_invoice/${inv.id}`, FIN))
  assert.equal(am.available, false)
  assert.ok(has(am))
  assert.equal((await owner.query(`SELECT count(*)::int n FROM sales_invoice WHERE company_id='marwa' AND id=$1`, [inv.id])).rows[0]!.n, 1, 'the invoice is still there')
})

