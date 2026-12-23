import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { calendarFor, workedMs, workedUntil, HoursZ, type Calendar, type Hours } from '../src/process/calendar.js'
import { setup, login, PW } from './helpers.js'

/* Workflow Studio 2D: reminders before an approval is late, working hours and holidays per branch. */

/* ---- counting ---- */
const d = (from: string, to: string) => ({ from, to }), at = (s: string) => new Date(`${s}+04:00`), H = 3600_000
const week: Hours = [null, d('09:00', '18:00'), d('09:00', '18:00'), d('09:00', '18:00'), d('09:00', '18:00'), d('09:00', '12:00'), null]
const cal = (holidays: Calendar['holidays'] = []): Calendar => ({ hours: week, holidays })
const hol = (from: string, to = from, branchId: string | null = null) => ({ name: 'Holiday', from, to, branchId })

test('hours are counted only at work: nights, a short Friday, the weekend and holidays do not count', () => {
  // 2026-12-24 is a Thursday
  assert.equal(workedMs(cal(), at('2026-12-24T17:00'), at('2026-12-25T10:00')), 2 * H)
  assert.equal(workedMs(cal(), at('2026-12-24T17:00'), at('2026-12-28T10:00')), 5 * H, 'one on Thursday, three on Friday, one on Monday')
  assert.equal(workedMs(cal(), at('2026-12-26T08:00'), at('2026-12-27T23:00')), 0)
  assert.equal(workedMs(cal([hol('2026-12-25')]), at('2026-12-24T17:00'), at('2026-12-28T10:00')), 2 * H)
  assert.equal(workedMs(null, at('2026-12-24T17:00'), at('2026-12-28T10:00')), 89 * H, 'not switched on: every hour')
  assert.equal(workedMs(cal(), at('2026-12-28T10:00'), at('2026-12-24T17:00')), 0)
  // midnight in the UAE is 20:00 the day before in UTC
  assert.equal(workedMs({ hours: Array.from({ length: 7 }, () => d('00:00', '24:00')), holidays: [hol('2026-12-25')] }, at('2026-12-24T22:00'), at('2026-12-26T02:00')), 4 * H)
})

test('when it is late: the working day ends, the next one goes on', () => {
  const until = (c: Calendar | null, from: string, h: number) => workedUntil(c, at(from), h * H)?.toISOString()
  assert.equal(until(cal(), '2026-12-24T16:00', 2), at('2026-12-24T18:00').toISOString(), 'exactly at the end of the day')
  assert.equal(until(cal(), '2026-12-24T16:00', 6), at('2026-12-28T10:00').toISOString())
  assert.equal(until(cal([hol('2026-12-28', '2026-12-29')]), '2026-12-24T16:00', 6), at('2026-12-30T10:00').toISOString())
  assert.equal(until(cal(), '2026-12-26T12:00', 0.5), at('2026-12-28T09:30').toISOString(), 'sent on a Saturday')
  assert.equal(until(null, '2026-12-24T16:00', 6), at('2026-12-24T22:00').toISOString())
  assert.equal(until(cal([hol('2026-01-01', '2032-01-01')]), '2026-12-24T16:00', 6), undefined, 'never')
  for (const [from, h] of [['2026-12-24T16:20', 7.5], ['2026-12-31T03:00', 44], ['2026-12-25T11:59', 0.1]] as const) assert.equal(workedMs(cal([hol('2027-01-01')]), at(from), workedUntil(cal([hol('2027-01-01')]), at(from), h * H)!), h * H)
})

test('a branch keeps its own hours, and its own holidays on top of those for everyone', () => {
  const own: Hours = [d('10:00', '14:00'), null, null, null, null, null, null], c = { active: true, company: week, branches: new Map([['B2', own]]), holidays: [hol('2026-12-28'), hol('2026-12-29', '2026-12-29', 'B2')] }
  assert.deepEqual(calendarFor(c, 'B1'), { hours: week, holidays: [c.holidays[0]] })
  assert.deepEqual(calendarFor(c, 'B2'), { hours: own, holidays: c.holidays })
  assert.equal(calendarFor({ ...c, active: false }, 'B1'), null)
  for (const bad of [Array(7).fill(null), week.slice(1), [d('18:00', '09:00'), ...week.slice(1)], [d('9:00', '18:00'), ...week.slice(1)], [d('09:00', '25:00'), ...week.slice(1)]]) assert.equal(HoursZ.safeParse(bad).success, false)
})

