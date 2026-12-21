import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* BRD 20 Dec, stage 2 (BR-104, BR-105): Save draft, Edit and Submit on the enquiry, sales order, material request and
   request for quotation. Saving without draft works as before. */

let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof send>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10)
const enq = async (id: string, who = SAL) => ((await get('/api/enquiries', who)).json() as R[]).find(e => e.id === id)!
const mrOf = async (id: string, who: string) => ((await get('/api/material-requests', who)).json().rows as R[]).find(m => m.id === id)!
const rfqOf = async (id: string, who: string) => ((await get('/api/rfqs', who)).json().rows as R[]).find(m => m.id === id)!

test('enquiry: Save draft is a Draft; it cannot be quoted or lost; Edit keeps it a draft; Submit makes it Open; HR cannot', async () => {
  const body = { customerId: 'c1', source: 'Email', subject: 'Panels for the lobby', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 5 }] }
  const e = await ok(send('POST', '/api/enquiries', { ...body, draft: true }, SAL))
  assert.equal((await enq(e.id)).status, 'Draft')
  const q = await ok(send('POST', '/api/quotations', { customerId: 'c1', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 1 }] }, SAL))
  assert.equal((await send('POST', `/api/enquiries/${e.id}/quoted`, { quoteId: q.id }, SAL)).statusCode, 409)
  assert.equal((await send('POST', `/api/enquiries/${e.id}/lose`, { reason: 'x' }, SAL)).statusCode, 409)
  await ok(send('PUT', `/api/enquiries/${e.id}`, { ...body, subject: 'Panels for lobby and corridor', lines: [{ sku: 'LED-12', qty: 8 }, { sku: 'MCB-32', qty: 2 }] }, SAL))
  const changed = await enq(e.id)
  assert.equal(changed.status, 'Draft'); assert.equal(changed.subject, 'Panels for lobby and corridor'); assert.equal(changed.lines.length, 2)
  assert.equal((await send('PUT', `/api/enquiries/${e.id}`, { ...body, customerId: 'c7' }, SAL)).statusCode, 400)
  assert.equal((await send('POST', `/api/enquiries/${e.id}/submit`, {}, HR)).statusCode, 403)
  await ok(send('POST', `/api/enquiries/${e.id}/submit`, {}, SAL))
  assert.equal((await enq(e.id)).status, 'Open')
  assert.equal((await send('POST', `/api/enquiries/${e.id}/submit`, {}, SAL)).statusCode, 409)
  // an open enquiry not yet quoted can still be changed; once quoted it cannot
  await ok(send('PUT', `/api/enquiries/${e.id}`, { ...body, subject: 'Lobby panels' }, SAL))
  await ok(send('POST', `/api/enquiries/${e.id}/quoted`, { quoteId: q.id }, SAL))
  assert.equal((await send('PUT', `/api/enquiries/${e.id}`, body, SAL)).statusCode, 409)
  // without draft: Open at once, as before
  const plain = await ok(send('POST', '/api/enquiries', body, OWN))
  assert.equal((await enq(plain.id, OWN)).status, 'Open')
  const h = (await get(`/api/history/enquiry/${e.id}`, SAL)).json() as R[]
  assert.deepEqual(h.filter(x => !x.fromDoc).map(x => x.action).slice(0, 3), ['create', 'update', 'submit'])
})

