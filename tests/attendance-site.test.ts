import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import * as M from '../src/lib/muster'
import * as P from '../src/lib/punch'
import * as C from '../src/lib/checkin'
import * as H from '../src/lib/hr'
import { addDays, today } from '../src/lib/util'

const T = today()
/** A weekday in this month before today whose payroll is not approved, with no leave or musters for the people used. */
function setup() {
  const d = seedData()
  // a clean slate for the month: no payroll lock, no seeded musters
  let day = addDays(T, -1)
  while ([0, 6].includes(new Date(day + 'T00:00:00Z').getUTCDay())) day = addDays(day, -1)
  // a night shift may start on the last day of the month before (2 Jan: 31 Dec), so that month is open too
  d.payrolls = d.payrolls.filter(r => r.month !== day.slice(0, 7) && r.month !== addDays(day, -1).slice(0, 7))
  d.musters = []
  const sites = (d.projects ?? []).filter(p => p.status === 'Open' && p.start <= day)
  const crew = d.employees.filter(e => e.status !== 'Left' && e.joinDate < day && !H.onLeave(d, e.id, day) && !C.checkins(d).some(c => c.empId === e.id && c.date === day) && !(d.timesheets ?? []).some(t => t.empId === e.id && t.date === day)).slice(0, 3)
  return { d, day, a: sites[0], b: sites[1], crew }
}

test('site muster: crew, marks, two sites in a day, approval to timesheet, reopen', () => {
  const { d, day, a, b, crew } = setup()
  assert.ok(a && b && crew.length === 3)
  assert.throws(() => M.startMuster(d, { projectId: a.id, date: addDays(T, 1) }, 'u5'), /future/)
  const s = M.startMuster(d, { projectId: a.id, date: day, crew: crew.map(e => e.id) }, 'u5')
  assert.equal(s.status, 'Draft'); assert.equal(s.lines.length, 3)
  assert.ok(s.lines.every(l => l.mark === 'P'))
  assert.throws(() => M.startMuster(d, { projectId: a.id, date: day }, 'u5'), /already has a muster/)
  // the third worker spends half the day on another site
  const s2 = M.startMuster(d, { projectId: b.id, date: day, crew: [] }, 'u5')
  assert.throws(() => M.addWorker(d, s2.id, crew[2].id, 'u5'), /full day/)
  M.setMark(d, s.id, crew[2].id, { mark: 'H' }, 'u5')
  M.addWorker(d, s2.id, crew[2].id, 'u5')
  assert.equal(s2.lines[0].mark, 'H', 'the free half of the day')
  assert.throws(() => M.setMark(d, s2.id, crew[2].id, { mark: 'P' }, 'u5'), /half day here/)
  M.setMark(d, s.id, crew[1].id, { mark: 'A' }, 'u5')
  assert.throws(() => M.setMark(d, s.id, crew[1].id, { ot: 2 }, 'u5'), /absent/)
  assert.throws(() => M.setMark(d, s.id, crew[0].id, { ot: 9 }, 'u5'), /between 0 and 8/)
  M.setMark(d, s.id, crew[0].id, { ot: 2 }, 'u5')
  const tot = M.musterTotals(d, s)
  assert.equal(tot.present, 1); assert.equal(tot.half, 1); assert.equal(tot.absent, 1); assert.equal(tot.manDays, 1.5); assert.equal(tot.hours, 14)
  assert.throws(() => M.approveMuster(d, s.id, 'u1'), /Submit/)
  M.submitMuster(d, s.id, 'u5')
  assert.throws(() => M.setMark(d, s.id, crew[0].id, { mark: 'H' }, 'u5'), /submitted/)
  const before = (d.timesheets ?? []).length
  assert.equal(M.approveMuster(d, s.id, 'u1'), 2, 'absent workers get no timesheet entry')
  const ts = (d.timesheets ?? []).slice(before)
  assert.deepEqual(ts.map(t => t.hours).sort(), [10, 4])
  assert.ok(ts.every(t => t.projectId === a.id && t.billable === (a.billing === 'time')))
  M.reopenMuster(d, s.id, 'u1')
  assert.equal((d.timesheets ?? []).length, before, 'reopening takes the timesheet entries back')
  assert.equal(s.status, 'Draft')
})

