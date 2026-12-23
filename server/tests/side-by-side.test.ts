import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login, PW } from './helpers.js'

/* Workflow Studio 2C: approvals asked at the same time. Each side has its own approvers, number, late time and reassignment; the
   document goes on when the last side has approved, and one refusal on any side ends it. People as in workflow-approvers.test.ts. */

let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = '', BM = '', SAL2 = '', FIN2 = '', OWN2 = ''
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' | 'DELETE' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (p: ReturnType<typeof send>) => { const r = await p; assert.equal(r.statusCode, 200, r.body); return r.json() as Row }
const refused = async (p: ReturnType<typeof send>, status: number, re?: RegExp) => { const r = await p; assert.equal(r.statusCode, status, r.body); if (re) assert.match((r.json() as Row).message, re) }
const ids: Record<string, string> = {}
let company = ''

before(async () => {
  ({ app, db, owner, teardown } = await setup() as never)
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['sara', 'Sara Nasser', 'sales', ['BR-SHJ']], ['nadia', 'Nadia Aziz', 'finance', 'all'], ['huda', 'Huda Saleh', 'owner', 'all']] as const) {
    const r = await ok(send('/api/users', { email: `${u}@marwacoast.example`, name, roleId, branches, password: PW }, OWN))
    await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [r.id])
  }
  for (const u of (await get('/api/users', OWN)).json() as Row[]) ids[String(u.email).split('@')[0]!] = u.id
  company = (await owner.query('SELECT company_id FROM app_user WHERE id=$1', [ids.layla])).rows[0].company_id;
  [BM, SAL2, FIN2, OWN2] = await Promise.all(['omar', 'sara', 'nadia', 'huda'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string, string]
  await ok(get('/api/process/setup', OWN) as never) // opening Process Setup creates the default setups
})
after(async () => { await teardown?.() })

const draft = (definition: object, flow = 'sales') => send(`/api/process/templates/pt-${flow}/draft`, { definition }, OWN, 'PUT')
const publish = async (definition: object, flow = 'sales') => { await ok(draft(definition, flow)); await ok(send(`/api/process/templates/pt-${flow}/publish`, { note: 'test setup' }, OWN)) }
const rule = (levels: object[], extra: object = {}) => ({ approvals: [{ id: 'r1', name: 'Test rule', gate: 'sales_order.confirm', conditions: {}, levels, ...extra }] })
const so = (cookie = SAL, qty = 20, wh = 'WH-DXB-MAIN', customerId = 'c5') => ok(send('/api/sales-orders', { customerId, wh, lines: [{ sku: 'LED-12', qty }] }, cookie))
const see = async (id: string, cookie: string) => (await get(`/api/sales-orders/${id}`, cookie)).json() as Row
const ask = async (id: string, cookie = SAL) => { await ok(send('/api/approvals', { docType: 'sales_order', docId: id }, cookie)); return (await owner.query(`SELECT id FROM approval_request WHERE doc_id=$1 AND status='pending'`, [id])).rows[0].id as string }
const act = (rid: string, what: string, cookie: string, body: object = {}) => send(`/api/approvals/${rid}/${what}`, body, cookie)
const people = (b: object, c = OWN) => send('/api/process/people', b, c, 'PUT')

const stage = async (rid: string) => (await owner.query('SELECT status, current_level, sides, escalated FROM approval_request WHERE id=$1', [rid])).rows[0] as Row
const told = async (id: string, u: string) => Number((await owner.query(`SELECT count(*) FROM notification WHERE doc_id=$1 AND user_id=$2 AND event='approval.requested'`, [id, ids[u]])).rows[0].count)
const box = async (which: string, cookie: string, docId: string) => ((await get(`/api/approvals/tasks?box=${which}`, cookie)).json() as Row).rows.find((r: Row) => r.docId === docId) as Row | undefined

