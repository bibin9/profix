/* Attendance check-in: staff clock in and out (a biometric device at the warehouse, the mobile app on site, or HR by
   hand). Each day is measured against the person's shift: late arrivals, hours worked and overtime. The month's
   check-ins update the attendance summary that payroll reads, and site hours on a project become timesheet entries.
   Ideas follow Frappe HR's Employee Checkin and Attendance; the code is our own. */
import type { Data } from './types'
import type { MusterSheet } from './muster'
import { PostingError } from './engine'
import { audit } from './approvals'
import { SHIFT_TYPES, logTime } from './projects'
import { attendanceFor, monthEnd, monthStart, onLeave, setAttendance } from './hr'
import { addDays, round2, today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }

export const CHECKIN_SOURCES = ['Device', 'Mobile', 'Manual'] as const
export interface Checkin {
  id: string; empId: string; date: string; in: string; out?: string; projectId?: string
  source: typeof CHECKIN_SOURCES[number]; note?: string; timesheetId?: string
  /** The punching machine the day was imported from. */
  deviceId?: string
}
/** Minutes after the shift starts before an arrival counts as late. */
export const GRACE_MIN = 10
export const checkins = (d: Data) => d.checkins ?? []
const mins = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m }
const okTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s)
const weekday = (iso: string) => { const k = new Date(iso + 'T00:00:00Z').getUTCDay(); return k !== 0 && k !== 6 }

/** The person's shift that day: from the roster, otherwise the office day. */
export function shiftFor(d: Data, empId: string, date: string) {
  const a = (d.shifts ?? []).find(s => s.empId === empId && s.date === date)
  const types = d.shiftTypes ?? SHIFT_TYPES
  return types.find(t => t.id === a?.shiftId) ?? types.find(t => t.id === 'sh-off') ?? SHIFT_TYPES[2]
}
/** Late, hours worked (less a one-hour break on days over six hours) and overtime beyond the shift. */
export function dayFacts(d: Data, c: Checkin) {
  const sh = shiftFor(d, c.empId, c.date)
  const lateBy = Math.max(0, mins(c.in) - mins(sh.start))
  const late = lateBy > GRACE_MIN
  if (!c.out) return { shift: sh, late, lateBy, hours: 0, ot: 0 }
  let span = mins(c.out) - mins(c.in); if (span < 0) span += 24 * 60
  const hours = round2((span > 360 ? span - 60 : span) / 60)
  let shiftSpan = mins(sh.end) - mins(sh.start); if (shiftSpan <= 0) shiftSpan += 24 * 60
  const shiftHours = (shiftSpan > 360 ? shiftSpan - 60 : shiftSpan) / 60
  return { shift: sh, late, lateBy, hours, ot: round2(Math.max(0, hours - shiftHours)) }
}

export function checkIn(d: Data, p: { empId: string; date?: string; time: string; projectId?: string; source?: Checkin['source']; note?: string }, by: string): Checkin {
  const e = d.employees.find(x => x.id === p.empId) ?? fail('Choose the employee.')
  if (e.status === 'Left') fail(`${e.name} has left the company.`)
  const date = p.date ?? today()
  if (date > today()) fail('You cannot check in for a future day.')
  if (date < e.joinDate) fail(`${e.name} joins on ${e.joinDate}.`)
  if (!okTime(p.time)) fail('Enter the time as HH:MM, for example 08:05.')
  if (onLeave(d, e.id, date)) fail(`${e.name} is on approved leave that day.`)
  if (checkins(d).some(c => c.empId === e.id && c.date === date)) fail(`${e.name} already checked in on ${date}.`)
  if (p.projectId) { const pr = (d.projects ?? []).find(x => x.id === p.projectId) ?? fail('Project not found.'); if (pr.status !== 'Open') fail(`${pr.no} is ${pr.status.toLowerCase()}.`) }
  const c: Checkin = { id: uid('chk'), empId: e.id, date, in: p.time, source: p.source ?? 'Manual', ...(p.projectId ? { projectId: p.projectId } : {}), ...(p.note?.trim() ? { note: p.note.trim() } : {}) }
  ;(d.checkins ??= []).push(c)
  if ((p.source ?? 'Manual') === 'Manual') audit(d, by, e.id, e.no, 'Checked in by hand', `${date} ${p.time}${p.note ? ` · ${p.note}` : ''}`)
  return c
}
export function checkOut(d: Data, id: string, time: string, by: string) {
  const c = checkins(d).find(x => x.id === id) ?? fail('Check-in not found.')
  if (c.out) fail(`Already checked out at ${c.out}.`)
  if (!okTime(time)) fail('Enter the time as HH:MM, for example 17:30.')
  if (mins(time) <= mins(c.in) && mins(time) > 4 * 60) fail(`Check-out must be after check-in at ${c.in}.`)
  c.out = time
  void by
  return dayFacts(d, c)
}

