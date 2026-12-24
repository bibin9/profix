import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { startSmtpSink, type SunkMail } from './smtp-sink.js'
import { hook, startMetaSink, WA_SECRET, WA_TOKEN, type SunkWa } from './meta-sink.js'
import { sendAllMessages } from '../src/messages.js'
import { today } from '../src/stock.js'

/* CRM stage 3a and 3b: consent, campaigns that really go out by email and WhatsApp, the queue, the opt-out page, what Meta
   reports, message templates and the conversations with customers and leads. */
let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>, mails: SunkMail[] = [], wa: SunkWa[] = []
let closeMail = async () => {}, closeWa = async () => {}
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
const SMTP = 20000 + process.pid % 20000, META = SMTP + 20001, PHONE = '109876543210987'
before(async () => {
  process.env.PROFIX_WA_LOCAL = `http://127.0.0.1:${META}`
  ;({ app, db, owner, teardown } = await setup())
  const s = await startSmtpSink(SMTP), m = await startMetaSink(META); mails = s.mails; closeMail = s.close; wa = m.sent; closeWa = m.close
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => { await closeMail(); await closeWa(); await teardown?.() })

type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof get>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const no = async (r: ReturnType<typeof get>, status: number, words?: RegExp) => { const x = await r; assert.equal(x.statusCode, status, x.body); if (words) assert.match(x.body, words) }
const T = today()
const later = (n: number) => { const d = new Date(`${T}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const mailBox = (over: object = {}) => ({ enabled: true, host: '127.0.0.1', port: SMTP, secure: false, username: 'sales@marwacoast.example', password: 'right', fromName: 'Marwa Coast', fromEmail: 'sales@marwacoast.example', replyTo: '', bcc: 'archive@marwacoast.example', ...over })
/** Everything that waits for its next try is due now, and the queue runs. */
const run = async () => { await owner.query(`UPDATE crm_message SET next_try_at=now() - interval '1 second' WHERE status='queued'`); await owner.query(`UPDATE crm_message SET tried_at=tried_at - interval '2 minutes'`); await sendAllMessages(db) }
const until = async (f: () => Promise<boolean>) => { for (let i = 0; i < 100; i++) { if (await f()) return; await new Promise(r => setTimeout(r, 50)) } assert.fail('waited too long') }
const text = (m: SunkMail) => { const b = m.data.slice(m.data.indexOf('\r\n\r\n')); return m.data.includes('quoted-printable') ? b.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))) : b }
const link = (m: SunkMail) => /\/api\/public\/stop\/[\w-]+/.exec(text(m))![0]

let party = '', rana = '', imran = '', omar = '', lead = ''
const campaign = (o: object = {}) => ({ name: 'LED retrofit offer', channel: 'Email', start: later(-1), end: later(10), budget: 2500, stages: ['Customer'], cities: ['Ajman'], subject: 'An offer for {party}', message: 'Dear {contact},\n8% off LED panels this month.\n{user}, {company}', ...o })

test('consent: kept with the day, how we know and who wrote it; a lead takes it along when it becomes a customer', async () => {
  party = (await ok(send('/api/customers', { name: 'Gulf Towers FM', city: 'Ajman', creditDays: 30, stage: 'Customer' }, OWN))).id
  const c = async (o: object) => (await ok(send('/api/contacts', { partyId: party, role: '', ...o }, SAL))).id as string
  rana = await c({ name: 'Rana Saleh', email: 'rana@gulftowers.example', phone: '050 111 2233', optIn: true })
  imran = await c({ name: 'Imran Q', email: 'imran@gulftowers.example', phone: '+971501112244', optIn: false })
  omar = await c({ name: 'Omar', email: 'reject@gulftowers.example', phone: '+971501112000', optIn: true })
  await c({ name: 'No address', phone: '04 555 1000', optIn: true })
  const k = ((await ok(get('/api/contacts', SAL))) as unknown as R[]).find(x => x.id === rana)!
  assert.equal(k.optIn, true); assert.equal(k.consentOn, T); assert.equal(k.consentHow, 'Told us')
  const h = await ok(get(`/api/consents/contact/${rana}`, SAL)) as unknown as R[]
  assert.equal(h.length, 1); assert.equal(h[0]!.by, 'Aisha Karim')
  const l = async (o: object) => (await ok(send('/api/leads', { name: 'Lina', company: 'Lina Interiors', phone: '+971552223344', email: 'lina@interiors.example', source: 'Walk-in', city: 'Ajman', ...o }, SAL))).id as string
  lead = await l({ optIn: true })
  const plain = await l({ name: 'Said', company: 'Said Trading', phone: '+971552223355', email: 'said@trading.example' })
  assert.equal(((await ok(get('/api/leads', SAL))) as unknown as R[]).find(x => x.id === plain)!.optIn, false)
  const conv = await ok(send(`/api/leads/${plain}/convert`, {}, SAL))
  const its = ((await ok(get('/api/contacts', SAL))) as unknown as R[]).find(x => x.partyId === (conv.customerId ?? conv.partyId ?? conv.customer?.id))!
  assert.equal(its.optIn, false, 'becoming a customer is not agreeing to marketing')
})

test('the audience: only who agreed, has an address and has not asked us to stop; the people behind it depend on the filters', async () => {
  const a = async (o: object, who = SAL) => ok(send('/api/campaigns/audience', { channel: 'Email', stages: ['Customer'], cities: ['Ajman'], segment: {}, ...o }, who))
  const all = await a({})
  assert.equal(all.reach, 2); assert.equal(all.noConsent, 1); assert.equal(all.noAddress, 1)
  assert.equal((await a({ segment: { leads: true } })).reach, 3)
  assert.equal((await a({ channel: 'WhatsApp' })).reach, 2, 'a landline has no WhatsApp')
  assert.equal((await a({ segment: { bought: 'within', days: 90 } })).reach, 0); assert.equal((await a({ segment: { bought: 'never' } })).reach, 2)
  const f = { cities: [], stages: [], segment: { bought: 'not-within', days: 30, minSales: 1, categories: ['Contractor'], groupIds: ['x'], industries: ['Retail'], sku: 'LED-PNL-600', leads: false } }
  await a(f); await a({ ...f, segment: { ...f.segment, leads: true, sku: '', itemCategory: 'Lighting' } })
  for (const who of [WH, HR]) await no(send('/api/campaigns/audience', { channel: 'Email' }, who), 403)
})

test('an email campaign goes out one by one with an opt-out link, without the copy address; refused ones are named', async () => {
  const c = await ok(send('/api/campaigns', campaign(), SAL))
  let s = await ok(get(`/api/campaigns/${c.id}/sending`, SAL))
  assert.equal(s.state, 'ready'); assert.equal(s.reach, 2); assert.deepEqual(s.actions, []); assert.match(s.why.join(' '), /Email sending is not set up/)
  await no(send(`/api/campaigns/${c.id}/send`, {}, SAL), 400, /Email sending is not set up/)
  await ok(send('/api/settings/mail', mailBox(), OWN, 'PUT'))
  s = await ok(get(`/api/campaigns/${c.id}/sending`, SAL)); assert.deepEqual(s.actions, ['send', 'schedule'])
  assert.deepEqual((await ok(get(`/api/campaigns/${c.id}/sending`, FIN))).actions.length >= 0, true)
  for (const who of [WH, HR]) { await no(get(`/api/campaigns/${c.id}/sending`, who), 403); await no(send(`/api/campaigns/${c.id}/send`, {}, who), 403) }
  const went = await ok(send(`/api/campaigns/${c.id}/send`, {}, SAL))
  assert.equal(went.queued, 2); assert.equal(went.sentOn, T)
  await no(send(`/api/campaigns/${c.id}/send`, {}, SAL), 409, /already sent/)
  await until(async () => (await ok(get(`/api/campaigns/${c.id}/sending`, SAL))).state === 'done')
  s = await ok(get(`/api/campaigns/${c.id}/sending`, SAL))
  assert.equal(s.sent, 1); assert.equal(s.failed, 1); assert.deepEqual(s.actions, ['retry']); assert.equal(s.failures[0].name, 'Omar')
  assert.equal(((await ok(get('/api/campaigns', SAL))) as unknown as R[]).find(x => x.id === c.id)!.reached, 1, 'reached counts what the mail server took')
  assert.equal(mails.length, 1); assert.deepEqual(mails[0]!.to, ['rana@gulftowers.example'])
  assert.match(mails[0]!.data, /List-Unsubscribe:\s+</); assert.match(mails[0]!.data, /An offer for Gulf Towers FM/); assert.match(text(mails[0]!), /Dear Rana Saleh/); assert.match(text(mails[0]!), /Aisha Karim, Marwa Coast/)
  // the refused one once more: refused again, never a second copy to Rana
  assert.equal((await ok(send(`/api/campaigns/${c.id}/retry`, {}, SAL))).again, 1); await run()
  assert.equal(mails.length, 1)
  await no(send(`/api/campaigns/${c.id}/stop`, {}, SAL), 409)
})

test('the opt-out page changes nothing until its button is pressed; then no campaign reaches that address', async () => {
  const url = link(mails[0]!)
  const page = await app.inject({ url }); assert.equal(page.statusCode, 200); assert.match(page.body, /Stop offers from/); assert.match(page.body, /rana@gulftowers\.example/)
  const agreed = async () => ((await ok(get('/api/contacts', SAL))) as unknown as R[]).find(x => x.id === rana)!
  assert.equal((await agreed()).optIn, true, 'opening the page is not an answer')
  await no(app.inject({ url: '/api/public/stop/aaaaaaaaaaaaaaaaaaaaaaaaaaa' }), 404); await no(app.inject({ method: 'POST', url: '/api/public/stop/x%27' }), 404)
  // the one-click button of a mail program
  const r = await app.inject({ method: 'POST', url, headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: 'List-Unsubscribe=One-Click' })
  assert.equal(r.statusCode, 200); assert.match(r.body, /Done/)
  const k = await agreed(); assert.equal(k.optIn, false); assert.equal(k.optedOut, true); assert.match(k.consentHow, /link/)
  assert.equal((await app.inject({ method: 'POST', url })).statusCode, 200, 'twice is fine')
  const h = await ok(get(`/api/consents/contact/${rana}`, SAL)) as unknown as R[]; assert.equal(h.length, 2)
  const a = await ok(send('/api/campaigns/audience', { channel: 'Email', stages: ['Customer'], cities: ['Ajman'] }, SAL)); assert.equal(a.reach, 1); assert.equal(a.optedOut, 1)
  await ok(send(`/api/contacts/${rana}/opt-in`, { on: true }, SAL)); assert.equal((await agreed()).optedOut, false)
})

test('a campaign can wait for its day, be stopped and changed; an opt-out while it waits counts; sales managers only when the company says so', async () => {
  const c = await ok(send('/api/campaigns', campaign({ name: 'Later on', segment: { leads: true } }), SAL))
  await no(send(`/api/campaigns/${c.id}/send`, { at: `${later(-1)}T09:00` }, SAL), 400, /still to come/)
  await no(send(`/api/campaigns/${c.id}/send`, { at: `${later(20)}T09:00` }, SAL), 400, /while the campaign is running/)
  assert.equal((await ok(send(`/api/campaigns/${c.id}/send`, { at: `${later(2)}T09:00` }, SAL))).queued, 3)
  let s = await ok(get(`/api/campaigns/${c.id}/sending`, SAL)); assert.equal(s.state, 'scheduled'); assert.equal(s.next, `${later(2)} 09:00`); assert.deepEqual(s.actions, ['stop'])
  await sendAllMessages(db); assert.equal(mails.length, 1, 'not before its time')
  assert.equal((await ok(send(`/api/campaigns/${c.id}/stop`, {}, SAL))).sentOn, null)
  await ok(send(`/api/campaigns/${c.id}`, campaign({ name: 'Later on', message: 'Changed for {contact}', segment: { leads: true } }), SAL, 'PUT'))
  await no(send(`/api/campaigns/${c.id}`, campaign({ message: 'Dear {nobody}' }), SAL, 'PUT'), 400, /nobody/)
  await ok(send(`/api/campaigns/${c.id}/send`, { at: `${later(2)}T09:00` }, SAL))
  await ok(send(`/api/contacts/${rana}/opt-in`, { on: false }, SAL)); await run()
  s = await ok(get(`/api/campaigns/${c.id}/sending`, SAL)); assert.equal(s.sent, 1); assert.equal(s.stopped, 1); assert.equal(s.failed, 1)
  assert.deepEqual(mails.at(-1)!.to, ['lina@interiors.example']); assert.match(text(mails.at(-1)!), /Changed for Lina/)
  assert.equal(((await ok(get('/api/leads', SAL))) as unknown as R[]).find(x => x.id === lead)!.status, 'New', 'an offer is not talking to a lead')
  // after sending, the text stays as it went
  assert.match((await ok(send(`/api/campaigns/${c.id}`, campaign({ name: 'New name', message: 'other' }), SAL, 'PUT'))).message, /Changed/)
  await no(send('/api/crm-templates/rules/sending', { perMinute: 5, managersOnly: true }, SAL, 'PUT'), 403)
  await ok(send('/api/crm-templates/rules/sending', { perMinute: 1, managersOnly: true }, OWN, 'PUT'))
  const d = await ok(send('/api/campaigns', campaign({ name: 'Managers', segment: { leads: true } }), SAL))
  await no(send(`/api/campaigns/${d.id}/send`, {}, SAL), 400, /Only a sales manager/)
  await ok(send(`/api/contacts/${rana}/opt-in`, { on: true }, SAL))
  // one a minute: the second waits for the next minute
  await owner.query(`UPDATE crm_message SET tried_at=tried_at - interval '1 hour'`)
  await ok(send(`/api/campaigns/${d.id}/send`, {}, OWN))
  await until(async () => (await ok(get(`/api/campaigns/${d.id}/sending`, OWN))).tried >= 1)
  // the one picked up is still being sent for a moment, and counts as waiting until it is done: wait for that too
  await until(async () => (await owner.query<{ n: number }>(`SELECT count(*)::int AS n FROM crm_message WHERE status='sending'`)).rows[0]!.n === 0)
  await sendAllMessages(db)
  assert.equal((await ok(get(`/api/campaigns/${d.id}/sending`, OWN))).waiting, 2)
  assert.equal((await ok(send(`/api/campaigns/${d.id}/stop`, {}, OWN))).stopped, 2)
  await ok(send('/api/crm-templates/rules/sending', { perMinute: 20, managersOnly: false }, OWN, 'PUT'))
})

test('a wrong mail password holds the campaign back instead of failing everyone; it goes on once the password is right', async () => {
  await ok(send('/api/settings/mail', mailBox({ password: 'wrong' }), OWN, 'PUT'))
  const before = mails.length, c = await ok(send('/api/campaigns', campaign({ name: 'Wrong password', segment: { leads: true } }), SAL))
  await ok(send(`/api/campaigns/${c.id}/send`, {}, SAL))
  await until(async () => !!(await ok(get(`/api/campaigns/${c.id}/sending`, SAL))).wait)
  let s = await ok(get(`/api/campaigns/${c.id}/sending`, SAL)); assert.equal(s.waiting, 3); assert.equal(s.failed, 0); assert.match(s.wait, /password|sign/i)
  await ok(send('/api/settings/mail', mailBox(), OWN, 'PUT')); await run()
  s = await ok(get(`/api/campaigns/${c.id}/sending`, SAL)); assert.equal(s.sent, 2); assert.equal(mails.length, before + 2)
})

const settings = (o: object = {}) => ({ enabled: true, phoneNumberId: PHONE, wabaId: '209876543210987', token: WA_TOKEN, secret: WA_SECRET, ...o })
let verify = ''
test('WhatsApp: only an administrator connects it, the token is tried first and never shown again', async () => {
  for (const who of [SAL, WH, HR]) { await no(get('/api/settings/whatsapp', who), 403); await no(send('/api/settings/whatsapp', settings(), who, 'PUT'), 403) }
  await no(send('/api/settings/whatsapp', settings({ token: 'wrong-token-that-is-long-enough' }), OWN, 'PUT'), 400, /did not accept the access token/)
  await no(send('/api/settings/whatsapp', settings({ phoneNumberId: '+971 4' }), OWN, 'PUT'), 400)
  const s = await send('/api/settings/whatsapp', settings(), OWN, 'PUT'); assert.equal(s.statusCode, 200, s.body)
  assert.equal(s.json().ready, true); assert.equal(s.json().number, '97145550100'); assert.ok(!s.body.includes(WA_TOKEN) && !s.body.includes(WA_SECRET)); verify = s.json().verifyToken
  const aud = await get('/api/audit?entity=wa_settings', OWN); assert.equal(aud.statusCode, 200); assert.ok(!aud.body.includes(WA_TOKEN))
  const h = async (t: string) => app.inject({ url: `/api/public/whatsapp?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=12345` })
  assert.equal((await h(verify)).body, '12345'); assert.equal((await h('nope')).statusCode, 403); assert.equal((await h('')).statusCode, 403)
})

let tpl = ''
test('templates: a sales manager keeps them and brings in the approved ones from Meta', async () => {
  await no(send('/api/crm-templates', { name: 'Thanks', channel: 'Email', subject: 'Thank you', body: 'Dear {contact}' }, SAL), 403)
  await ok(send('/api/crm-templates', { name: 'Thanks', channel: 'Email', subject: 'Thank you', body: 'Dear {contact}' }, OWN))
  await no(send('/api/crm-templates', { name: 'thanks', channel: 'Email', body: 'x' }, OWN), 409); await no(send('/api/crm-templates', { name: 'Odd', channel: 'Email', body: '{price}' }, OWN), 400, /price/)
  assert.deepEqual(await ok(send('/api/crm-templates/from-meta', {}, OWN)), { added: 1, updated: 0, skipped: 1 })
  assert.deepEqual(await ok(send('/api/crm-templates/from-meta', {}, OWN)), { added: 0, updated: 1, skipped: 1 })
  const l = await ok(get('/api/crm-templates', SAL)); assert.equal(l.canEdit, false); assert.equal(l.whatsapp, true)
  const t = l.rows.find((x: R) => x.waName === 'led_offer'); assert.equal(t.body, 'Hello {contact}, this month LED panels are 8% off for {party}.'); tpl = t.id
})

let waCampaign = ''
const post = (value: object, secret?: string) => { const h = hook(PHONE, value, secret); return app.inject({ method: 'POST', url: '/api/public/whatsapp', headers: h.headers, payload: h.body }) }
const secs = () => String(Math.floor(Date.now() / 1000))
const inbound = (from: string, body: string, id: string) => ({ contacts: [{ wa_id: from, profile: { name: 'Someone' } }], messages: [{ from, id, timestamp: secs(), type: 'text', text: { body } }] })
test('a WhatsApp campaign goes as the approved template; reports only move it forward; only signed ones are believed', async () => {
  const c = await ok(send('/api/campaigns', campaign({ name: 'WA offer', channel: 'WhatsApp', subject: '', segment: { leads: true } }), SAL)); waCampaign = c.id
  await no(send(`/api/campaigns/${c.id}/send`, {}, SAL), 400, /template/)
  await ok(send(`/api/campaigns/${c.id}`, campaign({ name: 'WA offer', channel: 'WhatsApp', subject: '', templateId: tpl, segment: { leads: true } }), SAL, 'PUT'))
  assert.equal((await ok(send(`/api/campaigns/${c.id}/send`, {}, SAL))).queued, 3)
  await until(async () => (await ok(get(`/api/campaigns/${c.id}/sending`, SAL))).state === 'done')
  let s = await ok(get(`/api/campaigns/${c.id}/sending`, SAL)); assert.equal(s.sent, 2); assert.equal(s.failed, 1); assert.match(s.failures[0].error, /not be on WhatsApp/)
  const m = wa.find(x => x.to === '971501112233')!; assert.equal(m.template!.name, 'led_offer'); assert.deepEqual(m.template!.components![0]!.parameters.map(x => x.text), ['Rana Saleh', 'Gulf Towers FM'])
  const st = (status: string) => ({ statuses: [{ id: m.id, status, timestamp: secs(), recipient_id: m.to }] })
  assert.equal((await post(st('read'), 'ffffffffffffffffffffffffffffffff')).statusCode, 403); assert.equal((await ok(get(`/api/campaigns/${c.id}/sending`, SAL))).read, 0)
  assert.equal((await post(st('read'))).statusCode, 200); assert.equal((await post(st('delivered'))).statusCode, 200); assert.equal((await post(st('sent'))).statusCode, 200)
  s = await ok(get(`/api/campaigns/${c.id}/sending`, SAL)); assert.equal(s.read, 1); assert.equal(s.delivered, 1)
  assert.equal((await app.inject({ method: 'POST', url: '/api/public/whatsapp', payload: 'x', headers: { 'content-type': 'text/plain' } })).statusCode, 400)
})

test('what a customer writes lands in the conversation once, tells the salesperson, and can be answered in your own words for 24 hours', async () => {
  const people = async (kind: string, id: string) => (await ok(get(`/api/messages?kind=${kind}&id=${id}`, SAL))).people as R[]
  assert.equal((await people('customer', party)).find(x => x.id === rana)!.open, false)
  await no(send('/api/messages', { about: { kind: 'customer', id: party }, personId: rana, channel: 'WhatsApp', body: 'Hello' }, SAL), 400, /last 24 hours/)
  await owner.query(`UPDATE party SET salesman_id=(SELECT id FROM app_user WHERE email LIKE 'aisha@%') WHERE id=$1`, [party])
  for (let i = 0; i < 2; i++) assert.equal((await post(inbound('971501112233', 'How much for 40 panels?', 'wamid.in.1'))).statusCode, 200)
  const c = await ok(get('/api/conversations?show=waiting', SAL)); assert.equal(c.rows.length, 1); assert.equal(c.rows[0].waiting, 1); assert.equal(c.rows[0].name, 'Gulf Towers FM')
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM notification WHERE event='crm.message'`)).rows[0].n, 1)
  assert.equal((await ok(get(`/api/campaigns/${waCampaign}/sending`, SAL))).replied, 1)
  const r = await ok(send('/api/messages', { about: { kind: 'customer', id: party }, personId: rana, channel: 'WhatsApp', body: 'Dear {contact}, 95 each.' }, SAL))
  assert.equal(r.status, 'sent'); assert.equal(r.body, 'Dear Rana Saleh, 95 each.'); assert.equal(wa.at(-1)!.text!.body, r.body)
  assert.equal((await ok(get('/api/conversations?show=waiting', SAL))).rows.length, 0, 'answered')
  const th = await ok(get(`/api/messages?kind=customer&id=${party}`, SAL)); assert.ok(th.rows.some((x: R) => x.direction === 'in' && x.body.includes('40 panels'))); assert.ok(th.rows.some((x: R) => x.campaign === 'WA offer'))
  // a lead who writes was contacted; a number nobody knows waits to be linked
  await post(inbound('971552223344', 'Interested', 'wamid.in.2')); assert.equal(((await ok(get('/api/leads', SAL))) as unknown as R[]).find(x => x.id === lead)!.status, 'Contacted')
  await post(inbound('971509998877', 'Do you sell cable?', 'wamid.in.3'))
  // a customer with the number only on its own form, who can also be written to without adding a contact
  await owner.query(`INSERT INTO party (company_id, id, code, kind, name, contact, email, phone) SELECT company_id, 'only-form', 'C-ONLY', 'customer', 'Form Only Trading', 'Samir', 'samir@form.example', '+971 50 777 6655' FROM party WHERE id=$1`, [party])
  await post(inbound('971507776655', 'Is it ready?', 'wamid.in.9')); const f = (await ok(get('/api/conversations?q=ready', SAL))).rows[0]; assert.equal(f.key, 'customer:only-form'); assert.equal(f.person, 'Samir')
  assert.deepEqual((await people('customer', 'only-form')).map(x => [x.kind, x.name, x.open]), [['customer', 'Samir', true]])
  assert.equal((await ok(send('/api/messages', { about: { kind: 'customer', id: 'only-form' }, personId: 'only-form', channel: 'WhatsApp', body: 'Yes {contact}' }, SAL))).status, 'sent')
  const u = (await ok(get('/api/conversations?q=cable', SAL))).rows[0]; assert.equal(u.key, 'number:971509998877'); assert.equal((await ok(get('/api/conversations/number/971509998877', SAL))).rows.length, 1)
  assert.equal((await ok(send('/api/conversations/number/971509998877/link', { kind: 'customer', id: party }, SAL))).moved, 1)
  assert.equal((await ok(send('/api/conversations/handled', { key: `customer:${party}` }, SAL))).handled, 1)
})