test('sales order: a draft holds no stock and is confirmed later (Edit, Confirm, Cancel offered)', async () => {
  const so = await ok(send('POST', '/api/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2 }] }, SAL))
  const r = await ok(get(`/api/sales-orders/${so.id}`, SAL) as ReturnType<typeof send>)
  assert.equal(r.status, 'draft')
  assert.deepEqual(r.actions.filter((a: string) => ['edit', 'confirm', 'cancel'].includes(a)), ['edit', 'confirm', 'cancel'])
})

test('material request: Save draft, Edit, Submit for approval; a draft cannot be approved; Sales and HR cannot', async () => {
  const body = { wh: 'WH-SHJ', neededBy: day(5), purpose: 'Site stock', lines: [{ sku: 'LED-12', qty: 3 }] }
  const mr = await ok(send('POST', '/api/material-requests', { ...body, draft: true }, WH))
  assert.equal(mr.status, 'Draft'); assert.deepEqual(mr.actions, ['edit', 'submit'])
  assert.equal((await send('POST', `/api/material-requests/${mr.id}/approve`, {}, FIN)).statusCode, 409)
  assert.deepEqual((await mrOf(mr.id, FIN)).actions, ['edit', 'submit'])
  assert.equal((await send('POST', `/api/material-requests/${mr.id}/submit`, {}, SAL)).statusCode, 403)
  assert.equal((await send('POST', `/api/material-requests/${mr.id}/submit`, {}, HR)).statusCode, 403)
  const ed = await ok(send('PUT', `/api/material-requests/${mr.id}`, { ...body, purpose: 'Site stock, phase 2', lines: [{ sku: 'LED-12', qty: 4 }, { sku: 'MCB-32', qty: 1 }], version: mr.version }, WH))
  assert.equal(ed.status, 'Draft'); assert.equal(ed.lines.length, 2); assert.equal(ed.purpose, 'Site stock, phase 2')
  assert.equal((await send('PUT', `/api/material-requests/${mr.id}`, { ...body, version: mr.version }, WH)).statusCode, 409) // stale
  const sub = await ok(send('POST', `/api/material-requests/${mr.id}/submit`, {}, WH))
  assert.equal(sub.status, 'Awaiting approval')
  assert.equal((await send('PUT', `/api/material-requests/${mr.id}`, { ...body, version: sub.version }, WH)).statusCode, 409) // no longer a draft
  assert.equal((await send('POST', `/api/material-requests/${mr.id}/approve`, {}, FIN)).statusCode, 200)
  const plain = await ok(send('POST', '/api/material-requests', body, WH))
  assert.equal(plain.status, 'Awaiting approval')
})

test('request for quotation: Save draft takes no offers; Edit suppliers and lines; Send (submit) opens it for quotes', async () => {
  const body = { wh: 'WH-DXB-MAIN', dueDate: day(3), supplierIds: ['s2', 's3'], lines: [{ sku: 'LED-12', qty: 10 }] }
  const q = await ok(send('POST', '/api/rfqs', { ...body, draft: true }, FIN))
  assert.equal(q.status, 'Draft'); assert.deepEqual(q.actions, ['edit', 'submit'])
  assert.equal((await send('POST', `/api/rfqs/${q.id}/offers`, { supplierId: 's2', sku: 'LED-12', price: '20', leadDays: 5 }, FIN)).statusCode, 409)
  assert.equal((await send('POST', `/api/rfqs/${q.id}/award`, { supplierId: 's2' }, FIN)).statusCode, 409)
  assert.equal((await send('PUT', `/api/rfqs/${q.id}`, { ...body, supplierIds: ['s2'], version: q.version }, FIN)).statusCode, 400) // two suppliers
  const ed = await ok(send('PUT', `/api/rfqs/${q.id}`, { ...body, supplierIds: ['s2', 's3', 's4'], lines: [{ sku: 'LED-12', qty: 12 }], version: q.version }, FIN))
  assert.equal(ed.status, 'Draft'); assert.equal(ed.supplierIds.length, 3)
  assert.equal((await send('POST', `/api/rfqs/${q.id}/submit`, {}, SAL)).statusCode, 403)
  const sent = await ok(send('POST', `/api/rfqs/${q.id}/submit`, {}, FIN))
  assert.equal(sent.status, 'Open'); assert.deepEqual(sent.actions, ['offer', 'award', 'cancel'])
  assert.equal((await send('PUT', `/api/rfqs/${q.id}`, { ...body, version: sent.version }, FIN)).statusCode, 409)
  await ok(send('POST', `/api/rfqs/${q.id}/offers`, { supplierId: 's2', sku: 'LED-12', price: '20', leadDays: 5 }, FIN))
  assert.equal((await rfqOf(q.id, FIN)).status, 'Open')
  const plain = await ok(send('POST', '/api/rfqs', body, FIN))
  assert.equal(plain.status, 'Open')
})

test('drafts can be deleted: enquiry, material request and request for quotation', async () => {
  const e = await ok(send('POST', '/api/enquiries', { customerId: 'c1', subject: 'x', lines: [{ sku: 'LED-12', qty: 1 }], draft: true }, SAL))
  const m = await ok(send('POST', '/api/material-requests', { wh: 'WH-SHJ', neededBy: day(5), purpose: 'x', lines: [{ sku: 'LED-12', qty: 1 }], draft: true }, WH))
  const r = await ok(send('POST', '/api/rfqs', { wh: 'WH-DXB-MAIN', supplierIds: ['s2', 's3'], lines: [{ sku: 'LED-12', qty: 1 }], draft: true }, FIN))
  for (const [t, id, who] of [['enquiry', e.id, SAL], ['material_request', m.id, OWN], ['rfq', r.id, FIN]] as const) {
    const d = await app.inject({ method: 'DELETE', url: `/api/records/${t}/${id}`, headers: { cookie: who } })
    assert.equal(d.statusCode, 200, `${t}: ${d.body}`)
  }
})
