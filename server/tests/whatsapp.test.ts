import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login, PW } from './helpers.js'
import { hashPassword } from '../src/password.js'
import { templateProblems, waNumber, isUaeLandline, mobileProblem, isStopReply, fillBody, STARTERS, BODY_MAX } from '../src/waRules.js'
import { WA_REFUSAL } from '../src/routes/whatsapp.js'

/* WhatsApp PR 1 of 5 (22 Dec): the connection, templates with the Owner's approval, opt-in and opt-out, and the WhatsApp
   log, on the test connection, which never leaves PROfix. Each test names a rule of the approved design: off by default,
   the token never shown or logged, who may do what, the template life cycle and Meta's rules, a change sends a template
   back to draft, only the Owner approves, opt-in and opt-out with their history and STOP, a plain reason for every
   refusal, the log and its status, the daily limit, a factory reset, and another company seeing none of it. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let LAYLA = '', FIN = '', AISHA = '', YOUSUF = '', MARIAM = '', ADMIN = ''
const TOKEN = 'EAAG_test_PROFIX_whatsapp_token_wxyz'
const saved = process.env.FACTORY_RESET
before(async () => {
  process.env.FACTORY_RESET = 'on'
  ;({ app, owner, teardown } = await setup())
  // a User Administrator: Settings create, but not the Owner
  await owner.query(`INSERT INTO app_user (company_id, id, email, name, role_id, all_branches, password_hash) VALUES ('marwa','ua','ua@marwacoast.example','Uma Admin','user_admin',true,$1)`, [await hashPassword(PW)])
  ;[LAYLA, FIN, AISHA, YOUSUF, MARIAM, ADMIN] = await Promise.all(['layla', 'arjun', 'aisha', 'yousuf', 'mariam', 'ua'].map(u => login(app, `${u}@marwacoast.example`))) as string[] as [string, string, string, string, string, string]
})
after(async () => { process.env.FACTORY_RESET = saved; await teardown?.() })
type Res = { statusCode: number; body: string; json: () => any } // eslint-disable-line @typescript-eslint/no-explicit-any
const req = (method: 'GET' | 'PUT' | 'POST', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } }) as unknown as Promise<Res>
const ok = async (r: Promise<Res>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const code = async (r: Promise<Res>, want: number, msg?: RegExp | string) => {
  const x = await r; assert.equal(x.statusCode, want, x.body)
  if (msg instanceof RegExp) assert.match(x.json().message, msg); else if (msg) assert.equal(x.json().message, msg)
  return x
}
const audits = async (entity: string) => (await owner.query(`SELECT action, entity_id, before, after FROM audit_log WHERE company_id='marwa' AND entity=$1 ORDER BY id`, [entity])).rows
const page = (who = LAYLA) => ok(req('GET', '/api/whatsapp', who))
const send = (customerId: string, templateId: string, who = LAYLA) => req('POST', '/api/whatsapp/messages/test', who, { customerId, templateId })
const optIn = (id: string, number: string, who = AISHA, how = 'Phone call', note = '') => req('POST', `/api/whatsapp/customers/${id}/opt-in`, who, { number, how, note })
const optOut = (id: string, who = FIN, how = 'Email', note = '') => req('POST', `/api/whatsapp/customers/${id}/opt-out`, who, { how, note })
const details = { number: '+971 4 555 0100', profileName: 'Marwa Coast Trading', phoneNumberId: '106540352242922', wabaId: '102290129340398', dailyLimit: 250 }
const tpl = (over: object = {}) => ({ name: 'invoice_note', language: 'en', kind: 'invoice', body: 'Dear {{1}}, invoice {{2}} is ready. Thank you.', vars: ['contact', 'docNo'], ...over })
/** a template the Owner and Meta (test) have both approved */
const usable = async (over: object = {}) => {
  const t = await ok(req('POST', '/api/whatsapp/templates', LAYLA, tpl(over)))
  await ok(req('POST', `/api/whatsapp/templates/${t.id}/approve`, LAYLA))
  await ok(req('POST', `/api/whatsapp/templates/${t.id}/submit`, LAYLA))
  const done = await ok(req('POST', `/api/whatsapp/templates/${t.id}/check`, LAYLA))
  assert.equal(done.usable, true, JSON.stringify(done))
  return done
}

