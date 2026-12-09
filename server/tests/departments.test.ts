import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// Departments on the server (full test 9 Dec): headcount by department and job title; HR renames and everyone follows.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let HR = '', SAL = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['mariam', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  HR = c[0]!; SAL = c[1]!
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })

test('HR sees departments with headcount; renaming one moves everyone in it; Sales cannot', async () => {
  const r = await get('/api/departments', HR); assert.equal(r.statusCode, 200, r.body)
  const d = r.json(); assert.ok(d.departments.length > 0); assert.equal(d.canEdit, true)
  const first = d.departments[0]
  assert.equal((await get('/api/departments', SAL)).statusCode, 403)
  assert.equal((await send('/api/departments/rename', { kind: 'department', from: first.name, to: 'X' }, SAL)).statusCode, 403)
  const m = await send('/api/departments/rename', { kind: 'department', from: first.name, to: `${first.name} Team` }, HR); assert.equal(m.statusCode, 200, m.body)
  assert.equal(m.json().moved, first.people)
  const n = (await owner.query(`SELECT count(*)::int n FROM employee WHERE company_id='marwa' AND status='Active' AND department=$1`, [`${first.name} Team`])).rows[0].n
  assert.equal(n, first.people)
  assert.equal((await send('/api/departments/rename', { kind: 'department', from: 'Nope', to: 'Y' }, HR)).statusCode, 404)
})
