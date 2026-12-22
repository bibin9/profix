import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import type { Db } from '../src/db.js'

/* QA round 21 Dec: a status change (Sent, Lost…) records only the status, so its Audit Log row showed the document's
   internal id. The row now carries the document number, looked up from the document itself, and search finds it. */
let app: FastifyInstance, teardown: () => Promise<void>
let _db: Db
before(async () => ({ app, db: _db, teardown } = await setup()))
after(async () => teardown?.())

const OWNER = 'layla@marwacoast.example'
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }

test('a quotation sent after it was made shows its number on every Audit Log row', async () => {
  const c = await login(app, OWNER)
  const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload, headers: { cookie: c } })
  const q = await ok(post('/api/quotations', { customerId: 'c3', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: '2', unitPrice: '50' }] }))
  await ok(post(`/api/quotations/${q.id}/sent`, { via: 'email' }))
  const log = await ok(app.inject({ method: 'GET', url: `/api/audit/log?entity=quotation&limit=20`, headers: { cookie: c } }))
  const mine = (log.rows as { entityId: string; action: string; ref: string }[]).filter(r => r.entityId === q.id)
  const submit = mine.find(r => r.action === 'sent')
  assert.ok(submit, 'the send is on the log')
  assert.equal(submit!.ref, q.docNo, 'shown by its number, not its id')
  assert.ok(mine.every(r => r.ref === q.docNo))
  // the number finds the status rows too
  const found = await ok(app.inject({ method: 'GET', url: `/api/audit/log?q=${encodeURIComponent(q.docNo)}&action=sent`, headers: { cookie: c } }))
  assert.ok((found.rows as { entityId: string }[]).some(r => r.entityId === q.id))
})
