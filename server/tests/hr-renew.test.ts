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
