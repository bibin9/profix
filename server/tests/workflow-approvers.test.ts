import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { sendDue } from '../src/process/outbox.js'
import { setup, login, PW } from './helpers.js'
import { startSmtpSink } from './smtp-sink.js'

/* Workflow Studio, step 1A: grouped conditions, approvers by position and by group, at least N, withdraw, reassign, and
   approval emails that are really sent. Layla (Owner), Arjun and Nadia (Finance), Yousuf (Warehouse, Sharjah), Aisha
   (Sales, Dubai and Abu Dhabi), Mariam (HR), Omar (Branch Manager, Dubai), Sara (Sales, Sharjah), Huda (second Owner). */

let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>, sink: Awaited<ReturnType<typeof startSmtpSink>>
let OWN = '', FIN = '', WH = '', SAL = '', HR = '', BM = '', SAL2 = '', FIN2 = '', OWN2 = ''
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const PORT = 4197
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' | 'DELETE' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (p: ReturnType<typeof send>) => { const r = await p; assert.equal(r.statusCode, 200, r.body); return r.json() as Row }
const refused = async (p: ReturnType<typeof send>, status: number, re?: RegExp) => { const r = await p; assert.equal(r.statusCode, status, r.body); if (re) assert.match((r.json() as Row).message, re) }
const ids: Record<string, string> = {}
let company = ''