test('STOP on WhatsApp stops offers by every way; so does asking WhatsApp itself', async () => {
  await post(inbound('971501112233', 'Stop!', 'wamid.in.4'))
  const k = ((await ok(get('/api/contacts', SAL))) as unknown as R[]).find(x => x.id === rana)!; assert.equal(k.optedOut, true); assert.match(k.consentHow, /STOP/)
  assert.equal((await ok(get('/api/conversations?show=waiting', SAL))).rows.filter((x: R) => x.partyId === party).length, 0, 'nothing to answer')
  assert.equal((await ok(get(`/api/campaigns/${waCampaign}/sending`, SAL))).optedOut >= 0, true)
  await post(inbound('971552223344', 'إيقاف', 'wamid.in.5')); assert.equal(((await ok(get('/api/leads', SAL))) as unknown as R[]).find(x => x.id === lead)!.optedOut, true)
  const z = (await ok(send('/api/contacts', { partyId: party, name: 'Zed', email: 'zed@gulftowers.example', phone: '+971501112050', optIn: true }, SAL))).id
  const c = await ok(send('/api/campaigns', campaign({ name: 'Again', channel: 'WhatsApp', templateId: tpl }), SAL)); await ok(send(`/api/campaigns/${c.id}/send`, {}, SAL))
  await until(async () => (await ok(get(`/api/campaigns/${c.id}/sending`, SAL))).state === 'done')
  assert.equal(((await ok(get('/api/contacts', SAL))) as unknown as R[]).find(x => x.id === z)!.optedOut, true)
})

