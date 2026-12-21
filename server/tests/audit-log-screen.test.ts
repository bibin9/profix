import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login, PW } from './helpers.js'
import { withCompany, type Db } from '../src/db.js'

/* Report step 1 (20 Dec): the Audit Log screen reads the server's trail through GET /api/audit/log, a page at a time with
   filters. The trail itself is unchanged: written with each change, append-only in the database. */
let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>
const OWNER = 'layla@marwacoast.example', FIN = 'arjun@marwacoast.example', SALES = 'aisha@marwacoast.example'
before(async () => ({ app, db, owner, teardown } = await setup()))
after(async () => teardown?.())

type Row = Record<string, any>
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const log = (q: string, c: string) => ok(get(`/api/audit/log${q}`, c)) as Promise<{ total: number; rows: Row[]; entities: string[]; actions: string[] }>

test('an invoice and an item edit show on the Audit Log, newest first, with who, role and document number', async () => {
  const OWN = await login(app, OWNER)
  const inv = await ok(send('POST', '/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, OWN))
  const it = await ok(get('/api/items/LED-06', OWN))
  const { sku: _s, ...rest } = it
  await ok(send('PUT', '/api/items/LED-06', { ...rest, salePrice: '25' }, OWN))
  const all = await log('', OWN)
  assert.ok(all.total >= 2)
  const top = all.rows[0]!
  assert.equal(top.entity, 'item'); assert.equal(top.action, 'update'); assert.equal(top.ref, 'LED-06')
  const me = (await ok(get('/api/auth/me', OWN))).user
  assert.equal(top.userId, me.id); assert.equal(top.userName, me.name)
  assert.ok(top.roleName, 'the role the user acted in')
  const invRow = all.rows.find(r => r.entity === 'sales_invoice' && r.entityId === inv.id)!
  assert.ok(invRow, 'the posted invoice is on the log')
  assert.equal(invRow.doc, 'sales_invoice', 'it opens the invoice panel')
  assert.equal(invRow.ref, inv.docNo)
  // newest first
  assert.ok(Number(top.id) > Number(invRow.id))
  assert.ok(all.entities.includes('sales_invoice') && all.actions.includes('update'))
})

test('filters: record type, action, user, dates and search by document number; paging', async () => {
  const OWN = await login(app, OWNER)
  const inv = (await log('?entity=sales_invoice', OWN))
  assert.ok(inv.rows.length > 0 && inv.rows.every(r => r.entity === 'sales_invoice'))
  const upd = await log('?action=update', OWN)
  assert.ok(upd.rows.every(r => r.action === 'update'))
  const me = (await ok(get('/api/auth/me', OWN))).user.id as string
  const mine = await log(`?userId=${me}`, OWN)
  assert.ok(mine.rows.length > 0 && mine.rows.every(r => r.userId === me))
  const ref = inv.rows[0]!.ref as string
  const found = await log(`?q=${encodeURIComponent(ref)}`, OWN)
  assert.ok(found.rows.some(r => r.ref === ref))
  assert.equal((await log('?q=%25_no_such_thing', OWN)).total, 0, 'search text is not a pattern')
  const future = await log('?from=2099-01-01', OWN)
  assert.equal(future.total, 0)
  const page1 = await log('?limit=2', OWN), page2 = await log('?limit=2&offset=2', OWN)
  assert.equal(page1.rows.length, 2)
  assert.ok(page1.total === page2.total && page1.rows[0]!.id !== page2.rows[0]?.id)
  assert.equal((await get('/api/audit/log?from=yesterday', OWN)).statusCode, 400)
})

test('signing in and out are both recorded', async () => {
  const c = await login(app, FIN)
  await ok(send('POST', '/api/auth/logout', {}, c))
  const OWN = await login(app, OWNER)
  const finId = (await ok(get('/api/users', OWN)) as Row[]).find(u => u.email === FIN)!.id
  const acts = (await log(`?entity=user&userId=${finId}`, OWN)).rows.map(r => r.action)
  assert.ok(acts.includes('login'), 'sign-in recorded')
  assert.ok(acts.includes('logout'), 'sign-out recorded')
  assert.equal(acts.indexOf('logout'), 0, 'sign-out is the newest of hers')
})

test('the log needs Settings view, as the old trail does; Sales is refused', async () => {
  const S = await login(app, SALES)
  assert.equal((await get('/api/audit/log', S)).statusCode, 403)
  assert.equal((await app.inject({ method: 'GET', url: '/api/audit/log' })).statusCode, 401)
})

test('another company sees none of these entries, and the trail stays append-only', async () => {
  const { createCompany } = await import('../src/company.js')
  await createCompany(owner, { id: 'auditother', name: 'Other Audit Trading', owner: { email: 'boss@auditother.example', name: 'Boss', password: PW },
    branches: [{ code: 'DXB', name: 'Other Dubai', city: 'Dubai', warehouses: [{ code: 'AO-1', name: 'Other WH' }] }] })
  const c = await login(app, 'boss@auditother.example')
  const theirs = await log('?limit=500', c)
  assert.ok(theirs.rows.length > 0, 'their own sign-in is there')
  assert.ok(theirs.rows.every(r => r.entity !== 'sales_invoice' && r.ref !== 'LED-06'))
  assert.equal((await log('?entity=sales_invoice', c)).total, 0)
  await assert.rejects(withCompany(db, 'marwa', tx => tx.query(`UPDATE audit_log SET action='x' WHERE company_id='marwa'`)), /append-only|permission denied/)
  await assert.rejects(withCompany(db, 'marwa', tx => tx.query(`DELETE FROM audit_log WHERE company_id='marwa'`)), /append-only|permission denied/)
})
