/* Two administrators on one Workflow Studio draft (Codex test report 23 Dec, VER-11): the second save is stopped, never lost silently. */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login, PW } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const C: Record<string, string> = {}
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const stopped = async (r: ReturnType<typeof req>, re = /changed this setup/) => { const x = await r; assert.equal(x.statusCode, 409, x.body); assert.equal(x.json().error, 'setup_changed', x.body); assert.match(x.body, re) }
const tpl = async (who = 'layla') => ((await ok(req('GET', '/process/setup', who))).templates as R[]).find(t => t.id === 'pt-sales')!
const D = '/process/templates/pt-sales/draft'

before(async () => {
  ({ app, owner, teardown } = await setup()); C.layla = await login(app, 'layla@marwacoast.example')
  await ok(req('POST', '/users', 'layla', { email: 'huda@marwacoast.example', name: 'Huda Nasser', roleId: 'owner', branches: 'all', password: PW }))
  await owner.query(`UPDATE app_user SET must_change_pw=false WHERE email='huda@marwacoast.example'`)
  C.huda = await login(app, 'huda@marwacoast.example')
})
after(async () => teardown?.())

test('both open it, both save: the second is told who was first, nothing is overwritten, and with the new mark it goes through', async () => {
  const a = await tpl(), b = await tpl('huda'); assert.equal(a.rev, b.rev)
  const r = await ok(req('PUT', D, 'layla', { definition: { rules: { partialDelivery: false } }, rev: a.rev })); assert.notEqual(r.rev, a.rev)
  await stopped(req('PUT', D, 'huda', { definition: { rules: { partialInvoice: false } }, rev: b.rev }), /Layla Haddad changed this setup/)
  const now = await tpl('huda'); assert.deepEqual(now.draft.definition, { rules: { partialDelivery: false } }); assert.equal(now.rev, r.rev)
  await ok(req('PUT', D, 'huda', { definition: { rules: { partialDelivery: false, partialInvoice: false } }, rev: now.rev }))
  assert.deepEqual((await tpl()).draft.definition, { rules: { partialDelivery: false, partialInvoice: false } })
})
test('sent at the same moment: one is saved and the other stopped', async () => {
  const { rev } = await tpl(), send = (who: string, d: object) => req('PUT', D, who, { definition: d, rev })
  const got = await Promise.all([send('layla', { rules: { partialDelivery: false } }), send('huda', { rules: { creditLimit: 'off' } })])
  assert.deepEqual(got.map(x => x.statusCode).sort(), [200, 409])
})
test('publish, a set time, discard and restore are stopped too when the draft is not the one on the screen', async () => {
  const old = await tpl(), r = await ok(req('PUT', D, 'huda', { definition: { rules: { partialInvoice: false } }, rev: old.rev }))
  await stopped(req('POST', '/process/templates/pt-sales/publish', 'layla', { note: 'mine', rev: old.rev }), /Huda Nasser changed/)
  await stopped(req('POST', '/process/templates/pt-sales/schedule', 'layla', { note: 'mine', at: new Date(Date.now() + 3600000).toISOString(), rev: old.rev }))
  await stopped(req('DELETE', D, 'layla', { rev: old.rev }))
  await stopped(req('POST', '/process/templates/pt-sales/restore', 'layla', { versionId: old.live.id, rev: old.rev }))
  await ok(req('POST', '/process/templates/pt-sales/publish', 'layla', { note: 'seen', rev: r.rev }))
  const t = await tpl(); assert.equal(t.draft, null); assert.equal(t.rev, r.rev, 'the same settings, now live')
  // published by one while the other had it open: the settings are the same, so the other goes on
  await ok(req('PUT', D, 'huda', { definition: { rules: { partialInvoice: false, partialDelivery: false } }, rev: r.rev })); await ok(req('DELETE', D, 'huda', {}))
})
test('an approver group opened by two: the second is told to open it again', async () => {
  const me = ((await ok(req('GET', '/process/setup', 'layla'))).users as R[]).find(u => u.name === 'Layla Haddad')!.id
  const g = (await ok(req('PUT', '/process/groups', 'layla', { name: 'Deals', members: [me] }))).id, open = async () => ((await ok(req('GET', '/process/setup', 'layla'))).groups as R[]).find(x => x.id === g)!
  const was = await (async () => { const x = await open(); return { name: x.name, active: x.active, members: x.members } })(), users = (await ok(req('GET', '/process/setup', 'layla'))).users as R[], huda = users.find(u => u.name === 'Huda Nasser')!.id
  await ok(req('PUT', '/process/groups', 'huda', { id: g, name: 'Deals', members: [me, huda], was }))
  const x = await req('PUT', '/process/groups', 'layla', { id: g, name: 'Large deals', members: [me], was }); assert.equal(x.statusCode, 409, x.body); assert.match(x.body, /Someone else has changed this group/)
  assert.equal((await open()).members.length, 2)
})