test("the rules: numbers, landlines, Meta's template checks, STOP and filling a template", () => {
  assert.equal(waNumber('050 123 4567'), '971501234567')
  assert.equal(waNumber('+44 7700 900123'), '447700900123')
  assert.ok(isUaeLandline('+971 4 555 0141'))
  assert.ok(!isUaeLandline('+971 50 123 4567'))
  assert.match(mobileProblem('+971 4 555 0141'), /landline/)
  assert.match(mobileProblem('abc'), /not a phone number/)
  assert.match(mobileProblem(''), /Enter the mobile number/)
  assert.equal(mobileProblem('+971 55 730 1142'), '')
  const p = (o: object) => templateProblems({ ...tpl(), ...o })
  assert.deepEqual(p({}), [])
  assert.match(p({ name: 'Invoice Note' })[0]!, /small letters/)
  assert.match(p({ name: 'invoice-note' })[0]!, /small letters/)
  assert.match(p({ name: '' })[0]!, /Give the template a name/)
  assert.match(p({ body: '{{1}}, invoice {{2}} is ready.' })[0]!, /cannot start with a placeholder/)
  assert.match(p({ body: 'Dear {{1}}, your invoice is {{2}}' })[0]!, /cannot end with a placeholder/)
  assert.match(p({ body: 'Dear {{1}}, invoice {{3}} is ready.' })[0]!, /in order with none missing/)
  assert.match(p({ body: 'Dear {{2}}, invoice {{1}} is ready.' })[0]!, /in order with none missing/)
  assert.match(p({ body: 'Dear {{name}}, it is ready.', vars: [] })[0]!, /two braces, a number, two braces/)
  assert.match(p({ body: `Dear {{1}}, ${'x'.repeat(BODY_MAX)} {{2}}.` })[0]!, /Meta allows at most 1024/)
  assert.match(p({ vars: ['contact'] })[0]!, /each of the 2 placeholders/)
  assert.match(p({ vars: ['contact', 'nonsense'] })[0]!, /from the list/)
  assert.match(p({ body: '' })[0]!, /Write the message/)
  assert.ok(isStopReply('STOP') && isStopReply(' stop. ') && isStopReply('إيقاف') && !isStopReply('Please stop by the shop'))
  assert.equal(fillBody('Dear {{1}}, {{2}}.', ['contact', 'docNo'], { contact: 'Omar', docNo: 'INV-1' }), 'Dear Omar, INV-1.')
  // every starter passes Meta's checks, in both languages, one for each kind
  for (const s of STARTERS) assert.deepEqual(templateProblems(s), [], `${s.name}/${s.language}`)
  assert.equal(new Set(STARTERS.map(s => `${s.kind}:${s.language}`)).size, 14)
})

test('off by default: no connection, no templates, no opt-ins, nothing sent, and sending cannot be switched on', async () => {
  const d = await page()
  assert.equal(d.connection.sending, false)
  assert.equal(d.connection.provider, 'test')
  assert.equal(d.connection.test, true)
  assert.equal(d.connection.tokenHint, null)
  assert.equal(d.connection.dailyLimit, 250)
  assert.equal(d.connection.blocked, 'Save the access token first.')
  assert.deepEqual([d.templates, d.contacts, d.messages], [[], [], []])
  assert.equal(d.startersMissing, 14)
  assert.deepEqual(d.today, { sent: 0, limit: 250 })
  assert.equal((await owner.query(`SELECT count(*)::int n FROM wa_connection`)).rows[0]!.n, 0, 'nothing is stored until someone sets it up')
  await code(send('c1', 'any'), 409, WA_REFUSAL['no-token'])
  await code(req('PUT', '/api/whatsapp/connection/sending', LAYLA, { sending: true }), 400, /Save the access token/)
})