/** Approved site muster marks of a person on a day: share of the day worked and overtime. Undefined when not mustered. */
export function musterDay(d: Data, empId: string, date: string) {
  const lines = ((d.musters ?? []) as MusterSheet[]).filter(s => s.status === 'Approved' && s.date === date).flatMap(s => s.lines.filter(l => l.empId === empId))
  if (!lines.length) return undefined
  const share = Math.min(1, lines.reduce((t, l) => t + (l.mark === 'P' ? 1 : l.mark === 'H' ? 0.5 : 0), 0))
  return { share, ot: lines.reduce((t, l) => t + (l.mark === 'A' ? 0 : l.ot), 0) }
}
/** The muster sheet that already put a person's day at a site on the timesheet. */
export const musterTimesheeted = (d: Data, empId: string, date: string, projectId?: string) =>
  ((d.musters ?? []) as MusterSheet[]).find(s => s.date === date && (!projectId || s.projectId === projectId) && s.lines.some(l => l.empId === empId && l.timesheetId))

/** The month so far from check-ins and approved site musters: days worked, absent (working days with neither, and no leave, from the
 *  person's first check-in or muster on),
 *  late arrivals and overtime. A muster mark rules its day: half a day counts half absent. Work on a rest day is overtime. */
export function monthFromCheckins(d: Data, empId: string, month: string, on = today()) {
  const e = d.employees.find(x => x.id === empId)
  const last = monthEnd(month) < on ? monthEnd(month) : on
  const mine = checkins(d).filter(c => c.empId === empId && c.date.startsWith(month))
  // days before the first check-in or approved muster ever are not absences: the person was not on check-in yet
  const first = [...checkins(d).filter(c => c.empId === empId).map(c => c.date), ...((d.musters ?? []) as MusterSheet[]).filter(x => x.status === 'Approved' && x.lines.some(l => l.empId === empId)).map(x => x.date)].sort()[0] ?? monthStart(month)
  let workDays = 0, absent = 0, leave = 0, present = 0, mustered = 0, ot = 0
  for (let day = monthStart(month); day <= last; day = addDays(day, 1)) {
    if (e && day < e.joinDate) continue
    if (day < first && !onLeave(d, empId, day)) continue
    const m = musterDay(d, empId, day)
    const chk = mine.find(c => c.date === day)
    if (m) mustered++
    if (!weekday(day)) {
      // a rest day: a mustered day's hours are all overtime; a check-in counts as it does on any day
      if (m) ot += m.share * 8 + m.ot
      else if (chk) { present++; ot += dayFacts(d, chk).ot }
      continue
    }
    workDays++
    if (onLeave(d, empId, day)) { leave++; if (chk) { present++; ot += dayFacts(d, chk).ot }; continue }
    if (m) { present += m.share; absent += 1 - m.share; ot += m.ot }
    else if (chk) { present++; ot += dayFacts(d, chk).ot }
    else if (day < on) absent++
  }
  const facts = mine.map(c => dayFacts(d, c))
  return { workDays, present, absent, leave, mustered, late: facts.filter(f => f.late).length, otHours: round2(ot), open: mine.filter(c => !c.out).length }
}
/** Everyone on check-in or an approved site muster: write the month's absence, late arrivals and overtime into the attendance that payroll reads. */
export function syncAttendance(d: Data, month: string, by: string, on = today()) {
  const fromMuster = ((d.musters ?? []) as MusterSheet[]).filter(s => s.status === 'Approved' && s.date.startsWith(month)).flatMap(s => s.lines.map(l => l.empId))
  const who = [...new Set([...checkins(d).filter(c => c.date.startsWith(month)).map(c => c.empId), ...fromMuster])]
  if (!who.length) fail(`No check-ins or approved site musters in ${month}.`)
  for (const id of who) {
    const m = monthFromCheckins(d, id, month, on)
    setAttendance(d, id, month, { absent: m.absent, late: m.late, otHours: m.otHours })
  }
  audit(d, by, 'attendance', month, 'Attendance updated from check-ins and site musters', `${who.length} people`)
  return who.length
}
/** Site hours on a project become a billable timesheet entry. */
export function toTimesheet(d: Data, id: string, by: string) {
  const c = checkins(d).find(x => x.id === id) ?? fail('Check-in not found.')
  const projectId = c.projectId ?? fail('This check-in is not on a project.')
  if (!c.out) fail('Check out first, so the hours are known.')
  if (c.timesheetId) fail('Already on the timesheet.')
  const ms = musterTimesheeted(d, c.empId, c.date, projectId)
  if (ms) fail(`Already on the timesheet from site muster ${ms.no}.`)
  const f = dayFacts(d, c)
  const t = logTime(d, { empId: c.empId, projectId, date: c.date, hours: f.hours, billable: true, note: `From check-in ${c.in} to ${c.out}` }, by)
  c.timesheetId = t.id
  return t
}
export const attendanceSynced = (d: Data, empId: string, month: string) => !!attendanceFor(d, empId, month)

