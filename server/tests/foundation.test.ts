import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login, PW } from './helpers.js'
import { nextDocNo } from '../src/numbering.js'
import { withCompany, type Db } from '../src/db.js'

let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>
const OWNER = 'layla@marwacoast.example', FIN = 'arjun@marwacoast.example', WH = 'yousuf@marwacoast.example', SALES = 'aisha@marwacoast.example'
before(async () => ({ app, db, owner, teardown } = await setup()))
after(async () => teardown?.())

const get = (url: string, cookie?: string) => app.inject({ method: 'GET', url, headers: cookie ? { cookie } : {} })
const send = (method: 'POST' | 'PATCH' | 'PUT', url: string, payload: object, cookie?: string) =>
  app.inject({ method, url, payload, headers: cookie ? { cookie } : {} })

test('health check reaches the database', async () => {
  assert.equal((await get('/api/health')).json().ok, true)
})

test('every API call needs a signed-in user', async () => {
  for (const url of ['/api/auth/me', '/api/branches', '/api/users', '/api/roles', '/api/audit'])
    assert.equal((await get(url)).statusCode, 401, url)
})

test('wrong password and unknown email give the same answer', async () => {
  const a = await send('POST', '/api/auth/login', { email: OWNER, password: 'nope' })
  const b = await send('POST', '/api/auth/login', { email: 'nobody@x.example', password: 'nope' })
  assert.equal(a.statusCode, 401); assert.equal(b.statusCode, 401)
  assert.equal(a.json().message, b.json().message)
})

test('owner signs in, sees the company, all branches and full permissions', async () => {
  const c = await login(app, OWNER)
  const m = (await get('/api/auth/me', c)).json()
  assert.equal(m.company.name, 'Marwa Coast Trading LLC')
  assert.equal(m.company.base_currency, 'AED')
  assert.equal(m.user.branches, 'all')
  assert.deepEqual(m.perms.inventory, ['view', 'create', 'post', 'export'])
  const br = (await get('/api/branches', c)).json()
  assert.deepEqual(br.map((b: { code: string }) => b.code), ['AUH', 'DXB', 'SHJ'])
  assert.equal(br.find((b: { code: string }) => b.code === 'DXB').warehouses.length, 2)
})

test('warehouse supervisor sees only the Sharjah branch', async () => {
  const c = await login(app, WH)
  const br = (await get('/api/branches', c)).json()
  assert.deepEqual(br.map((b: { code: string }) => b.code), ['SHJ'])
})

test('sales sees Dubai and Abu Dhabi only, and cannot open users or create branches', async () => {
  const c = await login(app, SALES)
  assert.deepEqual((await get('/api/branches', c)).json().map((b: { code: string }) => b.code), ['AUH', 'DXB'])
  assert.equal((await get('/api/users', c)).statusCode, 403)
  assert.equal((await send('POST', '/api/branches', { code: 'RAK', name: 'Ras Al Khaimah' }, c)).statusCode, 403)
})

test('finance cannot manage users or roles', async () => {
  const c = await login(app, FIN)
  assert.equal((await send('POST', '/api/users', { email: 'x@y.example', name: 'X', roleId: 'sales', branches: 'all', password: 'Abcdefgh12' }, c)).statusCode, 403)
  assert.equal((await send('PUT', '/api/roles/custom', { name: 'C', perms: {} }, c)).statusCode, 403)
})

test('owner creates a branch and warehouse; a duplicate code is refused; both are audited', async () => {
  const c = await login(app, OWNER)
  assert.equal((await send('POST', '/api/branches', { code: 'RAK', name: 'Ras Al Khaimah', city: 'RAK' }, c)).statusCode, 200)
  assert.equal((await send('POST', '/api/branches', { code: 'RAK', name: 'Again' }, c)).statusCode, 409)
  assert.equal((await send('POST', '/api/warehouses', { code: 'RAK-1', name: 'RAK Store', branchId: 'BR-RAK' }, c)).statusCode, 200)
  assert.equal((await send('POST', '/api/warehouses', { code: 'X-1', name: 'Bad', branchId: 'BR-NONE' }, c)).statusCode, 400)
  const log = (await get('/api/audit?entity=branch&entityId=BR-RAK', c)).json()
  assert.equal(log[0].action, 'create'); assert.equal(log[0].userName, 'Layla Haddad')
})

test('owner adds a user who must change the starting password; weak passwords are refused', async () => {
  const c = await login(app, OWNER)
  assert.equal((await send('POST', '/api/users', { email: 'new@marwacoast.example', name: 'New Person', roleId: 'sales', branches: ['BR-SHJ'], password: 'short' }, c)).statusCode, 400)
  assert.equal((await send('POST', '/api/users', { email: 'new@marwacoast.example', name: 'New Person', roleId: 'sales', branches: ['BR-SHJ'], password: 'Starting-pass-1' }, c)).statusCode, 200)
  const r = await send('POST', '/api/auth/login', { email: 'NEW@marwacoast.example', password: 'Starting-pass-1' })
  assert.equal(r.statusCode, 200); assert.equal(r.json().mustChangePassword, true)
  const nc = await login(app, 'new@marwacoast.example', 'Starting-pass-1')
  assert.equal((await send('POST', '/api/auth/change-password', { current: 'Starting-pass-1', next: 'Better-pass-22' }, nc)).statusCode, 200)
  const again = await send('POST', '/api/auth/login', { email: 'new@marwacoast.example', password: 'Better-pass-22' })
  assert.equal(again.json().mustChangePassword, false)
})