test('roles: Warehouse and HR see nothing; Sales and Finance see the log; only Owner and administrator set it up', async () => {
  for (const who of [YOUSUF, MARIAM]) {
    await code(req('GET', '/api/whatsapp', who), 403)
    await code(req('GET', '/api/whatsapp/customers/c1', who), 403)
    await code(optIn('c1', '050 123 4567', who), 403)
    await code(optOut('c1', who), 403)
    await code(send('c1', 'x', who), 403)
    await code(req('PUT', '/api/whatsapp/connection', who, details), 403)
    await code(req('PUT', '/api/whatsapp/connection/token', who, { token: TOKEN }), 403)
  }
  const s = await page(AISHA), f = await page(FIN), o = await page(LAYLA), a = await page(ADMIN)
  assert.deepEqual(s.can, { setup: false, approve: false, optIn: true, optOut: true, send: true, simulate: false })
  assert.deepEqual(f.can, { setup: false, approve: false, optIn: false, optOut: true, send: true, simulate: false })
  assert.deepEqual(o.can, { setup: true, approve: true, optIn: true, optOut: true, send: true, simulate: true })
  assert.deepEqual(a.can, { setup: true, approve: false, optIn: false, optOut: true, send: true, simulate: true })
  for (const who of [AISHA, FIN]) {
    await code(req('PUT', '/api/whatsapp/connection', who, details), 403)
    await code(req('PUT', '/api/whatsapp/connection/token', who, { token: TOKEN }), 403)
    await code(req('PUT', '/api/whatsapp/connection/sending', who, { sending: false }), 403)
    await code(req('POST', '/api/whatsapp/templates', who, tpl()), 403)
    await code(req('POST', '/api/whatsapp/templates/starters', who), 403)
    await code(req('POST', '/api/whatsapp/test/reply', who, { number: '050 123 4567', text: 'STOP' }), 403)
  }
  // Finance does not edit customers, so it records no opt-in; it may record an opt-out
  await code(optIn('c1', '050 123 4567', FIN), 403, /Those who edit customers can/)
})

test('the token is sealed: only its last four characters are ever returned, and the audit log never holds it', async () => {
  await code(req('PUT', '/api/whatsapp/connection/token', LAYLA, { token: 'two words' }), 400, /no spaces/)
  const v = await ok(req('PUT', '/api/whatsapp/connection/token', LAYLA, { token: TOKEN }))
  assert.equal(v.tokenHint, '…wxyz')
  assert.equal(v.tokenSetBy, 'Layla Haddad')
  assert.ok(!JSON.stringify(v).includes(TOKEN))
  const stored = (await owner.query(`SELECT token_enc FROM wa_connection WHERE company_id='marwa'`)).rows[0]!.token_enc as string
  assert.ok(stored && !stored.includes(TOKEN) && !stored.includes('PROFIX_whatsapp'), 'stored sealed, not in plain text')
  for (const who of [LAYLA, AISHA, FIN]) { const all = JSON.stringify(await page(who)); assert.ok(!all.includes(TOKEN) && !all.includes(stored)) }
  // the test needs the number and Meta's ids; then it passes
  const t1 = await ok(req('POST', '/api/whatsapp/connection/test', LAYLA))
  assert.equal(t1.ok, false); assert.match(t1.message, /phone number ID/)
  await code(req('PUT', '/api/whatsapp/connection', LAYLA, { ...details, phoneNumberId: 'abc' }), 400)
  await code(req('PUT', '/api/whatsapp/connection', LAYLA, { ...details, number: 'not a number' }), 400, /not a phone number/)
  const c = await ok(req('PUT', '/api/whatsapp/connection', LAYLA, details))
  assert.equal(c.numberShown, '+971 4 555 0100')
  assert.equal(c.detailsDone, true)
  await code(req('PUT', '/api/whatsapp/connection/sending', LAYLA, { sending: true }), 400, /Test the connection/)
  const t2 = await ok(req('POST', '/api/whatsapp/connection/test', LAYLA))
  assert.equal(t2.ok, true); assert.match(t2.message, /Nothing leaves PROfix/)
  assert.equal(t2.connection.testOk, true)
  // a new token clears the test
  const r = await ok(req('PUT', '/api/whatsapp/connection/token', LAYLA, { token: `${TOKEN}2` }))
  assert.equal(r.testOk, null); assert.equal(r.tokenHint, '…xyz2')
  await ok(req('PUT', '/api/whatsapp/connection/token', LAYLA, { token: TOKEN }))
  await ok(req('POST', '/api/whatsapp/connection/test', LAYLA))
  const a = await audits('whatsapp_connection')
  assert.deepEqual(a.map(x => x.action).slice(0, 3), ['save-token', 'test', 'edit'])
  assert.ok(a.some(x => x.action === 'replace-token'))
  assert.ok(!JSON.stringify(a).includes(TOKEN) && !JSON.stringify(a).includes(stored), 'the audit log keeps the hint only')
  assert.equal(a.find(x => x.action === 'edit')!.after.wabaId, details.wabaId)
})