/** Seed: this month's check-ins (at least the last three weeks) for the warehouse and drivers (device), one person on a project site (mobile). */
export function seedCheckins(d: Data, T: string) {
  const list: Checkin[] = d.checkins = []
  const team = d.employees.filter(e => e.status !== 'Left' && (e.department === 'Warehouse' || e.department === 'Logistics')).slice(0, 4)
  const site = (d.projects ?? []).find(p => p.status === 'Open')
  const month = T.slice(0, 7)
  team.forEach((e, k) => {
    const from = addDays(T, -20) < monthStart(month) ? addDays(T, -20) : monthStart(month) // early in a month, keep the last few weeks too
    for (let day = from, n = 0; day <= T; day = addDays(day, 1), n++) {
      if (!weekday(day) || day < e.joinDate || onLeave(d, e.id, day)) continue
      if ((n + k * 3) % 11 === 7 && day < T) continue // an absence now and then
      const sh = shiftFor(d, e.id, day)
      const late = (n + k) % 6 === 4
      const start = mins(sh.start) + (late ? 20 + k * 3 : -((n + k) % 8) - 2)
      const longDay = (n + 2 * k) % 5 === 1
      const end = mins(sh.end) + (longDay ? 90 + k * 15 : (n % 3) * 5)
      const hhmm = (m: number) => `${String(Math.floor(((m % 1440) + 1440) % 1440 / 60)).padStart(2, '0')}:${String(((m % 60) + 60) % 60).padStart(2, '0')}`
      const onSite = site && k === team.length - 1 && day >= site.start && (n % 2 === 0) && !(d.timesheets ?? []).some(t => t.empId === e.id && t.date === day)
      const c: Checkin = { id: uid('chk'), empId: e.id, date: day, in: hhmm(start), source: onSite ? 'Mobile' : 'Device', ...(onSite ? { projectId: site!.id } : {}) }
      if (day < T) c.out = hhmm(end)
      list.push(c)
    }
  })
}
