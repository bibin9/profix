import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* BRD 20 Dec, stage 1 on the quotation: save as draft, submit (Ready to send), Sent only once it goes to the customer
   (email, WhatsApp or marked by hand), and Edit while it is not accepted or declined. */

let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

type Q = { id: string; docNo: string; status: string; version: number; total: string; actions: string[]; sentOn: string | null; sentVia: string | null; sentTo: string | null; lines: { sku: string; qty: string; unitPrice: string }[]; approval?: { message: string } }
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof send>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as Q }
const read = async (id: string, cookie = SAL) => ok(get(`/api/quotations/${id}`, cookie) as ReturnType<typeof send>)
// the server's day is the UAE day (UTC+4): late in the UTC evening the UTC date is a day behind
const today = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const body = (lines: object[], extra: object = {}) => ({ customerId: 'c1', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines, ...extra })

let draft = ''

test('Save draft: the quotation is a Draft; only Edit and Submit are offered; it cannot be sent, converted or declined', async () => {
  const q = await ok(send('POST', '/api/quotations', body([{ sku: 'LED-12', qty: 10 }], { draft: true }), SAL))
  draft = q.id
  assert.equal(q.status, 'draft')
  assert.deepEqual(q.actions, ['edit', 'submit'])
  assert.equal(q.sentOn, null)
  assert.equal((await send('POST', `/api/quotations/${q.id}/sent`, { via: 'email', to: 'buyer@example.com' }, SAL)).statusCode, 409)
  assert.equal((await send('POST', `/api/quotations/${q.id}/convert`, { wh: 'WH-DXB-MAIN' }, SAL)).statusCode, 409)
  assert.equal((await send('POST', `/api/quotations/${q.id}/lost`, { reason: 'x' }, SAL)).statusCode, 409)
  // the list shows it as a draft too
  const list = (await get('/api/quotations', SAL)).json() as Q[]
  assert.equal(list.find(x => x.id === q.id)?.status, 'draft')
})

test('Edit a draft: lines and prices change, it stays a Draft; a stale version, another customer or branch are refused', async () => {
  const q = await read(draft)
  const changed = await ok(send('PUT', `/api/quotations/${draft}`, body([{ sku: 'LED-12', qty: 20 }, { sku: 'MCB-32', qty: 5 }], { version: q.version }), SAL))
  assert.equal(changed.status, 'draft')
  assert.equal(changed.lines.length, 2)
  assert.equal(Number(changed.lines.find(l => l.sku === 'LED-12')!.qty), 20)
  assert.ok(changed.version > q.version)
  assert.equal((await send('PUT', `/api/quotations/${draft}`, body([{ sku: 'LED-12', qty: 1 }], { version: q.version }), SAL)).statusCode, 409)
  assert.equal((await send('PUT', `/api/quotations/${draft}`, body([{ sku: 'LED-12', qty: 1 }], { customerId: 'c7', version: changed.version }), SAL)).statusCode, 400)
  assert.equal((await send('PUT', `/api/quotations/${draft}`, body([{ sku: 'LED-12', qty: 1 }], { branchId: 'BR-AUH', version: changed.version }), SAL)).statusCode, 400)
})

test('roles: HR and the Sharjah storekeeper cannot change, submit or send it; Finance sees no actions it may not take', async () => {
  const q = await read(draft)
  for (const who of [HR, WH]) {
    assert.ok([403, 404].includes((await send('POST', `/api/quotations/${draft}/submit`, {}, who)).statusCode))
    assert.ok([403, 404].includes((await send('POST', `/api/quotations/${draft}/sent`, { via: 'hand' }, who)).statusCode))
    assert.ok([403, 404].includes((await send('PUT', `/api/quotations/${draft}`, body([{ sku: 'LED-12', qty: 1 }], { version: q.version }), who)).statusCode))
  }
  const fin = await get(`/api/quotations/${draft}`, FIN)
  if (fin.statusCode === 200) for (const a of (fin.json() as Q).actions) assert.ok(['edit', 'submit'].includes(a))
})

test('Submit: Draft becomes Ready to send; Email/WhatsApp/Mark as sent, Make sales order and Declined are offered; not twice', async () => {
  const q = await ok(send('POST', `/api/quotations/${draft}/submit`, {}, SAL))
  assert.equal(q.status, 'ready')
  assert.deepEqual(q.actions, ['edit', 'send', 'convert', 'lost'])
  assert.equal((await send('POST', `/api/quotations/${draft}/submit`, {}, SAL)).statusCode, 409)
})