test('templates: Meta rules refuse with a plain reason, only the Owner approves, a change sends it back to draft', async () => {
  // a draft may be saved with problems; it cannot be approved or submitted until they are fixed
  const bad = await ok(req('POST', '/api/whatsapp/templates', LAYLA, tpl({ name: 'Invoice Note', body: '{{1}}, invoice {{2}} is ready.' })))
  assert.equal(bad.approvedAt, null); assert.equal(bad.metaStatus, 'not_submitted'); assert.equal(bad.usable, false)
  assert.equal(bad.problems.length, 2); assert.equal(bad.canApprove, false)
  await code(req('POST', `/api/whatsapp/templates/${bad.id}/approve`, LAYLA), 400, /small letters/)
  await code(req('POST', `/api/whatsapp/templates/${bad.id}/submit`, LAYLA), 409, /Owner approves a template in PROfix before it goes to Meta/)
  // fixed: a change saves; then the Owner approves
  const fixed = await ok(req('PUT', `/api/whatsapp/templates/${bad.id}`, LAYLA, tpl()))
  assert.deepEqual(fixed.problems, []); assert.equal(fixed.canApprove, true)
  await code(req('POST', '/api/whatsapp/templates', LAYLA, tpl()), 409, /named invoice_note already/)
  for (const who of [AISHA, FIN]) await code(req('POST', `/api/whatsapp/templates/${bad.id}/approve`, who), 403)
  await code(req('POST', `/api/whatsapp/templates/${bad.id}/approve`, ADMIN), 403, 'Only the Owner can approve a WhatsApp template.')
  // the administrator sees the template but no Approve
  assert.equal((await page(ADMIN)).templates.find((t: { id: string }) => t.id === bad.id).canApprove, false)
  const ap = await ok(req('POST', `/api/whatsapp/templates/${bad.id}/approve`, LAYLA))
  assert.ok(ap.approvedAt); assert.equal(ap.approvedBy, 'Layla Haddad'); assert.equal(ap.canApprove, false); assert.equal(ap.canSubmit, true); assert.equal(ap.usable, false)
  await code(req('POST', `/api/whatsapp/templates/${bad.id}/approve`, LAYLA), 409, /approved already/)
  await code(req('POST', `/api/whatsapp/templates/${bad.id}/check`, LAYLA), 409, /not been submitted/)
  // submitted to Meta: waiting, then approved on Meta's answer only
  const sub = await ok(req('POST', `/api/whatsapp/templates/${bad.id}/submit`, ADMIN))
  assert.equal(sub.metaStatus, 'pending'); assert.match(sub.metaRef, /^TEST-TPL-/); assert.equal(sub.metaTest, true); assert.equal(sub.usable, false)
  assert.equal(sub.canSubmit, false); assert.equal(sub.canCheck, true)
  await code(req('POST', `/api/whatsapp/templates/${bad.id}/submit`, LAYLA), 409, /with Meta already/)
  const done = await ok(req('POST', `/api/whatsapp/templates/${bad.id}/check`, LAYLA))
  assert.equal(done.metaStatus, 'approved'); assert.equal(done.usable, true); assert.equal(done.canCheck, false)
  // any change sends it back to draft, both approvals cleared; saving it unchanged changes nothing
  const same = await ok(req('PUT', `/api/whatsapp/templates/${bad.id}`, LAYLA, tpl()))
  assert.equal(same.usable, true)
  const edited = await ok(req('PUT', `/api/whatsapp/templates/${bad.id}`, LAYLA, tpl({ body: 'Dear {{1}}, invoice {{2}} is ready. Thank you very much.' })))
  assert.equal(edited.approvedAt, null); assert.equal(edited.metaStatus, 'not_submitted'); assert.equal(edited.metaRef, null); assert.equal(edited.usable, false)
  // Meta (test) rejects a utility template that reads as an advert, with its reason; a change makes it a draft again
  const promo = await ok(req('POST', '/api/whatsapp/templates', LAYLA, tpl({ name: 'invoice_promo', body: 'Dear {{1}}, invoice {{2}} is ready. Ask about our discount.' })))
  await ok(req('POST', `/api/whatsapp/templates/${promo.id}/approve`, LAYLA))
  await ok(req('POST', `/api/whatsapp/templates/${promo.id}/submit`, LAYLA))
  const rej = await ok(req('POST', `/api/whatsapp/templates/${promo.id}/check`, LAYLA))
  assert.equal(rej.metaStatus, 'rejected'); assert.match(rej.metaReason, /cannot read as an advert \("discount"\)/); assert.equal(rej.usable, false); assert.equal(rej.canSubmit, false)
  await code(req('POST', `/api/whatsapp/templates/${promo.id}/submit`, LAYLA), 409, /Meta rejected this template/)
  const again = await ok(req('PUT', `/api/whatsapp/templates/${promo.id}`, LAYLA, tpl({ name: 'invoice_promo', body: 'Dear {{1}}, invoice {{2}} is ready. Thank you.' })))
  assert.equal(again.metaStatus, 'not_submitted'); assert.equal(again.metaReason, null); assert.equal(again.approvedAt, null)
  // the audit log has every step
  const a = (await audits('whatsapp_template')).filter(x => x.entity_id === bad.id).map(x => x.action)
  assert.deepEqual(a, ['create', 'edit', 'approve', 'submit', 'check', 'edit'])
})

