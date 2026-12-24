import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import type { Db } from '../src/db.js'

/* CRM stage 1, quotations: Revise makes a new version of one the customer has or that expired; the old one stays readable
   and cannot be accepted; the deal and the enquiry follow; deleting the new one brings the old one back; and who accepted
   is noted. Quotations nobody revises, with or without a deal, are as before. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
const C: Record<string, string> = {}
interface Q { id: string; docNo: string; status: string; version: number; actions: string[]; total: string; acceptedBy: string | null; acceptedOn: string | null; lines: { qty: string }[]; versions: { id: string; docNo: string; status: string; total: string }[] | null }
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, who: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie: C[who]! } })
const ok = async <T = Q>(r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as T }
const refused = async (r: ReturnType<typeof req>, code: number, re: RegExp) => { const x = await r; assert.equal(x.statusCode, code, x.body); assert.match(x.body, re) }
const day = (n: number) => new Date(Date.now() + 4 * 3600e3 + n * 86400e3).toISOString().slice(0, 10)
const body = (qty: number, extra: object = {}) => ({ customerId: 'c1', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty }], ...extra })
const read = (id: string) => ok(req('GET', `/api/quotations/${id}`, 'aisha'))
const sent = async (qty: number, extra: object = {}) => { const q = await ok(req('POST', '/api/quotations', 'aisha', body(qty, extra))); return ok(req('POST', `/api/quotations/${q.id}/sent`, 'aisha', { via: 'hand' })) }
before(async () => { ({ app, owner, teardown } = await setup()); for (const u of ['layla', 'aisha', 'arjun', 'yousuf', 'mariam']) C[u] = await login(app, `${u}@marwacoast.example`) })
after(async () => teardown?.())

test('a quotation nobody revised is as before: no versions, and Revise only once it is with the customer', async () => {
  const q = await ok(req('POST', '/api/quotations', 'aisha', body(5)))
  assert.equal(q.versions, null); assert.deepEqual(q.actions, ['edit', 'send', 'convert', 'lost'])
  await refused(req('POST', '/api/quotations', 'aisha', body(6, { revises: q.id })), 409, /not gone to the customer yet/)
  assert.deepEqual((await ok(req('POST', `/api/quotations/${q.id}/sent`, 'aisha', { via: 'hand' }))).actions, ['edit', 'send', 'convert', 'lost', 'revise'])
})
test('revise twice: numbered after the first, the old ones readable and closed, only the last can be accepted', async () => {
  const a = await sent(10)
  const b = await ok(req('POST', '/api/quotations', 'aisha', body(8, { revises: a.id, draft: true })))
  assert.equal(b.docNo, `${a.docNo}-R1`); assert.equal(b.status, 'draft')
  const old = await read(a.id); assert.equal(old.status, 'revised'); assert.deepEqual(old.actions, []); assert.equal(Number(old.lines[0]!.qty), 10)
  await refused(req('POST', `/api/quotations/${a.id}/convert`, 'aisha', { wh: 'WH-DXB-MAIN' }), 409, /newer version/)
  await refused(req('POST', '/api/quotations', 'aisha', body(7, { revises: a.id })), 409, /already revised/)
  await refused(req('POST', '/api/quotations', 'aisha', body(7, { revises: b.id })), 409, /not gone to the customer/)
  assert.equal((await req('PUT', `/api/quotations/${a.id}`, 'aisha', body(1, { version: old.version }))).statusCode, 409)
  assert.equal((await req('POST', `/api/quotations/${a.id}/sent`, 'aisha', { via: 'hand' })).statusCode, 409)
  await ok(req('POST', `/api/quotations/${b.id}/submit`, 'aisha', {})); await ok(req('POST', `/api/quotations/${b.id}/sent`, 'aisha', { via: 'hand' }))
  const c = await ok(req('POST', '/api/quotations', 'aisha', body(9, { revises: b.id })))
  assert.equal(c.docNo, `${a.docNo}-R2`); assert.deepEqual(c.versions!.map(v => [v.docNo, v.status]), [[a.docNo, 'revised'], [b.docNo, 'revised'], [c.docNo, 'ready']])
  // the list gives the same as the document
  const listed = (await ok<Q[]>(req('GET', '/api/quotations?full=1', 'aisha'))).find(x => x.id === a.id)!; assert.equal(listed.versions!.length, 3)
  await refused(req('POST', `/api/quotations/${c.id}/convert`, 'aisha', { wh: 'WH-DXB-MAIN', acceptedBy: 'Sara', acceptedOn: day(1) }), 400, /future/)
  await ok(req('POST', `/api/quotations/${c.id}/convert`, 'aisha', { wh: 'WH-DXB-MAIN', customerRef: 'LPO-77', acceptedBy: 'Sara Khan', acceptedOn: day(0) }))
  const done = await read(c.id); assert.equal(done.status, 'accepted'); assert.equal(done.acceptedBy, 'Sara Khan'); assert.equal(done.acceptedOn, day(0))
  await refused(req('POST', '/api/quotations', 'aisha', body(9, { revises: c.id })), 409, /already accepted/)
})
test('an expired one is revised with today\'s date; accepting without a name works as before', async () => {
  const a = await ok(req('POST', '/api/quotations', 'aisha', body(4)))
  await owner.query(`UPDATE quotation SET doc_date=$2, valid_until=$3 WHERE id=$1`, [a.id, day(-20), day(-5)])
  assert.deepEqual((await read(a.id)).actions, ['edit', 'send', 'lost', 'revise'])
  const b = await ok(req('POST', '/api/quotations', 'aisha', body(4, { revises: a.id })))
  await ok(req('POST', `/api/quotations/${b.id}/convert`, 'aisha', { wh: 'WH-DXB-MAIN' })); assert.equal((await read(b.id)).acceptedBy, null)
})
test('the deal and the enquiry go on with the new version, and back when it is deleted', async () => {
  const deal = await ok<{ id: string }>(req('POST', '/api/deals', 'aisha', { title: 'Tower B lights', customerId: 'c1', expectedClose: day(30), wh: 'WH-DXB-MAIN', amount: '5000' }))
  const a = await sent(3, { dealId: deal.id }), quoteOf = async () => (await owner.query('SELECT quote_id, stage FROM deal WHERE id=$1', [deal.id])).rows[0] as { quote_id: string; stage: string }
  const b = await ok(req('POST', '/api/quotations', 'aisha', body(2, { revises: a.id }))); assert.equal((await quoteOf()).quote_id, b.id)
  const del = await req('DELETE', `/api/records/quotation/${b.id}`, 'layla'); assert.equal(del.statusCode, 200, del.body)
  assert.equal((await quoteOf()).quote_id, a.id); const back = await read(a.id); assert.equal(back.status, 'sent'); assert.ok(back.actions.includes('convert'))
  const c = await ok(req('POST', '/api/quotations', 'aisha', body(2, { revises: a.id }))); assert.equal(c.docNo, `${a.docNo}-R1`)
  await ok(req('POST', `/api/quotations/${c.id}/convert`, 'aisha', { wh: 'WH-DXB-MAIN' })); assert.equal((await quoteOf()).stage, 'Won')
  const e = await ok<{ id: string }>(req('POST', '/api/enquiries', 'aisha', { customerId: 'c1', source: 'Email', subject: 'Lamps', owner: 'Aisha', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 3, price: '40' }] }))
  const q = await sent(3); await ok(req('POST', `/api/enquiries/${e.id}/quoted`, 'aisha', { quoteId: q.id }))
  const r = await ok(req('POST', '/api/quotations', 'aisha', body(2, { revises: q.id })))
  assert.equal((await owner.query('SELECT quote_id FROM enquiry WHERE id=$1', [e.id])).rows[0].quote_id, r.id)
})
test('roles and branches: only who may quote, for the same customer', async () => {
  const a = await sent(3)
  for (const who of ['mariam', 'yousuf']) assert.ok([403, 404].includes((await req('POST', '/api/quotations', who, body(2, { revises: a.id }))).statusCode), who)
  await refused(req('POST', '/api/quotations', 'aisha', body(2, { revises: a.id, customerId: 'c7' })), 409, /same customer/)
  assert.equal((await read(a.id)).status, 'sent')
})