/* ---- on the server ---- */
let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = '', BM = '', SAL2 = '', FIN2 = ''
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (p: ReturnType<typeof send>) => { const r = await p; assert.equal(r.statusCode, 200, r.body); return r.json() as Row }
const refused = async (p: ReturnType<typeof send>, status: number, re?: RegExp) => { const r = await p; assert.equal(r.statusCode, status, r.body); if (re) assert.match((r.json() as Row).message, re) }
const ids: Record<string, string> = {}

before(async () => {
  ({ app, db, owner, teardown } = await setup() as never)
  void db
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['sara', 'Sara Nasser', 'sales', ['BR-SHJ']], ['nadia', 'Nadia Aziz', 'finance', 'all']] as const) {
    const r = await ok(send('/api/users', { email: `${u}@marwacoast.example`, name, roleId, branches, password: PW }, OWN))
    await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [r.id])
  }
  for (const u of (await get('/api/users', OWN)).json() as Row[]) ids[String(u.email).split('@')[0]!] = u.id;
  [BM, SAL2, FIN2] = await Promise.all(['omar', 'sara', 'nadia'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string]
  await ok(get('/api/process/setup', OWN) as never)
})
after(async () => { await teardown?.() })

const draft = (definition: object, flow = 'sales') => send(`/api/process/templates/pt-${flow}/draft`, { definition }, OWN, 'PUT')
const publish = async (definition: object, flow = 'sales') => { await ok(draft(definition, flow)); await ok(send(`/api/process/templates/pt-${flow}/publish`, { note: 'test setup' }, OWN)) }
const rule = (levels: object[], extra: object = {}) => ({ approvals: [{ id: 'r1', name: 'Test rule', gate: 'sales_order.confirm', conditions: {}, levels }], ...extra })
const so = (cookie = SAL, wh = 'WH-DXB-MAIN') => ok(send('/api/sales-orders', { customerId: 'c5', wh, lines: [{ sku: 'LED-12', qty: 20 }] }, cookie))
const ask = async (id: string, cookie = SAL) => { await ok(send('/api/approvals', { docType: 'sales_order', docId: id }, cookie)); return (await owner.query(`SELECT id FROM approval_request WHERE doc_id=$1 AND status='pending'`, [id])).rows[0].id as string }
const act = (rid: string, what: string, cookie: string, body: object = {}) => send(`/api/approvals/${rid}/${what}`, body, cookie)
const old = (rid: string, hours: number) => owner.query(`UPDATE approval_request SET level_started_at = now() - make_interval(secs => $2) WHERE id=$1`, [rid, hours * 3600])
/** What the server's timer does: any list of approvals runs the same check. */
const tick = () => ok(get('/api/approvals/tasks?box=sent', SAL) as never)
const notes = async (id: string, u: string, event = 'approval.reminder') => (await owner.query('SELECT title, body FROM notification WHERE doc_id=$1 AND user_id=$2 AND event=$3 ORDER BY id', [id, ids[u], event])).rows as Row[]
const told = async (id: string, u: string, event?: string) => (await notes(id, u, event)).length
const box = async (which: string, cookie: string, docId: string) => ((await get(`/api/approvals/tasks?box=${which}`, cookie)).json() as Row).rows.find((r: Row) => r.docId === docId) as Row | undefined
const always: Hours = Array.from({ length: 7 }, () => d('00:00', '24:00'))
const day = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date(Date.now() + n * 86_400_000))
const calendar = async (b: object, c = OWN) => { const v = ((await get('/api/process/setup', OWN)).json() as Row).calendar.version; return send('/api/process/calendar', { active: true, hours: always, version: v, ...b }, c, 'PUT') }