test('starter templates: one step adds the 14 drafts (English and Arabic); a second press adds none', async () => {
  const r = await ok(req('POST', '/api/whatsapp/templates/starters', LAYLA))
  assert.equal(r.added, 14)
  assert.equal((await ok(req('POST', '/api/whatsapp/templates/starters', LAYLA))).added, 0)
  const d = await page()
  assert.equal(d.startersMissing, 0)
  const st = d.templates.filter((t: { name: string }) => STARTERS.some(s => s.name === t.name))
  assert.equal(st.length, 14)
  assert.ok(st.every((t: { approvedAt: string | null; metaStatus: string; problems: string[] }) => !t.approvedAt && t.metaStatus === 'not_submitted' && !t.problems.length), 'drafts, ready for the Owner')
  assert.ok(st.some((t: { language: string; body: string }) => t.language === 'ar' && t.body.startsWith('عزيزي')))
})

test('opt-in and opt-out: a valid mobile, who, when, how and a note; opt-out always allowed; the history is kept and append-only', async () => {
  await code(optIn('c1', '+971 4 555 0141'), 400, /landline/)
  await code(optIn('c1', 'call me'), 400, /not a phone number/)
  await code(optIn('c1', '050 123 4567', AISHA, 'By pigeon'), 400, /how they agreed/)
  await code(optIn('nope', '050 123 4567'), 404)
  const c0 = await ok(req('GET', '/api/whatsapp/customers/c1', AISHA))
  assert.equal(c0.state, 'none'); assert.deepEqual(c0.can, { optIn: true, optOut: true, send: true }); assert.equal(c0.suggested, '', 'a landline is not offered')
  assert.deepEqual(await ok(optIn('c1', '050 123 4567', AISHA, 'In person', 'Agreed at the counter')), { ok: true, state: 'in', number: '+971 50 123 4567' })
  await code(optIn('c1', '050 123 4567'), 409, /opted in already/)
  const c1 = await ok(req('GET', '/api/whatsapp/customers/c1', FIN))
  assert.equal(c1.state, 'in'); assert.equal(c1.contact.numberShown, '+971 50 123 4567'); assert.equal(c1.contact.by, 'Aisha Karim'); assert.equal(c1.contact.how, 'In person')
  assert.deepEqual(c1.can, { optIn: false, optOut: true, send: true })
  // Finance records the opt-out; it holds until an opt-in again
  await ok(optOut('c1', FIN, 'Phone call', 'Asked us to stop'))
  await code(optOut('c1', FIN), 409, /opted out already/)
  const c2 = await ok(req('GET', '/api/whatsapp/customers/c1', AISHA))
  assert.equal(c2.state, 'out'); assert.deepEqual(c2.can, { optIn: true, optOut: false, send: true })
  await ok(optIn('c1', '+971 50 123 4567', AISHA, 'Signed form'))
  // an opt-out with no opt-in before it
  await ok(optOut('c5', AISHA, 'Email'))
  const h = (await ok(req('GET', '/api/whatsapp/customers/c1', AISHA))).history
  assert.deepEqual(h.map((x: { action: string; how: string; by: string }) => [x.action, x.how, x.by]), [['opt-in', 'Signed form', 'Aisha Karim'], ['opt-out', 'Phone call', 'Arjun Menon'], ['opt-in', 'In person', 'Aisha Karim']])
  assert.equal(h[1].note, 'Asked us to stop')
  await assert.rejects(owner.query(`UPDATE wa_contact_event SET how='x' WHERE company_id='marwa'`), /append-only/)
  await assert.rejects(owner.query(`DELETE FROM wa_contact_event WHERE company_id='marwa'`), /append-only/)
  const a = await audits('whatsapp_optin')
  assert.deepEqual(a.filter(x => x.entity_id === 'c1').map(x => x.action), ['opt-in', 'opt-out', 'opt-in'])
  assert.equal(a[0].after.how, 'In person')
  const d = await page(FIN)
  assert.deepEqual(d.contacts.map((k: { customerId: string; state: string }) => [k.customerId, k.state]).sort(), [['c1', 'in'], ['c5', 'out']])
})

