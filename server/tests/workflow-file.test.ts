import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

/* Workflow Studio 2G: a version as a file, and a file read back for a setup. Reading saves nothing; what the file points at
   is matched by id and name, else by name, else someone chooses. */

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', ids: Record<string, string> = {}, GRP = ''
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const call = async (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url: '/api' + url, headers: { cookie }, ...(payload ? { payload } : {}) })
const ok = async (p: ReturnType<typeof call>) => { const r = await p; assert.equal(r.statusCode, 200, r.body); return r.json() as Row }
const refused = async (p: ReturnType<typeof call>, status: number, re: RegExp) => { const r = await p; assert.equal(r.statusCode, status, r.body); assert.match((r.json() as Row).message, re) }
const T = '/process/templates/pt-sales'
const read = (file: unknown, choose: object = {}, cookie = OWN, tpl = 'pt-sales') => call('POST', `/process/templates/${tpl}/read-file`, cookie, { file, choose })
const tpl = async (id = 'pt-sales') => ((await ok(call('GET', '/process/setup', OWN))).templates as Row[]).find(t => t.id === id)!
let DEF: Row = {}, FILE: Row = {}

before(async () => {
  ({ app, owner, teardown } = await setup());
  [OWN, FIN, SAL] = await Promise.all(['layla', 'arjun', 'aisha'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string]
  for (const u of (await ok(call('GET', '/users', OWN))) as unknown as Row[]) ids[String(u.email).split('@')[0]!] = u.id
  await tpl(); GRP = (await ok(call('PUT', '/process/groups', OWN, { name: 'Credit team', members: [ids.arjun, ids.layla] }))).id
  DEF = {
    steps: { quotation: 'mandatory' }, rules: { creditLimit: 'approval', saleOrder: ['invoice_first'] }, skips: [{ step: 'quotation', name: 'Small', conditions: { amountTo: 500, branchIds: ['BR-DXB'] } }],
    approvals: [{ id: 'r1', name: 'Large orders', gate: 'sales_order.confirm', active: true, conditions: { amountFrom: 5000, branchIds: ['BR-DXB', 'BR-SHJ'] },
      when: { join: 'any', items: [{ field: 'warehouse', op: 'in', values: ['WH-DXB-MAIN'] }, { join: 'all', items: [{ field: 'party', op: 'in', values: ['c5'] }, { field: 'makerRole', op: 'in', values: ['sales'] }] }] },
      levels: [{ name: '', need: 'any', roles: ['finance'], users: [ids.arjun], groups: [GRP], escalateAfterHours: 4, escalateToUser: ids.layla }] }],
    notifications: [{ event: 'invoice.posted', maker: true, approvers: false, roles: ['finance'], users: [ids.aisha], channels: ['inapp'] }],
  }
  await ok(call('PUT', `${T}/draft`, OWN, { definition: DEF })); await ok(call('POST', `${T}/publish`, OWN, { note: 'full setup' }))
})
after(async () => teardown?.())

test('the file holds the setup and the names it points at, and no e-mail addresses; only an administrator may take it', async () => {
  const v = (await tpl()).live
  for (const c of [FIN, SAL]) await refused(call('GET', `${T}/versions/${v.id}/file`, c), 403, /administrator/)
  assert.equal((await call('GET', `${T}/versions/nope/file`, OWN)).statusCode, 404)
  FILE = await ok(call('GET', `${T}/versions/${v.id}/file`, OWN))
  assert.equal(FILE.format, 'profix-workflow'); assert.equal(FILE.flow, 'sales'); assert.equal(FILE.versionNo, 2)
  assert.deepEqual(FILE.definition, v.definition)
  assert.equal(FILE.names.user[ids.arjun!], 'Arjun Menon'); assert.equal(FILE.names.group[GRP], 'Credit team'); assert.ok(FILE.names.branch['BR-SHJ']); assert.ok(FILE.names.party.c5); assert.ok(FILE.names.warehouse['WH-DXB-MAIN'])
  assert.doesNotMatch(JSON.stringify(FILE), /@|marwa/i)
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM audit_log WHERE action='export' AND entity='process_version'`)).rows[0].n, 1)
})

test('read back in the same company it gives the same setup, and saves nothing', async () => {
  await refused(read(FILE, {}, FIN), 403, /administrator/); await refused(read(FILE, {}, SAL), 403, /administrator/)
  const r = await ok(read(FILE))
  assert.deepEqual(r.definition, FILE.definition); assert.deepEqual(r.missing, []); assert.deepEqual(r.matched, []); assert.equal(r.from.versionNo, 2)
  const t = await tpl(); assert.equal(t.draft, null); assert.equal(t.live.versionNo, 2)
})

test('ids from another company are matched by name; what has no match is asked for, and may be left out', async () => {
  // as another company would send it: other ids, one person and one branch this company does not have
  let s = JSON.stringify(FILE); for (const [a, b] of [[ids.arjun, 'u-other-1'], [ids.layla, 'u-other-2'], [GRP, 'g-other'], ['BR-SHJ', 'BR-X'], ['"c5"', '"p-other"']] as [string, string][]) s = s.replaceAll(a, b)
  const f = JSON.parse(s) as Row; f.names.user['u-other-2'] = 'Someone Else'; f.names.branch['BR-X'] = 'Muscat'
  const r = await ok(read(f))
  assert.equal(r.definition, null)
  assert.deepEqual((r.missing as Row[]).map(m => [m.kind, m.name, m.where]).sort(), [['branch', 'Muscat', ['Large orders']], ['user', 'Someone Else', ['Large orders']]])
  assert.ok((r.matched as Row[]).some(m => m.name === 'Arjun Menon')); assert.ok((r.matched as Row[]).some(m => m.name === 'Credit team'))
  const done = await ok(read(f, { 'user:u-other-2': ids.mariam, 'branch:BR-X': '' }))
  const rule = done.definition.approvals[0]
  assert.equal(rule.levels[0].escalateToUser, ids.mariam); assert.deepEqual(rule.levels[0].users, [ids.arjun]); assert.deepEqual(rule.levels[0].groups, [GRP]); assert.deepEqual(rule.conditions.branchIds, ['BR-DXB'])
  assert.deepEqual(rule.when.items[1].items[0].values, ['c5'])
  await refused(read(f, { 'user:u-other-2': 'nobody', 'branch:BR-X': '' }), 400, /does not exist/)
  // leaving out the only person an approval goes on to is refused by the same checks as the screen
  await refused(read(f, { 'user:u-other-2': '', 'branch:BR-X': '' }), 400, /escalates to/)
})

test('a role with the same id but another name is asked for, with a suggestion; someone who left is asked for too', async () => {
  const f = structuredClone(FILE); f.names.role.finance = 'Treasury'
  const r = await ok(read(f)); assert.deepEqual((r.missing as Row[]).map(m => [m.kind, m.name, m.suggest]), [['role', 'Treasury', 'finance']]); assert.deepEqual(r.missing[0].where, ['Large orders', 'Notifications'])
  await owner.query('UPDATE app_user SET active=false WHERE id=$1', [ids.aisha])
  const l = await ok(read(FILE)); assert.deepEqual((l.missing as Row[]).map(m => [m.kind, m.name]), [['user', 'Aisha Karim']]); assert.equal((await ok(read(FILE, { [`user:${ids.aisha}`]: '' }))).definition.notifications[0].users.length, 0)
  await owner.query('UPDATE app_user SET active=true WHERE id=$1', [ids.aisha])
})

test('a wrong or changed file is refused in plain words; another flow is named; a department leaves the order of documents out', async () => {
  for (const bad of [null, 'text', {}, { ...FILE, formatVersion: 2 }, { ...FILE, extra: 1 }, { ...FILE, definition: { steps: { invoice: 'disabled' } } }, { ...FILE, definition: { rules: { run: 'x' } } }]) await refused(read(bad), 400, /not a workflow file/)
  await refused(read(FILE, {}, OWN, 'pt-purchase'), 400, /Sales workflow/)
  const d = (await ok(call('POST', '/process/templates', OWN, { flow: 'sales', scopeKind: 'department', department: 'Projects' }))).id
  const r = await ok(read(FILE, {}, OWN, d)); assert.equal(r.definition.rules.saleOrder, undefined); assert.equal(r.definition.rules.creditLimit, 'approval'); assert.match(r.notes[0], /left out/)
  await ok(call('PUT', `/process/templates/${d}/draft`, OWN, { definition: r.definition }))
})
