import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { withCompany, withTx, type Db } from '../src/db.js'
import { publishDue } from '../src/process/versions.js'
import { setup, login } from './helpers.js'

/* Workflow Studio 2G: a draft published at a set date and time. Until then nothing changes; at the time it goes live once,
   under the name of the person who set it, if that person may still do it and the setup still passes every check. */

let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', CO = '', LAYLA = ''
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = async (url: string, cookie: string) => (await app.inject({ method: 'GET', url: '/api' + url, headers: { cookie } })).json() as Row
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' | 'DELETE' = 'POST') => app.inject({ method, url: '/api' + url, payload, headers: { cookie } })
const ok = async (p: ReturnType<typeof send>) => { const r = await p; assert.equal(r.statusCode, 200, r.body); return r.json() as Row }
const refused = async (p: ReturnType<typeof send>, status: number, re: RegExp) => { const r = await p; assert.equal(r.statusCode, status, r.body); assert.match((r.json() as Row).message, re) }
const T = '/process/templates/pt-sales'
const hours = (h: number) => new Date(Date.now() + h * 3_600_000)
const tpl = async (id = 'pt-sales') => ((await get('/process/setup', OWN)).templates as Row[]).find(t => t.id === id)!
const run = (at?: Date) => withCompany(db, CO, tx => publishDue(tx, CO, at))
const due = async () => (await withTx(db, tx => tx.query<{ id: string }>('SELECT process_companies_due() AS id'))).rows.map(r => r.id)
const rule = (roles = ['finance']) => ({ id: 'r1', name: 'Large orders', gate: 'sales_order.confirm', conditions: { amountFrom: 100 }, levels: [{ roles }] })
const draft = (definition: object, id = 'pt-sales') => ok(send(`/process/templates/${id}/draft`, { definition }, OWN, 'PUT'))
const order = async () => ok(send('/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 20 }] }, SAL))

before(async () => {
  ({ app, db, owner, teardown } = await setup());
  [OWN, FIN, SAL] = await Promise.all(['layla', 'arjun', 'aisha'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string]
  const u = (await owner.query(`SELECT id, company_id FROM app_user WHERE email='layla@marwacoast.example'`)).rows[0]; LAYLA = u.id; CO = u.company_id; await get('/process/setup', OWN)
})
after(async () => teardown?.())

test('setting a time: only an administrator, only with a draft, only a time to come within a year, and with a note', async () => {
  const good = { note: 'from January', at: hours(5).toISOString() }
  await refused(send(`${T}/schedule`, good, OWN), 409, /nothing to publish/)
  await draft({ approvals: [rule()] })
  for (const c of [FIN, SAL]) { await refused(send(`${T}/schedule`, good, c), 403, /administrator/); await refused(send(`${T}/schedule`, {}, c, 'DELETE'), 403, /administrator/) }
  await refused(send(`${T}/schedule`, { ...good, at: hours(-1).toISOString() }, OWN), 400, /still to come/)
  await refused(send(`${T}/schedule`, { ...good, at: hours(24 * 400).toISOString() }, OWN), 400, /next year/)
  assert.equal((await send(`${T}/schedule`, { ...good, at: 'tomorrow' }, OWN)).statusCode, 400)
  assert.equal((await send(`${T}/schedule`, { ...good, note: 'x' }, OWN)).statusCode, 400)
  await refused(send(`${T}/schedule`, {}, OWN, 'DELETE'), 409, /No time is set/)
})

test('while the time is set the draft is held: it cannot be changed, restored over or discarded, and nothing is live yet', async () => {
  await ok(send(`${T}/schedule`, { note: 'from January', at: hours(5).toISOString() }, OWN))
  const t = await tpl()
  assert.equal(t.draft.publishFor, 'Layla Haddad'); assert.ok(t.draft.publishAt); assert.equal(t.live.versionNo, 1)
  await refused(send(`${T}/draft`, { definition: {} }, OWN, 'PUT'), 409, /set to publish/)
  await refused(send(`${T}/restore`, { versionId: t.live.id }, OWN), 409, /set to publish/)
  await refused(send(`${T}/draft`, {}, OWN, 'DELETE'), 409, /set to publish/)
  assert.deepEqual(await due(), []); assert.equal(await run(), 0)
  assert.ok((await order()).actions.includes('confirm'), 'before the time the order needs no approval')
  // the time can be moved, and cancelled: the draft stays and can be changed again
  await ok(send(`${T}/schedule`, { note: 'from February', at: hours(8).toISOString() }, OWN))
  await ok(send(`${T}/schedule`, {}, OWN, 'DELETE'))
  const after = await tpl(); assert.equal(after.draft.publishAt, null); assert.equal(after.draft.definition.approvals.length, 1)
  await draft({ approvals: [rule()] })
})

test('at the time it goes live once, under the name of the person who set it; a document already started keeps its setup', async () => {
  const old = await order()
  await ok(send(`${T}/schedule`, { note: 'from January', at: hours(5).toISOString() }, OWN))
  // two servers at once: one of them publishes
  const n = await Promise.all([run(hours(6)), run(hours(6))])
  assert.equal(n[0]! + n[1]!, 1)
  const t = await tpl()
  assert.equal(t.live.versionNo, 2); assert.equal(t.draft, null); assert.equal(t.live.publishedBy, 'Layla Haddad'); assert.equal(t.live.note, 'from January'); assert.equal(t.live.publishAt, null)
  const o = await order(); assert.equal(o.approval.status, 'required'); assert.ok(!o.actions.includes('confirm'))
  assert.ok(old.id)
  const log = (await owner.query(`SELECT user_id, after FROM audit_log WHERE entity='process_version' AND action='publish' ORDER BY id DESC LIMIT 1`)).rows[0]
  assert.equal(log.user_id, LAYLA); assert.ok(log.after.setFor)
  const bell = (await get('/notifications', OWN)).rows as Row[]
  assert.equal(bell.filter(x => x.event === 'setup.scheduled' && /version 2 is live/.test(x.title)).length, 1)
})

test('the timer finds it by the clock, and opening the screen does too', async () => {
  await draft({})
  await ok(send(`${T}/schedule`, { note: 'back again', at: hours(5).toISOString() }, OWN))
  await owner.query(`UPDATE process_version SET publish_at=now() - interval '1 minute' WHERE status='draft' AND publish_at IS NOT NULL`)
  assert.deepEqual(await due(), [CO])
  assert.equal((await tpl()).live.versionNo, 3); assert.deepEqual(await due(), [])
})

test('it is not published when the person may no longer do it, the setup no longer passes, or the time is long past; the reason is told', async () => {
  const uid = (await ok(send('/users', { email: 'adam@marwacoast.example', name: 'Adam Noor', roleId: 'owner', branches: ['BR-DXB'], password: 'Profix-test-2026' }, OWN))).id
  await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [uid]); const ADAM = await login(app, 'adam@marwacoast.example')
  const tryIt = async (cookie: string, spoil: () => Promise<unknown>, at: Date, why: RegExp) => {
    await draft({ approvals: [rule()] }); await ok(send(`${T}/schedule`, { note: 'will not go', at: hours(5).toISOString() }, cookie)); await spoil()
    assert.equal(await run(at), 0)
    const t = await tpl(); assert.equal(t.live.versionNo, 3); assert.equal(t.draft.publishAt, null); assert.match(t.draft.problem, why)
  }
  await tryIt(ADAM, () => owner.query(`UPDATE app_user SET role_id='sales' WHERE id=$1`, [uid]), hours(6), /may no longer change/)
  await owner.query(`UPDATE app_user SET role_id='owner', active=false WHERE id=$1`, [uid])
  await tryIt(OWN, () => Promise.resolve(), hours(48), /more than a day ago/)
  await tryIt(OWN, () => owner.query(`UPDATE process_version SET definition=jsonb_set(definition, '{approvals,0,levels,0,roles}', '["gone"]') WHERE status='draft' AND publish_at IS NOT NULL`), hours(6), /does not exist/)
  const bell = (await get('/notifications', OWN)).rows as Row[]
  assert.equal(bell.filter(x => /was not published/.test(x.title)).length, 2)
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM audit_log WHERE action='publish_failed'`)).rows[0].n, 3)
  // saving the draft again clears the reason
  await draft({}); assert.equal((await tpl()).draft.problem, '')
})

test('publishing now does not wait for the time; a branch setup has its own time', async () => {
  await ok(send(`${T}/schedule`, { note: 'later', at: hours(5).toISOString() }, OWN))
  await ok(send(`${T}/publish`, { note: 'now after all' }, OWN))
  assert.equal(await run(hours(6)), 0); assert.equal((await tpl()).live.note, 'now after all')
  const b = (await ok(send('/process/templates', { flow: 'sales', scopeKind: 'branch', branchId: 'BR-SHJ' }, OWN))).id
  await draft({ approvals: [rule()] }, b); await ok(send(`/process/templates/${b}/schedule`, { note: 'Sharjah first', at: hours(5).toISOString() }, OWN))
  assert.equal((await tpl(b)).live, null); assert.equal(await run(hours(6)), 1)
  assert.equal((await tpl(b)).live.versionNo, 1)
  assert.ok((await order()).actions.includes('confirm'), 'Dubai is not touched')
})