test('every refusal of a test send has its own plain reason', async () => {
  const t = await usable({ name: 'refusal_check' })
  const draft = (await page()).templates.find((x: { name: string; language: string }) => x.name === 'invoice_issued' && x.language === 'en')
  // switched off (the token is saved and tested)
  await code(send('c1', t.id), 409, WA_REFUSAL['switched-off'])
  assert.equal(WA_REFUSAL['switched-off'], 'Sending on WhatsApp is switched off.')
  await ok(req('PUT', '/api/whatsapp/connection/sending', LAYLA, { sending: true }))
  // opted out (c5)
  await code(send('c5', t.id), 409, WA_REFUSAL['opted-out'])
  // no mobile: a landline and no opt-in (c3)
  await code(send('c3', t.id), 409, WA_REFUSAL['no-mobile'])
  // a mobile on the customer, but no opt-in (c4)
  await owner.query(`UPDATE party SET phone='+971 55 730 1142' WHERE company_id='marwa' AND id='c4'`)
  await code(send('c4', t.id), 409, WA_REFUSAL['no-opt-in'])
  assert.equal((await ok(req('GET', '/api/whatsapp/customers/c4', AISHA))).suggested, '+971 55 730 1142', 'their own mobile is offered for the opt-in')
  // a template the Owner has not approved, and one Meta has not approved yet
  await code(send('c1', draft.id), 409, WA_REFUSAL['template-not-approved'])
  await ok(req('POST', `/api/whatsapp/templates/${draft.id}/approve`, LAYLA))
  await code(send('c1', draft.id), 409, WA_REFUSAL['template-not-approved'])
  await ok(req('POST', `/api/whatsapp/templates/${draft.id}/submit`, LAYLA))
  await code(send('c1', draft.id), 409, WA_REFUSAL['template-not-approved'])
  await code(send('c1', 'no-such-template'), 404)
  await code(send('no-such-customer', t.id), 404)
  // all different, all plain
  assert.equal(new Set(Object.values(WA_REFUSAL)).size, Object.keys(WA_REFUSAL).length)
  assert.equal((await page()).messages.length, 0, 'a refusal sends nothing and logs no message')
})

test('the log: a test message to an opted-in customer, Sent → Delivered → Read on each check; a failure with its reason', async () => {
  const t = (await page()).templates.find((x: { name: string }) => x.name === 'refusal_check')
  const m = await ok(send('c1', t.id, AISHA))
  assert.equal(m.status, 'sent'); assert.equal(m.test, true); assert.equal(m.kind, 'test'); assert.equal(m.provider, 'test')
  assert.match(m.providerRef, /^wamid\.TEST\./); assert.equal(m.to, '971501234567'); assert.equal(m.toShown, '+971 50 123 4567')
  assert.equal(m.customer, 'Gulf Spark Contracting LLC'); assert.equal(m.templateName, 'refusal_check'); assert.equal(m.by, 'Aisha Karim')
  assert.equal(m.body, 'Dear Rashid Al Amiri, invoice TEST-0001 is ready. Thank you.')
  assert.equal(m.canCheck, true); assert.ok(m.sentAt)
  const d1 = await ok(req('POST', `/api/whatsapp/messages/${m.id}/check`, FIN))
  assert.equal(d1.status, 'delivered'); assert.ok(d1.deliveredAt); assert.equal(d1.readAt, null)
  const d2 = await ok(req('POST', `/api/whatsapp/messages/${m.id}/check`, AISHA))
  assert.equal(d2.status, 'read'); assert.ok(d2.readAt); assert.equal(d2.canCheck, false)
  await code(req('POST', `/api/whatsapp/messages/${m.id}/check`, AISHA), 409, /read already/)
  for (const who of [YOUSUF, MARIAM]) await code(req('POST', `/api/whatsapp/messages/${m.id}/check`, who), 403)
  // the test connection's own failure: a number ending in 0000 is not on WhatsApp
  await ok(optIn('c2', '+971 50 000 0000', LAYLA, 'WhatsApp message'))
  const f = await ok(send('c2', t.id, FIN))
  assert.equal(f.status, 'failed'); assert.match(f.error, /\+971 50 000 0000 is not on WhatsApp \(test connection\)/); assert.equal(f.canCheck, false); assert.equal(f.providerRef, null)
  // the log, newest first, and the customer's own messages
  const d = await page(FIN)
  assert.deepEqual(d.messages.map((x: { status: string }) => x.status), ['failed', 'read'])
  assert.equal((await ok(req('GET', '/api/whatsapp/customers/c1', AISHA))).messages[0].id, m.id)
  const a = await audits('whatsapp_message')
  assert.deepEqual(a.map(x => x.action), ['send', 'status', 'status', 'send'])
  assert.equal(a[0].after.test, true); assert.equal(a[3].after.status, 'failed')
})