test('site muster feeds attendance: half day is half absent, overtime counted', () => {
  const { d, day, a, crew } = setup()
  const month = day.slice(0, 7)
  const s = M.startMuster(d, { projectId: a.id, date: day, crew: crew.map(e => e.id) }, 'u5')
  M.setMark(d, s.id, crew[0].id, { ot: 3 }, 'u5')
  M.setMark(d, s.id, crew[1].id, { mark: 'H' }, 'u5')
  M.setMark(d, s.id, crew[2].id, { mark: 'A' }, 'u5')
  // only approved sheets count
  assert.equal(C.musterDay(d, crew[0].id, day), undefined)
  M.submitMuster(d, s.id, 'u5'); M.approveMuster(d, s.id, 'u1')
  const m0 = C.monthFromCheckins(d, crew[0].id, month, T), m1 = C.monthFromCheckins(d, crew[1].id, month, T), m2 = C.monthFromCheckins(d, crew[2].id, month, T)
  const base0 = { ...m0 }
  assert.equal(m0.mustered, 1); assert.ok(m0.otHours >= 3)
  assert.equal(m1.absent - Math.floor(m1.absent), 0.5, 'a half day counts half absent')
  assert.ok(m2.absent >= 1)
  C.syncAttendance(d, month, 'u5', T)
  assert.equal(H.attendanceFor(d, crew[1].id, month)!.absent, m1.absent)
  assert.equal(H.attendanceFor(d, crew[0].id, month)!.otHours, base0.otHours)
  // payroll pays the overtime and deducts the half day
  assert.ok(H.computeLine(d, crew[0], month).overtime > 0)
  assert.ok(H.computeLine(d, crew[1], month).absenceDeduction > 0)
})

test('punch log: ZKTeco attlog and CSV exports are read', () => {
  const att = P.parsePunchLog('    8\t2026-12-03 07:58:12\t0\t1\t0\t0\n    8\t2026-12-03 18:04:40\t1\t1\t0\t0\nnonsense\n')
  assert.equal(att.format, 'ZKTeco attendance log')
  assert.deepEqual(att.punches, [{ userId: '8', date: '2026-12-03', time: '07:58' }, { userId: '8', date: '2026-12-03', time: '18:04' }])
  assert.equal(att.errors.length, 1)
  const csv = P.parsePunchLog('AC-No.,Name,Time,State\n008,"Mwangi, Joseph",03/12/2026 7:58 AM,C/In\n008,"Mwangi, Joseph",03/12/2026 6:04 PM,C/Out\n')
  assert.deepEqual(csv.punches.map(p => `${p.userId} ${p.date} ${p.time}`), ['8 2026-12-03 07:58', '8 2026-12-03 18:04'], 'day first, AM/PM, leading zeros dropped')
  const split = P.parsePunchLog('Employee Code;Date;Time\n12;2026-12-02;06:30\n')
  assert.deepEqual(split.punches, [{ userId: '12', date: '2026-12-02', time: '06:30' }])
  assert.match(P.parsePunchLog('Name,Date Time\nx,2026-12-02 06:30\n').errors[0], /user ID column/)
  assert.equal(P.parsePunchLog('9\t2026-02-30 08:00:00').punches.length, 0, 'impossible dates are refused')
})

