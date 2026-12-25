import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// HR time on the server (full test 9 Dec): check-in and out, attendance for payroll, site muster with approval to the
// timesheet, punching machines and their logs. HR records; Finance approves musters; other roles are refused.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', HR = '', SAL = ''
let CUST = '', BR_DXB = '', PRJ = '', PRJ2 = ''
let A = '', B = '', C = '', E = ''
const t = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const month = t.slice(0, 7)
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'mariam', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; HR = c[3]!; SAL = c[4]!
  CUST = (await owner.query(`SELECT id FROM party WHERE company_id='marwa' AND kind='customer' AND active AND currency='AED' ORDER BY credit_limit DESC LIMIT 1`)).rows[0].id
  BR_DXB = (await owner.query(`SELECT id FROM branch WHERE company_id='marwa' AND name ILIKE '%dubai%' LIMIT 1`)).rows[0].id
  // four people with the company today and not on leave
  const emps = (await owner.query(`SELECT e.id FROM employee e WHERE e.company_id='marwa' AND e.status='Active' AND e.join_date <= $1::date - 40
      AND NOT EXISTS (SELECT 1 FROM leave_request l WHERE l.company_id=e.company_id AND l.emp_id=e.id AND l.status IN ('Approved','Requested') AND l.to_date >= $1::date - 2)
      ORDER BY e.emp_no LIMIT 4`, [t])).rows.map((r: { id: string }) => r.id)
  ;[A, B, C, E] = emps as [string, string, string, string]
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const day = (n: number) => new Date(Date.parse(`${t}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)

test('projects for the site tests', async () => {
  assert.equal(new Set([A, B, C, E]).size, 4)
  PRJ = (await ok(send('/api/projects', { name: 'Villa fit-out, Al Barsha', customerId: CUST, branchId: BR_DXB, start: day(-40), end: day(40), billing: 'time', rate: 120 }, OWN))).id
  PRJ2 = (await ok(send('/api/projects', { name: 'Shop refit, Deira', customerId: CUST, branchId: BR_DXB, start: day(-40), end: day(40), billing: 'fixed', contractValue: 9000 }, OWN))).id
})

test('HR checks a person in late and out; a second check-in, a future day or a bad time is refused; other roles cannot record', async () => {
  assert.equal((await send('/api/checkins', { empId: A, time: '09:25' }, WH)).statusCode, 403)
  assert.equal((await send('/api/checkins', { empId: A, time: '09:25' }, FIN)).statusCode, 403)
  assert.equal((await send('/api/checkins', { empId: A, time: '9.25' }, HR)).statusCode, 400)
  assert.equal((await send('/api/checkins', { empId: A, time: '09:25', date: day(1) }, HR)).statusCode, 400)
  const c = await ok(send('/api/checkins', { empId: A, time: '09:25' }, HR)); assert.equal(c.late, true)
  assert.equal((await send('/api/checkins', { empId: A, time: '09:30' }, HR)).statusCode, 409)
  let g = await ok(get('/api/checkins', HR))
  const row = g.staff.find((s: { id: string }) => s.id === A); assert.equal(row.status, 'Late'); assert.deepEqual(row.actions, ['out'])
  assert.equal((await send(`/api/checkins/${c.id}/out`, { time: '09:00' }, HR)).statusCode, 400)
  const o = await ok(send(`/api/checkins/${c.id}/out`, { time: '19:00' }, HR)); assert.equal(o.hours, 8.58); assert.equal(o.ot, 0.58)
  assert.equal((await send(`/api/checkins/${c.id}/out`, { time: '19:30' }, HR)).statusCode, 409)
  g = await ok(get('/api/checkins', HR))
  assert.deepEqual(g.staff.find((s: { id: string }) => s.id === A).actions, []) // done for the day: no button
  const f = await ok(get('/api/checkins', FIN)); assert.equal(f.canEdit, false); assert.ok(f.staff.every((s: { actions: string[] }) => !s.actions.length))
  assert.equal((await get('/api/checkins', WH)).statusCode, 403)
})

test('Update attendance writes the month into the attendance payroll reads; only HR may', async () => {
  const g = await ok(get(`/api/checkins?month=${month}`, HR)); assert.equal(g.canSync, true)
  assert.equal((await send('/api/attendance/sync', { month }, FIN)).statusCode, 403)
  const r = await ok(send('/api/attendance/sync', { month }, HR)); assert.ok(r.people >= 1)
  const a = (await owner.query(`SELECT late, ot_hours FROM attendance WHERE company_id='marwa' AND emp_id=$1 AND month=$2`, [A, month])).rows[0]
  assert.equal(a.late, 1); assert.equal(Number(a.ot_hours), 0.5)
  assert.equal((await send('/api/attendance/sync', { month: day(40).slice(0, 7) > month ? day(40).slice(0, 7) : '2999-01' }, HR)).statusCode, 400)
})

let S1 = ''
test('site muster: HR starts it, adds the crew, marks a half day; overtime only on a full day; submit; Finance approves to the timesheet', async () => {
  assert.equal((await send('/api/musters', { projectId: PRJ, date: t }, SAL)).statusCode, 403)
  const s = await ok(send('/api/musters', { projectId: PRJ, date: t }, HR)); S1 = s.id; assert.match(s.no, /^MUS-/); assert.equal(s.workers, 0)
  assert.equal((await send('/api/musters', { projectId: PRJ, date: t }, HR)).statusCode, 409)
  let g = await ok(get(`/api/musters?date=${t}`, HR))
  let sh = g.sheets.find((x: { id: string }) => x.id === S1); assert.deepEqual(sh.actions, ['edit']) // nothing to submit yet
  await ok(send(`/api/musters/${S1}/workers`, { empId: B }, HR)); await ok(send(`/api/musters/${S1}/workers`, { empId: C }, HR))
  assert.equal((await send(`/api/musters/${S1}/workers`, { empId: B }, HR)).statusCode, 409)
  await ok(send(`/api/musters/${S1}/mark`, { empId: C, mark: 'H' }, HR))
  assert.equal((await send(`/api/musters/${S1}/mark`, { empId: C, ot: 2 }, HR)).statusCode, 400)
  assert.equal((await send(`/api/musters/${S1}/mark`, { empId: B, ot: 9 }, HR)).statusCode, 400)
  await ok(send(`/api/musters/${S1}/mark`, { empId: B, ot: 2 }, HR))
  g = await ok(get(`/api/musters?date=${t}`, HR)); sh = g.sheets.find((x: { id: string }) => x.id === S1)
  assert.deepEqual(sh.actions, ['edit', 'submit']); assert.equal(sh.totals.hours, 14); assert.equal(sh.totals.manDays, 1.5)
  await ok(send(`/api/musters/${S1}/submit`, {}, HR))
  assert.equal((await send(`/api/musters/${S1}/mark`, { empId: B, ot: 1 }, HR)).statusCode, 409)
  assert.equal((await send(`/api/musters/${S1}/approve`, {}, HR)).statusCode, 403)
  g = await ok(get(`/api/musters?date=${t}`, FIN)); assert.deepEqual(g.sheets.find((x: { id: string }) => x.id === S1).actions, ['approve', 'reopen'])
  const a = await ok(send(`/api/musters/${S1}/approve`, {}, FIN)); assert.equal(a.logged, 2)
  const te = (await owner.query(`SELECT emp_id, hours::float AS h, billable FROM time_entry WHERE company_id='marwa' AND project_id=$1 AND work_date=$2 ORDER BY hours DESC`, [PRJ, t])).rows
  assert.deepEqual(te.map((x: { h: number }) => x.h), [10, 4]); assert.ok(te.every((x: { billable: boolean }) => x.billable))
  assert.equal((await send(`/api/musters/${S1}/approve`, {}, FIN)).statusCode, 409)
  g = await ok(get(`/api/musters?date=${t}`, FIN)); assert.deepEqual(g.sheets.find((x: { id: string }) => x.id === S1).actions, ['reopen'])
})

test('a worker on a full day at one site cannot be added at another; reopening takes the timesheet hours back', async () => {
  const s2 = await ok(send('/api/musters', { projectId: PRJ2, date: t }, HR))
  assert.equal((await send(`/api/musters/${s2.id}/workers`, { empId: B }, HR)).statusCode, 409)
  const half = await ok(send(`/api/musters/${s2.id}/workers`, { empId: C }, HR)); assert.equal(half.mark, 'H') // half a day left for C
  assert.equal((await send(`/api/musters/${s2.id}/mark`, { empId: C, mark: 'P' }, HR)).statusCode, 409)
  assert.equal((await send(`/api/musters/${S1}/reopen`, {}, HR)).statusCode, 403)
  const r = await ok(send(`/api/musters/${S1}/reopen`, {}, FIN)); assert.equal(r.removed, 2)
  assert.equal(Number((await owner.query(`SELECT count(*) FROM time_entry WHERE company_id='marwa' AND project_id=$1 AND work_date=$2`, [PRJ, t])).rows[0].count), 0)
  await ok(send(`/api/musters/${S1}/submit`, {}, HR)); assert.equal((await ok(send(`/api/musters/${S1}/approve`, {}, FIN))).logged, 2)
})

test('punching machine on a site: its log becomes check-ins (double punch once, unknown ID reported), importing twice is safe, site hours go to the timesheet once', async () => {
  assert.equal((await send('/api/punch-devices', { name: 'Site gate', model: 'ZKTeco MB20 (4G, site)', serial: 'AJYS1', projectId: PRJ2 }, WH)).statusCode, 403)
  assert.equal((await send('/api/punch-devices', { name: 'Site gate', model: 'ZKTeco MB20 (4G, site)', serial: 'AJYS1', projectId: PRJ2, ip: '10.1' }, HR)).statusCode, 400)
  assert.equal((await send('/api/punch-devices', { name: 'Site gate', model: 'ZKTeco MB20 (4G, site)', serial: 'AJYS1' }, HR)).statusCode, 400)
  const dev = (await ok(send('/api/punch-devices', { name: 'Site gate', model: 'ZKTeco MB20 (4G, site)', serial: 'AJYS1', projectId: PRJ2 }, HR))).id
  assert.equal((await send('/api/punch-devices', { name: 'Again', model: 'Other', serial: 'ajys1', branchId: BR_DXB }, HR)).statusCode, 409)
  await ok(send(`/api/employees/${E}/punch-id`, { value: '777' }, HR, 'PUT'))
  assert.equal((await send(`/api/employees/${A}/punch-id`, { value: '777' }, HR, 'PUT')).statusCode, 409)
  const log = `  777\t${t} 08:01:10\t0\t1\t0\t0\n  777\t${t} 08:02:00\t0\t1\t0\t0\n  777\t${t} 18:30:05\t1\t1\t0\t0\n99999\t${t} 08:00:00\t0\t1\t0\t0\n`
  const pl = await ok(send('/api/punch-imports/plan', { deviceId: dev, text: log }, HR))
  assert.equal(pl.format, 'ZKTeco attendance log'); assert.equal(pl.punches, 4)
  const mine = pl.rows.find((r: { userId: string }) => r.userId === '777'); assert.equal(mine.action, 'New'); assert.equal(mine.in, '08:01'); assert.equal(mine.out, '18:30')
  assert.equal(pl.rows.find((r: { userId: string }) => r.userId === '99999').action, 'Unknown ID')
  const im = await ok(send('/api/punch-imports', { deviceId: dev, text: log, file: 'AJYS1_attlog.dat' }, HR)); assert.equal(im.created, 1); assert.deepEqual(im.unknownIds, ['99999'])
  const again = await ok(send('/api/punch-imports', { deviceId: dev, text: log, file: 'AJYS1_attlog.dat' }, HR)); assert.equal(again.created, 0); assert.equal(again.duplicates, 1)
  const d = await ok(get('/api/punch-devices', HR)); assert.deepEqual(d.unknown, ['99999']); assert.equal(d.devices.find((x: { id: string }) => x.id === dev).days, 1)
  const g = await ok(get('/api/checkins', HR)); const site = g.site.find((x: { empId: string }) => x.empId === E); assert.ok(site, 'the site day is waiting for the timesheet'); assert.equal(site.hours, 9.48)
  await ok(send(`/api/checkins/${site.id}/timesheet`, {}, HR))
  assert.equal((await send(`/api/checkins/${site.id}/timesheet`, {}, HR)).statusCode, 409)
  assert.equal((await ok(get('/api/checkins', HR))).site.some((x: { empId: string }) => x.empId === E), false)
  assert.equal((await send('/api/punch-imports', { deviceId: dev, text: 'nonsense' }, HR)).statusCode, 400)
})

test('filling a muster marks everyone on the site once; only a punch on the machine is kept as from the device (audit OBS-002)', async () => {
  // C is on the first site for half the day and checked in on the second by phone; E punched on the second site's machine
  await ok(send('/api/checkins', { empId: C, time: '13:00', source: 'Mobile', projectId: PRJ2 }, HR))
  const sheet = async () => (await ok(get(`/api/musters?date=${t}`, HR))).sheets.find((x: { projectId: string }) => x.projectId === PRJ2)
  const s2 = await sheet(); assert.equal(s2.punches, 2); assert.equal(s2.otherCheckins, 1); assert.ok(s2.actions.includes('fill'))
  assert.equal((await send(`/api/musters/${s2.id}/fill`, {}, SAL)).statusCode, 403)
  assert.deepEqual(await ok(send(`/api/musters/${s2.id}/fill`, {}, HR)), { workers: 2, other: 1 })
  const lines = (await sheet()).lines as { empId: string; mark: string; ot: number; fromDevice: boolean; punch: string }[]
  assert.equal(lines.length, 2)
  const c = lines.find(l => l.empId === C)!, e = lines.find(l => l.empId === E)!
  assert.deepEqual([c.mark, c.ot, c.fromDevice, c.punch], ['H', 0, false, '13:00 (by phone)'])
  assert.deepEqual([e.mark, e.fromDevice, e.punch], ['P', true, '08:01 – 18:30'])
  // again: the same two people, not four
  assert.deepEqual(await ok(send(`/api/musters/${s2.id}/fill`, {}, HR)), { workers: 2, other: 1 }); assert.equal((await sheet()).lines.length, 2)
})

test('absence counts from a person\'s first check-in or approved muster ever, not from the 1st of the month (client, 25 Dec)', async () => {
  // a finished month whose pay is not approved, well before today: nobody of the test has a day in it yet
  const M = '2026-05', late = async (n: string) => { const id = `emp-first-${n}`
    await owner.query(`INSERT INTO employee SELECT (jsonb_populate_record(e, jsonb_build_object('id',$1::text,'emp_no',$2::text,'name',$2::text,'join_date','2026-01-01','user_id',null,'emirates_id',null,'punch_id',null))).* FROM employee e WHERE company_id='marwa' AND id=$3`, [id, `EMP-F${n}`, A]); return id }
  const chk = (emp: string, d: string) => owner.query(`INSERT INTO checkin (company_id, id, emp_id, work_date, time_in, time_out, source) VALUES ('marwa',$1,$2,$3,'09:00','18:00','Manual')`, [`ck-${emp}-${d}`, emp, d])
  const X = await late('1'), Y = await late('2'), Z = await late('3')
  await chk(X, '2026-05-20')
  await chk(Y, '2026-05-20'); await chk(Y, '2026-04-15')
  await owner.query(`INSERT INTO muster_sheet (company_id, id, doc_no, project_id, work_date, status) VALUES ('marwa','ms-first','MST-FIRST',$1,'2026-05-20','Approved'),('marwa','ms-draft','MST-DRAFT',$1,'2026-05-11','Draft')`, [PRJ])
  await owner.query(`INSERT INTO muster_line (company_id, sheet_id, emp_id, mark) VALUES ('marwa','ms-first',$1,'H'),('marwa','ms-draft',$1,'P')`, [Z])
  // May 2026 has 21 working days, 8 of them from Wednesday the 20th
  const sums = (await ok(get(`/api/checkins?month=${M}`, HR))).sums as { empId: string; workDays: number; present: number; absent: number }[]
  const of = (id: string) => { const s = sums.find(x => x.empId === id)!; return [s.workDays, s.present, s.absent] }
  assert.deepEqual(of(X), [8, 1, 7])
  assert.deepEqual(of(Y), [21, 1, 20], 'on check-in since April: the days from the 1st still count')
  assert.deepEqual(of(Z), [8, 0.5, 7.5], 'an approved muster starts the count; a draft one does not')
  await ok(send('/api/attendance/sync', { month: M }, HR))
  const saved = (await owner.query(`SELECT emp_id, absent::float AS n FROM attendance WHERE company_id='marwa' AND month=$1 AND emp_id = ANY($2) ORDER BY emp_id`, [M, [X, Y, Z]])).rows.map((r: { n: number }) => r.n)
  assert.deepEqual(saved, [7, 20, 7.5])
})