test('reminders: the first, then every so many hours, only to those who still must approve; then it escalates', async () => {
  await publish(rule([{ roles: ['finance'], remindAfterHours: 4, remindEveryHours: 2, escalateAfterHours: 10, escalateToRole: 'owner' }]))
  const o = await so(), rid = await ask(o.id)
  await old(rid, 3.9); await tick(); assert.equal(await told(o.id, 'arjun'), 0, 'too early')
  await old(rid, 4.1); await tick(); await tick()
  for (const u of ['arjun', 'nadia']) assert.equal(await told(o.id, u), 1, `${u} once`)
  for (const u of ['layla', 'aisha', 'mariam', 'yousuf', 'omar']) assert.equal(await told(o.id, u), 0, u)
  const [m] = await notes(o.id, 'arjun')
  assert.match(m!.title, new RegExp(`^Reminder: Sales order ${o.docNo} still needs approval$`)); assert.match(m!.body, /has waited for Finance.* since .*If nobody decides by .*, it goes to Owner too\./)
  // the count belongs to this wait: moving the start in a test starts it again, so set the count as the server would have it
  const move = async (h: number, n: number) => { await old(rid, h); await owner.query(`UPDATE approval_request SET reminders = jsonb_build_object('1', jsonb_build_object('n', $2::int, 'since', to_char(date_trunc('milliseconds', level_started_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) WHERE id=$1`, [rid, n]) }
  await move(5.9, 1); await tick(); assert.equal(await told(o.id, 'arjun'), 1)
  await move(6.1, 1); await tick(); assert.equal(await told(o.id, 'arjun'), 2, 'the second')
  await move(9.9, 1); await tick(); await tick(); assert.equal(await told(o.id, 'arjun'), 3, 'several missed: one is sent')
  await move(10.1, 3); await tick()
  assert.equal(await told(o.id, 'arjun'), 3, 'late now: the escalation is told, no reminder with it'); assert.equal(await told(o.id, 'layla', 'approval.escalated'), 1); assert.equal(await told(o.id, 'layla'), 0)
  await move(12.1, 4); await tick(); assert.equal(await told(o.id, 'layla'), 1, 'after that the Owner is reminded too'); assert.equal(await told(o.id, 'arjun'), 4)
  await move(500, 9); await tick(); assert.equal(await told(o.id, 'arjun'), 5); await move(900, 10); await tick(); assert.equal(await told(o.id, 'arjun'), 5, 'ten at most')
  await ok(act(rid, 'approve', FIN)); await old(rid, 2000); await tick(); assert.equal(await told(o.id, 'arjun'), 5, 'decided: no more')
})

test('two levels and a move to someone else start again; a changed document reminds nobody', async () => {
  await publish(rule([{ roles: ['finance'], remindAfterHours: 4 }, { roles: ['owner'], remindAfterHours: 1 }]))
  const o = await so(), rid = await ask(o.id)
  await old(rid, 5); await tick(); assert.equal(await told(o.id, 'nadia'), 1)
  await ok(act(rid, 'reassign', OWN, { userId: ids.nadia, reason: 'Arjun is travelling' })); await tick(); assert.equal(await told(o.id, 'nadia'), 1, 'a new wait')
  await old(rid, 5.5); await tick(); assert.equal(await told(o.id, 'nadia'), 2); assert.equal(await told(o.id, 'arjun'), 1, 'only the person it was moved to')
  await ok(act(rid, 'approve', FIN2)); await tick(); assert.equal(await told(o.id, 'layla'), 0)
  await old(rid, 1.2); await tick(); assert.equal(await told(o.id, 'layla'), 1); assert.equal(await told(o.id, 'nadia'), 2)
  const x = await so(), r2 = await ask(x.id)
  await owner.query('UPDATE sales_order SET version=version+1 WHERE id=$1', [x.id]); await old(r2, 30); await tick(); assert.equal(await told(x.id, 'arjun'), 0)
})

test('approvals at the same time: each has its own reminders, and one that is given is left alone', async () => {
  await ok(send('/api/process/people', { branches: [{ id: 'BR-DXB', managerId: ids.omar }] }, OWN, 'PUT'))
  await publish(rule([{ roles: ['finance'], remindAfterHours: 2 }, { positions: ['branch_manager'], remindAfterHours: 6, with: true }]))
  const o = await so(), rid = await ask(o.id)
  await old(rid, 3); await tick(); assert.deepEqual([await told(o.id, 'arjun'), await told(o.id, 'omar')], [1, 0])
  await ok(act(rid, 'approve', FIN)); await old(rid, 7); await tick()
  assert.deepEqual([await told(o.id, 'arjun'), await told(o.id, 'omar')], [1, 1])
  // all of them: whoever has approved is not reminded
  await publish(rule([{ users: [ids.arjun, ids.omar], need: 'all', remindAfterHours: 2 }]))
  const y = await so(), r2 = await ask(y.id); await ok(act(r2, 'approve', FIN)); await old(r2, 3); await tick()
  assert.deepEqual([await told(y.id, 'arjun'), await told(y.id, 'omar')], [0, 1]); void BM
})

