import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { today } from '../src/stock.js'

// CRM on the server: contacts, campaigns, leads (with conversion) and tasks, calls and meetings.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const T = today()
const later = (n: number) => { const d = new Date(`${T}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

let con1 = ''
test('contacts: the first at a company is its main contact and shows on the company; an email is one contact only', async () => {
  const party = (await ok(send('/api/customers', { name: 'Gulf Towers FM', city: 'Dubai', creditDays: 30, stage: 'Customer' }, OWN))).id
  const a = await ok(send('/api/contacts', { name: 'Rana Saleh', partyId: party, role: 'Facilities Manager', email: 'rana@gulftowers.example', phone: '+971501110000', optIn: true }, SAL))
  con1 = a.id
  assert.equal(a.primary, true); assert.equal(a.partyType, 'customer')
  const b = await ok(send('/api/contacts', { name: 'Imran Q', partyId: party, role: 'Accounts', email: 'imran@gulftowers.example', optIn: false }, SAL))
  assert.equal(b.primary, false)
  assert.equal((await send('/api/contacts', { name: 'Dup', partyId: party, email: 'RANA@gulftowers.example' }, SAL)).statusCode, 409)
  assert.equal((await send('/api/contacts', { name: 'No way', partyId: party }, SAL)).statusCode, 400)
  await ok(send(`/api/contacts/${b.id}/primary`, {}, SAL))
  const ps = (await owner.query(`SELECT contact FROM party WHERE id=$1`, [party])).rows[0]
  assert.equal(ps.contact, 'Imran Q')
  const all = (await ok(get('/api/contacts', SAL))) as { id: string; primary: boolean }[]
  assert.equal(all.find(x => x.id === con1)!.primary, false)
  assert.equal((await ok(send(`/api/contacts/${b.id}/opt-in`, { on: true }, SAL))).optIn, true)
  assert.equal((await send(`/api/contacts/${con1}/touch`, { note: '' }, SAL)).statusCode, 400)
  assert.equal((await ok(send(`/api/contacts/${con1}/touch`, { note: 'Asked for LED prices' }, SAL))).lastContact, T)
})

test('campaigns: an email campaign is not marked as sent without a mail account; only while it runs; spend adds up', async () => {
  const c = await ok(send('/api/campaigns', { name: 'LED retrofit offer', channel: 'Email', start: later(-1), end: later(10), budget: 2500, stages: ['Customer'], cities: ['Dubai'], message: '8% off LED panels.' }, SAL))
  assert.match(c.no, /^CMP-/)
  // it really goes out now, so it waits for the mail account and a subject (crm-messages.test.ts sends it)
  const no = await send(`/api/campaigns/${c.id}/send`, {}, SAL)
  assert.equal(no.statusCode, 400); assert.match(no.body, /Email sending is not set up yet/); assert.match(no.body, /subject/)
  const fut = await ok(send('/api/campaigns', { name: 'Later', channel: 'WhatsApp', start: later(5), end: later(10), budget: 0, message: 'x' }, SAL))
  assert.equal((await send(`/api/campaigns/${fut.id}/send`, {}, SAL)).statusCode, 400)
  const expo = await ok(send('/api/campaigns', { name: 'Expo', channel: 'Exhibition', start: later(-3), end: later(-1), budget: 10000 }, SAL))
  assert.equal((await send(`/api/campaigns/${expo.id}/send`, {}, SAL)).statusCode, 400)
  await ok(send(`/api/campaigns/${expo.id}/spend`, { amount: 4000 }, SAL))
  assert.equal((await ok(send(`/api/campaigns/${expo.id}/spend`, { amount: 450.5 }, SAL))).spent, 4450.5)
  assert.equal((await send(`/api/campaigns/${expo.id}/spend`, { amount: 0 }, SAL)).statusCode, 400)
  assert.equal((await send('/api/campaigns', { name: 'Bad', channel: 'Email', start: later(3), end: later(1) }, SAL)).statusCode, 400)
})

let lead = '', leadNo = ''
test('leads: a new lead, no duplicates by email (nor an existing contact), status steps, not qualified needs a reason', async () => {
  const l = await ok(send('/api/leads', { name: 'Omar Haddad', company: 'Sky Towers Facilities LLC', designation: 'Facilities Manager', email: 'omar@skytowers.example', phone: '+971502223344', city: 'Dubai', source: 'Website', rating: 'Hot', owner: 'Aisha', estValue: 45000 }, SAL))
  lead = l.id; leadNo = l.no
  assert.match(l.no, /^LD-/); assert.equal(l.status, 'New')
  assert.equal((await send('/api/leads', { name: 'Omar 2', email: 'OMAR@skytowers.example', source: 'Website' }, SAL)).statusCode, 409)
  assert.equal((await send('/api/leads', { name: 'Rana', email: 'rana@gulftowers.example', source: 'Website' }, SAL)).statusCode, 409) // already a contact
  assert.equal((await send('/api/leads', { name: 'Nobody', source: 'Website' }, SAL)).statusCode, 400)
  assert.equal((await send(`/api/leads/${lead}/status`, { status: 'Unqualified' }, SAL)).statusCode, 400)
  assert.equal((await ok(send(`/api/leads/${lead}/status`, { status: 'Qualified' }, SAL))).status, 'Qualified')
  const e = await ok(send(`/api/leads/${lead}`, { name: 'Omar Haddad', company: 'Sky Towers Facilities LLC', email: 'omar@skytowers.example', phone: '+971502223344', city: 'Dubai', source: 'Referral', rating: 'Hot', owner: 'Aisha', estValue: 50000, version: l.version + 1 }, SAL, 'PUT'))
  assert.equal(e.estValue, 50000); assert.equal(e.source, 'Referral')
})

let call = ''
test('activities: a call about the lead; done needs an outcome for calls; completing contacts the lead and books the follow-up', async () => {
  const a = await ok(send('/api/activities', { type: 'Call', subject: 'Discuss lighting retrofit', due: T, owner: 'Aisha', related: { kind: 'lead', id: lead } }, SAL))
  call = a.id
  assert.match(a.no, /^ACT-/); assert.equal(a.status, 'Open'); assert.equal(a.direction, 'Outbound')
  assert.equal((await send('/api/activities', { type: 'Task', subject: 'x', due: T, related: { kind: 'lead', id: 'nope' } }, SAL)).statusCode, 400)
  assert.equal((await send('/api/activities', { type: 'Task', subject: 'x', due: later(2), done: true, related: { kind: 'lead', id: lead } }, SAL)).statusCode, 400)
  assert.equal((await send(`/api/activities/${call}/complete`, { outcome: '' }, SAL)).statusCode, 400)
  const r = await ok(send(`/api/activities/${call}/complete`, { outcome: 'Wants a site visit', followUp: { type: 'Meeting', subject: 'Site visit', due: later(3) } }, SAL))
  assert.equal(r.activity.status, 'Done'); assert.equal(r.next.subject, 'Site visit'); assert.equal(r.next.relKind, 'lead')
  assert.equal((await send(`/api/activities/${call}/complete`, { outcome: 'again' }, SAL)).statusCode, 409)
  const l = (await ok(get('/api/leads', SAL))).find((x: { id: string }) => x.id === lead)
  assert.equal(l.lastActivity, T)
  const t = await ok(send('/api/activities', { type: 'Task', subject: 'Send datasheets', due: later(1), related: { kind: 'lead', id: lead } }, SAL))
  assert.equal((await ok(send(`/api/activities/${t.id}/cancel`, {}, SAL))).status, 'Cancelled')
  assert.equal((await send(`/api/activities/${t.id}/cancel`, {}, SAL)).statusCode, 409)
})

test('convert: a new customer, the person as its contact, a deal; the open site visit moves to the deal; twice is refused', async () => {
  assert.equal((await send(`/api/leads/${lead}/convert`, {}, FIN)).statusCode, 403)
  const c = await ok(send(`/api/leads/${lead}/convert`, { deal: { title: 'Sky Towers lighting', amount: 50000, stage: 'Qualified', expectedClose: later(30), wh: 'WH-DXB-MAIN' } }, SAL))
  assert.equal(c.lead.status, 'Converted'); assert.ok(c.customerId); assert.match(c.dealNo, /^DEAL-/)
  const party = (await owner.query(`SELECT name, kind, stage, contact FROM party WHERE id=$1`, [c.customerId])).rows[0]
  assert.deepEqual(party, { name: 'Sky Towers Facilities LLC', kind: 'customer', stage: 'Qualified', contact: 'Omar Haddad' })
  const visit = ((await ok(get('/api/activities', SAL))) as { subject: string; relKind: string; relId: string; status: string }[]).find(a => a.subject === 'Site visit')!
  assert.deepEqual([visit.relKind, visit.relId], ['deal', c.dealId])
  const deal = (await ok(get('/api/deals', SAL)) as { id: string; amount?: string; stage: string }[]).find(d => d.id === c.dealId)!
  assert.equal(deal.stage, 'Qualified')
  const again = await send(`/api/leads/${lead}/convert`, {}, SAL)
  assert.equal(again.statusCode, 409); assert.match(again.json().message, new RegExp(`${leadNo} was already converted`))
  assert.equal((await send(`/api/leads/${lead}`, { name: 'x', email: 'x@y.z', source: 'Website', version: 99 }, SAL, 'PUT')).statusCode, 409)
  // a converted lead takes no new follow-ups: they go on the customer or the deal
  const late = await send('/api/activities', { type: 'Task', subject: 'Late follow-up', due: later(2), related: { kind: 'lead', id: lead } }, SAL)
  assert.equal(late.statusCode, 400); assert.match(late.json().message, /converted/)
  // a second lead from the same company must go to the existing customer
  const l2 = await ok(send('/api/leads', { name: 'Huda', company: 'Sky Towers Facilities LLC', phone: '+971500001111', source: 'Referral' }, SAL))
  const dup = await send(`/api/leads/${l2.id}/convert`, {}, SAL)
  assert.equal(dup.statusCode, 409); assert.match(dup.json().message, /already a customer/)
  const ex = await ok(send(`/api/leads/${l2.id}/convert`, { customerId: c.customerId }, SAL))
  assert.equal(ex.customerId, c.customerId); assert.equal(ex.dealId, null)
})

test('who: HR and the warehouse see no CRM; finance only looks', async () => {
  for (const who of [HR, WH]) for (const u of ['/api/leads', '/api/contacts', '/api/campaigns', '/api/activities']) assert.equal((await get(u, who)).statusCode, 403, u)
  assert.equal((await get('/api/leads', FIN)).statusCode, 200)
  assert.equal((await send('/api/leads', { name: 'x', phone: '0501234567', source: 'Website' }, FIN)).statusCode, 403)
})
