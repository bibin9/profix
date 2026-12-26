import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, requirePerm, notFound, badRequest, conflict, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { lockedMonth, monthEnd } from './hr.js'
import { parsePunchLog, type Punch } from '../punchlog.js'
import { checkFields } from '../masterFields.js'

/* HR time on the server (full test 9 Dec): Check-in, Site Muster and Punching Machines.
   - A check-in is one person's day: time in, time out, the source (device, mobile, HR by hand) and, on a site, the project.
     Each day is measured against the office day (09:00 to 18:00, an hour's break on days over six hours): more than ten
     minutes after the start is late, hours beyond the shift are overtime.
   - A muster is the foreman's roll call of a site's crew: present, half day or absent, overtime on a full day only. HR
     submits it, an approver (HR post) approves it, and its hours go on the project's timesheet.
   - Approved musters rule their day; otherwise a check-in counts. Absence counts from a person's first check-in or muster. "Update attendance" writes the month's absence, late
     arrivals and overtime into the attendance that payroll reads. Payroll approved for a month locks the update, the
     musters and device imports for that month; people still clock in and out (as in the prototype).
   - A punching machine's log (file or pasted) becomes check-ins: first punch in, last punch out; importing twice is safe. */
const dateRe = /^\d{4}-\d{2}-\d{2}$/
const monthRe = /^\d{4}-\d{2}$/
const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/
const GRACE_MIN = 10
const SHIFT = { name: 'Office', start: '09:00', end: '18:00' }
const DAY_HOURS = 8, MAX_OT = 8
const MARK_DAY = { P: 1, H: 0.5, A: 0 } as const
type Mark = keyof typeof MARK_DAY
const MARK_LABEL: Record<Mark, string> = { P: 'Present', H: 'Half day', A: 'Absent' }
const DEVICE_MODELS = ['ZKTeco K40', 'ZKTeco SpeedFace V5L', 'ZKTeco MB20 (4G, site)', 'eSSL X990', 'Hikvision DS-K1T343', 'Other'] as const
const DOUBLE_PUNCH_MIN = 2

const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const r2 = (n: number) => Math.round(n * 100) / 100
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const weekday = (iso: string) => { const k = new Date(`${iso}T00:00:00Z`).getUTCDay(); return k !== 0 && k !== 6 }
const prevMonth = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7)
const branchesOf = (p: Principal) => p.branches === 'all' ? null : p.branches
const seesCost = (p: Principal) => can(p, 'finance', 'view') || can(p, 'hr', 'view')

interface Chk { id: string; empId: string; date: string; in: string; out: string | null; projectId: string | null; source: 'Device' | 'Mobile' | 'Manual'; deviceId: string | null; note: string; timeEntryId: string | null }
const CHK_COLS = `c.id, c.emp_id AS "empId", to_char(c.work_date,'YYYY-MM-DD') AS date, c.time_in AS "in", c.time_out AS "out", c.project_id AS "projectId", c.source, c.device_id AS "deviceId", c.note, c.time_entry_id AS "timeEntryId"`

/** Late, hours worked (less an hour's break on days over six hours) and overtime beyond the office day. */
export function dayFacts(c: Pick<Chk, 'in' | 'out'>) {
  const lateBy = Math.max(0, mins(c.in) - mins(SHIFT.start))
  const late = lateBy > GRACE_MIN
  if (!c.out) return { late, lateBy, hours: 0, ot: 0 }
  let span = mins(c.out) - mins(c.in); if (span < 0) span += 24 * 60
  const hours = r2((span > 360 ? span - 60 : span) / 60)
  const shiftSpan = mins(SHIFT.end) - mins(SHIFT.start)
  const shiftHours = (shiftSpan > 360 ? shiftSpan - 60 : shiftSpan) / 60
  return { late, lateBy, hours, ot: r2(Math.max(0, hours - shiftHours)) }
}
const lineHours = (mark: Mark, ot: number) => r2(DAY_HOURS * MARK_DAY[mark] + (mark === 'P' ? ot : 0))

interface Emp { id: string; no: string; name: string; department: string; designation: string; branchId: string; branchName: string; joinDate: string; status: string; punchId: string | null; hourly: string }
const EMP_SQL = `SELECT e.id, e.emp_no AS no, e.name, e.department, e.designation, e.branch_id AS "branchId", b.name AS "branchName", to_char(e.join_date,'YYYY-MM-DD') AS "joinDate", e.status, e.punch_id AS "punchId",
    round((e.basic + e.housing + e.transport + e.other) / 208, 2)::text AS hourly
  FROM employee e JOIN branch b ON b.company_id=e.company_id AND b.id=e.branch_id WHERE e.company_id=$1`
const staffOf = async (tx: Tx, p: Principal, all = false) => (await tx.query<Emp>(`${EMP_SQL} AND ($2::text[] IS NULL OR e.branch_id = ANY($2)) ORDER BY e.emp_no`, [p.companyId, all ? null : branchesOf(p)])).rows
async function empOf(tx: Tx, p: Principal, id: string) {
  const e = (await tx.query<Emp>(`${EMP_SQL} AND e.id=$2`, [p.companyId, id])).rows[0]
  if (!e || !canBranch(p, e.branchId)) throw badRequest('Choose the employee.')
  return e
}
/** The device user ID: set by HR, otherwise the number in the employee number (EMP-008 is 8). */
const punchIdOf = (e: Pick<Emp, 'punchId' | 'no'>) => e.punchId?.trim() || e.no.replace(/\D/g, '').replace(/^0+(?=\d)/, '')

type Leave = { empId: string; from: string; to: string }
const leavesIn = async (tx: Tx, companyId: string, from: string, to: string) => (await tx.query<Leave>(
  `SELECT emp_id AS "empId", to_char(from_date,'YYYY-MM-DD') AS from, to_char(to_date,'YYYY-MM-DD') AS to FROM leave_request WHERE company_id=$1 AND status='Approved' AND from_date <= $3 AND to_date >= $2`, [companyId, from, to])).rows
const onLeave = (ls: Leave[], empId: string, day: string) => ls.some(l => l.empId === empId && l.from <= day && l.to >= day)
const lockText = async (tx: Tx, companyId: string, month: string) => { const l = await lockedMonth(tx, companyId, month); return l ? `Payroll ${l.doc_no} for ${month} is ${l.status.toLowerCase()}: attendance for that month is locked.` : null }
const checkUnlocked = async (tx: Tx, companyId: string, date: string) => { const t = await lockText(tx, companyId, date.slice(0, 7)); if (t) throw conflict(t) }

interface Proj { id: string; no: string; name: string; branchId: string; status: string; start: string; billing: 'time' | 'fixed' }
const PROJ_SQL = `SELECT id, doc_no AS no, name, branch_id AS "branchId", status, to_char(start_date,'YYYY-MM-DD') AS start, billing FROM project WHERE company_id=$1`
async function projOf(tx: Tx, p: Principal, id: string) {
  const r = (await tx.query<Proj>(`${PROJ_SQL} AND id=$2`, [p.companyId, id])).rows[0]
  if (!r || !canBranch(p, r.branchId)) throw badRequest('Choose the site (project).')
  return r
}
const openProjects = async (tx: Tx, p: Principal) => (await tx.query<Proj>(`${PROJ_SQL} AND status='Open' ORDER BY doc_no`, [p.companyId])).rows.filter(x => canBranch(p, x.branchId))