test('two sides: both are told at once, either may go first, and the document moves on only after the last of them', async () => {
  await publish(rule([{ roles: ['finance'] }, { positions: ['branch_manager'], with: true }, { roles: ['owner'] }]))
  await people({ branches: [{ id: 'BR-DXB', managerId: ids.omar }] })
  for (const [first, second, left] of [[FIN, BM, /^Branch manager \(Omar Farouk\)$/i], [BM, FIN, /^Finance/]] as const) {
    const d = await so()
    assert.match(d.approval.message, /Needs Finance.* and Branch manager \(Omar Farouk\) approval/i); assert.equal(d.approval.levels, 2)
    const rid = await ask(d.id)
    for (const u of ['arjun', 'nadia', 'omar']) assert.equal(await told(d.id, u), 1, u)
    assert.equal(await told(d.id, 'layla'), 0, 'the next level is not told yet')
    let v = await see(d.id, SAL)
    assert.match(v.approval.message, /Waiting for Finance.* and Branch manager.* \(level 1 of 2\)/i); assert.equal(v.approval.sides.length, 2); assert.deepEqual(v.actions.includes('approve'), false)
    for (const c of [FIN, FIN2, BM]) assert.ok((await see(d.id, c)).actions.includes('approve'))
    assert.ok(!(await see(d.id, OWN)).actions.includes('approve'))
    await refused(act(rid, 'approve', OWN), 403)
    const r = await ok(act(rid, 'approve', first)); assert.equal(r.status, 'pending'); assert.match(r.waitingFor, left); assert.equal(r.level, 1)
    v = await see(d.id, first)
    assert.ok(!v.actions.includes('approve'), 'the button goes once this side has decided'); assert.match(v.approval.message, /Already approved: /); assert.match(v.approval.waitingFor, left)
    assert.deepEqual(v.approval.sides.map((s: Row) => s.done).sort(), [false, true])
    await refused(act(rid, 'approve', first), 409, /already decided/)
    if (first === FIN) { await refused(act(rid, 'approve', FIN2), 403); assert.equal(await box('mine', FIN2, d.id), undefined) }
    await refused(send(`/api/sales-orders/${d.id}/confirm`, {}, SAL), 409)
    assert.equal(await told(d.id, 'layla'), 0)
    const r2 = await ok(act(rid, 'approve', second)); assert.equal(r2.level, 2); assert.equal(r2.waitingFor, undefined)
    assert.equal(await told(d.id, 'layla'), 1); assert.deepEqual((await stage(rid)).sides, {}); assert.equal((await stage(rid)).current_level, 3)
    assert.match((await see(d.id, SAL)).approval.message, /Waiting for Owner approval .*\(level 2 of 2\)/)
    assert.equal((await ok(act(rid, 'approve', OWN))).status, 'approved')
    const row = (await box('sent', SAL, d.id))!
    assert.deepEqual(row.steps.map((s: Row) => s.level), [1, 1, 2]); assert.ok(row.steps[0].side && row.steps[1].side && !row.steps[2].side)
    assert.ok((await see(d.id, SAL)).actions.includes('confirm')); await ok(send(`/api/sales-orders/${d.id}/confirm`, {}, SAL))
  }
})

test('at the end of a rule, and three at once: approved only with the last; both pressing together count once each', async () => {
  await publish(rule([{ roles: ['owner'] }, { roles: ['finance'] }, { users: [ids.omar], with: true }, { roles: ['hr'], with: true }]))
  const d = await so(), rid = await ask(d.id)
  await ok(act(rid, 'approve', OWN))
  const all = await Promise.all([act(rid, 'approve', FIN), act(rid, 'approve', BM), act(rid, 'approve', HR)])
  assert.deepEqual(all.map(r => r.statusCode), [200, 200, 200]); assert.equal(all.filter(r => (r.json() as Row).status === 'approved').length, 1)
  assert.equal((await stage(rid)).status, 'approved')
  const e = await so(), r2 = await ask(e.id); await ok(act(r2, 'approve', OWN))
  const same = await Promise.all([act(r2, 'approve', FIN), act(r2, 'approve', FIN2)])
  assert.deepEqual(same.map(r => r.statusCode).sort(), [200, 403], 'one Finance user is enough')
})

test('a refusal on any side ends the request for everyone; sent again it starts with nothing approved', async () => {
  await publish(rule([{ roles: ['finance'] }, { users: [ids.omar], with: true }]))
  for (const [what, status] of [['reject', 'rejected'], ['send-back', 'sent_back']] as const) {
    const d = await so(), rid = await ask(d.id)
    await ok(act(rid, 'approve', FIN))
    await refused(act(rid, what, BM), 400)
    assert.equal((await ok(act(rid, what, BM, { reason: 'price is too low' }))).status, status)
    await refused(act(rid, 'approve', FIN2), 409)
    assert.equal(await box('mine', FIN2, d.id), undefined); assert.ok(await box('returned', SAL, d.id))
    const again = await ask(d.id), v = await see(d.id, SAL)
    assert.deepEqual(v.approval.sides.map((s: Row) => s.done), [false, false]); assert.ok((await see(d.id, FIN)).actions.includes('approve'))
    await ok(act(again, 'withdraw', SAL)); await refused(act(again, 'approve', FIN), 409)
  }
})