test('a reply of STOP (simulated on the test connection) records the opt-out at once; nothing more goes to them', async () => {
  const t = (await page()).templates.find((x: { name: string }) => x.name === 'refusal_check')
  await ok(optIn('c6', '+971 56 400 1234', AISHA, 'In person'))
  await code(req('POST', '/api/whatsapp/test/reply', LAYLA, { number: '+971 56 999 9999', text: 'STOP' }), 404)
  const hi = await ok(req('POST', '/api/whatsapp/test/reply', LAYLA, { number: '056 400 1234', text: 'Thanks, received' }))
  assert.deepEqual(hi, { stop: false, optedOut: [] })
  assert.equal((await ok(req('GET', '/api/whatsapp/customers/c6', AISHA))).state, 'in')
  const stop = await ok(req('POST', '/api/whatsapp/test/reply', ADMIN, { number: '+971564001234', text: 'stop' }))
  assert.deepEqual(stop, { stop: true, optedOut: ['Mussafah Industrial Services'] })
  const c = await ok(req('GET', '/api/whatsapp/customers/c6', AISHA))
  assert.equal(c.state, 'out'); assert.equal(c.contact.how, 'Replied STOP on WhatsApp'); assert.equal(c.contact.by, null, 'the customer did it')
  assert.equal(c.history[0].action, 'opt-out'); assert.match(c.history[0].note, /test connection/)
  await code(send('c6', t.id), 409, WA_REFUSAL['opted-out'])
  const a = (await audits('whatsapp_optin')).filter(x => x.entity_id === 'c6').map(x => [x.action, x.after.by ?? ''])
  assert.deepEqual(a, [['opt-in', ''], ['reply', ''], ['opt-out', 'the customer']])
})

test("the daily limit: once today's messages reach it, the next is refused with the reason; a failed one does not count", async () => {
  const t = (await page()).templates.find((x: { name: string }) => x.name === 'refusal_check')
  const d = await page()
  assert.equal(d.today.sent, 1, 'the read message counts, the failed one does not')
  await code(req('PUT', '/api/whatsapp/connection', LAYLA, { ...details, dailyLimit: 0 }), 400)
  await ok(req('PUT', '/api/whatsapp/connection', LAYLA, { ...details, dailyLimit: 2 }))
  assert.equal((await page()).connection.testOk, true, 'the same number and ids keep the test')
  await ok(send('c1', t.id))
  await code(send('c1', t.id), 409, WA_REFUSAL['daily-limit'])
  assert.deepEqual((await page()).today, { sent: 2, limit: 2 })
  await ok(req('PUT', '/api/whatsapp/connection', LAYLA, { ...details, dailyLimit: 250 }))
  await ok(send('c1', t.id))
})

test('the switch stops all sending at once, and removing the token switches sending off', async () => {
  const t = (await page()).templates.find((x: { name: string }) => x.name === 'refusal_check')
  await ok(req('PUT', '/api/whatsapp/connection/sending', LAYLA, { sending: false }))
  await code(send('c1', t.id), 409, WA_REFUSAL['switched-off'])
  assert.equal((await page()).contacts.find((k: { customerId: string }) => k.customerId === 'c1').blocked, WA_REFUSAL['switched-off'])
  await ok(req('PUT', '/api/whatsapp/connection/sending', LAYLA, { sending: true }))
  await ok(send('c1', t.id))
  const v = await ok(req('POST', '/api/whatsapp/connection/token/remove', LAYLA))
  assert.equal(v.sending, false); assert.equal(v.tokenHint, null); assert.equal(v.blocked, 'Save the access token first.')
  await code(send('c1', t.id), 409, WA_REFUSAL['no-token'])
  await code(req('POST', '/api/whatsapp/connection/token/remove', LAYLA), 404)
  // a template cannot go to Meta without a token either
  const draft = await ok(req('POST', '/api/whatsapp/templates', LAYLA, tpl({ name: 'no_token_yet' })))
  await ok(req('POST', `/api/whatsapp/templates/${draft.id}/approve`, LAYLA))
  assert.equal((await page()).templates.find((x: { id: string }) => x.id === draft.id).canSubmit, false)
  await code(req('POST', `/api/whatsapp/templates/${draft.id}/submit`, LAYLA), 409, /Save the access token before submitting/)
  const a = (await audits('whatsapp_connection')).map(x => x.action)
  assert.ok(a.includes('sending-on') && a.includes('sending-off') && a.includes('remove-token'))
  assert.ok(!JSON.stringify(await audits('whatsapp_connection')).includes(TOKEN))
  // back on for the tests after
  await ok(req('PUT', '/api/whatsapp/connection/token', LAYLA, { token: TOKEN }))
  await ok(req('POST', '/api/whatsapp/connection/test', LAYLA))
  await ok(req('PUT', '/api/whatsapp/connection/sending', LAYLA, { sending: true }))
})