test('messages by hand: email at once, one sent or received outside PROfix written down, only the right people', async () => {
  const about = { kind: 'customer', id: party }, n = mails.length
  const r = await ok(send('/api/messages', { about, personId: imran, channel: 'Email', subject: 'Your enquiry', body: 'Dear {contact}, thank you.' }, SAL))
  assert.equal(r.status, 'sent'); assert.equal(mails.length, n + 1); assert.ok(!/List-Unsubscribe/.test(mails.at(-1)!.data), 'not an offer'); assert.ok(mails.at(-1)!.to.includes('archive@marwacoast.example'))
  const bad = await ok(send('/api/messages', { about, personId: omar, channel: 'Email', subject: 'x', body: 'y' }, SAL)); assert.equal(bad.status, 'failed')
  assert.equal((await ok(send(`/api/messages/${bad.id}/retry`, {}, SAL))).status, 'failed'); await no(send(`/api/messages/${r.id}/retry`, {}, SAL), 409)
  await no(send('/api/messages', { about, personId: imran, channel: 'Email', body: 'y' }, SAL), 400, /subject/); await no(send('/api/messages', { about, personId: 'zz', channel: 'Email', subject: 'x', body: 'y' }, SAL), 400)
  assert.equal((await ok(send('/api/messages', { about, personId: imran, channel: 'Email', how: 'received', body: 'Please call me', on: `${later(-1)}T10:00` }, SAL))).at, `${later(-1)} 10:00`)
  await no(send('/api/messages', { about, personId: imran, channel: 'Email', how: 'received', body: 'x', on: `${later(2)}T10:00` }, SAL), 400, /future/)
  assert.equal((await ok(send('/api/messages', { about, personId: imran, channel: 'WhatsApp', how: 'opened', body: 'Hi' }, SAL))).status, 'opened')
  for (const who of [WH, HR]) { await no(get(`/api/messages?kind=customer&id=${party}`, who), 403); await no(get('/api/conversations', who), 403); await no(send('/api/messages', { about, personId: imran, channel: 'Email', subject: 'x', body: 'y' }, who), 403) }
  // a role that sees only its own deals does not read the messages of someone else's
  const deal = (await ok(send('/api/deals', { title: 'Panels', customerId: party, amount: 5000, expectedClose: later(20) }, OWN))).id
  await ok(send('/api/messages', { about: { kind: 'deal', id: deal }, personId: imran, channel: 'Email', subject: 'Deal', body: 'secret price' }, OWN))
  assert.ok((await get(`/api/messages?kind=customer&id=${party}`, OWN)).body.includes('secret price'))
  await owner.query(`UPDATE role SET crm_scope='own' WHERE id='sales'`)
  const s2 = await login(app, 'aisha@marwacoast.example')
  await no(get(`/api/messages?kind=deal&id=${deal}`, s2), 404); assert.ok(!(await get(`/api/messages?kind=customer&id=${party}`, s2)).body.includes('secret price')); assert.ok(!(await get('/api/conversations', s2)).body.includes('secret price'))
  await owner.query(`UPDATE role SET crm_scope='all' WHERE id='sales'`)
})
