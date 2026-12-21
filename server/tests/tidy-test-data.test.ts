import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { createCompany } from '../src/company.js'
import { testLook } from '../src/tidy.js'
import { setup, login } from './helpers.js'

/* Report step 7 (21 Dec): the Owner tidies test branches and users out of a company shown to clients.
   Nothing is deleted: a branch gets a proper name, a user is switched off. A dry run changes nothing; the real run
   changes everything it showed or nothing at all; every change is in the Audit Log. Runs in its own new company. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
const PW = 'Ledger-river-2026', CO = 'tidy-co'
let BOSS = '', MARWA_OWNER = '', FIN = ''
const req = (method: 'GET' | 'POST', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const ids = { qa: '', tester: '', real: '', owner2: '' }

before(async () => {
  ({ app, owner, teardown } = await setup())
  MARWA_OWNER = await login(app, 'layla@marwacoast.example')
  FIN = await login(app, 'arjun@marwacoast.example')
  await createCompany(owner, { id: CO, name: 'Tidy Trading', owner: { email: `boss@${CO}.example`, name: 'Boss', password: PW } })
  for (const [id, code, name, city] of [['BR-DXB', 'DXB', 'Dubai Main', 'Dubai'], ['BR-NEWDELMON', 'NEWDELMON', 'NEWDELMON', ''], ['BR-QA1', 'QA1', 'QA Test Branch', 'Sharjah']])
    await owner.query('INSERT INTO branch (company_id, id, code, name, city) VALUES ($1,$2,$3,$4,$5)', [CO, id, code, name, city])
  await owner.query(`INSERT INTO warehouse (company_id, id, code, name, branch_id) VALUES ($1,'WH-DXB','DXB-MAIN','Dubai main store','BR-DXB')`, [CO])
  BOSS = await login(app, `boss@${CO}.example`, PW)
  for (const [key, email, name, roleId] of <[keyof typeof ids, string, string, string][]>[['qa', 'qa.user@tidy-co.example', 'QA User', 'sales'], ['tester', 'tester2@example.com', 'Rania Haddad', 'finance'],
    ['real', 'omar@tidy-co.example', 'Omar Farouk', 'warehouse'], ['owner2', 'test.owner@tidy-co.example', 'Test Owner', 'owner']]) {
    const u = await ok(req('POST', '/api/users', BOSS, { email, name, roleId, branches: ['BR-DXB'], password: PW }))
    ids[key] = u.id
  }
})
after(async () => teardown?.())

test('a name, code or sign-in that looks like a test is found by whole words, never inside a real word', () => {
  assert.match(testLook('QA Test Branch') ?? '', /"qa"/)
  assert.match(testLook('Rania Haddad', 'tester2@example.com') ?? '', /example\.com/)
  assert.match(testLook('qa.user@tidy-co.example') ?? '', /qa/)
  assert.match(testLook('QAUser2') ?? '', /qa/)
  assert.match(testLook('test_user') ?? '', /test/)
  assert.match(testLook('12345') ?? '', /digits/)
  assert.match(testLook('aaaa') ?? '', /repeated/)
  for (const real of ['Contest Trading', 'Latest Supplies', 'Qasim Ali', 'Dubai Main', 'Barsha', 'Omar Farouk', 'omar@tidy-co.example', 'NEWDELMON'])
    assert.equal(testLook(real), null, real)
})

test('the Owner sees every branch and user, the test-looking ones first with the reason; no one else may look or change', async () => {
  const r = await ok(req('GET', '/api/tidy/review', BOSS))
  assert.equal(r.branches[0].id, 'BR-QA1')
  assert.match(r.branches[0].looksTest, /qa/i)
  assert.deepEqual(r.branches.map((b: { id: string }) => b.id).sort(), ['BR-DXB', 'BR-NEWDELMON', 'BR-QA1'])
  const dxb = r.branches.find((b: { id: string }) => b.id === 'BR-DXB')
  assert.deepEqual([dxb.warehouses, dxb.users, dxb.looksTest], [1, 4, null])
  const flagged = r.users.filter((u: { looksTest: string | null }) => u.looksTest).map((u: { id: string }) => u.id).sort()
  assert.deepEqual(flagged, [ids.owner2, ids.qa, ids.tester].sort())
  const me = r.users.find((u: { you: boolean }) => u.you)
  assert.equal(me.name, 'Boss')
  assert.equal((await req('GET', '/api/tidy/review', FIN)).statusCode, 403)
  assert.equal((await req('POST', '/api/tidy/apply', FIN, { renames: [], switchOff: [], dryRun: true })).statusCode, 403)
})

test('a dry run says exactly what would change, and why some cannot, and changes nothing', async () => {
  const before = (await owner.query(`SELECT (SELECT count(*) FROM audit_log WHERE company_id=$1)::int AS a, (SELECT string_agg(name, ',' ORDER BY id) FROM branch WHERE company_id=$1) AS b,
    (SELECT count(*) FROM app_user WHERE company_id=$1 AND active)::int AS u`, [CO])).rows[0]
  const marwaUser = (await owner.query(`SELECT id FROM app_user WHERE company_id='marwa' LIMIT 1`)).rows[0].id
  const bossId = (await owner.query(`SELECT id FROM app_user WHERE company_id=$1 AND email=$2`, [CO, `boss@${CO}.example`])).rows[0].id
  const r = await ok(req('POST', '/api/tidy/apply', BOSS, {
    renames: [{ branchId: 'BR-NEWDELMON', name: 'Deira Showroom' }, { branchId: 'BR-QA1', name: 'Dubai Main' }, { branchId: 'BR-DXB', name: 'Dubai Main' }, { branchId: 'BR-DUBAI', name: 'Somewhere' }],
    switchOff: [ids.qa, bossId, marwaUser], dryRun: true }))
  const why = Object.fromEntries(r.steps.map((s: { id: string; refused?: string }) => [s.id, s.refused ?? 'ok']))
  assert.equal(why['BR-NEWDELMON'], 'ok')
  assert.equal(why['BR-QA1'], 'Another branch has this name.')
  assert.equal(why['BR-DXB'], 'The new name is the same as the old one.')
  assert.equal(why['BR-DUBAI'], 'This branch is not in this company.')
  assert.equal(why[ids.qa], 'ok')
  assert.equal(why[bossId], 'You cannot switch yourself off.')
  assert.equal(why[marwaUser], 'This user is not in this company.', 'another company\'s user is never touched')
  assert.equal(r.changes, 2)
  const nb = r.steps.find((s: { id: string }) => s.id === 'BR-NEWDELMON')
  assert.deepEqual([nb.from, nb.to, nb.label], ['NEWDELMON', 'Deira Showroom', 'NEWDELMON'])
  const after = (await owner.query(`SELECT (SELECT count(*) FROM audit_log WHERE company_id=$1)::int AS a, (SELECT string_agg(name, ',' ORDER BY id) FROM branch WHERE company_id=$1) AS b,
    (SELECT count(*) FROM app_user WHERE company_id=$1 AND active)::int AS u`, [CO])).rows[0]
  assert.deepEqual(after, before)
})

test('if anything cannot be done, the real run changes nothing at all', async () => {
  const bossId = (await owner.query(`SELECT id FROM app_user WHERE company_id=$1 AND email=$2`, [CO, `boss@${CO}.example`])).rows[0].id
  const r = await req('POST', '/api/tidy/apply', BOSS, { renames: [{ branchId: 'BR-NEWDELMON', name: 'Deira Showroom' }], switchOff: [bossId], dryRun: false })
  assert.equal(r.statusCode, 409)
  assert.match(r.json().message ?? r.body, /Nothing was changed/)
  assert.equal((await owner.query(`SELECT name FROM branch WHERE company_id=$1 AND id='BR-NEWDELMON'`, [CO])).rows[0].name, 'NEWDELMON')
})

test('the real run renames the branch and switches the test users off, signs them out, deletes nothing, and writes each change to the Audit Log', async () => {
  await login(app, 'qa.user@tidy-co.example', PW)
  const sessions = async () => (await owner.query(`SELECT count(*)::int AS n FROM session WHERE company_id=$1 AND user_id=$2`, [CO, ids.qa])).rows[0].n
  assert.ok(await sessions() > 0, 'the QA user is signed in')
  const counts = async () => (await owner.query(`SELECT (SELECT count(*) FROM branch WHERE company_id=$1)::int AS b, (SELECT count(*) FROM app_user WHERE company_id=$1)::int AS u,
    (SELECT count(*) FROM warehouse WHERE company_id=$1)::int AS w, (SELECT count(*) FROM user_branch WHERE company_id=$1)::int AS ub`, [CO])).rows[0]
  const before = await counts()
  const r = await ok(req('POST', '/api/tidy/apply', BOSS, { renames: [{ branchId: 'BR-NEWDELMON', name: 'Deira Showroom' }, { branchId: 'BR-QA1', name: 'Sharjah Branch' }], switchOff: [ids.qa, ids.tester], dryRun: false }))
  assert.equal(r.changes, 4)
  assert.deepEqual(await counts(), before, 'no branch, user, store or access row is deleted')
  const b = (await owner.query(`SELECT id, code, name, active FROM branch WHERE company_id=$1 ORDER BY id`, [CO])).rows
  assert.deepEqual(b.map(x => [x.id, x.code, x.name, x.active]), [['BR-DXB', 'DXB', 'Dubai Main', true], ['BR-NEWDELMON', 'NEWDELMON', 'Deira Showroom', true], ['BR-QA1', 'QA1', 'Sharjah Branch', true]])
  const u = (await owner.query(`SELECT id, active FROM app_user WHERE company_id=$1`, [CO])).rows
  const active = Object.fromEntries(u.map(x => [x.id, x.active]))
  assert.deepEqual([active[ids.qa], active[ids.tester], active[ids.real], active[ids.owner2]], [false, false, true, true])
  assert.equal(await sessions(), 0, 'a switched-off user is signed out at once')
  const log = (await owner.query(`SELECT entity, entity_id, before, after FROM audit_log WHERE company_id=$1 AND after->>'via' = 'Tidy test branches and users' ORDER BY entity, entity_id`, [CO])).rows
  assert.equal(log.length, 4)
  const nb = log.find(x => x.entity_id === 'BR-NEWDELMON')
  assert.deepEqual([nb.before.name, nb.after.name], ['NEWDELMON', 'Deira Showroom'])
  assert.deepEqual(log.filter(x => x.entity === 'user').map(x => [x.before.active, x.after.active]), [[true, false], [true, false]])
  // the Owner can switch a user back on as before, in Users & Roles
  await ok(app.inject({ method: 'PATCH', url: `/api/users/${ids.tester}`, payload: { active: true }, headers: { cookie: BOSS } }))
  assert.equal((await owner.query(`SELECT active FROM app_user WHERE company_id=$1 AND id=$2`, [CO, ids.tester])).rows[0].active, true)
})

test('a second Owner can be switched off but never the signed-in one, so an active Owner always remains', async () => {
  const r = await ok(req('POST', '/api/tidy/apply', BOSS, { switchOff: [ids.owner2], dryRun: true }))
  assert.equal(r.steps[0].refused, undefined)
  await ok(req('POST', '/api/tidy/apply', BOSS, { switchOff: [ids.owner2], dryRun: false }))
  const again = await ok(req('POST', '/api/tidy/apply', BOSS, { switchOff: [ids.owner2], dryRun: true }))
  assert.equal(again.steps[0].refused, 'Already switched off.')
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM app_user WHERE company_id=$1 AND role_id='owner' AND active`, [CO])).rows[0].n, 1)
})

test('the sample company and its Owner are untouched by another company\'s tidy-up', async () => {
  const r = await ok(req('GET', '/api/tidy/review', MARWA_OWNER))
  assert.ok(r.branches.every((b: { id: string }) => !['BR-NEWDELMON', 'BR-QA1'].includes(b.id)))
  assert.ok(r.users.every((u: { name: string }) => u.name !== 'QA User'))
})