/** Put hours on a project's timesheet, keeping a person's day within 16 hours. */
async function addTime(tx: Tx, p: Principal, x: { projectId: string; empId: string; date: string; hours: number; billable: boolean; note: string }, name: string) {
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`timesheet:${p.companyId}:${x.empId}:${x.date}`])
  const day = Number((await tx.query<{ h: string }>('SELECT COALESCE(sum(hours),0)::text AS h FROM time_entry WHERE company_id=$1 AND emp_id=$2 AND work_date=$3', [p.companyId, x.empId, x.date])).rows[0]!.h)
  if (day + x.hours > 16) throw conflict(`${name} already has ${day} hours on the timesheet for ${x.date}. A day cannot exceed 16.`)
  const id = randomUUID()
  await tx.query(`INSERT INTO time_entry (company_id, id, project_id, emp_id, work_date, hours, billable, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [p.companyId, id, x.projectId, x.empId, x.date, x.hours.toFixed(2), x.billable, x.note, p.userId])
  return id
}

/* ---------------- the month from check-ins and approved musters ---------------- */
async function monthFacts(tx: Tx, p: Principal, month: string, on: string, only?: string[]) {
  const ms = `${month}-01`, me_ = monthEnd(month)
  const chk = (await tx.query<Chk>(`SELECT ${CHK_COLS} FROM checkin c WHERE c.company_id=$1 AND c.work_date BETWEEN $2 AND $3`, [p.companyId, ms, me_])).rows
  const must = (await tx.query<{ empId: string; date: string; mark: Mark; ot: string }>(
    `SELECT l.emp_id AS "empId", to_char(s.work_date,'YYYY-MM-DD') AS date, l.mark, l.ot::text FROM muster_line l JOIN muster_sheet s ON s.company_id=l.company_id AND s.id=l.sheet_id
      WHERE l.company_id=$1 AND s.status='Approved' AND s.work_date BETWEEN $2 AND $3`, [p.companyId, ms, me_])).rows
  const leaves = await leavesIn(tx, p.companyId, ms, me_)
  const staff = new Map((await staffOf(tx, p)).map(e => [e.id, e]))
  const who = [...new Set([...chk.map(c => c.empId), ...must.map(m => m.empId)])].filter(id => staff.has(id) && (!only || only.includes(id)))
  // a person is on check-in from their first day in it, at the door or on an approved muster: earlier days are nobody's record,
  // so they are not absences (client, 25 Dec). Someone with a day in an earlier month counts from the 1st, as before.
  const first = new Map((await tx.query<{ empId: string; day: string }>(
    `SELECT x.emp_id AS "empId", to_char(min(x.d),'YYYY-MM-DD') AS day FROM (
       SELECT emp_id, work_date AS d FROM checkin WHERE company_id=$1 AND emp_id = ANY($2)
       UNION ALL SELECT l.emp_id, s.work_date FROM muster_line l JOIN muster_sheet s ON s.company_id=l.company_id AND s.id=l.sheet_id WHERE l.company_id=$1 AND s.status='Approved' AND l.emp_id = ANY($2)
     ) x GROUP BY x.emp_id`, [p.companyId, who])).rows.map(r => [r.empId, r.day]))
  const last = me_ < on ? me_ : on
  return who.map(empId => {
    const e = staff.get(empId)!
    const mine = chk.filter(c => c.empId === empId)
    let workDays = 0, absent = 0, leave = 0, present = 0, mustered = 0, ot = 0
    for (let day = ms; day <= last; day = addDays(day, 1)) {
      if (day < e.joinDate) continue
      if (day < (first.get(empId) ?? ms) && !onLeave(leaves, empId, day)) continue
      const lines = must.filter(m => m.empId === empId && m.date === day)
      const m = lines.length ? { share: Math.min(1, lines.reduce((t, l) => t + MARK_DAY[l.mark], 0)), ot: lines.reduce((t, l) => t + (l.mark === 'A' ? 0 : Number(l.ot)), 0) } : undefined
      const c = mine.find(x => x.date === day)
      if (m) mustered++
      if (!weekday(day)) {
        if (m) ot += m.share * DAY_HOURS + m.ot
        else if (c) { present++; ot += dayFacts(c).ot }
        continue
      }
      workDays++
      if (onLeave(leaves, empId, day)) { leave++; if (c) { present++; ot += dayFacts(c).ot } continue }
      if (m) { present += m.share; absent += 1 - m.share; ot += m.ot }
      else if (c) { present++; ot += dayFacts(c).ot }
      else if (day < on) absent++
    }
    return { empId, name: e.name, workDays, present, absent, leave, mustered, late: mine.filter(c => dayFacts(c).late).length, otHours: r2(ot), open: mine.filter(c => !c.out).length }
  })
}

const CheckinIn = z.object({ empId: z.string().min(1, 'Choose the employee.'), date: z.string().regex(dateRe).optional(), time: z.string().regex(timeRe, 'Enter the time as HH:MM, for example 08:05.'),
  projectId: z.string().max(60).optional(), source: z.enum(['Device', 'Mobile', 'Manual']).default('Manual'), note: z.string().max(200).default('') })
const WhereIn = z.object({ branchId: z.string().max(60).optional(), projectId: z.string().max(60).optional() })
const DeviceIn = WhereIn.extend({ name: z.string().trim().min(1, 'Name the device, for example "Dubai warehouse gate".').max(120), model: z.enum(DEVICE_MODELS),
  serial: z.string().trim().min(1, 'Enter the serial number printed on the device.').max(60), ip: z.string().trim().max(40).default('') })
const LogIn = z.object({ deviceId: z.string().min(1, 'Choose the device the log came from.'), text: z.string().max(2_000_000), file: z.string().max(200).default('') })

/** The next valid steps for this user on a site muster. */
export const sheetActions = (p: Principal, s: { status: string }, lines: number) => {
  const out: string[] = []
  if (s.status === 'Draft' && can(p, 'hr', 'create')) { out.push('edit'); if (lines) out.push('submit') }
  if (s.status === 'Submitted' && can(p, 'hr', 'post')) out.push('approve')
  if (s.status !== 'Draft' && can(p, 'hr', 'post')) out.push('reopen')
  return out
}

export async function hrTimeRoutes(app: FastifyInstance) {
  const db = app.db

  /* ---------------- check-in ---------------- */
  app.get('/checkins', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'view')
    const t = today()
    const q = z.object({ month: z.string().regex(monthRe).optional() }).parse(req.query)
    const month = q.month ?? t.slice(0, 7)
    return withCompany(db, p.companyId, async tx => {
      const staff = (await staffOf(tx, p)).filter(e => e.status === 'Active' && e.joinDate <= t)
      const todays = new Map((await tx.query<Chk>(`SELECT ${CHK_COLS} FROM checkin c WHERE c.company_id=$1 AND c.work_date=$2`, [p.companyId, t])).rows.map(c => [c.empId, c]))
      const leaves = await leavesIn(tx, p.companyId, t, t)
      const sums = await monthFacts(tx, p, month, t)
      const att = new Map((await tx.query<{ emp_id: string; absent: string; late: number; ot_hours: string }>('SELECT emp_id, absent, late, ot_hours FROM attendance WHERE company_id=$1 AND month=$2', [p.companyId, month])).rows.map(a => [a.emp_id, a]))
      const locked = await lockText(tx, p.companyId, month)
      const canEdit = can(p, 'hr', 'create')
      const staffIds = new Set(staff.map(e => e.id))
      const site = (await tx.query<Chk & { projectNo: string }>(`SELECT ${CHK_COLS}, j.doc_no AS "projectNo" FROM checkin c JOIN project j ON j.company_id=c.company_id AND j.id=c.project_id
          WHERE c.company_id=$1 AND c.time_out IS NOT NULL AND c.time_entry_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM muster_line l JOIN muster_sheet s ON s.company_id=l.company_id AND s.id=l.sheet_id WHERE l.company_id=c.company_id AND l.emp_id=c.emp_id AND s.work_date=c.work_date AND s.project_id=c.project_id AND l.time_entry_id IS NOT NULL)
          ORDER BY c.work_date DESC LIMIT 200`, [p.companyId])).rows.filter(c => staffIds.has(c.empId) || (p.branches === 'all'))
      const names = new Map((await staffOf(tx, p)).map(e => [e.id, e.name]))
      return {
        today: t, month, months: [t.slice(0, 7), prevMonth(t.slice(0, 7))], shift: SHIFT, grace: GRACE_MIN, canEdit, locked,
        canSync: canEdit && !locked && sums.length > 0,
        staff: staff.map(e => {
          const c = todays.get(e.id), f = c ? dayFacts(c) : null
          const status = onLeave(leaves, e.id, t) ? 'On leave' : !c ? 'Not in' : c.out ? 'Out' : f!.late ? 'Late' : 'In'
          return { id: e.id, no: e.no, name: e.name, department: e.department, branchName: e.branchName, status, checkinId: c?.id ?? null, in: c?.in ?? '', out: c?.out ?? '', hours: c?.out ? f!.hours : null,
            actions: !canEdit || status === 'On leave' || status === 'Out' ? [] : c ? ['out'] : ['in'] }
        }),
        sums: sums.map(s => { const a = att.get(s.empId); return { ...s, att: a ? { absent: Number(a.absent), late: a.late, otHours: Number(a.ot_hours) } : null } }),
        site: site.map(c => ({ id: c.id, date: c.date, empId: c.empId, name: names.get(c.empId) ?? '', projectNo: c.projectNo, in: c.in, out: c.out, hours: dayFacts(c).hours, actions: canEdit ? ['timesheet'] : [] })),
        projects: (await openProjects(tx, p)).map(x => ({ id: x.id, no: x.no, name: x.name })),
      }
    })
  })

  app.post('/checkins', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = CheckinIn.parse(req.body)
    const date = b.date ?? today()
    if (date > today()) throw badRequest('You cannot check in for a future day.')
    return withCompany(db, p.companyId, async tx => {
      const e = await empOf(tx, p, b.empId)
      if (e.status === 'Left') throw badRequest(`${e.name} has left the company.`)
      if (date < e.joinDate) throw badRequest(`${e.name} joins on ${e.joinDate}.`)
      if (onLeave(await leavesIn(tx, p.companyId, date, date), e.id, date)) throw conflict(`${e.name} is on approved leave that day.`)
      if (b.projectId) { const pr = await projOf(tx, p, b.projectId); if (pr.status !== 'Open') throw conflict(`${pr.no} is ${pr.status.toLowerCase()}.`) }
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`checkin:${p.companyId}:${e.id}:${date}`])
      if ((await tx.query('SELECT 1 FROM checkin WHERE company_id=$1 AND emp_id=$2 AND work_date=$3', [p.companyId, e.id, date])).rowCount) throw conflict(`${e.name} already checked in on ${date}.`)
      const id = randomUUID()
      await tx.query(`INSERT INTO checkin (company_id, id, emp_id, work_date, time_in, project_id, source, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [p.companyId, id, e.id, date, b.time, b.projectId || null, b.source, b.note.trim(), p.userId])
      await audit(tx, p, 'check_in', 'employee', e.id, null, { date, time: b.time, source: b.source, note: b.note.trim() || undefined }, req.ip)
      return { id, name: e.name, late: dayFacts({ in: b.time, out: null }).late }
    })
  })

  app.post('/checkins/:id/out', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { id } = z.object({ id: z.string() }).parse(req.params)
    const b = z.object({ time: z.string().regex(timeRe, 'Enter the time as HH:MM, for example 17:30.') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`checkin:${p.companyId}:${id}`])
      const c = (await tx.query<Chk>(`SELECT ${CHK_COLS} FROM checkin c WHERE c.company_id=$1 AND c.id=$2`, [p.companyId, id])).rows[0]
      if (!c) throw notFound('Check-in')
      const e = await empOf(tx, p, c.empId)
      if (c.out) throw conflict(`Already checked out at ${c.out}.`)
      if (mins(b.time) <= mins(c.in) && mins(b.time) > 4 * 60) throw badRequest(`Check-out must be after check-in at ${c.in}.`)
      await tx.query('UPDATE checkin SET time_out=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.time])
      await audit(tx, p, 'check_out', 'employee', e.id, { date: c.date, in: c.in }, { out: b.time }, req.ip)
      return { name: e.name, ...dayFacts({ in: c.in, out: b.time }) }
    })
  })

  /** Site hours on a project become a billable timesheet entry. */
  app.post('/checkins/:id/timesheet', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { id } = z.object({ id: z.string() }).parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`checkin:${p.companyId}:${id}`])
      const c = (await tx.query<Chk>(`SELECT ${CHK_COLS} FROM checkin c WHERE c.company_id=$1 AND c.id=$2`, [p.companyId, id])).rows[0]
      if (!c) throw notFound('Check-in')
      const e = await empOf(tx, p, c.empId)
      if (!c.projectId) throw badRequest('This check-in is not on a project.')
      if (!c.out) throw conflict('Check out first, so the hours are known.')
      if (c.timeEntryId) throw conflict('Already on the timesheet.')
      const ms = (await tx.query<{ doc_no: string }>(`SELECT s.doc_no FROM muster_line l JOIN muster_sheet s ON s.company_id=l.company_id AND s.id=l.sheet_id
        WHERE l.company_id=$1 AND l.emp_id=$2 AND s.work_date=$3 AND s.project_id=$4 AND l.time_entry_id IS NOT NULL`, [p.companyId, c.empId, c.date, c.projectId])).rows[0]
      if (ms) throw conflict(`Already on the timesheet from site muster ${ms.doc_no}.`)
      const pr = await projOf(tx, p, c.projectId)
      if (pr.status !== 'Open') throw conflict(`${pr.no} is ${pr.status.toLowerCase()}: time can no longer be logged.`)
      const f = dayFacts(c)
      if (!(f.hours > 0)) throw badRequest('No hours to log.')
      const te = await addTime(tx, p, { projectId: pr.id, empId: c.empId, date: c.date, hours: Math.min(16, f.hours), billable: true, note: `From check-in ${c.in} to ${c.out}` }, e.name)
      await tx.query('UPDATE checkin SET time_entry_id=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, te])
      await audit(tx, p, 'to_timesheet', 'checkin', id, null, { project: pr.no, emp: e.name, date: c.date, hours: f.hours }, req.ip)
      return { timeEntryId: te, hours: f.hours, projectNo: pr.no }
    })
  })

  /** Everyone on check-in or an approved site muster: the month's absence, late arrivals and overtime go into attendance. */
  app.post('/attendance/sync', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = z.object({ month: z.string().regex(monthRe) }).parse(req.body)
    if (b.month > today().slice(0, 7)) throw badRequest('That month has not started yet.')
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`attendance-sync:${p.companyId}:${b.month}`])
      await checkUnlocked(tx, p.companyId, `${b.month}-01`)
      const sums = await monthFacts(tx, p, b.month, today())
      if (!sums.length) throw conflict(`No check-ins or approved site musters in ${b.month}.`)
      for (const s of sums) {
        const absent = Math.round(s.absent * 2) / 2, ot = Math.min(200, Math.round(s.otHours * 2) / 2)
        await tx.query(`INSERT INTO attendance (company_id, emp_id, month, absent, late, ot_hours, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
          ON CONFLICT (company_id, emp_id, month) DO UPDATE SET absent=EXCLUDED.absent, late=EXCLUDED.late, ot_hours=EXCLUDED.ot_hours, updated_by=EXCLUDED.updated_by`,
          [p.companyId, s.empId, b.month, absent, s.late, ot, p.userId])
      }
      await audit(tx, p, 'attendance_sync', 'attendance', b.month, null, { people: sums.length }, req.ip)
      return { people: sums.length }
    })
  })

  /* ---------------- site muster ---------------- */
  interface Sheet { id: string; no: string; projectId: string; projectNo: string; projectName: string; branchId: string; billing: 'time' | 'fixed'; date: string; status: 'Draft' | 'Submitted' | 'Approved'
    submittedBy: string | null; submittedOn: string | null; approvedBy: string | null; approvedOn: string | null }
  interface Line { sheetId: string; empId: string; mark: Mark; ot: string; note: string; fromDevice: boolean; timeEntryId: string | null }
  const SHEET_SQL = `SELECT s.id, s.doc_no AS no, s.project_id AS "projectId", j.doc_no AS "projectNo", j.name AS "projectName", j.branch_id AS "branchId", j.billing, to_char(s.work_date,'YYYY-MM-DD') AS date, s.status,
      su.name AS "submittedBy", to_char(s.submitted_on,'YYYY-MM-DD') AS "submittedOn", au.name AS "approvedBy", to_char(s.approved_on,'YYYY-MM-DD') AS "approvedOn"
    FROM muster_sheet s JOIN project j ON j.company_id=s.company_id AND j.id=s.project_id
    LEFT JOIN app_user su ON su.company_id=s.company_id AND su.id=s.submitted_by LEFT JOIN app_user au ON au.company_id=s.company_id AND au.id=s.approved_by WHERE s.company_id=$1`
  const LINE_SQL = `SELECT sheet_id AS "sheetId", emp_id AS "empId", mark, ot::text, note, from_device AS "fromDevice", time_entry_id AS "timeEntryId" FROM muster_line WHERE company_id=$1`
  async function sheetOf(tx: Tx, p: Principal, id: string) {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`muster:${p.companyId}:${id}`])
    const s = (await tx.query<Sheet>(`${SHEET_SQL} AND s.id=$2`, [p.companyId, id])).rows[0]
    if (!s || !canBranch(p, s.branchId)) throw notFound('Muster sheet')
    return s
  }
  const linesOf = async (tx: Tx, companyId: string, ids: string[]) => (await tx.query<Line>(`${LINE_SQL} AND sheet_id = ANY($2)`, [companyId, ids])).rows
  const draftOnly = (s: Sheet) => { if (s.status !== 'Draft') throw conflict(`${s.no} is ${s.status.toLowerCase()}. Reopen it to change it.`) }
  /** Share of the day a worker is mustered on other sheets that date, and the first such sheet. */
  async function elsewhere(tx: Tx, companyId: string, empId: string, date: string, notSheet: string | null) {
    const r = (await tx.query<{ no: string; mark: Mark }>(`SELECT s.doc_no AS no, l.mark FROM muster_line l JOIN muster_sheet s ON s.company_id=l.company_id AND s.id=l.sheet_id
      WHERE l.company_id=$1 AND l.emp_id=$2 AND s.work_date=$3 AND ($4::text IS NULL OR s.id <> $4)`, [companyId, empId, date, notSheet])).rows
    return { share: r.reduce((t, x) => t + MARK_DAY[x.mark], 0), no: r[0]?.no ?? null }
  }
  app.get('/musters', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'view')
    const t = today()
    const q = z.object({ date: z.string().regex(dateRe).optional() }).parse(req.query)
    const date = q.date && q.date <= t ? q.date : t
    const month = date.slice(0, 7), ms = `${month}-01`, me_ = monthEnd(month)
    return withCompany(db, p.companyId, async tx => {
      const all = (await tx.query<Sheet>(`${SHEET_SQL} AND (s.work_date BETWEEN $2 AND $3 OR s.work_date=$4 OR s.status='Submitted' OR s.work_date >= $5) ORDER BY s.work_date DESC, s.doc_no DESC`,
        [p.companyId, ms, me_, date, addDays(t, -60)])).rows.filter(s => canBranch(p, s.branchId))
      const lines = await linesOf(tx, p.companyId, all.map(s => s.id))
      const emps = await staffOf(tx, p, true)
      const emp = new Map(emps.map(e => [e.id, e]))
      const cost = seesCost(p)
      const hourly = (id: string) => Number(emp.get(id)?.hourly ?? 0)
      const tot = (s: Sheet) => {
        const ls = lines.filter(l => l.sheetId === s.id)
        const n = (m: Mark) => ls.filter(l => l.mark === m).length
        return { crew: ls.length, present: n('P'), half: n('H'), absent: n('A'), manDays: r2(ls.reduce((x, l) => x + MARK_DAY[l.mark], 0)), ot: r2(ls.reduce((x, l) => x + (l.mark === 'A' ? 0 : Number(l.ot)), 0)),
          hours: r2(ls.reduce((x, l) => x + lineHours(l.mark, Number(l.ot)), 0)), cost: cost ? r2(ls.reduce((x, l) => x + lineHours(l.mark, Number(l.ot)) * hourly(l.empId), 0)) : null }
      }
      const today_ = all.filter(s => s.date === date)
      const punches = (await tx.query<Chk>(`SELECT ${CHK_COLS} FROM checkin c WHERE c.company_id=$1 AND c.work_date=$2 AND c.project_id IS NOT NULL`, [p.companyId, date])).rows
      const devs = (await tx.query<{ id: string; name: string; project_id: string }>('SELECT id, name, project_id FROM punch_device WHERE company_id=$1 AND project_id IS NOT NULL', [p.companyId])).rows
      const dayLines = (await tx.query<{ empId: string; sheetId: string; no: string }>(`SELECT l.emp_id AS "empId", l.sheet_id AS "sheetId", s.doc_no AS no FROM muster_line l JOIN muster_sheet s ON s.company_id=l.company_id AND s.id=l.sheet_id WHERE l.company_id=$1 AND s.work_date=$2`, [p.companyId, date])).rows
      const leaves = await leavesIn(tx, p.companyId, date, date)
      const open = await openProjects(tx, p)
      const locked = await lockText(tx, p.companyId, month)
      const monthSheets = all.filter(s => s.date >= ms && s.date <= me_)
      const sites = [...new Set(monthSheets.map(s => s.projectId))].map(pid => {
        const ss = monthSheets.filter(s => s.projectId === pid), ap = ss.filter(s => s.status === 'Approved').map(tot)
        return { projectId: pid, project: `${ss[0]!.projectNo} · ${ss[0]!.projectName}`, sheets: ap.length, manDays: r2(ap.reduce((x, a) => x + a.manDays, 0)), ot: r2(ap.reduce((x, a) => x + a.ot, 0)),
          cost: cost ? r2(ap.reduce((x, a) => x + (a.cost ?? 0), 0)) : null, pending: ss.length - ap.length, last: ss.map(s => s.date).sort().at(-1) ?? '' }
      })
      const canEdit = can(p, 'hr', 'create')
      return {
        today: t, date, month, locked, canEdit, canApprove: can(p, 'hr', 'post'), seesCost: cost, maxOt: MAX_OT,
        canSync: canEdit && !locked && sites.some(s => s.sheets > 0),
        free: canEdit && !locked ? open.filter(x => x.start <= date && !today_.some(s => s.projectId === x.id)).map(x => ({ id: x.id, no: x.no, name: x.name })) : [],
        waiting: all.filter(s => s.status === 'Submitted').map(s => s.date).sort(),
        sheets: today_.map(s => {
          const ls = lines.filter(l => l.sheetId === s.id)
          const dev = devs.find(d => d.project_id === s.projectId)
          const sitePunches = punches.filter(c => c.projectId === s.projectId)
          const acts = sheetActions(p, s, ls.length)
          return { ...s, totals: tot(s), device: dev?.name ?? null, punches: sitePunches.length, otherCheckins: sitePunches.filter(c => c.source !== 'Device').length, actions: acts.includes('edit') && sitePunches.length ? [...acts, 'fill'] : acts,
            lines: ls.map(l => { const e = emp.get(l.empId), c = sitePunches.find(x => x.empId === l.empId)
              return { empId: l.empId, name: e?.name ?? l.empId, trade: e?.designation ?? '', mark: l.mark, ot: Number(l.ot), note: l.note, fromDevice: l.fromDevice, hours: lineHours(l.mark, Number(l.ot)),
                cost: cost ? r2(lineHours(l.mark, Number(l.ot)) * hourly(l.empId)) : null, punch: c ? `${c.in}${c.out ? ` – ${c.out}` : ''}${c.source === 'Mobile' ? ' (by phone)' : c.source === 'Manual' ? ' (by hand)' : ''}` : '', other: dayLines.find(x => x.empId === l.empId && x.sheetId !== s.id)?.no ?? null } }),
            addable: acts.includes('edit') ? emps.filter(e => e.status === 'Active' && e.joinDate <= s.date && canBranch(p, e.branchId) && !ls.some(l => l.empId === e.id) && !onLeave(leaves, e.id, s.date)
              && dayLines.filter(x => x.empId === e.id).length === 0).map(e => ({ id: e.id, name: e.name, designation: e.designation })) : [] }
        }),
        sites,
        recent: all.slice(0, 40).map(s => ({ id: s.id, no: s.no, date: s.date, projectNo: s.projectNo, status: s.status, ...tot(s) })),
      }
    })
  })

  app.post('/musters', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = z.object({ projectId: z.string().min(1, 'Choose the site (project).'), date: z.string().regex(dateRe).optional() }).parse(req.body)
    const date = b.date ?? today()
    if (date > today()) throw badRequest('You cannot take a muster for a future day.')
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`project:${p.companyId}:${b.projectId}`])
      const pr = await projOf(tx, p, b.projectId)
      if (pr.status !== 'Open') throw conflict(`${pr.no} is ${pr.status.toLowerCase()}: no muster can be taken.`)
      if (date < pr.start) throw badRequest(`${pr.no} starts on ${pr.start}.`)
      await checkUnlocked(tx, p.companyId, date)
      if ((await tx.query('SELECT 1 FROM muster_sheet WHERE company_id=$1 AND project_id=$2 AND work_date=$3', [p.companyId, pr.id, date])).rowCount) throw conflict(`${pr.no} already has a muster for ${date}.`)
      // the usual crew: who was on the site's last sheet, still with the company, not on leave and not mustered for the full day elsewhere
      const last = (await tx.query<{ id: string }>('SELECT id FROM muster_sheet WHERE company_id=$1 AND project_id=$2 AND work_date < $3 ORDER BY work_date DESC LIMIT 1', [p.companyId, pr.id, date])).rows[0]
      const crew = last ? (await linesOf(tx, p.companyId, [last.id])).map(l => l.empId) : []
      const emps = new Map((await staffOf(tx, p, true)).map(e => [e.id, e]))
      const leaves = await leavesIn(tx, p.companyId, date, date)
      const id = randomUUID(), no = await nextDocNo(tx, p.companyId, 'MUS', date)
      await tx.query(`INSERT INTO muster_sheet (company_id, id, doc_no, project_id, work_date, created_by) VALUES ($1,$2,$3,$4,$5,$6)`, [p.companyId, id, no, pr.id, date, p.userId])
      let n = 0
      for (const empId of crew) {
        const e = emps.get(empId)
        if (!e || e.status !== 'Active' || e.joinDate > date || onLeave(leaves, empId, date) || (await elsewhere(tx, p.companyId, empId, date, id)).share > 0) continue
        await tx.query(`INSERT INTO muster_line (company_id, sheet_id, emp_id, mark) VALUES ($1,$2,$3,'P')`, [p.companyId, id, empId]); n++
      }
      await audit(tx, p, 'create', 'muster_sheet', id, null, { no, project: pr.no, date, workers: n }, req.ip)
      return { id, no, workers: n }
    })
  })

  app.post('/musters/:id/workers', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { id } = z.object({ id: z.string() }).parse(req.params)
    const b = z.object({ empId: z.string().min(1, 'Choose the worker.') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const s = await sheetOf(tx, p, id); draftOnly(s)
      const e = await empOf(tx, p, b.empId)
      if (e.status === 'Left') throw badRequest(`${e.name} has left the company.`)
      if (e.joinDate > s.date) throw badRequest(`${e.name} joins on ${e.joinDate}.`)
      if ((await tx.query('SELECT 1 FROM muster_line WHERE company_id=$1 AND sheet_id=$2 AND emp_id=$3', [p.companyId, id, e.id])).rowCount) throw conflict(`${e.name} is already on ${s.no}.`)
      if (onLeave(await leavesIn(tx, p.companyId, s.date, s.date), e.id, s.date)) throw conflict(`${e.name} is on approved leave that day.`)
      const other = await elsewhere(tx, p.companyId, e.id, s.date, id)
      if (other.share >= 1) throw conflict(`${e.name} is already mustered for the full day on ${other.no}.`)
      const mark: Mark = other.share > 0 ? 'H' : 'P'
      await tx.query(`INSERT INTO muster_line (company_id, sheet_id, emp_id, mark) VALUES ($1,$2,$3,$4)`, [p.companyId, id, e.id, mark])
      await audit(tx, p, 'add_worker', 'muster_sheet', id, null, { emp: e.name, mark }, req.ip)
      return { mark }
    })
  })

  app.post('/musters/:id/workers/:empId/remove', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { id, empId } = z.object({ id: z.string(), empId: z.string() }).parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const s = await sheetOf(tx, p, id); draftOnly(s)
      const r = await tx.query('DELETE FROM muster_line WHERE company_id=$1 AND sheet_id=$2 AND emp_id=$3', [p.companyId, id, empId])
      if (!r.rowCount) throw notFound('Worker on this muster')
      await audit(tx, p, 'remove_worker', 'muster_sheet', id, { empId }, null, req.ip)
      return { ok: true }
    })
  })

  app.post('/musters/:id/mark', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { id } = z.object({ id: z.string() }).parse(req.params)
    const b = z.object({ empId: z.string(), mark: z.enum(['P', 'H', 'A']).optional(), ot: z.number().optional(), note: z.string().max(200).optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const s = await sheetOf(tx, p, id); draftOnly(s)
      const l = (await linesOf(tx, p.companyId, [id])).find(x => x.empId === b.empId)
      if (!l) throw notFound('Worker on this muster')
      const name = (await empOf(tx, p, b.empId)).name
      let mark = l.mark, ot = Number(l.ot)
      if (b.mark) {
        const other = await elsewhere(tx, p.companyId, b.empId, s.date, id)
        if (other.share + MARK_DAY[b.mark] > 1) throw conflict(`${name} is already on ${other.no} that day. Mark a half day here, or change the other site first.`)
        mark = b.mark
        if (mark !== 'P') ot = 0
      }
      if (b.ot != null) {
        if (!(b.ot >= 0) || b.ot > MAX_OT) throw badRequest(`Overtime must be between 0 and ${MAX_OT} hours.`)
        if (mark !== 'P' && b.ot > 0) throw badRequest(`${name} is marked ${MARK_LABEL[mark].toLowerCase()}: overtime is only on a full day.`)
        ot = Math.round(b.ot * 2) / 2
      }
      await tx.query('UPDATE muster_line SET mark=$4, ot=$5, note=COALESCE($6, note), from_device=false WHERE company_id=$1 AND sheet_id=$2 AND emp_id=$3', [p.companyId, id, b.empId, mark, ot, b.note?.trim() ?? null])
      await audit(tx, p, 'mark', 'muster_sheet', id, { emp: name, mark: l.mark, ot: Number(l.ot) }, { mark, ot }, req.ip)
      return { mark, ot, hours: lineHours(mark, ot) }
    })
  })

  /** Fill the sheet from the site's device punches: everyone who punched is present, with overtime from their hours.
   *  Someone who checked in at the site by phone or by hand was there too, so they are marked as well, but only a punch on
   *  the machine is kept as from_device (audit OBS-002). */
  app.post('/musters/:id/fill', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { id } = z.object({ id: z.string() }).parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const s = await sheetOf(tx, p, id); draftOnly(s)
      const punches = (await tx.query<Chk>(`SELECT ${CHK_COLS} FROM checkin c WHERE c.company_id=$1 AND c.work_date=$2 AND c.project_id=$3`, [p.companyId, s.date, s.projectId])).rows
      if (!punches.length) throw conflict(`No device punches at this site on ${s.date}. Import the punching machine's log first.`)
      const lines = await linesOf(tx, p.companyId, [id])
      const emps = new Map((await staffOf(tx, p, true)).map(e => [e.id, e]))
      const leaves = await leavesIn(tx, p.companyId, s.date, s.date)
      let n = 0, others = 0
      for (const c of punches) {
        const e = emps.get(c.empId)
        if (!e || e.status !== 'Active' || onLeave(leaves, e.id, s.date)) continue
        const other = await elsewhere(tx, p.companyId, c.empId, s.date, id)
        if (other.share >= 1) continue
        const f = dayFacts(c)
        const mark: Mark = other.share > 0 || (c.out && f.hours < DAY_HOURS / 2 + 0.5) ? 'H' : 'P'
        const ot = mark === 'P' ? Math.min(MAX_OT, Math.floor(f.ot * 2) / 2) : 0
        const device = c.source === 'Device'
        if (lines.some(l => l.empId === c.empId)) await tx.query('UPDATE muster_line SET mark=$4, ot=$5, from_device=$6 WHERE company_id=$1 AND sheet_id=$2 AND emp_id=$3', [p.companyId, id, c.empId, mark, ot, device])
        else await tx.query('INSERT INTO muster_line (company_id, sheet_id, emp_id, mark, ot, from_device) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, id, c.empId, mark, ot, device])
        n++; if (!device) others++
      }
      await audit(tx, p, 'fill_from_device', 'muster_sheet', id, null, { workers: n, ...(others ? { byPhoneOrHand: others } : {}) }, req.ip)
      return { workers: n, other: others }
    })
  })

  app.post('/musters/:id/submit', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { id } = z.object({ id: z.string() }).parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const s = await sheetOf(tx, p, id); draftOnly(s)
      if (!(await linesOf(tx, p.companyId, [id])).length) throw badRequest('Add the crew before submitting.')
      await checkUnlocked(tx, p.companyId, s.date)
      await tx.query(`UPDATE muster_sheet SET status='Submitted', submitted_by=$3, submitted_on=$4 WHERE company_id=$1 AND id=$2`, [p.companyId, id, p.userId, today()])
      await audit(tx, p, 'submit', 'muster_sheet', id, { status: 'Draft' }, { status: 'Submitted' }, req.ip)
      return { status: 'Submitted' }
    })
  })

  /** The approver signs the sheet off: its hours go on the project's timesheet and its marks count for attendance. */
  app.post('/musters/:id/approve', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'post')
    const { id } = z.object({ id: z.string() }).parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const s = await sheetOf(tx, p, id)
      if (s.status === 'Approved') throw conflict(`${s.no} is already approved.`)
      if (s.status !== 'Submitted') throw conflict('Submit the muster before approving it.')
      await checkUnlocked(tx, p.companyId, s.date)
      const pr = await projOf(tx, p, s.projectId)
      if (pr.status !== 'Open') throw conflict(`${pr.no} is ${pr.status.toLowerCase()}: time can no longer be logged.`)
      const emps = new Map((await staffOf(tx, p, true)).map(e => [e.id, e]))
      let logged = 0
      for (const l of await linesOf(tx, p.companyId, [id])) {
        if (l.mark === 'A' || l.timeEntryId) continue
        // hours already put on the timesheet from a check-in at this site are not logged twice
        if ((await tx.query('SELECT 1 FROM checkin WHERE company_id=$1 AND emp_id=$2 AND work_date=$3 AND project_id=$4 AND time_entry_id IS NOT NULL', [p.companyId, l.empId, s.date, s.projectId])).rowCount) continue
        const ot = Number(l.ot)
        const te = await addTime(tx, p, { projectId: s.projectId, empId: l.empId, date: s.date, hours: lineHours(l.mark, ot), billable: pr.billing === 'time', note: `Site muster ${s.no}: ${MARK_LABEL[l.mark]}${ot ? ` + ${ot} h OT` : ''}` }, emps.get(l.empId)?.name ?? l.empId)
        await tx.query('UPDATE muster_line SET time_entry_id=$4 WHERE company_id=$1 AND sheet_id=$2 AND emp_id=$3', [p.companyId, id, l.empId, te]); logged++
      }
      await tx.query(`UPDATE muster_sheet SET status='Approved', approved_by=$3, approved_on=$4 WHERE company_id=$1 AND id=$2`, [p.companyId, id, p.userId, today()])
      await audit(tx, p, 'approve', 'muster_sheet', id, { status: 'Submitted' }, { status: 'Approved', timesheetEntries: logged }, req.ip)
      return { status: 'Approved', logged }
    })
  })

  /** Back to draft. An approved sheet takes its timesheet entries back, unless they are already invoiced. */
  app.post('/musters/:id/reopen', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'post')
    const { id } = z.object({ id: z.string() }).parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const s = await sheetOf(tx, p, id)
      if (s.status === 'Draft') throw conflict(`${s.no} is already a draft.`)
      await checkUnlocked(tx, p.companyId, s.date)
      const ids = (await linesOf(tx, p.companyId, [id])).map(l => l.timeEntryId).filter((x): x is string => !!x)
      if (ids.length && (await tx.query('SELECT 1 FROM time_entry WHERE company_id=$1 AND id = ANY($2) AND invoice_id IS NOT NULL', [p.companyId, ids])).rowCount)
        throw conflict(`Hours from ${s.no} are already invoiced to the customer. It cannot be reopened.`)
      await tx.query('UPDATE muster_line SET time_entry_id=NULL WHERE company_id=$1 AND sheet_id=$2', [p.companyId, id])
      if (ids.length) await tx.query('DELETE FROM time_entry WHERE company_id=$1 AND id = ANY($2) AND invoice_id IS NULL', [p.companyId, ids])
      await tx.query(`UPDATE muster_sheet SET status='Draft', submitted_by=NULL, submitted_on=NULL, approved_by=NULL, approved_on=NULL WHERE company_id=$1 AND id=$2`, [p.companyId, id])
      await audit(tx, p, 'reopen', 'muster_sheet', id, { status: s.status }, { status: 'Draft', timesheetEntriesRemoved: ids.length }, req.ip)
      return { status: 'Draft', removed: ids.length }
    })
  })

  /* ---------------- punching machines ---------------- */
  interface Dev { id: string; name: string; model: string; serial: string; ip: string | null; branchId: string | null; projectId: string | null }
  const DEV_SQL = `SELECT id, name, model, serial, ip, branch_id AS "branchId", project_id AS "projectId" FROM punch_device WHERE company_id=$1`
  async function devOf(tx: Tx, p: Principal, id: string) {
    const d = (await tx.query<Dev>(`${DEV_SQL} AND id=$2`, [p.companyId, id])).rows[0]
    if (!d) throw badRequest('Choose the device the log came from.')
    const branch = d.branchId ?? (d.projectId ? (await tx.query<{ branch_id: string }>('SELECT branch_id FROM project WHERE company_id=$1 AND id=$2', [p.companyId, d.projectId])).rows[0]?.branch_id : null)
    if (!branch || !canBranch(p, branch)) throw badRequest('Choose the device the log came from.')
    return d
  }
  async function where(tx: Tx, p: Principal, w: z.infer<typeof WhereIn>) {
    if (w.projectId) { const pr = await projOf(tx, p, w.projectId); if (pr.status !== 'Open') throw conflict(`${pr.no} is ${pr.status.toLowerCase()}.`); return { branchId: null, projectId: pr.id } }
    if (w.branchId) { if (!canBranch(p, w.branchId) || !(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2', [p.companyId, w.branchId])).rowCount) throw badRequest('Choose the branch.'); return { branchId: w.branchId, projectId: null } }
    throw badRequest('Choose where the device stands: a branch or a project site.')
  }

  app.get('/punch-devices', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'view')
    return withCompany(db, p.companyId, async tx => {
      const branches = (await tx.query<{ id: string; name: string }>('SELECT id, name FROM branch WHERE company_id=$1 ORDER BY name', [p.companyId])).rows.filter(b => canBranch(p, b.id))
      const open = await openProjects(tx, p)
      const projNames = new Map((await tx.query<{ id: string; no: string; name: string; branch_id: string }>('SELECT id, doc_no AS no, name, branch_id FROM project WHERE company_id=$1', [p.companyId])).rows.map(x => [x.id, x]))
      const devs = (await tx.query<Dev>(`${DEV_SQL} ORDER BY name`, [p.companyId])).rows.filter(d => canBranch(p, d.branchId ?? projNames.get(d.projectId ?? '')?.branch_id ?? ''))
      const bName = new Map((await tx.query<{ id: string; name: string }>('SELECT id, name FROM branch WHERE company_id=$1', [p.companyId])).rows.map(b => [b.id, b.name]))
      const stats = (await tx.query<{ device_id: string; n: number }>(`SELECT device_id, count(*)::int AS n FROM checkin WHERE company_id=$1 AND device_id IS NOT NULL GROUP BY device_id`, [p.companyId])).rows
      const imports = (await tx.query<{ id: string; deviceId: string; at: string; file: string; punches: number; created: number; updated: number; duplicates: number; skipped: number; unknownIds: string[]; by: string | null }>(
        `SELECT i.id, i.device_id AS "deviceId", to_char(i.imported_at AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD HH24:MI') AS at, i.file, i.punches, i.created, i.updated, i.duplicates, i.skipped, i.unknown_ids AS "unknownIds", u.name AS by
           FROM punch_import i LEFT JOIN app_user u ON u.company_id=i.company_id AND u.id=i.imported_by WHERE i.company_id=$1 ORDER BY i.imported_at DESC LIMIT 100`, [p.companyId])).rows.filter(i => devs.some(d => d.id === i.deviceId))
      const staff = (await staffOf(tx, p)).filter(e => e.status === 'Active')
      const lastPunch = new Map((await tx.query<{ emp_id: string; d: string }>(`SELECT emp_id, to_char(max(work_date),'YYYY-MM-DD') AS d FROM checkin WHERE company_id=$1 AND source='Device' GROUP BY emp_id`, [p.companyId])).rows.map(r => [r.emp_id, r.d]))
      const all = (await staffOf(tx, p, true)).filter(e => e.status === 'Active')
      const byId = new Map<string, string[]>()
      for (const e of all) { const k = punchIdOf(e); byId.set(k, [...(byId.get(k) ?? []), e.name]) }
      const t = today()
      const fromDevice = Number((await tx.query<{ n: string }>(`SELECT count(*) AS n FROM checkin WHERE company_id=$1 AND source='Device' AND work_date >= $2`, [p.companyId, `${t.slice(0, 7)}-01`])).rows[0]!.n)
      const known = new Set(all.map(punchIdOf))
      return {
        canEdit: can(p, 'hr', 'create'), models: DEVICE_MODELS, fromDevice,
        where: [...branches.map(b => ({ v: `b:${b.id}`, l: `Branch: ${b.name}` })), ...open.map(x => ({ v: `p:${x.id}`, l: `Site: ${x.no} · ${x.name}` }))],
        devices: devs.map(d => ({ ...d, where: d.projectId ? `p:${d.projectId}` : `b:${d.branchId}`, whereText: d.projectId ? `Site: ${projNames.get(d.projectId)?.name ?? d.projectId}` : bName.get(d.branchId ?? '') ?? '',
          last: imports.find(i => i.deviceId === d.id)?.at.slice(0, 10) ?? '', days: stats.find(s => s.device_id === d.id)?.n ?? 0 })),
        imports,
        staff: staff.map(e => ({ id: e.id, no: e.no, name: e.name, department: e.department, branchName: e.branchName, punchId: punchIdOf(e), custom: !!e.punchId, last: lastPunch.get(e.id) ?? '' })),
        clashes: [...byId.entries()].filter(([, l]) => l.length > 1).map(([id, names]) => ({ id, names })),
        unknown: [...new Set(imports.flatMap(i => i.unknownIds))].filter(u => !known.has(u)),
      }
    })
  })

  app.post('/punch-devices', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = DeviceIn.parse(req.body)
    checkFields(b, null, { name: 'name', ip: 'ip' })
    return withCompany(db, p.companyId, async tx => {
      const w = await where(tx, p, b)
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`punch-device:${p.companyId}`])
      if ((await tx.query('SELECT 1 FROM punch_device WHERE company_id=$1 AND lower(serial)=lower($2)', [p.companyId, b.serial])).rowCount) throw conflict(`A device with serial ${b.serial} is already set up.`)
      const id = randomUUID()
      await tx.query('INSERT INTO punch_device (company_id, id, name, model, serial, ip, branch_id, project_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [p.companyId, id, b.name, b.model, b.serial, b.ip || null, w.branchId, w.projectId, p.userId])
      await audit(tx, p, 'create', 'punch_device', id, null, { name: b.name, model: b.model, serial: b.serial, ...w }, req.ip)
      return { id }
    })
  })

  /** Correct a device: its name, model, serial number, address and where it stands. Its imports stay with it. */
  app.put('/punch-devices/:id', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { id } = z.object({ id: z.string() }).parse(req.params)
    const b = DeviceIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`punch-device:${p.companyId}`])
      const d = await devOf(tx, p, id)
      checkFields(b, { ...d, ip: d.ip ?? '' }, { name: 'name', ip: 'ip' })
      const same = (b.projectId || null) === d.projectId && (b.projectId ? null : b.branchId || null) === d.branchId
      const w = same ? { branchId: d.branchId, projectId: d.projectId } : await where(tx, p, b)
      if ((await tx.query('SELECT 1 FROM punch_device WHERE company_id=$1 AND lower(serial)=lower($2) AND id <> $3', [p.companyId, b.serial, id])).rowCount) throw conflict(`A device with serial ${b.serial} is already set up.`)
      const next = { name: b.name, model: b.model, serial: b.serial, ip: b.ip || null, branchId: w.branchId, projectId: w.projectId }
      await tx.query('UPDATE punch_device SET name=$3, model=$4, serial=$5, ip=$6, branch_id=$7, project_id=$8 WHERE company_id=$1 AND id=$2', [p.companyId, id, ...Object.values(next)])
      await audit(tx, p, 'update', 'punch_device', id, Object.fromEntries(Object.keys(next).map(k => [k, d[k as keyof typeof next]])), next, req.ip)
      return { id }
    })
  })

  app.post('/punch-devices/:id/move', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { id } = z.object({ id: z.string() }).parse(req.params)
    const b = WhereIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const d = await devOf(tx, p, id)
      const w = await where(tx, p, b)
      await tx.query('UPDATE punch_device SET branch_id=$3, project_id=$4 WHERE company_id=$1 AND id=$2', [p.companyId, id, w.branchId, w.projectId])
      await audit(tx, p, 'move', 'punch_device', id, { branchId: d.branchId, projectId: d.projectId }, w, req.ip)
      return { ok: true }
    })
  })

  app.put('/employees/:id/punch-id', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { id } = z.object({ id: z.string() }).parse(req.params)
    const b = z.object({ value: z.string().trim().max(12) }).parse(req.body)
    if (b.value && !/^[A-Za-z0-9-]{1,12}$/.test(b.value)) throw badRequest('A device user ID is up to 12 letters or digits.')
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`punch-id:${p.companyId}`])
      const e = await empOf(tx, p, id)
      const v = b.value.replace(/^0+(?=\d)/, '')
      const mine = v || punchIdOf({ punchId: null, no: e.no })
      const clash = (await staffOf(tx, p, true)).find(x => x.id !== e.id && x.status === 'Active' && punchIdOf(x) === mine)
      if (clash) throw conflict(`${clash.name} is already enrolled as ${mine}.`)
      await tx.query('UPDATE employee SET punch_id=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, v || null])
      await audit(tx, p, 'punch_id', 'employee', id, { punchId: e.punchId }, { punchId: v || null }, req.ip)
      return { punchId: mine }
    })
  })

  type PlanAction = 'New' | 'Out time added' | 'Already imported' | 'Skipped' | 'Unknown ID'
  interface PlanRow { key: string; userId: string; empId?: string; name: string; date: string; in: string; out?: string; punches: number; action: PlanAction; reason?: string; checkinId?: string }
  /** What importing would do, without changing anything: one row per person per day. */
  async function plan(tx: Tx, p: Principal, dev: Dev, punches: Punch[], on: string): Promise<PlanRow[]> {
    const emps = (await staffOf(tx, p, true))
    const byId = new Map<string, Emp>()
    for (const e of emps) { const k = punchIdOf(e); if (!byId.has(k) || byId.get(k)!.status === 'Left') byId.set(k, e) }
    const dates = punches.map(x => x.date).sort()
    const from = addDays(dates[0]!, -1), to = dates.at(-1)!
    const have = (await tx.query<Chk>(`SELECT ${CHK_COLS} FROM checkin c WHERE c.company_id=$1 AND c.work_date BETWEEN $2 AND $3`, [p.companyId, from, to])).rows
    const leaves = await leavesIn(tx, p.companyId, from, to)
    const locks = new Map<string, boolean>()
    for (const m of new Set(dates.map(d => d.slice(0, 7)))) locks.set(m, !!(await lockedMonth(tx, p.companyId, m)))
    const pr = dev.projectId ? (await tx.query<Proj>(`${PROJ_SQL} AND id=$2`, [p.companyId, dev.projectId])).rows[0] : undefined
    const NIGHT_END = 7 * 60
    // a night shift ends after midnight: an early punch closes the day before when that day started in the afternoon
    const nightOut = (x: Punch) => {
      if (mins(x.time) >= NIGHT_END) return false
      const prev = addDays(x.date, -1), e = byId.get(x.userId)
      const own = [...new Set(punches.filter(y => y.userId === x.userId && y.date === prev && mins(y.time) >= NIGHT_END).map(y => y.time))].sort()
      if (own.length) return mins(own[0]!) >= 12 * 60 && own.every(t => mins(t) - mins(own[0]!) <= DOUBLE_PUNCH_MIN)
      const h = e ? have.find(c => c.empId === e.id && c.date === prev) : undefined
      return !!h && mins(h.in) >= 12 * 60 && (!h.out || mins(h.out) < mins(h.in))
    }
    const groups = new Map<string, (Punch & { night?: boolean })[]>()
    for (const x0 of punches) {
      const x = nightOut(x0) ? { ...x0, date: addDays(x0.date, -1), night: true } : x0
      const k = `${x.userId}|${x.date}`; groups.set(k, [...(groups.get(k) ?? []), x])
    }
    const rows: PlanRow[] = []
    for (const [key, list] of groups) {
      const at = (x: Punch & { night?: boolean }) => mins(x.time) + (x.night ? 24 * 60 : 0)
      const sorted = [...new Map(list.map(x => [at(x), x])).entries()].sort((a, b) => a[0] - b[0])
      const keptAt = sorted.filter(([m], i) => i === 0 || m - sorted[i - 1]![0] > DOUBLE_PUNCH_MIN)
      const kept = keptAt.map(([, x]) => x.time)
      const { userId, date } = list[0]!
      const inT = kept[0]!, outT = kept.length > 1 ? kept.at(-1) : undefined
      const e = byId.get(userId)
      const row: PlanRow = { key, userId, date, in: inT, ...(outT ? { out: outT } : {}), punches: list.length, name: e?.name ?? `User ${userId}`, ...(e ? { empId: e.id } : {}), action: 'New' }
      const skip = (reason: string) => { row.action = 'Skipped'; row.reason = reason }
      if (!e) { row.action = 'Unknown ID'; row.reason = `Nobody is enrolled as ${userId}. Set the person's device user ID.` }
      else if (e.status === 'Left') skip(`${e.name} has left the company.`)
      else if (!canBranch(p, e.branchId)) skip(`${e.name} is in a branch you do not manage.`)
      else if (date > on) skip('The date is in the future: check the device clock.')
      else if (date < e.joinDate) skip(`${e.name} joins on ${e.joinDate}.`)
      else if (onLeave(leaves, e.id, date)) skip(`${e.name} is on approved leave that day.`)
      else if (locks.get(date.slice(0, 7))) skip(`Payroll for ${date.slice(0, 7)} is approved: attendance is locked.`)
      else {
        const h = have.find(c => c.empId === e.id && c.date === date)
        if (h) {
          row.checkinId = h.id
          if (h.source !== 'Device') skip(`Already checked in ${h.source === 'Mobile' ? 'on the mobile app' : 'by hand'} at ${h.in}. That record is kept.`)
          else {
            const lastAt = keptAt.length > 1 ? keptAt.at(-1)![0] : (inT !== h.in ? keptAt[0]![0] : undefined)
            const outAt = (t: string) => mins(t) + (mins(t) < mins(h.in) ? 24 * 60 : 0)
            if (lastAt != null && lastAt > mins(h.in) && (!h.out || lastAt > outAt(h.out))) { row.action = 'Out time added'; row.in = h.in; row.out = outT ?? inT }
            else { row.action = 'Already imported'; row.in = h.in; if (h.out) row.out = h.out }
          }
        }
        if (row.action === 'New' && pr && (pr.status !== 'Open' || date < pr.start)) row.reason = `${pr.no} is not open that day: the check-in is not tagged to the site.`
      }
      rows.push(row)
    }
    return rows.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))
  }

  app.post('/punch-imports/plan', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = LogIn.parse(req.body)
    const parsed = parsePunchLog(b.text)
    return withCompany(db, p.companyId, async tx => {
      const dev = await devOf(tx, p, b.deviceId)
      const rows = parsed.punches.length ? await plan(tx, p, dev, parsed.punches, today()) : []
      return { format: parsed.format, errors: parsed.errors, punches: parsed.punches.length, rows }
    })
  })

  /** Import a device log: new days become check-ins (source Device), and a later punch closes an open day. */
  app.post('/punch-imports', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = LogIn.parse(req.body)
    const parsed = parsePunchLog(b.text)
    if (!parsed.punches.length) throw badRequest(parsed.errors[0] ?? 'No punches found in the file.')
    return withCompany(db, p.companyId, async tx => {
      const dev = await devOf(tx, p, b.deviceId)
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`punch-import:${p.companyId}`])
      const rows = await plan(tx, p, dev, parsed.punches, today())
      const pr = dev.projectId ? (await tx.query<Proj>(`${PROJ_SQL} AND id=$2`, [p.companyId, dev.projectId])).rows[0] : undefined
      let created = 0, updated = 0
      for (const r of rows) {
        if (r.action === 'New') {
          const onSite = pr && pr.status === 'Open' && r.date >= pr.start
          await tx.query(`INSERT INTO checkin (company_id, id, emp_id, work_date, time_in, time_out, project_id, source, device_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,'Device',$8,$9)`,
            [p.companyId, randomUUID(), r.empId, r.date, r.in, r.out ?? null, onSite ? pr.id : null, dev.id, p.userId]); created++
        } else if (r.action === 'Out time added') {
          await tx.query('UPDATE checkin SET time_out=$3 WHERE company_id=$1 AND id=$2', [p.companyId, r.checkinId, r.out]); updated++
        }
      }
      const unknownIds = [...new Set(rows.filter(r => r.action === 'Unknown ID').map(r => r.userId))]
      const log = { punches: parsed.punches.length, created, updated, duplicates: rows.filter(r => r.action === 'Already imported').length, skipped: rows.filter(r => r.action === 'Skipped').length, unknownIds }
      const id = randomUUID()
      await tx.query(`INSERT INTO punch_import (company_id, id, device_id, file, punches, created, updated, duplicates, skipped, unknown_ids, imported_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [p.companyId, id, dev.id, b.file.trim() || 'pasted log', log.punches, created, updated, log.duplicates, log.skipped, unknownIds, p.userId])
      await audit(tx, p, 'import', 'punch_device', dev.id, null, log, req.ip)
      return { id, ...log, errors: parsed.errors }
    })
  })
}