test('punch import: new days, double punches, night shifts, duplicates, unknown IDs and leave', () => {
  const { d, day } = setup()
  const dev = P.devices(d).find(x => x.branchId === 'BR-DXB')!
  const free = d.employees.filter(e => e.status !== 'Left' && e.branchId === 'BR-DXB' && !C.checkins(d).some(c => c.empId === e.id && (c.date === day || c.date === addDays(day, -1))) && !H.onLeave(d, e.id, day) && e.joinDate < addDays(day, -1))
  const [x, y] = free
  const prev = addDays(day, -1)
  const log = [
    `${P.punchIdOf(x)}\t${day} 07:58:00\t0`, `${P.punchIdOf(x)}\t${day} 07:59:00\t0`, `${P.punchIdOf(x)}\t${day} 18:10:00\t1`,
    `${P.punchIdOf(y)}\t${prev} 22:00:00\t0`, `${P.punchIdOf(y)}\t${day} 06:00:00\t1`, // a night shift ending the next morning
    `4242\t${day} 08:00:00\t0`,
  ].join('\n')
  const plan = P.planImport(d, dev.id, P.parsePunchLog(log).punches, T)
  const px = plan.find(r => r.empId === x.id)!
  assert.equal(px.action, 'New'); assert.equal(px.in, '07:58'); assert.equal(px.out, '18:10'); assert.equal(px.punches, 3)
  const py = plan.filter(r => r.empId === y.id)
  assert.equal(py.length, 1, 'the 06:00 punch closes the night shift')
  assert.equal(py[0].date, prev); assert.equal(py[0].out, '06:00')
  assert.equal(plan.find(r => r.userId === '4242')!.action, 'Unknown ID')
  const r1 = P.importPunches(d, dev.id, log, 'attlog.dat', 'u5', T)
  assert.equal(r1.created, 2); assert.deepEqual(r1.unknownIds, ['4242'])
  const cx = C.checkins(d).find(c => c.empId === x.id && c.date === day)!
  assert.equal(cx.source, 'Device'); assert.equal(cx.deviceId, dev.id)
  assert.equal(C.dayFacts(d, C.checkins(d).find(c => c.empId === y.id && c.date === prev)!).hours, 7, 'night shift hours wrap past midnight')
  // importing again changes nothing
  const r2 = P.importPunches(d, dev.id, log, 'attlog.dat', 'u5', T)
  assert.equal(r2.created, 0); assert.equal(r2.updated, 0); assert.equal(r2.duplicates, 2)
  // a later punch closes an open day
  const later = P.importPunches(d, dev.id, `${P.punchIdOf(x)}\t${day} 19:30:00\t1`, 'late.dat', 'u5', T)
  assert.equal(later.updated, 1); assert.equal(cx.out, '19:30')
  // a day checked in by hand is kept
  const z = free[2]
  if (z) {
    C.checkIn(d, { empId: z.id, date: day, time: '08:30' }, 'u5')
    const pz = P.planImport(d, dev.id, P.parsePunchLog(`${P.punchIdOf(z)}\t${day} 08:00:00`).punches, T)[0]
    assert.equal(pz.action, 'Skipped'); assert.match(pz.reason!, /by hand/)
  }
  // future dates and the user ID rules
  assert.equal(P.planImport(d, dev.id, [{ userId: P.punchIdOf(x), date: addDays(T, 2), time: '08:00' }], T)[0].action, 'Skipped')
  assert.throws(() => P.setPunchId(d, x.id, P.punchIdOf(y), 'u5'), /already enrolled/)
  P.setPunchId(d, x.id, '4242', 'u5')
  assert.equal(P.planImport(d, dev.id, P.parsePunchLog(log).punches, T).find(r => r.userId === '4242')!.empId, x.id)
})

