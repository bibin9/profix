import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { allowCurrencies, setup, login, PW } from './helpers.js'
import type { Db } from '../src/db.js'

/* CRM stage 1, deals: a deal is changed on the server, may be in another currency, is shared with colleagues who then see
   it, and leads to one quotation; accepting that quotation wins the deal and closes it with the sales order. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
const C: Record<string, string> = {}, U: Record<string, string> = {}
let cust: string, other: string
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, who: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie: C[who]! } })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as any }
const refused = async (r: ReturnType<typeof req>, re: RegExp) => { const x = await r; assert.ok(x.statusCode >= 400 && x.statusCode < 500, `${x.statusCode} ${x.body}`); assert.match(x.body, re) }
const deals = (who: string) => ok(req('GET', '/api/deals', who)) as Promise<any[]>
const dealOf = async (who: string, id: string) => (await deals(who)).find(d => d.id === id)
before(async () => {
  ({ app, owner, teardown } = await setup()); await allowCurrencies(owner)
  for (const u of ['layla', 'yousuf', 'aisha', 'mariam', 'arjun']) { C[u] = await login(app, `${u}@marwacoast.example`); U[u] = (await ok(req('GET', '/api/auth/me', u))).user.id }
  await ok(req('PUT', '/api/roles/rep', 'layla', { name: 'Sales rep', perms: { sales: ['view', 'create', 'post'], crm: ['view', 'create', 'post'], inventory: ['view'] }, crmScope: 'own' }))
  for (const [k, name, br] of [['sara', 'Sara Khalil', 'BR-SHJ'], ['bilal', 'Bilal Ahmed', 'BR-DXB']] as const) {
    await ok(req('POST', '/api/users', 'layla', { email: `${k}@marwacoast.example`, name, roleId: 'rep', branches: [br], password: PW }))
    await owner.query('UPDATE app_user SET must_change_pw=false WHERE email=$1', [`${k}@marwacoast.example`])
    C[k] = await login(app, `${k}@marwacoast.example`); U[k] = (await ok(req('GET', '/api/auth/me', k))).user.id
  }
  const cs = (await owner.query(`SELECT id FROM party WHERE kind='customer' AND active ORDER BY id LIMIT 2`)).rows as { id: string }[]
  cust = cs[0]!.id; other = cs[1]!.id
})
after(async () => teardown?.())
let n = 0
const deal = async (who: string, more: object = {}) => {
  const r = await ok(req('POST', '/api/deals', who, { title: `Deal ${++n}`, customerId: cust, expectedClose: '2027-03-31', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 10, unitPrice: 20 }], ...more }))
  return dealOf(who, r.id)
}
const body = (d: any, more: object = {}) => ({ title: d.title, customerId: d.customerId, owner: d.owner, ownerId: d.ownerId, expectedClose: String(d.expectedClose).slice(0, 10), wh: d.wh, amount: d.amount ?? undefined, source: d.source, nextStep: d.nextStep, competitor: d.competitor, contactId: d.contactId,
  lines: d.lines.map((l: any) => ({ sku: l.sku, qty: l.qty, unitPrice: l.unitPrice })), version: d.version, ...more })
const quote = (who: string, d: any, more: object = {}) => req('POST', '/api/quotations', who, { customerId: d.customerId, branchId: 'BR-DXB', wh: d.wh, date: today(), lines: d.lines.map((l: any) => ({ sku: l.sku, qty: l.qty, unitPrice: l.unitPrice })), draft: true, dealId: d.id, ...more })
const today = () => new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10)

test('a deal is changed: lines, competitor, currency and next step; an old copy, another customer and a closed deal are refused', async () => {
  const d = await deal('aisha', { competitor: 'Gulf Lighting' })
  assert.equal(d.competitor, 'Gulf Lighting'); assert.equal(d.version, 1); assert.equal(d.currency, null)
  await ok(req('PUT', `/api/deals/${d.id}`, 'aisha', body(d, { title: 'Tower B', nextStep: 'Site visit', fx: { currency: 'USD', rate: 3.6725 }, lines: [{ sku: 'LED-12', qty: 2.5, unitPrice: 19.99 }, { sku: 'LED-12', qty: 1, unitPrice: 18 }] })))
  const e = await dealOf('aisha', d.id)
  assert.equal(e.title, 'Tower B'); assert.equal(e.currency, 'USD'); assert.equal(Number(e.fxRate), 3.6725); assert.equal(e.lines.length, 2); assert.equal(Number(e.lines[0].qty), 2.5); assert.equal(e.version, 2)
  assert.equal(e.lastTouch.slice(0, 10), today())
  await refused(req('PUT', `/api/deals/${d.id}`, 'aisha', body(d)), /Someone else changed this deal/)
  await refused(req('PUT', `/api/deals/${d.id}`, 'aisha', body(e, { customerId: other })), /customer of a deal cannot be changed/)
  await refused(req('PUT', `/api/deals/${d.id}`, 'aisha', body(e, { lines: [], amount: undefined })), /item lines or an estimated amount/)
  await refused(req('PUT', `/api/deals/${d.id}`, 'aisha', body(e, { title: ' ' })), /short title/)
  await refused(req('PUT', `/api/deals/${d.id}`, 'aisha', body(e, { contactId: 'nobody' })), /contact of the deal/)
  // the lines are replaced by an estimate, and the company's own currency comes back
  await ok(req('PUT', `/api/deals/${d.id}`, 'aisha', body(e, { lines: [], amount: '5000' })))
  const f = await dealOf('aisha', d.id); assert.equal(Number(f.amount), 5000); assert.equal(f.currency, null)
  const h = await ok(req('GET', `/api/history/deal/${d.id}`, 'aisha')); assert.match(JSON.stringify(h), /Gulf Lighting|Tower B/)
  for (const who of ['mariam', 'yousuf']) assert.ok([403, 404].includes((await req('PUT', `/api/deals/${d.id}`, who, body(f))).statusCode), who)
})

test('people working on a deal see it and its activities, also from another branch, and stop seeing it when taken off', async () => {
  const d = await deal('layla', { ownerId: U.bilal, branchId: 'BR-DXB' })
  assert.equal(await dealOf('sara', d.id), undefined)
  await refused(req('PUT', `/api/deals/${d.id}`, 'sara', body(d)), /Deal/)
  // the owner, who only sees their own records, may still ask a colleague of another branch
  const setupB = await ok(req('GET', '/api/crm-setup', 'bilal')); assert.ok(setupB.colleagues.some((x: any) => x.id === U.sara)); assert.equal(setupB.people.length, 1)
  await ok(req('PUT', `/api/deals/${d.id}`, 'bilal', body(d, { members: [U.sara, U.bilal] })))
  const seen = await dealOf('sara', d.id); assert.deepEqual(seen.members, [U.sara], 'the owner is not listed twice')
  await ok(req('POST', '/api/activities', 'bilal', { type: 'Call', subject: 'Price talk', due: '2027-01-05', related: { kind: 'deal', id: d.id } }))
  assert.ok((await ok(req('GET', '/api/activities', 'sara'))).some((a: any) => a.subject === 'Price talk'))
  // the helper saves the next step; the owner, the branch and the store stay
  await ok(req('PUT', `/api/deals/${d.id}`, 'sara', body(seen, { nextStep: 'Sample sent' })))
  const s2 = await dealOf('bilal', d.id); assert.equal(s2.nextStep, 'Sample sent'); assert.equal(s2.ownerId, U.bilal); assert.equal(s2.branchId, 'BR-DXB'); assert.equal(s2.wh, 'WH-DXB-MAIN'); assert.deepEqual(s2.members, [U.sara], 'members left out stay')
  await ok(req('POST', `/api/deals/${d.id}/stage`, 'sara', { stage: 'Qualified' }))
  const s3 = await dealOf('bilal', d.id)
  await ok(req('PUT', `/api/deals/${d.id}`, 'bilal', body(s3, { members: [] })))
  assert.equal(await dealOf('sara', d.id), undefined)
  await refused(req('POST', `/api/deals/${d.id}/stage`, 'sara', { stage: 'Lead' }), /Deal/)
  await refused(req('PUT', `/api/deals/${d.id}`, 'bilal', body(await dealOf('bilal', d.id), { members: ['ghost'] })), /list of users/)
})

test('one quotation at a time from a deal; it moves to Proposal, a declined one can be followed by another, and accepting wins it', async () => {
  const d = await deal('aisha', { fx: { currency: 'USD', rate: 3.6725 } })
  await refused(quote('aisha', { ...d, customerId: other }), /deal's customer/)
  const q = await ok(quote('aisha', d, { fx: { currency: 'USD', rate: 3.6725 } }))
  assert.equal(q.status, 'draft')
  let x = await dealOf('aisha', d.id); assert.equal(x.quoteId, q.id); assert.equal(x.stage, 'Proposal'); assert.deepEqual(x.history.map((h: any) => h.stage), ['Lead', 'Proposal'])
  const both = await Promise.all([quote('aisha', d), quote('layla', d)]); assert.deepEqual(both.map(r => r.statusCode), [409, 409]); assert.match(both[0]!.body, new RegExp(q.docNo))
  await ok(req('POST', `/api/quotations/${q.id}/submit`, 'aisha')); await ok(req('POST', `/api/quotations/${q.id}/lost`, 'aisha', { reason: 'Price' }))
  assert.equal((await dealOf('aisha', d.id)).stage, 'Proposal', 'the deal stays open')
  const q2 = await ok(quote('aisha', d)); await ok(req('POST', `/api/quotations/${q2.id}/submit`, 'aisha'))
  const so = await ok(req('POST', `/api/quotations/${q2.id}/convert`, 'aisha', { wh: 'WH-DXB-MAIN' }))
  x = await dealOf('aisha', d.id); assert.equal(x.stage, 'Won'); assert.equal(x.soId, so.id); assert.equal(x.history.at(-1).stage, 'Won')
  await refused(req('PUT', `/api/deals/${d.id}`, 'aisha', body(x)), /closed/); await refused(quote('aisha', d), /closed/); await refused(req('POST', `/api/deals/${d.id}/stage`, 'aisha', { stage: 'Lead' }), /closed/)
  // a refused quotation leaves the deal as it was, and a deal of someone else is not found
  const e = await deal('layla', { ownerId: U.bilal })
  assert.ok((await quote('layla', { ...e, lines: [{ sku: 'NOPE', qty: 1, unitPrice: 1 }] })).statusCode >= 400)
  assert.equal((await dealOf('layla', e.id)).quoteId, null)
  await refused(quote('sara', e), /./)
  await ok(req('POST', `/api/deals/${e.id}/stage`, 'layla', { stage: 'Lost', reason: 'No budget' })); await refused(quote('layla', e), /is lost/)
})

test('two deals whose quotations are accepted together are both won with the one order; a later stage is not moved back', async () => {
  const a = await deal('layla'), b = await deal('layla', { stage: 'Negotiation' })
  const qs = []
  for (const d of [a, b]) { const q = await ok(quote('layla', d)); await ok(req('POST', `/api/quotations/${q.id}/submit`, 'layla')); qs.push(q.id) }
  assert.equal((await dealOf('layla', b.id)).stage, 'Negotiation')
  const so = await ok(req('POST', '/api/quotations/convert-many', 'layla', { ids: qs, wh: 'WH-DXB-MAIN' }))
  for (const d of [a, b]) { const x = await dealOf('layla', d.id); assert.equal(x.stage, 'Won'); assert.equal(x.soId, so.id) }
})

test('the inactive limit is the sales manager\'s to set', async () => {
  assert.equal((await ok(req('GET', '/api/crm-setup', 'aisha'))).inactiveDays, 14)
  await refused(req('PUT', '/api/crm-setup/limits', 'bilal', { inactiveDays: 7 }), /sales manager/)
  await refused(req('PUT', '/api/crm-setup/limits', 'layla', { inactiveDays: 0 }), /1 to 365/)
  await ok(req('PUT', '/api/crm-setup/limits', 'layla', { inactiveDays: 7 }))
  assert.equal((await ok(req('GET', '/api/crm-setup', 'aisha'))).inactiveDays, 7)
})