test('deactivating a user ends their sessions straight away', async () => {
  const oc = await login(app, OWNER)
  const mc = await login(app, 'mariam@marwacoast.example')
  assert.equal((await get('/api/auth/me', mc)).statusCode, 200)
  assert.equal((await send('PATCH', '/api/users/mariam', { active: false }, oc)).statusCode, 200)
  assert.equal((await get('/api/auth/me', mc)).statusCode, 401)
  assert.equal((await send('POST', '/api/auth/login', { email: 'mariam@marwacoast.example', password: PW })).statusCode, 401)
})

test('the last active owner cannot be deactivated or demoted', async () => {
  const c = await login(app, OWNER)
  const me = (await get('/api/auth/me', c)).json()
  assert.equal((await send('PATCH', `/api/users/${me.user.id}`, { active: false }, c)).statusCode, 409)
  assert.equal((await send('PATCH', `/api/users/${me.user.id}`, { roleId: 'sales' }, c)).statusCode, 409)
})

test('the Owner role is locked; a custom role can be added and used', async () => {
  const c = await login(app, OWNER)
  assert.equal((await send('PUT', '/api/roles/owner', { name: 'Owner', perms: {} }, c)).statusCode, 409)
  assert.equal((await send('PUT', '/api/roles/storekeeper', { name: 'Storekeeper', perms: { inventory: ['view', 'post'] } }, c)).statusCode, 200)
  assert.equal((await send('PUT', '/api/roles/bad', { name: 'Bad', perms: { inventory: ['fly'] } }, c)).statusCode, 400)
  assert.equal((await send('POST', '/api/users', { email: 'store@marwacoast.example', name: 'Store Keeper', roleId: 'storekeeper', branches: ['BR-DXB'], password: 'Store-pass-01' }, c)).statusCode, 200)
  const sc = await login(app, 'store@marwacoast.example', 'Store-pass-01')
  const m = (await get('/api/auth/me', sc)).json()
  assert.deepEqual(m.perms, { inventory: ['view', 'post'] })
  assert.deepEqual(m.user.branches, ['BR-DXB'])
  assert.equal((await get('/api/users', sc)).statusCode, 403)
})

test('wrong passwords never lock the account (8 Dec security review): five wrong, then the right one still signs in', async () => {
  // this used to lock the account for 15 minutes; now the address is slowed and, after many failures, refused instead (security.test.ts)
  for (let i = 0; i < 5; i++) assert.equal((await send('POST', '/api/auth/login', { email: SALES, password: 'wrong' })).statusCode, 401)
  const r = await send('POST', '/api/auth/login', { email: SALES, password: PW })
  assert.equal(r.statusCode, 200)
})

test('sign out ends the session', async () => {
  const c = await login(app, FIN)
  await send('POST', '/api/auth/logout', {}, c)
  assert.equal((await get('/api/auth/me', c)).statusCode, 401)
})

test('document numbers are gapless and never repeat under concurrent posting', async () => {
  const nos = await Promise.all(Array.from({ length: 20 }, () =>
    withCompany(db, 'marwa', tx => nextDocNo(tx, 'marwa', 'INV', '2026-12-07'))))
  const sorted = [...nos].sort()
  assert.equal(new Set(nos).size, 20)
  assert.equal(sorted[0], 'INV-2026-00001'); assert.equal(sorted[19], 'INV-2026-00020')
  // A rolled-back posting gives its number back.
  await assert.rejects(withCompany(db, 'marwa', async tx => { await nextDocNo(tx, 'marwa', 'INV', '2026-12-07'); throw new Error('fail') }))
  assert.equal(await withCompany(db, 'marwa', tx => nextDocNo(tx, 'marwa', 'INV', '2026-12-07')), 'INV-2026-00021')
  assert.equal(await withCompany(db, 'marwa', tx => nextDocNo(tx, 'marwa', 'INV', '2027-01-02')), 'INV-2027-00001')
})

test('the audit log cannot be edited or deleted, even by the table owner', async () => {
  await assert.rejects(owner.query('DELETE FROM audit_log'), /append-only/)
  await assert.rejects(owner.query(`UPDATE audit_log SET action='x'`), /append-only/)
  // The application role has no right to change it at all.
  await assert.rejects(withCompany(db, 'marwa', tx => tx.query('DELETE FROM audit_log')), /permission denied/)
})

test('row security: the application role sees nothing without a company, and only that company with one', async () => {
  assert.equal((await db.query('SELECT count(*)::int n FROM app_user')).rows[0].n, 0)
  assert.equal((await db.query('SELECT count(*)::int n FROM branch')).rows[0].n, 0)
  const n = await withCompany(db, 'marwa', tx => tx.query(`SELECT count(DISTINCT company_id)::int n FROM app_user`))
  assert.equal(n.rows[0].n, 1)
  // Writing a row for another company is refused by the database.
  await assert.rejects(withCompany(db, 'marwa', tx => tx.query(`INSERT INTO branch (company_id, id, code, name) VALUES ('other','BR-X','X','X')`)), /row-level security/)
  await assert.rejects(withCompany(db, 'marwa', tx => tx.query(`INSERT INTO company (id, name) VALUES ('evil','Evil')`)), /permission denied/)
})

test('one company never sees another company\'s data', async () => {
  const { createCompany } = await import('../src/company.js')
  await createCompany(owner, { id: 'other', name: 'Other Trading', owner: { email: 'boss@other.example', name: 'Boss', password: PW },
    branches: [{ code: 'DXB', name: 'Other Dubai', city: 'Dubai', warehouses: [{ code: 'O-1', name: 'Other WH' }] }] })
  const c = await login(app, 'boss@other.example')
  const br = (await get('/api/branches', c)).json()
  assert.deepEqual(br.map((b: { name: string }) => b.name), ['Other Dubai'])
  assert.equal((await get('/api/users', c)).json().length, 1)
  assert.equal((await send('PATCH', '/api/users/arjun', { active: false }, c)).statusCode, 404)
})