test('each side keeps its own rule: all of them on one, at least two on the other', async () => {
  await publish(rule([{ roles: ['finance', 'hr'], need: 'all' }, { users: [ids.omar, ids.huda, ids.layla], need: 'min', min: 2, with: true }]))
  const d = await so(), rid = await ask(d.id)
  await ok(act(rid, 'approve', FIN)); await refused(act(rid, 'approve', FIN2), 409, /colleague/)
  await ok(act(rid, 'approve', BM)); assert.match((await see(d.id, SAL)).approval.message, /1 approved so far/)
  assert.deepEqual((await stage(rid)).sides, {})
  await ok(act(rid, 'approve', HR)); assert.ok((await stage(rid)).sides['1'].done)
  await refused(act(rid, 'approve', BM), 409)
  assert.equal((await ok(act(rid, 'approve', OWN2))).status, 'approved')
})

test('one person on both sides: once for both, or two people where the rule asks for different ones', async () => {
  const both = [{ roles: ['finance'] }, { users: [ids.arjun], with: true }]
  await publish(rule(both))
  let d = await so(), rid = await ask(d.id)
  assert.equal((await ok(act(rid, 'approve', FIN))).status, 'approved', 'one press gives both')
  assert.equal(Number((await owner.query('SELECT count(*) FROM approval_step WHERE request_id=$1', [rid])).rows[0].count), 2)
  await publish(rule(both, { separate: true }))
  d = await so(); rid = await ask(d.id)
  // only Arjun can give the second, so his counts there and Finance stays open for Nadia
  assert.equal((await ok(act(rid, 'approve', FIN))).status, 'pending'); assert.ok((await stage(rid)).sides['2'].done)
  assert.ok(!(await see(d.id, FIN)).actions.includes('approve')); await refused(act(rid, 'approve', FIN), 409)
  assert.equal((await ok(act(rid, 'approve', FIN2))).status, 'approved')
  // nobody else is left for the other side: the Owners take it, and are told
  await publish(rule([{ users: [ids.arjun] }, { users: [ids.arjun], with: true }], { separate: true }))
  d = await so(); rid = await ask(d.id); assert.equal(await told(d.id, 'layla'), 0)
  await ok(act(rid, 'approve', FIN)); assert.equal(await told(d.id, 'layla'), 1); assert.equal(await told(d.id, 'arjun'), 1)
  assert.equal((await ok(act(rid, 'approve', OWN))).status, 'approved')
})

test('late on one side only: that side escalates, the other keeps its time', async () => {
  await publish(rule([{ roles: ['finance'], escalateAfterHours: 2, escalateToRole: 'owner' }, { users: [ids.omar], escalateAfterHours: 48, escalateToRole: 'hr', with: true }]))
  const d = await so(), rid = await ask(d.id)
  await owner.query(`UPDATE approval_request SET level_started_at = now() - interval '3 hours' WHERE id=$1`, [rid])
  const mine = (await box('mine', OWN, d.id))!
  assert.ok(mine.overdue); assert.deepEqual(mine.sides.map((s: Row) => s.escalated), [true, false]); assert.equal(await box('mine', HR, d.id), undefined)
  assert.equal(Number((await owner.query(`SELECT count(*) FROM notification WHERE doc_id=$1 AND event='approval.escalated' AND user_id=$2`, [d.id, ids.layla])).rows[0].count), 1)
  await box('mine', OWN, d.id)
  assert.equal(Number((await owner.query(`SELECT count(*) FROM notification WHERE doc_id=$1 AND event='approval.escalated' AND user_id=$2`, [d.id, ids.layla])).rows[0].count), 1, 'once')
  assert.equal((await ok(act(rid, 'approve', OWN))).status, 'pending')
  assert.equal((await box('sent', SAL, d.id))!.overdue, false, 'the late side is given')
  await refused(act(rid, 'approve', OWN), 409)
  assert.equal((await ok(act(rid, 'approve', BM))).status, 'approved')
})

test('moving one side to another person leaves the other alone; the side must be named', async () => {
  await publish(rule([{ roles: ['finance'] }, { users: [ids.omar], with: true }], { separate: true }))
  const d = await so(), rid = await ask(d.id)
  const move = (b: object, c = OWN) => act(rid, 'reassign', c, { reason: 'on leave', ...b })
  await refused(move({ userId: ids.mariam }), 400, /which one/); await refused(move({ userId: ids.mariam, level: 3 }), 409); await refused(move({ userId: ids.mariam, level: 2 }, FIN), 403)
  assert.equal((await ok(move({ userId: ids.mariam, level: 2 }))).waitingFor, (await see(d.id, SAL)).approval.sides[1].who)
  assert.ok(!(await see(d.id, BM)).actions.includes('approve')); await refused(act(rid, 'approve', BM), 403)
  await ok(act(rid, 'approve', FIN))
  await refused(move({ userId: ids.nadia, level: 1 }), 409); await refused(move({ userId: ids.arjun }), 400, /already approved/)
  assert.equal((await ok(act(rid, 'approve', HR))).status, 'approved')
})

