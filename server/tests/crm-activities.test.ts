import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { withCompany, type Db } from '../src/db.js'
import { crmSweep } from '../src/crmReminders.js'
import { nextRepeat } from '../src/routes/crmplus.js'

/* CRM stage 1, activities: visits and emails, repeating ones, reminders to the owner, and overdue ones reported to the
   manager of the owner's team. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>, cust: string, company: string
const C: Record<string, string> = {}, U: Record<string, string> = {}
const req = (method: 'GET' | 'POST' | 'PUT', url: string, who: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie: C[who]! } })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as any }
const refused = async (r: ReturnType<typeof req>, re: RegExp) => { const x = await r; assert.ok(x.statusCode >= 400 && x.statusCode < 500, `${x.statusCode} ${x.body}`); assert.match(x.body, re) }
const day = (n: number) => new Date(Date.now() + 4 * 3600e3 + n * 86400e3).toISOString().slice(0, 10)
const add = (who: string, more: object = {}) => ok(req('POST', '/api/activities', who, { type: 'Task', subject: 'Something', due: day(3), ownerId: U[who], related: { kind: 'customer', id: cust }, ...more }))
const sweep = (at?: Date) => withCompany((app as unknown as { db: Db }).db, company, tx => crmSweep(tx, company, at))
const told = async (who: string) => (await owner.query(`SELECT event, title, body, doc_no FROM notification WHERE user_id=$1 AND event LIKE 'crm.%' ORDER BY id`, [U[who]])).rows as { event: string; title: string; body: string; doc_no: string | null }[]
before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const u of ['layla', 'yousuf', 'aisha', 'arjun']) { C[u] = await login(app, `${u}@marwacoast.example`); U[u] = (await ok(req('GET', '/api/auth/me', u))).user.id }
  const c = (await owner.query(`SELECT id, company_id FROM party WHERE kind='customer' AND active ORDER BY id LIMIT 1`)).rows[0] as { id: string; company_id: string }
  cust = c.id; company = c.company_id
})
after(async () => teardown?.())

test('the next date of a repeating activity: the 31st stays, a leap day, missed days are not caught up', () => {
  assert.equal(nextRepeat('2027-01-31', 'Monthly', '2027-01-31', '2027-01-31'), '2027-02-28')
  assert.equal(nextRepeat('2027-01-31', 'Monthly', '2027-02-28', '2027-02-28'), '2027-03-31')
  assert.equal(nextRepeat('2028-01-31', 'Monthly', '2028-01-31', '2028-02-01'), '2028-02-29')
  assert.equal(nextRepeat('2026-01-15', 'Monthly', '2026-01-15', '2026-12-24'), '2027-01-15')
  assert.equal(nextRepeat('2026-12-01', 'Daily', '2026-12-01', '2026-12-24'), '2026-12-25')
  assert.equal(nextRepeat('2026-12-21', 'Weekly', '2026-12-21', '2026-12-24'), '2026-12-28')
  assert.equal(nextRepeat('2026-12-21', 'Weekly', '2027-01-04', '2026-12-24'), '2027-01-11', 'done before its date: the one after it')
  assert.equal(nextRepeat('2026-12-30', 'Daily', '2026-12-31', '2026-12-31'), '2027-01-01')
})

test('a visit keeps its place and minutes, an email its direction; both need an outcome; an unknown type is refused', async () => {
  const v = await add('aisha', { type: 'Visit', location: 'Al Quoz site', minutes: 60, direction: 'Inbound' }); assert.equal(v.type, 'Visit'); assert.equal(v.location, 'Al Quoz site'); assert.equal(v.minutes, 60); assert.equal(v.direction, null)
  const e = await add('aisha', { type: 'Email', direction: 'Inbound', minutes: 5, location: 'x' }); assert.equal(e.direction, 'Inbound'); assert.equal(e.minutes, null); assert.equal(e.location, null)
  await refused(req('POST', `/api/activities/${v.id}/complete`, 'aisha', {}), /what came of the visit/)
  await ok(req('POST', `/api/activities/${v.id}/complete`, 'aisha', { outcome: 'Measured', followUp: { type: 'Email', subject: 'Send offer', due: day(5) } }))
  assert.ok((await ok(req('GET', '/api/activities', 'aisha'))).some((a: any) => a.subject === 'Send offer' && a.type === 'Email'))
  await refused(req('POST', '/api/activities', 'aisha', { type: 'Fax', subject: 'x', due: day(1), related: { kind: 'customer', id: cust } }), /./)
  assert.equal((await req('POST', '/api/activities', 'arjun', { type: 'Visit', subject: 'x', due: day(1), related: { kind: 'customer', id: cust } })).statusCode, 403)
})

test('repeating: done makes the next, skipping one date keeps it going, cancelling ends it, and so does the last date', async () => {
  const a = await add('aisha', { subject: 'Weekly check', type: 'Call', due: day(0), time: '10:30', repeat: 'Weekly', repeatUntil: day(14), remindMin: 30, notes: 'ask about stock' })
  assert.equal(a.repeat, 'Weekly'); assert.equal(a.repeatFrom, day(0))
  const r = await ok(req('POST', `/api/activities/${a.id}/complete`, 'aisha', { outcome: 'Fine' }))
  assert.equal(r.repeated.due, day(7)); assert.equal(r.repeated.time, '10:30'); assert.equal(r.repeated.notes, 'ask about stock'); assert.equal(r.repeated.remindMin, 30); assert.equal(r.repeated.ownerId, a.ownerId); assert.equal(r.repeated.outcome, null)
  await refused(req('POST', `/api/activities/${a.id}/complete`, 'aisha', { outcome: 'again' }), /already done/)
  await ok(req('POST', `/api/activities/${r.repeated.id}/cancel`, 'aisha', { skip: true }))
  const all = async () => (await ok(req('GET', '/api/activities', 'aisha'))).filter((x: any) => x.subject === 'Weekly check')
  const third = (await all()).find((x: any) => x.status === 'Open'); assert.equal(third.due, day(14))
  assert.equal((await ok(req('POST', `/api/activities/${third.id}/complete`, 'aisha', { outcome: 'Last' }))).repeated, null, 'after its last date it stops'); assert.equal((await all()).length, 3)
  const b = await add('aisha', { subject: 'Daily call', repeat: 'Daily' }); await ok(req('POST', `/api/activities/${b.id}/cancel`, 'aisha', {}))
  assert.equal((await ok(req('GET', '/api/activities', 'aisha'))).filter((x: any) => x.subject === 'Daily call').length, 1)
  await refused(req('POST', '/api/activities', 'aisha', { type: 'Task', subject: 'x', due: day(5), repeat: 'Daily', repeatUntil: day(4), related: { kind: 'customer', id: cust } }), /last date/)
  // a lost deal takes no more follow-ups
  const d = await ok(req('POST', '/api/deals', 'aisha', { title: 'Lost one', customerId: cust, expectedClose: day(30), amount: '100' }))
  const w = await add('aisha', { subject: 'Deal call', repeat: 'Weekly', related: { kind: 'deal', id: d.id } }); await ok(req('POST', `/api/deals/${d.id}/stage`, 'aisha', { stage: 'Lost' }))
  assert.equal((await ok(req('POST', `/api/activities/${w.id}/complete`, 'aisha', { outcome: 'x' }))).repeated, null)
})

test('a reminder reaches the owner once, at the time asked for; moving the activity reminds again', async () => {
  const a = await add('aisha', { subject: 'Ring Omar', type: 'Call', due: '2027-05-10', time: '14:00', remindMin: 60 })
  await sweep(new Date('2027-05-10T08:59:00Z')); assert.equal((await told('aisha')).filter(x => x.title.includes('Ring Omar')).length, 0) // 12:59 in Dubai
  await sweep(new Date('2027-05-10T09:00:00Z')); await sweep(new Date('2027-05-10T09:05:00Z'))
  const t = (await told('aisha')).filter(x => x.title.includes('Ring Omar')); assert.equal(t.length, 1); assert.equal(t[0]!.event, 'crm.reminder'); assert.match(t[0]!.body, /10\/05\/2027 at 14:00/)
  const body = (more: object) => ({ type: 'Call', subject: 'Ring Omar', due: '2027-05-10', time: '14:00', ownerId: U.aisha, owner: a.owner, remindMin: 60, related: { kind: 'customer', id: cust }, ...more })
  await ok(req('PUT', `/api/activities/${a.id}`, 'aisha', body({ notes: 'only a note' }))); await sweep(new Date('2027-05-10T09:10:00Z')); assert.equal((await told('aisha')).filter(x => x.title.includes('Ring Omar')).length, 1)
  await ok(req('PUT', `/api/activities/${a.id}`, 'aisha', body({ due: '2027-05-12' }))); await sweep(new Date('2027-05-12T09:00:00Z')); assert.equal((await told('aisha')).filter(x => x.title.includes('Ring Omar')).length, 2)
  // done before its time: nobody is reminded
  const b = await add('aisha', { subject: 'Done early', due: '2027-06-01', remindMin: 0 }); await ok(req('POST', `/api/activities/${b.id}/complete`, 'aisha', {})); await sweep(new Date('2027-06-02T00:00:00Z'))
  assert.equal((await told('aisha')).filter(x => x.title.includes('Done early')).length, 0)
})

test('overdue ones are reported once to the team manager, together; not when switched off, and not to the owner', async () => {
  await owner.query(`UPDATE crm_activity SET status='Done' WHERE status='Open'`)
  const x = await add('aisha', { subject: 'Old one', due: day(-2) }), y = await add('aisha', { subject: 'Older one', due: day(-5) }); await add('aisha', { subject: 'Yesterday', due: day(-1) }); await add('layla', { subject: 'Mine', due: day(-9) })
  await sweep(); assert.equal((await told('layla')).length, 0, 'no team, nobody to tell')
  await ok(req('POST', '/api/crm-setup/teams', 'layla', { name: 'Dubai sales', managerId: U.layla, members: [U.aisha] }))
  await ok(req('PUT', '/api/crm-setup/limits', 'layla', { escalateDays: 0 })); await sweep(); assert.equal((await told('layla')).length, 0)
  const lim = await ok(req('PUT', '/api/crm-setup/limits', 'layla', { escalateDays: 2 })); assert.deepEqual(lim, { inactiveDays: 14, escalateDays: 2 })
  assert.ok((await owner.query('SELECT crm_companies_due() AS id')).rows.some((r: any) => r.id === company))
  await sweep(); await sweep()
  const t = await told('layla'); assert.equal(t.length, 1); assert.match(t[0]!.title, /has 2 overdue follow-ups/); assert.match(t[0]!.body, new RegExp(`${y.no}.*${x.no}`)); assert.doesNotMatch(t[0]!.body, /Yesterday|Mine/)
  await refused(req('PUT', '/api/crm-setup/limits', 'aisha', { escalateDays: 1 }), /sales manager/)
})