test('another company sees none of it, and cannot reach a template, a customer or a message of this one', async () => {
  const sister = await req('POST', '/api/companies', LAYLA, { name: 'Marwa Sister Co', owner: { name: 'Sam', email: 'sam@sister.example', password: 'Harbour-lamp-2026' } })
  assert.equal(sister.statusCode, 200, sister.body)
  const SAM = await login(app, 'sam@sister.example', 'Harbour-lamp-2026')
  const d = await page(SAM)
  assert.equal(d.connection.tokenHint, null); assert.equal(d.connection.sending, false)
  assert.deepEqual([d.templates, d.contacts, d.messages], [[], [], []])
  assert.equal(d.today.sent, 0)
  const mine = await page()
  const t = mine.templates[0], m = mine.messages[0]
  await code(req('PUT', `/api/whatsapp/templates/${t.id}`, SAM, tpl({ name: 'stolen' })), 404)
  await code(req('POST', `/api/whatsapp/templates/${t.id}/approve`, SAM), 404)
  await code(req('POST', `/api/whatsapp/messages/${m.id}/check`, SAM), 404)
  await code(req('GET', '/api/whatsapp/customers/c1', SAM), 404)
  await code(optOut('c1', SAM), 404)
  await code(req('POST', '/api/whatsapp/test/reply', SAM, { number: '050 123 4567', text: 'STOP' }), 404)
  await code(send('c1', t.id, SAM), 409, WA_REFUSAL['no-token'])
  assert.equal((await ok(req('GET', '/api/whatsapp/customers/c1', AISHA))).state, 'in', 'nothing changed here')
})

test('factory reset keeps the connection and the templates, and clears the opt-ins, their history and the log', async () => {
  const kept = (await owner.query(`SELECT factory_reset_kept() k`)).rows[0]!.k as string[]
  assert.ok(kept.includes('wa_connection') && kept.includes('wa_template'))
  assert.ok(!kept.includes('wa_contact') && !kept.includes('wa_contact_event') && !kept.includes('wa_message'))
  // the names the earlier migrations kept are all still there
  assert.ok(kept.includes('einv_settings') && kept.includes('mail_settings') && kept.includes('company') && kept.includes('audit_log'))
  const n = async (t: string) => (await owner.query(`SELECT count(*)::int n FROM ${t} WHERE company_id='marwa'`)).rows[0]!.n as number
  const before = { tpl: await n('wa_template'), msg: await n('wa_message'), ev: await n('wa_contact_event') }
  assert.ok(before.tpl > 14 && before.msg > 2 && before.ev > 4, JSON.stringify(before))
  const r = await req('POST', '/api/company/factory-reset', LAYLA, { password: PW, confirmName: 'Marwa Coast Trading LLC' })
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(await n('wa_connection'), 1)
  assert.equal(await n('wa_template'), before.tpl)
  assert.equal(await n('wa_contact'), 0); assert.equal(await n('wa_contact_event'), 0); assert.equal(await n('wa_message'), 0)
  const d = await page()
  assert.equal(d.connection.tokenHint, '…wxyz'); assert.equal(d.connection.sending, true)
  assert.ok(d.templates.some((t: { usable: boolean }) => t.usable), 'approved templates stay approved')
  assert.deepEqual([d.contacts, d.messages], [[], []])
  // the history is append-only again after the reset
  await owner.query(`INSERT INTO wa_contact_event (company_id, customer_id, action, how) VALUES ('marwa','x','opt-out','Email')`)
  await assert.rejects(owner.query(`DELETE FROM wa_contact_event WHERE company_id='marwa'`), /append-only/)
})
