import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login, PW } from './helpers.js'
import type { Db } from '../src/db.js'
import { createCompany } from '../src/company.js'

/* A group of companies with one sign-in: the same person switches between the companies they have access to. */
let app: FastifyInstance, teardown: () => Promise<void>, owner: Db
const OWNER = 'layla@marwacoast.example', FIN = 'arjun@marwacoast.example', HR = 'mariam@marwacoast.example'
before(async () => ({ app, owner, teardown } = await setup()))
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT' | 'PATCH', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const cookieOf = (r: { cookies: { name: string; value: string }[] }) => `profix_session=${r.cookies.find(c => c.name === 'profix_session')!.value}`
const switchTo = async (cookie: string, companyId: string) => {
  const r = await send('POST', '/api/auth/switch', { companyId }, cookie)
  assert.equal(r.statusCode, 200, r.body)
  return cookieOf(r)
}
const companyOf = async (cookie: string) => (await get('/api/auth/me', cookie)).json().company.id as string
let LOG = ''

test('the Owner adds a sister company without naming another Owner: it is theirs, and they switch to it and back with the same sign-in', async () => {
  const o = await login(app, OWNER)
  const r = await send('POST', '/api/companies', { name: 'Marwa Coast Logistics', branch: { code: 'jaf', name: 'Jebel Ali', city: 'Dubai' } }, o)
  assert.equal(r.statusCode, 200, r.body)
  LOG = r.json().id
  assert.equal(r.json().sameSignIn, true); assert.equal(r.json().ownerEmail, OWNER)
  const cos = (await get('/api/auth/companies', o)).json()
  assert.deepEqual(cos.map((c: { id: string }) => c.id), ['marwa', LOG])
  assert.equal(cos.find((c: { current: boolean }) => c.current).id, 'marwa')
  assert.equal(cos.find((c: { id: string }) => c.id === LOG).roleId, 'owner')
  const o2 = await switchTo(o, LOG)
  assert.equal(await companyOf(o2), LOG)
  assert.equal((await get('/api/items', o2)).json().total, 0, 'its own empty books')
  assert.equal((await get('/api/auth/me', o)).statusCode, 401, 'the old session ended')
  const o3 = await switchTo(o2, 'marwa')
  assert.equal(await companyOf(o3), 'marwa')
  assert.ok((await get('/api/items', o3)).json().total > 0)
  // switching is in each company's audit trail
  const a = await owner.query(`SELECT company_id, action FROM audit_log WHERE action IN ('switch_company','login') AND company_id=$1`, [LOG])
  assert.ok(a.rows.some(x => x.action === 'login'))
  // the next sign-in opens the company used last
  await switchTo(o3, LOG)
  assert.equal(await companyOf(await login(app, OWNER)), LOG)
})

test('someone without access to a company cannot switch to it; the Owner gives finance access there and they keep one password', async () => {
  const f = await login(app, FIN)
  assert.equal((await get('/api/auth/companies', f)).json().length, 1)
  assert.equal((await send('POST', '/api/auth/switch', { companyId: LOG }, f)).statusCode, 403)
  assert.equal(await companyOf(f), 'marwa', 'a refused switch leaves the session as it was')
  // the Owner, in the new company, adds Arjun by email: no new password, he signs in with his own
  const oL = await login(app, OWNER) // opens LOG, used last
  assert.equal(await companyOf(oL), LOG)
  const add = await send('POST', '/api/users', { name: 'Arjun Menon', email: FIN, roleId: 'finance', branches: 'all', password: '' }, oL)
  assert.equal(add.statusCode, 200, add.body)
  assert.match(add.json().sameSignIn, /Marwa Coast/)
  assert.equal((await send('POST', '/api/users', { name: 'Arjun Menon', email: FIN, roleId: 'finance', branches: 'all', password: '' }, oL)).statusCode, 409, 'not twice in one company')
  const f2 = await login(app, FIN)
  const cos = (await get('/api/auth/companies', f2)).json()
  assert.deepEqual(cos.map((c: { id: string; roleId: string }) => `${c.id}:${c.roleId}`), ['marwa:finance', `${LOG}:finance`])
  const fL = await switchTo(f2, LOG)
  assert.equal((await get('/api/auth/me', fL)).json().user.roleId, 'finance')
  // a new password applies in every company of the group
  const ch = await send('POST', '/api/auth/change-password', { current: PW, next: 'Arjun-new-pass-2026' }, fL)
  assert.equal(ch.statusCode, 200, ch.body)
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: FIN, password: PW } })).statusCode, 401)
  const f3 = await login(app, FIN, 'Arjun-new-pass-2026')
  await switchTo(f3, 'marwa')
  // put it back for the other tests
  const f4 = await login(app, FIN, 'Arjun-new-pass-2026')
  assert.equal((await send('POST', '/api/auth/change-password', { current: 'Arjun-new-pass-2026', next: PW }, f4)).statusCode, 200)
  // access taken away: the company leaves his list
  const ids = (await get('/api/users', oL)).json()
  const arjunThere = ids.find((u: { email: string }) => u.email === FIN)
  assert.equal((await send('PATCH', `/api/users/${arjunThere.id}`, { active: false }, oL)).statusCode, 200)
  const f5 = await login(app, FIN)
  assert.deepEqual((await get('/api/auth/companies', f5)).json().map((c: { id: string }) => c.id), ['marwa'])
  assert.equal((await send('POST', '/api/auth/switch', { companyId: LOG }, f5)).statusCode, 403)
  assert.equal((await send('PATCH', `/api/users/${arjunThere.id}`, { active: true }, oL)).statusCode, 200)
})

test('an email of another group of companies cannot be added, and cannot switch into this group', async () => {
  await createCompany(owner, { id: 'other-grp', name: 'Other Group Trading', owner: { email: 'zed@othergrp.example', name: 'Zed', password: 'Other-group-2026' } })
  const o = await login(app, OWNER)
  const r = await send('POST', '/api/users', { name: 'Zed', email: 'zed@othergrp.example', roleId: 'sales', branches: 'all', password: 'Some-pass-2026' }, o)
  // refused like any other unusable email: no 409 that would tell the caller the email is in use elsewhere (C11)
  assert.equal(r.statusCode, 400, r.body)
  assert.doesNotMatch(r.body, /another group|already/)
  const z = await login(app, 'zed@othergrp.example', 'Other-group-2026')
  assert.deepEqual((await get('/api/auth/companies', z)).json().map((c: { id: string }) => c.id), ['other-grp'])
  assert.equal((await send('POST', '/api/auth/switch', { companyId: 'marwa' }, z)).statusCode, 403)
  assert.equal((await get('/api/companies', z)).json().length, 1)
})

test('the group summary adds up the companies a person may see with finance rights; HR gets none', async () => {
  const o = await login(app, OWNER)
  const s = (await get('/api/group/summary', o)).json()
  assert.deepEqual(s.companies.map((c: { id: string }) => c.id).sort(), ['marwa', LOG].sort())
  const m = s.companies.find((c: { id: string }) => c.id === 'marwa')
  assert.ok(Number(m.stock) > 0, JSON.stringify(m))
  for (const k of ['receivable', 'payable', 'cash', 'stock', 'monthIncome', 'monthProfit'])
    assert.equal(Number(s.total[k]).toFixed(2), s.companies.reduce((t: number, c: Record<string, string>) => t + Number(c[k]), 0).toFixed(2), k)
  const h = await login(app, HR)
  assert.equal((await get('/api/group/summary', h)).statusCode, 403)
})