test('away: a delegate decides for one side; other branches do not see or decide it', async () => {
  await publish(rule([{ users: [ids.arjun] }, { users: [ids.omar], with: true }]))
  const day = new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10)
  await ok(send('/api/approvals/delegates', { userId: ids.arjun, delegateId: ids.nadia, from: day, to: day, note: '' }, OWN))
  const d = await so(), rid = await ask(d.id)
  assert.equal((await box('mine', FIN2, d.id))!.actingFor, 'Arjun Menon')
  await refused(act(rid, 'approve', WH), 404); await refused(act(rid, 'approve', SAL2), 404)
  await ok(act(rid, 'approve', FIN2)); assert.equal((await ok(act(rid, 'approve', BM))).status, 'approved')
  await owner.query('UPDATE approval_delegate SET active=false')
  // Sharjah: Omar cannot see that branch, so the Owner stands in for his side
  await publish(rule([{ roles: ['finance'] }, { users: [ids.omar], with: true }]))
  const s = await so(SAL2, 5, 'WH-SHJ'), r2 = await ask(s.id, SAL2)
  await refused(act(r2, 'approve', BM), 404); await ok(act(r2, 'approve', OWN)); assert.equal((await ok(act(r2, 'approve', FIN))).status, 'approved')
})

test('a journal held before it is posted waits for both sides too', async () => {
  await publish({ approvals: [{ id: 'j', name: 'Journals', gate: 'journal.post', conditions: {}, levels: [{ users: [ids.nadia] }, { roles: ['owner'], with: true }] }] }, 'books')
  const sim = await ok(send('/api/process/simulate', { flow: 'books', branchId: 'BR-DXB', amount: 10 }, OWN))
  assert.deepEqual(sim.gates.find((g: Row) => g.rule === 'Journals').levels.map((l: Row) => !!l.with), [false, true])
  const day = new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10), posted = async () => Number((await owner.query('SELECT count(*) FROM journal')).rows[0].count), n = await posted()
  const d = (await ok(send('/api/posting-drafts', { docType: 'journal', path: '/journals', payload: { branchId: 'BR-DXB', date: day, narration: 'Office rent', lines: [{ account: '6100', debit: '75.00', credit: '0' }, { account: '1110', debit: '0', credit: '75.00' }] }, form: {}, summary: {} }, FIN))).draft as Row
  await ok(send(`/api/posting-drafts/${d.id}/submit`, {}, FIN))
  const at = async (c: string) => (await get(`/api/posting-drafts/${d.id}`, c)).json() as Row
  let v = await at(FIN2); assert.ok(v.actions.includes('approve')); assert.equal(v.approval.sides.length, 2); assert.ok((await at(OWN)).actions.includes('approve')); assert.ok(!(await at(FIN)).actions.includes('approve'))
  await ok(act(v.approval.requestId, 'approve', FIN2)); v = await at(FIN2); assert.ok(!v.actions.includes('approve')); assert.match(v.approval.message, /Waiting for Owner approval.*Already approved: Nadia Aziz/)
  await send(`/api/posting-drafts/${d.id}/submit`, {}, FIN); assert.equal(await posted(), n, 'nothing in the books yet')
  assert.equal((await ok(act(v.approval.requestId, 'approve', OWN))).status, 'approved')
  await ok(send(`/api/posting-drafts/${d.id}/submit`, {}, FIN)); assert.equal(await posted(), n + 1)
})

test('what is refused in a setup, and the migration undone and applied again', async () => {
  await refused(draft(rule([{ roles: ['finance'], with: true }])), 400, /has none before it/)
  await refused(draft(rule([{ roles: ['finance'] }, { roles: ['hr'], with: 'yes' }])), 400)
  await refused(draft(rule([{ roles: ['finance'] }, ...Array.from({ length: 5 }, () => ({ roles: ['hr'], with: true }))])), 400)
  const root = new URL('../', import.meta.url), undo = readFileSync(new URL('db/undo/173_side_by_side_approvals_undo.sql', root), 'utf8').replace(/^\s*(BEGIN|COMMIT);/gm, '')
  const c = await owner.connect()
  const go = async () => { await c.query('BEGIN'); try { await c.query(undo); await c.query(readFileSync(new URL('migrations/173_side_by_side_approvals.sql', root), 'utf8')) } finally { await c.query('ROLLBACK') } }
  try {
    await assert.rejects(go(), /at the same time/)
    await publish(rule([{ roles: ['finance'] }])); await publish({}, 'books')
    await c.query(`UPDATE process_version SET status='retired' WHERE company_id <> $1`, [company])
    await c.query(`UPDATE approval_request SET status='cancelled' WHERE status='pending'`); await go()
  } finally { c.release() }
})