test('Sent only when it goes out: a future date is refused; by email it is Sent with the date, the way and the address', async () => {
  const tomorrow = new Date(Date.now() + 4 * 3600000 + 86400000).toISOString().slice(0, 10)
  assert.equal((await send('POST', `/api/quotations/${draft}/sent`, { via: 'email', date: tomorrow }, SAL)).statusCode, 400)
  assert.equal((await send('POST', `/api/quotations/${draft}/sent`, { via: 'fax' }, SAL)).statusCode, 400)
  const before = await read(draft)
  const q = await ok(send('POST', `/api/quotations/${draft}/sent`, { via: 'email', to: 'buyer@example.com' }, SAL))
  assert.equal(q.status, 'sent')
  assert.equal(String(q.sentOn).slice(0, 10), today)
  assert.equal(q.sentVia, 'email'); assert.equal(q.sentTo, 'buyer@example.com')
  assert.equal(q.version, before.version, 'sending does not change the offer, so an approval on it still counts')
  // sending again (WhatsApp) keeps it Sent and records the latest way
  const again = await ok(send('POST', `/api/quotations/${draft}/sent`, { via: 'whatsapp', to: '+971501234567' }, SAL))
  assert.equal(again.status, 'sent'); assert.equal(again.sentVia, 'whatsapp')
})

test('Edit a Sent quotation: it is Ready to send again, so the customer gets the new one', async () => {
  const q = await read(draft)
  const changed = await ok(send('PUT', `/api/quotations/${draft}`, body([{ sku: 'LED-12', qty: 25 }], { version: q.version }), SAL))
  assert.equal(changed.status, 'ready')
  assert.equal(changed.lines.length, 1)
})

test('the history says Created, Changed, Submitted and Sent, in order, by whom', async () => {
  const h = (await get(`/api/history/quotation/${draft}`, SAL)).json() as { action: string; userName: string; after: Record<string, unknown> | null; fromDoc?: unknown }[]
  const acts = h.filter(x => !x.fromDoc).map(x => x.action)
  assert.deepEqual(acts, ['create', 'update', 'submit', 'sent', 'sent', 'update'])
  assert.equal(h.find(x => x.action === 'sent')!.after!.via, 'email')
})

test('convert works from Ready to send or Sent; then nothing more is offered and it cannot be edited', async () => {
  const r = await send('POST', `/api/quotations/${draft}/convert`, { wh: 'WH-DXB-MAIN' }, SAL)
  assert.equal(r.statusCode, 200, r.body)
  const q = await read(draft)
  assert.equal(q.status, 'accepted'); assert.deepEqual(q.actions, [])
  assert.equal((await send('PUT', `/api/quotations/${draft}`, body([{ sku: 'LED-12', qty: 1 }], { version: q.version }), SAL)).statusCode, 409)
  assert.equal((await send('POST', `/api/quotations/${draft}/sent`, { via: 'hand' }, SAL)).statusCode, 409)
  // a Sent quotation converts too
  const s = await ok(send('POST', '/api/quotations', body([{ sku: 'MCB-32', qty: 2 }]), SAL))
  assert.equal(s.status, 'ready', 'saved without draft: submitted at once, as before')
  await ok(send('POST', `/api/quotations/${s.id}/sent`, { via: 'hand' }, SAL))
  assert.equal((await send('POST', `/api/quotations/${s.id}/convert`, { wh: 'WH-DXB-MAIN' }, SAL)).statusCode, 200)
})

test('declined from Sent; a declined quotation cannot be edited or sent; the Owner can do it all', async () => {
  const s = await ok(send('POST', '/api/quotations', body([{ sku: 'MCB-32', qty: 2 }], { draft: true }), OWN))
  assert.deepEqual(s.actions, ['edit', 'submit'])
  await ok(send('POST', `/api/quotations/${s.id}/submit`, {}, OWN))
  await ok(send('POST', `/api/quotations/${s.id}/sent`, { via: 'phone' }, OWN))
  assert.equal((await send('POST', `/api/quotations/${s.id}/lost`, { reason: 'Price' }, OWN)).statusCode, 200)
  const q = await read(s.id, OWN)
  assert.equal(q.status, 'lost'); assert.deepEqual(q.actions, [])
  assert.equal((await send('PUT', `/api/quotations/${s.id}`, body([{ sku: 'LED-12', qty: 1 }], { version: q.version }), OWN)).statusCode, 409)
  assert.equal((await send('POST', `/api/quotations/${s.id}/sent`, { via: 'hand' }, OWN)).statusCode, 409)
})

test('a draft can be deleted; nothing is left of it', async () => {
  const s = await ok(send('POST', '/api/quotations', body([{ sku: 'LED-12', qty: 3 }], { draft: true }), SAL))
  const r = await app.inject({ method: 'DELETE', url: `/api/records/quotation/${s.id}`, headers: { cookie: SAL } })
  assert.equal(r.statusCode, 200, r.body)
  assert.equal((await get(`/api/quotations/${s.id}`, SAL)).statusCode, 404)
})
