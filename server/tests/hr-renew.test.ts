import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// Renewing a document from Visas & Documents (full test 9 Dec): HR saves the new expiry there; it must be later; Finance cannot.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let HR = '', FIN = '', EMP = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['mariam', 'arjun'].map(u => login(app, `${u}@marwacoast.example`)))
  HR = c[0]!; FIN = c[1]!
  EMP = (await owner.query(`SELECT id FROM employee WHERE company_id='marwa' AND status='Active' AND eid_expiry IS NOT NULL ORDER BY emp_no LIMIT 1`)).rows[0].id
})
after(async () => teardown?.())
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })

test('HR renews an Emirates ID with a new number; an earlier date or another role is refused', async () => {
  const cur = (await owner.query(`SELECT to_char(eid_expiry,'YYYY-MM-DD') AS d, version FROM employee WHERE company_id='marwa' AND id=$1`, [EMP])).rows[0]
  assert.equal((await send(`/api/employees/${EMP}/renew`, { doc: 'Emirates ID', expiry: '2099-01-01' }, FIN)).statusCode, 403)
  assert.equal((await send(`/api/employees/${EMP}/renew`, { doc: 'Emirates ID', expiry: '2000-01-01' }, HR)).statusCode, 400)
  const r = await send(`/api/employees/${EMP}/renew`, { doc: 'Emirates ID', expiry: '2099-01-01', number: '784-1990-1234567-1' }, HR)
  assert.equal(r.statusCode, 200, r.body)
  const after = (await owner.query(`SELECT to_char(eid_expiry,'YYYY-MM-DD') AS d, eid_no, version FROM employee WHERE company_id='marwa' AND id=$1`, [EMP])).rows[0]
  assert.equal(after.d, '2099-01-01'); assert.equal(after.eid_no, '784-1990-1234567-1'); assert.equal(after.version, cur.version + 1)
  assert.equal((await send(`/api/employees/${EMP}/renew`, { doc: 'Emirates ID', expiry: '2098-01-01' }, HR)).statusCode, 400)
})

test('mission visa: 90 days for one open project, renewed once; Finance cannot, a national is refused (QAF-109)', async () => {
  const OWN = await login(app, 'layla@marwacoast.example')
  const get = async (c: string) => (await app.inject({ method: 'GET', url: '/api/mission-visas', headers: { cookie: c } }))
  const cust = (await owner.query(`SELECT id FROM party WHERE company_id='marwa' AND kind='customer' LIMIT 1`)).rows[0].id
  const pr = await send('/api/projects', { name: 'Fit-out', customerId: cust, branchId: 'BR-DXB', start: '2026-12-01', end: '2027-06-30', billing: 'fixed', contractValue: '100000', budget: '50000', rate: '0' }, OWN)
  assert.equal(pr.statusCode, 200, pr.body)
  const l = (await get(HR)).json() as { projects: { id: string }[] }, projectId = l.projects[0]!.id
  const at = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10), end = (n: number) => new Date(Date.parse(at) + n * 86400000).toISOString().slice(0, 10)
  await owner.query(`UPDATE employee SET visa_type='Employment' WHERE company_id='marwa' AND id=$1`, [EMP])
  assert.equal((await send(`/api/employees/${EMP}/mission/renew`, {}, HR)).statusCode, 409)
  assert.equal((await send(`/api/employees/${EMP}/mission`, { projectId, start: at }, FIN)).statusCode, 403)
  assert.equal((await send(`/api/employees/${EMP}/mission`, { projectId: 'nope', start: at }, HR)).statusCode, 400)
  assert.equal((await send(`/api/employees/${EMP}/mission`, { projectId, start: '2020-01-01' }, HR)).statusCode, 400)
  assert.equal((await send(`/api/employees/${EMP}/mission`, { projectId, start: at }, HR)).json().until, end(89))
  assert.equal((await send(`/api/employees/${EMP}/mission`, { projectId, start: at }, HR)).statusCode, 409)
  assert.equal((await send(`/api/employees/${EMP}/mission/renew`, {}, HR)).json().until, end(179))
  assert.equal((await send(`/api/employees/${EMP}/mission/renew`, {}, HR)).statusCode, 409)
  const row = (await get(HR)).json().rows.find((r: { id: string }) => r.id === EMP)
  assert.equal(row.renewed, true); assert.equal(row.projectName, 'Fit-out')
  await owner.query(`UPDATE employee SET visa_type='National' WHERE company_id='marwa' AND id=$1`, [EMP])
  assert.equal((await send(`/api/employees/${EMP}/mission`, { projectId, start: at }, HR)).statusCode, 400)
})