test('who is told and how: as the approval itself, or as the setup says for reminders; an absent approver has a stand-in', async () => {
  const outbox = async (id: string) => (await owner.query(`SELECT o.to_address FROM notification_outbox o JOIN notification n ON n.company_id=o.company_id AND n.id=o.notification_id WHERE n.doc_id=$1 AND n.event='approval.reminder'`, [id])).rows.map(r => r.to_address as string).sort()
  const level = [{ roles: ['finance'], remindAfterHours: 1 }], requested = { event: 'approval.requested', approvers: true, channels: ['inapp', 'email'] }
  await publish(rule(level, { notifications: [requested] }))
  await ok(send('/api/approvals/delegates', { userId: ids.arjun, delegateId: ids.mariam, from: day(0), to: day(1), note: 'leave' }, OWN))
  const o = await so(), rid = await ask(o.id); await old(rid, 2); await tick()
  assert.equal(await told(o.id, 'mariam'), 1, 'the stand-in'); assert.deepEqual(await outbox(o.id), ['arjun@marwacoast.example', 'mariam@marwacoast.example', 'nadia@marwacoast.example'])
  await publish(rule(level, { notifications: [requested, { event: 'approval.reminder', maker: true, channels: ['inapp'] }] }))
  const x = await so(), r2 = await ask(x.id); await old(r2, 2); await tick()
  assert.equal(await told(x.id, 'aisha'), 1); assert.equal(await told(x.id, 'arjun'), 0); assert.deepEqual(await outbox(x.id), []); void HR
})

test('working hours: a holiday stops the clock for reminders and late time; a branch can have its own', async () => {
  await publish(rule([{ roles: ['finance'], remindAfterHours: 4, escalateAfterHours: 24, escalateToRole: 'owner' }]))
  const dxb = await so(), r1 = await ask(dxb.id), shj = await so(SAL2, 'WH-SHJ'), r2 = await ask(shj.id, SAL2)
  const hours = (at: Row | undefined) => at?.dueAt ? (Date.parse(at.dueAt) - Date.now()) / H : null
  assert.ok(Math.abs(hours(await box('mine', FIN, dxb.id))! - 24) < 0.1, 'every hour counts until it is switched on')
  await ok(calendar({ holidays: [{ name: 'Eid', from: day(-10), to: day(1) }] })); await old(r1, 90); await old(r2, 90); await tick()
  for (const id of [dxb.id, shj.id]) { assert.equal(await told(id, 'arjun'), 0); assert.equal((await box('mine', FIN, id))!.overdue, false) }
  assert.ok(hours(await box('mine', FIN, dxb.id))! > 40, 'a working day after the holiday')
  assert.match((await ok(get(`/api/sales-orders/${dxb.id}`, SAL) as never)).approval.dueAt, /^20/)
  // the holiday is only for Dubai now: Sharjah's document is late, and is told in working hours
  await ok(calendar({ holidays: [{ name: 'Eid', from: day(-10), to: day(1), branchId: 'BR-DXB' }] })); await tick()
  assert.equal(await told(shj.id, 'layla', 'approval.escalated'), 1); assert.match((await notes(shj.id, 'layla', 'approval.escalated'))[0]!.title, /has waited 24 working hours/); assert.equal((await box('mine', OWN, shj.id))!.dueAt, null)
  assert.equal(await told(dxb.id, 'arjun'), 0)
  // Dubai works on one day only, which is not today or yesterday: still nothing
  const wd = new Date(`${day(3)}T00:00:00Z`).getUTCDay(), only = always.map((h, i) => i === wd ? h : null)
  await ok(calendar({ branches: [{ branchId: 'BR-DXB', hours: only }] })); await old(r1, 40); await tick(); assert.equal(await told(dxb.id, 'arjun'), 0)
  const sim = async (branchId: string) => (await ok(send('/api/process/simulate', { flow: 'sales', branchId, amount: 10 }, OWN))).gates.find((g: Row) => g.needsApproval).levels[0]
  assert.equal((await sim('BR-DXB')).reminder, 'after 4 working h'); assert.match((await sim('BR-DXB')).escalation, /^after 24 working h to Owner$/)
  // switched off again: every hour counts, and it is late at once
  await ok(calendar({ active: false, branches: [{ branchId: 'BR-DXB', hours: only }] })); await tick()
  assert.equal(await told(dxb.id, 'layla', 'approval.escalated'), 1); assert.equal((await sim('BR-DXB')).reminder, 'after 4 h')
})