test('site punching machine fills the muster, and hours are never timesheeted twice', () => {
  const { d, day } = setup()
  const site = P.devices(d).find(x => x.projectId)!
  // the sample company may already hold a check-in at this site on that day (it depends on the weekday it is seeded): the
  // same day is made on every date, with one person who checked in on the site by phone and the rest on the machine (OBS-002)
  C.checkins(d).splice(0, Infinity, ...C.checkins(d).filter(c => c.date !== day))
  const crew = d.employees.filter(e => e.missionProjectId === site.projectId && e.joinDate < day)
  assert.ok(crew.length)
  const phone = d.employees.find(e => e.status !== 'Left' && e.joinDate < day && !crew.includes(e) && !H.onLeave(d, e.id, day))!
  C.checkIn(d, { empId: phone.id, date: day, time: '09:00', projectId: site.projectId, source: 'Mobile' }, 'u5')
  const log = crew.map(e => `${P.punchIdOf(e)}\t${day} 06:50:00\t0\n${P.punchIdOf(e)}\t${day} 19:40:00\t1`).join('\n')
  P.importPunches(d, site.id, log, 'site.dat', 'u5', T)
  const c = C.checkins(d).find(x => x.empId === crew[0].id && x.date === day)!
  assert.equal(c.projectId, site.projectId, 'tagged to the site')
  const s = M.startMuster(d, { projectId: site.projectId!, date: day, crew: [] }, 'u5')
  assert.deepEqual(M.fillFromSite(d, s.id, 'u5'), { workers: crew.length + 1, other: 1 })
  assert.equal(new Set(s.lines.map(l => l.empId)).size, crew.length + 1, 'each worker once')
  const machine = s.lines.filter(l => l.empId !== phone.id)
  assert.deepEqual(machine.map(l => l.empId).sort(), crew.map(e => e.id).sort())
  assert.ok(machine.every(l => l.mark === 'P' && l.ot === 3.5 && l.fromDevice), 'office shift 09:00 to 18:00: 11.8 h worked, 3.5 h overtime')
  const ph = s.lines.find(l => l.empId === phone.id)!
  assert.deepEqual([ph.mark, ph.ot, ph.fromDevice], ['P', 0, false], 'on the site, but not from the machine')
  assert.equal(M.filledWords({ workers: 3, other: 1 }), '3 workers marked: 2 from the punching machine, 1 checked in by phone or by hand.')
  assert.equal(M.filledWords({ workers: 2, other: 0 }), '2 workers marked from the punching machine.')
  // filling again changes nothing and adds nobody
  assert.equal(M.fillFromDevice(d, s.id, 'u5'), crew.length + 1); assert.equal(s.lines.length, crew.length + 1)
  M.submitMuster(d, s.id, 'u5'); M.approveMuster(d, s.id, 'u1')
  assert.throws(() => C.toTimesheet(d, c.id, 'u5'), /site muster/)
})

test('seeded demo: devices, musters and the sample log', () => {
  const d = seedData()
  assert.ok(P.devices(d).length >= 2)
  assert.ok(M.musters(d).length >= 1)
  assert.equal(P.punchIdClashes(d).length, 0, 'every enrolled user ID is unique')
  const site = P.devices(d).find(x => x.projectId)!
  const s = P.sampleLog(d, site.id, T)
  const plan = P.planImport(d, site.id, P.parsePunchLog(s.text).punches, T)
  assert.ok(plan.some(r => r.action === 'Unknown ID'))
})

test('absence counts from the first check-in or approved muster ever, not from the 1st of the month', () => {
  const { d, crew } = setup()
  const id = crew[0].id, month = '2026-10', on = '2026-11-20'
  d.employees.find(e => e.id === id)!.joinDate = '2026-01-01'
  d.checkins = C.checkins(d).filter(c => c.empId !== id)
  const like = { id: 'ck1', empId: id, date: '2026-10-21', in: '09:00', out: '18:00', source: 'Manual', by: 'u5' } as unknown as ReturnType<typeof C.checkins>[number]
  d.checkins.push(like)
  // Wed 21 Oct worked; 22, 23 and 26 to 30 Oct missed: 7 days, not the 14 working days before the 21st as well
  let m = C.monthFromCheckins(d, id, month, on)
  assert.deepEqual([m.workDays, m.present, m.absent], [8, 1, 7])
  // on check-in since September: the days from the 1st count, as before
  d.checkins.push({ ...like, id: 'ck0', date: '2026-09-15' })
  m = C.monthFromCheckins(d, id, month, on)
  assert.deepEqual([m.workDays, m.present, m.absent], [22, 1, 21])
})