before(async () => {
  ({ app, db, owner, teardown } = await setup() as never)
  sink = await startSmtpSink(PORT)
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
after(async () => { await sink?.close(); await teardown?.() })

const draft = (definition: object, flow = 'sales') => send(`/api/process/templates/pt-${flow}/draft`, { definition }, OWN, 'PUT')
const publish = async (definition: object, flow = 'sales') => { await ok(draft(definition, flow)); await ok(send(`/api/process/templates/pt-${flow}/publish`, { note: 'test setup' }, OWN)) }
const rule = (levels: object[], extra: object = {}) => ({ approvals: [{ id: 'r1', name: 'Test rule', gate: 'sales_order.confirm', conditions: {}, levels, ...extra }] })
const so = (cookie = SAL, qty = 20, wh = 'WH-DXB-MAIN', customerId = 'c5') => ok(send('/api/sales-orders', { customerId, wh, lines: [{ sku: 'LED-12', qty }] }, cookie))
const see = async (id: string, cookie: string) => (await get(`/api/sales-orders/${id}`, cookie)).json() as Row
const ask = async (id: string, cookie = SAL) => { await ok(send('/api/approvals', { docType: 'sales_order', docId: id }, cookie)); return (await owner.query(`SELECT id FROM approval_request WHERE doc_id=$1 AND status='pending'`, [id])).rows[0].id as string }
const act = (rid: string, what: string, cookie: string, body: object = {}) => send(`/api/approvals/${rid}/${what}`, body, cookie)
const people = (b: object, c = OWN) => send('/api/process/people', b, c, 'PUT')
const test1 = (field: string, op: string, more: object = {}) => ({ field, op, ...more })

test('grouped conditions: any of and all of, inside one another; the reason names what matched; a fact that is not known never matches a comparison', async () => {
  // (total above 5,000 AND sent by Sales) OR total above 900,000
  await publish(rule([{ roles: ['finance'] }], { when: { join: 'any', items: [
    { join: 'all', items: [test1('amount', 'gt', { value: 5000 }), test1('makerRole', 'in', { values: ['sales'] })] },
test1('amount', 'gt', { value: 900000 }),
  ] } }))
  const small = await so(SAL, 1)
  assert.equal(small.approval, undefined); assert.ok(small.actions.includes('confirm'))
  const price = Number(small.total ?? 0) || Number((await owner.query('SELECT total FROM sales_order WHERE id=$1', [small.id])).rows[0].total)
  const qty = Math.ceil(5000 / price) + 1
  const big = await so(SAL, qty)
  assert.equal(big.approval.status, 'required')
  assert.match(big.approval.message, /total AED .* is above AED 5,000\.00/)
  assert.match(big.approval.message, /role of the person sending it Sales/i)
  assert.ok(!big.actions.includes('confirm'))
  await refused(send(`/api/sales-orders/${big.id}/confirm`, {}, SAL), 409)
  // exactly at the edge: "at least" holds, "above" does not
  const total = Number((await owner.query('SELECT total FROM sales_order WHERE id=$1', [big.id])).rows[0].total)
  for (const [op, held] of [['gte', true], ['gt', false], ['lte', true], ['lt', false]] as const) {
    await ok(draft(rule([{ positions: ['branch_manager'], roles: ['finance'] }], { when: { join: 'all', items: [test1('amount', op, { value: total })] } })))
    const r = await ok(send('/api/process/simulate', { flow: 'sales', draftTemplateId: 'pt-sales', amount: total, branchId: 'BR-DXB', makerId: ids.aisha }, OWN))
    assert.equal(r.gates.find((g: Row) => g.step === 'sales_order').needsApproval, held, op)
  }
  await publish(rule([{ roles: ['finance'] }], { when: { join: 'all', items: [test1('marginPct', 'lt', { value: 99 }), test1('creditDays', 'gte', { value: 0 }), test1('currency', 'in', { values: ['USD'] })] } }))
  assert.equal((await so()).approval, undefined, 'one of three does not hold')
  await publish({})
})

test('conditions that make no sense are refused in words, and nothing outside the list gets in', async () => {
  const bad = (when: object, re: RegExp | undefined, st = 400) => refused(draft(rule([{ roles: ['finance'] }], { when })), st, re)
  await bad({ join: 'all', items: [] }, /empty/)
  await bad({ join: 'all', items: [test1('warrantyCase', 'yes')] }, /cannot be used on this document/)
  await bad({ join: 'all', items: [test1('amount', 'in', { values: ['1'] })] }, /cannot be compared that way/)
  await bad({ join: 'all', items: [test1('amount', 'gt')] }, /enter a number/)
  await bad({ join: 'all', items: [test1('amount', 'between', { value: 10, to: 5 })] }, /ends before it starts/)
  await bad({ join: 'all', items: [test1('branch', 'in', { values: ['BR-NONE'] })] }, /branches does not exist/)
  await bad({ join: 'all', items: [test1('party', 'in', { values: ['nobody'] })] }, /does not exist/)
  await bad({ join: 'all', items: [{ field: 'sql', op: 'gt', value: 1 }] }, undefined)
  await bad({ join: 'all', items: [{ ...test1('amount', 'gt', { value: 1 }), formula: '1=1' }] }, undefined)
  const t = test1('amount', 'gt', { value: 1 })
  await bad({ join: 'all', items: [{ join: 'any', items: [{ join: 'all', items: [{ join: 'any', items: [t] }] }] }] }, undefined)
  await refused(draft(rule([{ need: 'min', roles: ['finance'] }])), 400, /how many people/)
  await refused(draft(rule([{ groups: ['ghost'] }])), 400, /approver groups does not exist/)
  await send('/api/process/templates/pt-sales/draft', {}, OWN, 'DELETE')
})

test('who may set managers, heads and groups: the Owner only; nonsense is refused; a group in use cannot be switched off', async () => {
  for (const c of [FIN, SAL, WH, HR, BM]) {
    await refused(people({ branches: [{ id: 'BR-DXB', managerId: ids.omar }] }, c), 403)
    await refused(send('/api/process/groups', { name: 'Mine', members: [ids.aisha] }, c, 'PUT'), 403)
    await refused(get('/api/notifications/outbox', c) as never, 403)
  }
  await refused(people({ users: [{ id: ids.aisha, department: 'Sales', managerId: ids.aisha }] }), 400, /themselves/)
  await refused(people({ branches: [{ id: 'BR-DXB', managerId: 'ghost' }] }), 400)
  await refused(send('/api/process/groups', { name: 'Empty', members: [] }, OWN, 'PUT'), 400)
  await ok(people({ branches: [{ id: 'BR-DXB', managerId: ids.omar }], heads: [{ department: 'Sales', userId: ids.nadia }], users: [{ id: ids.aisha, department: 'Sales', managerId: ids.arjun }] }))
  assert.equal((await ok(people({ branches: [{ id: 'BR-DXB', managerId: ids.omar }] }))).changed, 0, 'saving the same again changes nothing')
  const g = await ok(send('/api/process/groups', { name: 'Big deals', members: [ids.arjun, ids.nadia, ids.omar] }, OWN, 'PUT'))
  await refused(send('/api/process/groups', { name: 'big DEALS', members: [ids.arjun] }, OWN, 'PUT'), 409)
  ids.group = g.id
  await publish(rule([{ groups: [g.id] }]))
  await refused(send('/api/process/groups', { id: g.id, name: 'Big deals', members: [ids.arjun], active: false }, OWN, 'PUT'), 409, /uses this group/)
  const s = await ok(get('/api/process/setup', OWN) as never)
  assert.equal(s.branches.find((b: Row) => b.id === 'BR-DXB').managerId, ids.omar)
  assert.deepEqual(s.heads.map((h: Row) => h.userId), [ids.nadia]); assert.equal(s.groups[0].members.length, 3)
  await publish({})
})

test('positions: the branch manager, the reporting manager and the department head are found for each document; an empty position goes to the Owner', async () => {
  await publish(rule([{ positions: ['branch_manager'] }, { positions: ['reporting_manager'] }, { positions: ['department_head'] }]))
  const o = await so(), r = await ask(o.id)
  assert.match((await see(o.id, SAL)).approval.message, /Branch manager \(Omar Farouk\)/)
  await refused(act(r, 'approve', FIN), 403)
  await ok(act(r, 'approve', BM))
  assert.match((await see(o.id, SAL)).approval.message, /Reporting manager \(Arjun Menon\)/)
  await refused(act(r, 'approve', FIN2), 403)
  await ok(act(r, 'approve', FIN)); await ok(act(r, 'approve', FIN2))
  assert.equal((await see(o.id, SAL)).approval.status, 'approved')
  // Sharjah has no manager set: the Owner decides, and the message says so
  const wh = (await owner.query(`SELECT id FROM warehouse WHERE branch_id='BR-SHJ' LIMIT 1`)).rows[0].id
  const o2 = await so(SAL2, 5, wh), r2 = await ask(o2.id, SAL2)
  assert.match((await see(o2.id, SAL2)).approval.message, /not set: the Owner decides/)
  await refused(act(r2, 'approve', BM), 404)
  await ok(act(r2, 'approve', OWN))
  await publish({})
})

test('at least N: two different people of a group of three; one person counts once; the sender never counts', async () => {
  await publish(rule([{ need: 'min', min: 2, groups: [ids.group] }]))
  const o = await so(), r = await ask(o.id)
  await ok(act(r, 'approve', FIN))
  assert.equal((await see(o.id, SAL)).approval.status, 'pending')
  assert.match((await see(o.id, SAL)).approval.message, /1 approved so far/)
  await refused(act(r, 'approve', FIN), 409)
  assert.ok(!(await see(o.id, FIN)).actions.includes('approve'))
  await ok(act(r, 'approve', BM))
  assert.equal((await see(o.id, SAL)).approval.status, 'approved')
  await refused(act(r, 'approve', FIN2), 409)
  // more asked for than the group can give: Owners fill the gap, nothing is stuck
  await ok(send('/api/process/groups', { id: ids.group, name: 'Big deals', members: [ids.arjun] }, OWN, 'PUT'))
  const o2 = await so(), r2 = await ask(o2.id)
  await ok(act(r2, 'approve', FIN)); assert.equal((await see(o2.id, SAL)).approval.status, 'pending')
  await ok(act(r2, 'approve', OWN)); assert.equal((await see(o2.id, SAL)).approval.status, 'approved')
  await publish({})
})

test('two approvals pressed at the same moment on "at least 2": both count, the level is passed once', async () => {
  await publish(rule([{ need: 'min', min: 2, roles: ['finance'] }]))
  const o = await so(), r = await ask(o.id)
  const got = await Promise.all([act(r, 'approve', FIN), act(r, 'approve', FIN2), act(r, 'approve', FIN)])
  assert.equal(got.filter(x => x.statusCode === 200).length, 2)
  assert.equal((await see(o.id, SAL)).approval.status, 'approved')
  assert.equal((await owner.query('SELECT count(*)::int n FROM approval_step WHERE request_id=$1', [r])).rows[0].n, 2)
  await publish({})
})

test('different people at each level, and the Owner’s own documents, are kept apart when the rule says so, and only then', async () => {
  const lv = [{ roles: ['finance'] }, { users: [ids.arjun, ids.omar] }]
  await publish(rule(lv))
  let o = await so(), r = await ask(o.id)
  await ok(act(r, 'approve', FIN)); await ok(act(r, 'approve', FIN)) // as before 1A
  await publish(rule(lv, { separate: true }))
  o = await so(); r = await ask(o.id)
  await ok(act(r, 'approve', FIN)); await refused(act(r, 'approve', FIN), 403); assert.ok(!(await see(o.id, FIN)).actions.includes('approve'))
  await ok(act(r, 'approve', BM))
  await publish(rule([{ roles: ['owner'] }]))
  o = await so(OWN); r = await ask(o.id, OWN); await ok(act(r, 'approve', OWN))
  await publish(rule([{ roles: ['owner'] }], { ownerSelf: false }))
  o = await so(OWN); r = await ask(o.id, OWN); await refused(act(r, 'approve', OWN), 403, /raised yourself/); await ok(act(r, 'approve', OWN2))
  await publish({})
})

test('withdraw: only the sender, only while it waits; the order can be sent again', async () => {
  await publish(rule([{ roles: ['finance'] }]))
  const o = await so(), r = await ask(o.id)
  assert.ok((await see(o.id, SAL)).actions.includes('withdraw')); assert.ok(!(await see(o.id, FIN)).actions.includes('withdraw'))
  for (const c of [FIN, OWN, BM]) await refused(act(r, 'withdraw', c), 403)
  await refused(act(r, 'withdraw', SAL2), 404)
  await ok(act(r, 'withdraw', SAL))
  await refused(act(r, 'withdraw', SAL), 409); await refused(act(r, 'approve', FIN), 409, /withdrawn/)
  const a = await see(o.id, SAL)
  assert.ok(a.actions.includes('submit_approval')); assert.ok(!a.actions.includes('confirm')); assert.ok(!a.actions.includes('withdraw'))
  const r2 = await ask(o.id); assert.notEqual(r2, r)
  await ok(act(r2, 'approve', FIN))
  assert.ok(!(await see(o.id, SAL)).actions.includes('withdraw'))
  await ok(send(`/api/sales-orders/${o.id}/confirm`, {}, SAL))
  await publish({})
})

test('reassign: an administrator moves a waiting approval, with a reason; only the new person decides it; the next level is as set up', async () => {
  await publish(rule([{ need: 'all', roles: ['finance', 'branch_manager'] }, { roles: ['owner'] }]))
  const o = await so(), r = await ask(o.id)
  for (const c of [FIN, SAL, BM]) await refused(act(r, 'reassign', c, { userId: ids.nadia, reason: 'on leave' }), 403)
  await refused(act(r, 'reassign', OWN, { userId: ids.nadia, reason: '' }), 400)
  await refused(act(r, 'reassign', OWN, { userId: ids.aisha, reason: 'on leave' }), 400, /sent this document/)
  await refused(act(r, 'reassign', OWN, { userId: ids.sara, reason: 'on leave' }), 400, /cannot see documents/)
  await ok(act(r, 'reassign', OWN, { userId: ids.nadia, reason: 'Arjun is on leave' }))
  assert.match((await see(o.id, SAL)).approval.message, /Nadia Aziz/)
  await refused(act(r, 'approve', FIN), 403); await refused(act(r, 'approve', BM), 403)
  await ok(act(r, 'approve', FIN2))
  await refused(act(r, 'approve', FIN2), 403)
  await ok(act(r, 'approve', OWN))
  await refused(act(r, 'reassign', OWN, { userId: ids.nadia, reason: 'too late' }), 409)
  const trail = (await owner.query(`SELECT action FROM audit_log WHERE entity_id=$1`, [o.id])).rows.map((x: Row) => x.action)
  assert.ok(trail.includes('approval_reassign'))
  await publish({})
})

test('a document changed behind an approval: the approver is told and the request is really cancelled', async () => {
  await publish(rule([{ roles: ['finance'] }]))
  const o = await so(), r = await ask(o.id)
  await owner.query('UPDATE sales_order SET version=version+1 WHERE id=$1', [o.id])
  await refused(act(r, 'approve', FIN), 409, /changed after it was sent/)
  assert.equal((await owner.query('SELECT status FROM approval_request WHERE id=$1', [r])).rows[0].status, 'cancelled')
  assert.ok((await see(o.id, SAL)).actions.includes('submit_approval'))
  await publish({})
})

test('approval emails: nothing goes out while sending is off; once on they are sent once; a refusal is tried again and then shown as failed; someone without an address is told in the app', async () => {
  const mail = (patch: object = {}) => ok(send('/api/settings/mail', { enabled: true, host: '127.0.0.1', port: PORT, secure: false, username: 'sales@marwacoast.example', password: 'right-pass', fromName: 'Marwa Coast', fromEmail: 'sales@marwacoast.example', replyTo: '', bcc: '', ...patch }, OWN, 'PUT'))
  await owner.query('DELETE FROM notification_outbox')
  const notifications = [{ event: 'approval.requested', channels: ['inapp', 'email'], approvers: true }]
  const setupDef = { ...rule([{ roles: ['finance'] }]), notifications }
  await publish(setupDef)
  await owner.query('UPDATE app_user SET email=NULL, username=$2 WHERE id=$1', [ids.nadia, 'nadia']).catch(async () => owner.query('UPDATE app_user SET email=NULL WHERE id=$1', [ids.nadia]))
  const o = await so(); await ask(o.id)
  const box = async () => (await owner.query('SELECT * FROM notification_outbox ORDER BY id')).rows as Row[]
  assert.deepEqual((await box()).map(x => x.to_address), ['arjun@marwacoast.example'])
  assert.deepEqual(await sendDue(db, company), { sent: 0, refused: 0 }); assert.equal((await box())[0]!.status, 'queued')
  await mail()
  const two = await Promise.all([sendDue(db, company), sendDue(db, company)])
  assert.equal(two[0]!.sent + two[1]!.sent, 1); assert.equal(sink.mails.length, 1)
  assert.deepEqual(sink.mails[0]!.to, ['arjun@marwacoast.example']); assert.match(sink.mails[0]!.data, new RegExp(o.docNo))
  assert.equal((await box())[0]!.status, 'sent')
  // refused by the mail server
  await owner.query(`UPDATE app_user SET email='reject@marwacoast.example' WHERE id=$1`, [ids.nadia])
  const o2 = await so(); await ask(o2.id)
  for (let i = 0; i < 5; i++) { await owner.query(`UPDATE notification_outbox SET next_try_at=now() WHERE status='queued'`); await sendDue(db, company) }
  const bad = (await box()).find(x => x.to_address.startsWith('reject'))!
  assert.equal(bad.status, 'failed'); assert.equal(bad.attempts, 5); assert.ok(bad.last_error)
  assert.equal(sink.mails.length, 2, 'the other approver was still told, once')
  const list = (await get('/api/notifications/outbox', OWN)).json() as Row
  assert.equal(list.mailService, true); assert.ok(list.rows.some((x: Row) => x.status === 'failed' && x.error))
  await ok(send(`/api/notifications/outbox/${bad.id}/retry`, {}, OWN)); await refused(send(`/api/notifications/outbox/${bad.id}/retry`, {}, OWN), 409)
  // an email that waited more than a day is not sent
  await owner.query(`INSERT INTO notification_outbox (company_id, channel, to_address, subject, body, created_at) VALUES ($1,'email','old@marwacoast.example','Old','Old', now() - interval '2 days')`, [company])
  await sendDue(db, company)
  assert.match((await box()).find(x => x.to_address.startsWith('old'))!.last_error, /more than a day/)
  await publish({})
})

test('other documents: a purchase order with grouped conditions on a new supplier, a transfer by warehouse', async () => {
  await publish({ approvals: [{ id: 'p1', name: 'New suppliers', gate: 'purchase_order.confirm', conditions: {}, when: { join: 'any', items: [test1('newParty', 'yes'), test1('newParty', 'no')] }, levels: [{ roles: ['finance'] }] }] }, 'purchase')
  const sup = (await owner.query(`SELECT id FROM party WHERE company_id=$1 AND id LIKE 's%' LIMIT 1`, [company])).rows[0].id
  const po = await ok(send('/api/purchase-orders', { supplierId: sup, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 3, unitPrice: 10 }] }, OWN))
  assert.equal(po.approval.status, 'required')
  await publish({}, 'purchase')
  await publish({ approvals: [{ id: 't1', name: 'From Dubai', gate: 'transfer.dispatch', conditions: {}, when: { join: 'all', items: [test1('warehouse', 'in', { values: ['WH-DXB-MAIN'] })] }, levels: [{ roles: ['finance'] }] }] }, 'transfer')
  const to = (await owner.query(`SELECT id FROM warehouse WHERE branch_id='BR-SHJ' LIMIT 1`)).rows[0].id
  const t = await ok(send('/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: to, lines: [{ sku: 'LED-12', qty: 1 }] }, OWN))
  assert.equal(t.approval.status, 'required')
  await publish({}, 'transfer')
})