test('the panel: who may change it, what is refused, two people at once, and the history', async () => {
  for (const c of [FIN, WH, SAL, HR, BM]) await refused(calendar({}, c), 403)
  await refused(calendar({ hours: Array(7).fill(null) }), 400, /at least one working day/)
  await refused(calendar({ hours: [d('18:00', '09:00'), ...always.slice(1)] }), 400, /end after it starts/)
  await refused(calendar({ holidays: [{ name: '', from: day(1), to: day(1) }] }), 400, /name/)
  await refused(calendar({ holidays: [{ name: 'Eid', from: day(2), to: day(1) }] }), 400, /ends before it starts/)
  await refused(calendar({ holidays: [{ name: 'Eid', from: '2027-02-30', to: '2027-03-01' }] }), 400, /does not exist/)
  await refused(calendar({ holidays: [{ name: 'Eid', from: '2027-01-01', to: '2027-12-01' }] }), 400, /60 days/)
  await refused(calendar({ branches: [{ branchId: 'BR-NO', hours: always }] }), 404); await refused(calendar({ holidays: [{ name: 'Eid', from: day(1), to: day(1), branchId: 'BR-NO' }] }), 404)
  const first = await ok(calendar({ holidays: [{ name: 'National Day', from: '2027-12-02', to: '2027-12-03' }] })); assert.equal(first.holidays.length, 1)
  const body = { active: true, hours: always, version: first.version, holidays: [{ id: first.holidays[0].id, name: 'National Day', from: '2027-12-02', to: '2027-12-03' }, { name: 'New Year', from: '2027-01-01', to: '2027-01-01' }] }
  const both = await Promise.all([send('/api/process/calendar', body, OWN, 'PUT'), send('/api/process/calendar', body, OWN, 'PUT')])
  assert.deepEqual(both.map(r => r.statusCode).sort(), [200, 409])
  const now = ((await get('/api/process/setup', FIN)).json() as Row).calendar; assert.deepEqual(now.holidays.map((h: Row) => h.name), ['New Year', 'National Day']); assert.equal(now.holidays[1].id, first.holidays[0].id, 'the same holiday stays the same')
  const a = (await owner.query(`SELECT after FROM audit_log WHERE entity='approver_setup' AND entity_id='calendar' ORDER BY id DESC LIMIT 1`)).rows[0].after; assert.ok(a.holidays.includes('New Year: 2027-01-01'))
})

test('what a setup may not say; a setup without reminders sends none; the migration undone and applied again', async () => {
  await refused(draft(rule([{ roles: ['finance'], remindAfterHours: 5, escalateAfterHours: 5, escalateToRole: 'owner' }])), 400, /before the approval escalates/)
  await refused(draft(rule([{ roles: ['finance'], remindEveryHours: 5 }])), 400, /first reminder/)
  await refused(draft(rule([{ roles: ['finance'], remindAfterHours: 0 }])), 400)
  const root = new URL('../', import.meta.url), undo = readFileSync(new URL('db/undo/174_reminders_working_hours_undo.sql', root), 'utf8').replace(/^\s*(BEGIN|COMMIT);/gm, ''), c = await owner.connect()
  const go = async () => { await c.query('BEGIN'); try { await c.query(undo); await c.query(readFileSync(new URL('migrations/174_reminders_working_hours.sql', root), 'utf8')) } finally { await c.query('ROLLBACK') } }
  try {
    await assert.rejects(go(), /still has reminders/)
    await publish(rule([{ roles: ['finance'] }]))
    const o = await so(), rid = await ask(o.id); await old(rid, 900); await tick(); assert.equal(await told(o.id, 'arjun'), 0); assert.equal((await box('mine', FIN, o.id))!.dueAt, null)
    await go()
  } finally { c.release() }
  assert.ok((await owner.query('SELECT approval_companies_pending() AS id')).rows.length)
})
