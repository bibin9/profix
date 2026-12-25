/* Site muster: the foreman's daily roll call of the crew on a project site. Each worker is marked present, half day or
   absent, with overtime hours. The site engineer approves the sheet; approval puts the hours on the project's timesheet
   (so labour cost reaches the project) and the marks feed the month's attendance that payroll reads.
   A worker can be split across two sites in one day (half a day on each), never more than one full day.
   Ideas follow the muster roll of construction ERPs (the daily labour register by site); the code is our own. */
import type { Data, Employee } from './types'
import { PostingError, nextNo } from './engine'
import { audit } from './approvals'
import { hourlyCost, logTime } from './projects'
import { onLeave } from './hr'
import { checkins, dayFacts } from './checkin'
import { addDays, round2, today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }

export const MUSTER_MARKS = ['P', 'H', 'A'] as const
export type MusterMark = typeof MUSTER_MARKS[number]
export const MARK_LABEL: Record<MusterMark, string> = { P: 'Present', H: 'Half day', A: 'Absent' }
/** Share of a day each mark counts for. */
export const MARK_DAY: Record<MusterMark, number> = { P: 1, H: 0.5, A: 0 }
/** Normal hours in a site day. Overtime is on top. */
export const DAY_HOURS = 8
export const MAX_OT = 8

export interface MusterLine { empId: string; mark: MusterMark; ot: number; note?: string; timesheetId?: string; fromDevice?: boolean }
export type MusterStatus = 'Draft' | 'Submitted' | 'Approved'
export interface MusterSheet {
  id: string; no: string; projectId: string; date: string; status: MusterStatus; lines: MusterLine[]
  createdBy: string; submittedBy?: string; submittedOn?: string; approvedBy?: string; approvedOn?: string
}

export const musters = (d: Data) => d.musters ?? []
export const lineHours = (l: MusterLine) => round2(DAY_HOURS * MARK_DAY[l.mark] + (l.mark === 'P' ? l.ot : 0))
export const lineCost = (e: Employee | undefined, l: MusterLine) => round2(lineHours(l) * hourlyCost(e))
const sheet = (d: Data, id: string) => musters(d).find(s => s.id === id) ?? fail('Muster sheet not found.')
const draft = (s: MusterSheet) => { if (s.status !== 'Draft') fail(`${s.no} is ${s.status.toLowerCase()}. Reopen it to change it.`) }
const locked = (d: Data, date: string) => d.payrolls.some(r => r.month === date.slice(0, 7) && r.status !== 'Draft')

/** Share of the day a worker is already mustered on other sheets that date. */
export function daySharedElsewhere(d: Data, empId: string, date: string, notSheet?: string) {
  return musters(d).filter(s => s.date === date && s.id !== notSheet).reduce((t, s) => t + s.lines.filter(l => l.empId === empId).reduce((u, l) => u + MARK_DAY[l.mark], 0), 0)
}
/** Workers on another sheet that day, with the sheet. */
export const otherSheetFor = (d: Data, empId: string, date: string, notSheet?: string) => musters(d).find(s => s.date === date && s.id !== notSheet && s.lines.some(l => l.empId === empId))

/** The usual crew of a site: who was on its last sheet, otherwise mission workers brought in for it. */
export function usualCrew(d: Data, projectId: string, before: string) {
  const last = musters(d).filter(s => s.projectId === projectId && s.date < before).sort((a, b) => b.date.localeCompare(a.date))[0]
  const ids = last ? last.lines.map(l => l.empId) : d.employees.filter(e => e.missionProjectId === projectId).map(e => e.id)
  return ids.filter(id => { const e = d.employees.find(x => x.id === id); return e && e.status !== 'Left' && e.joinDate <= before })
}

export function startMuster(d: Data, p: { projectId: string; date?: string; crew?: string[] }, by: string): MusterSheet {
  const pr = (d.projects ?? []).find(x => x.id === p.projectId) ?? fail('Choose the site (project).')
  if (pr.status !== 'Open') fail(`${pr.no} is ${pr.status.toLowerCase()}: no muster can be taken.`)
  const date = p.date ?? today()
  if (date > today()) fail('You cannot take a muster for a future day.')
  if (date < pr.start) fail(`${pr.no} starts on ${pr.start}.`)
  if (locked(d, date)) fail(`Payroll for ${date.slice(0, 7)} is approved. Musters for that month are locked.`)
  if (musters(d).some(s => s.projectId === pr.id && s.date === date)) fail(`${pr.no} already has a muster for ${date}.`)
  const crew = (p.crew ?? usualCrew(d, pr.id, date)).filter(id => daySharedElsewhere(d, id, date) < 1)
  const s: MusterSheet = { id: uid('mus'), no: nextNo(d, 'MUS'), projectId: pr.id, date, status: 'Draft', createdBy: by,
    lines: crew.filter(id => !onLeave(d, id, date)).map(empId => ({ empId, mark: 'P' as MusterMark, ot: 0 })) }
  ;(d.musters ??= []).push(s)
  audit(d, by, s.id, s.no, 'Muster started', `${pr.no} · ${date} · ${s.lines.length} workers`)
  return s
}

export function addWorker(d: Data, id: string, empId: string, by: string) {
  const s = sheet(d, id); draft(s)
  const e = d.employees.find(x => x.id === empId) ?? fail('Choose the worker.')
  if (e.status === 'Left') fail(`${e.name} has left the company.`)
  if (e.joinDate > s.date) fail(`${e.name} joins on ${e.joinDate}.`)
  if (s.lines.some(l => l.empId === e.id)) fail(`${e.name} is already on ${s.no}.`)
  if (onLeave(d, e.id, s.date)) fail(`${e.name} is on approved leave that day.`)
  const elsewhere = daySharedElsewhere(d, e.id, s.date, s.id)
  if (elsewhere >= 1) fail(`${e.name} is already mustered for the full day on ${otherSheetFor(d, e.id, s.date, s.id)!.no}.`)
  s.lines.push({ empId: e.id, mark: elsewhere > 0 ? 'H' : 'P', ot: 0 })
  void by
}
export function removeWorker(d: Data, id: string, empId: string, by: string) {
  const s = sheet(d, id); draft(s)
  s.lines = s.lines.filter(l => l.empId !== empId)
  void by
}
export function setMark(d: Data, id: string, empId: string, p: { mark?: MusterMark; ot?: number; note?: string }, by: string) {
  const s = sheet(d, id); draft(s)
  const l = s.lines.find(x => x.empId === empId) ?? fail('That worker is not on this muster.')
  const e = d.employees.find(x => x.id === empId)!
  if (p.mark) {
    if (!MUSTER_MARKS.includes(p.mark)) fail('Mark P, H or A.')
    const elsewhere = daySharedElsewhere(d, empId, s.date, s.id)
    if (elsewhere + MARK_DAY[p.mark] > 1) fail(`${e.name} is already on ${otherSheetFor(d, empId, s.date, s.id)!.no} that day. Mark a half day here, or change the other site first.`)
    l.mark = p.mark
    if (p.mark !== 'P') l.ot = 0 // overtime is on top of a full day
  }
  if (p.ot != null) {
    if (!(p.ot >= 0) || p.ot > MAX_OT) fail(`Overtime must be between 0 and ${MAX_OT} hours.`)
    if (l.mark !== 'P' && p.ot > 0) fail(`${e.name} is marked ${MARK_LABEL[l.mark].toLowerCase()}: overtime is only on a full day.`)
    l.ot = Math.round(p.ot * 2) / 2
  }
  if (p.note != null) l.note = p.note.trim() || undefined
  l.fromDevice = false
  void by
}

/** Everyone checked in at this site that day, on the punching machine, by phone or by hand (c.source says which), and
 *  their overtime beyond the shift. */
export function devicePunches(d: Data, s: Pick<MusterSheet, 'projectId' | 'date'>) {
  return checkins(d).filter(c => c.date === s.date && c.projectId === s.projectId).map(c => ({ c, f: dayFacts(d, c) }))
}
/** Fill the sheet from the site's punching machine: everyone who punched is present, with overtime from their hours.
 *  Someone who checked in at the site by phone or by hand was there too, so they are marked as well, but only a punch on
 *  the machine counts as from the device (audit OBS-002). */
export function fillFromSite(d: Data, id: string, by: string): { workers: number; other: number } {
  const s = sheet(d, id); draft(s)
  const punches = devicePunches(d, s)
  if (!punches.length) fail(`No device punches at this site on ${s.date}. Import the punching machine's log first.`)
  let n = 0, other = 0
  for (const { c, f } of punches) {
    const e = d.employees.find(x => x.id === c.empId)
    if (!e || e.status === 'Left' || onLeave(d, e.id, s.date)) continue
    let l = s.lines.find(x => x.empId === c.empId)
    const elsewhere = daySharedElsewhere(d, c.empId, s.date, s.id)
    if (elsewhere >= 1) continue
    const mark: MusterMark = elsewhere > 0 || (c.out && f.hours < DAY_HOURS / 2 + 0.5) ? 'H' : 'P'
    const ot = mark === 'P' ? Math.min(MAX_OT, Math.floor(f.ot * 2) / 2) : 0
    if (!l) { l = { empId: c.empId, mark, ot }; s.lines.push(l) } else { l.mark = mark; l.ot = ot }
    l.fromDevice = c.source === 'Device'
    n++; if (!l.fromDevice) other++
  }
  audit(d, by, s.id, s.no, 'Filled from punching machine', other ? `${n} workers, ${other} of them checked in by phone or by hand` : `${n} workers`)
  return { workers: n, other }
}
export const fillFromDevice = (d: Data, id: string, by: string) => fillFromSite(d, id, by).workers
/** What the Fill button did, in words: someone who checked in another way is not said to come from the machine. */
export const filledWords = (r: { workers: number; other: number }) => r.other
  ? `${r.workers} workers marked: ${r.workers - r.other} from the punching machine, ${r.other} checked in by phone or by hand.`
  : `${r.workers} workers marked from the punching machine.`
/** How someone checked in at the site, after their times; a punch on the machine needs no words. */
export const SOURCE_WORDS = { Device: '', Mobile: ' (by phone)', Manual: ' (by hand)' } as const

export function submitMuster(d: Data, id: string, by: string) {
  const s = sheet(d, id); draft(s)
  if (!s.lines.length) fail('Add the crew before submitting.')
  if (locked(d, s.date)) fail(`Payroll for ${s.date.slice(0, 7)} is approved. Musters for that month are locked.`)
  s.status = 'Submitted'; s.submittedBy = by; s.submittedOn = today()
  audit(d, by, s.id, s.no, 'Muster submitted', summaryText(s))
}
/** The site engineer approves: hours go on the project timesheet and the marks count for attendance. */
export function approveMuster(d: Data, id: string, by: string) {
  const s = sheet(d, id)
  if (s.status === 'Approved') fail(`${s.no} is already approved.`)
  if (s.status !== 'Submitted') fail('Submit the muster before approving it.')
  if (locked(d, s.date)) fail(`Payroll for ${s.date.slice(0, 7)} is approved. Musters for that month are locked.`)
  const pr = (d.projects ?? []).find(x => x.id === s.projectId) ?? fail('Project not found.')
  let logged = 0
  for (const l of s.lines) {
    if (l.mark === 'A' || l.timesheetId) continue
    // hours already put on the timesheet from a device check-in at this site are not logged twice
    if (checkins(d).some(c => c.empId === l.empId && c.date === s.date && c.projectId === s.projectId && c.timesheetId)) continue
    const t = logTime(d, { empId: l.empId, projectId: s.projectId, date: s.date, hours: lineHours(l), billable: pr.billing === 'time', note: `Site muster ${s.no}: ${MARK_LABEL[l.mark]}${l.ot ? ` + ${l.ot} h OT` : ''}` }, by)
    l.timesheetId = t.id; logged++
  }
  s.status = 'Approved'; s.approvedBy = by; s.approvedOn = today()
  audit(d, by, s.id, s.no, 'Muster approved', `${summaryText(s)} · ${logged} timesheet entries`)
  return logged
}
/** Send a sheet back to draft. An approved one takes its timesheet entries back, unless they are already invoiced. */
export function reopenMuster(d: Data, id: string, by: string) {
  const s = sheet(d, id)
  if (s.status === 'Draft') fail(`${s.no} is already a draft.`)
  if (locked(d, s.date)) fail(`Payroll for ${s.date.slice(0, 7)} is approved. Musters for that month are locked.`)
  const ids = new Set(s.lines.map(l => l.timesheetId).filter(Boolean))
  if ((d.timesheets ?? []).some(t => ids.has(t.id) && t.invoiceId)) fail(`Hours from ${s.no} are already invoiced to the customer. It cannot be reopened.`)
  d.timesheets = (d.timesheets ?? []).filter(t => !ids.has(t.id))
  for (const l of s.lines) delete l.timesheetId
  s.status = 'Draft'; delete s.submittedBy; delete s.submittedOn; delete s.approvedBy; delete s.approvedOn
  audit(d, by, s.id, s.no, 'Muster reopened')
}

export function musterTotals(d: Data, s: MusterSheet) {
  const emp = new Map(d.employees.map(e => [e.id, e]))
  const count = (m: MusterMark) => s.lines.filter(l => l.mark === m).length
  return { crew: s.lines.length, present: count('P'), half: count('H'), absent: count('A'), manDays: round2(s.lines.reduce((t, l) => t + MARK_DAY[l.mark], 0)),
    ot: round2(s.lines.reduce((t, l) => t + (l.mark === 'A' ? 0 : l.ot), 0)), hours: round2(s.lines.reduce((t, l) => t + lineHours(l), 0)), cost: round2(s.lines.reduce((t, l) => t + lineCost(emp.get(l.empId), l), 0)) }
}
const summaryText = (s: MusterSheet) => { const c = (m: MusterMark) => s.lines.filter(l => l.mark === m).length; return `${c('P')} present, ${c('H')} half day, ${c('A')} absent` }

/** Man-days, overtime and labour cost by site over a period, from approved sheets. */
export function manpowerBySite(d: Data, from: string, to: string) {
  const out = new Map<string, { projectId: string; sheets: number; manDays: number; ot: number; cost: number; last: string; pending: number }>()
  for (const s of musters(d).filter(x => x.date >= from && x.date <= to)) {
    const r = out.get(s.projectId) ?? { projectId: s.projectId, sheets: 0, manDays: 0, ot: 0, cost: 0, last: '', pending: 0 }
    if (s.status === 'Approved') { const t = musterTotals(d, s); r.sheets++; r.manDays = round2(r.manDays + t.manDays); r.ot = round2(r.ot + t.ot); r.cost = round2(r.cost + t.cost) } else r.pending++
    if (s.date > r.last) r.last = s.date
    out.set(s.projectId, r)
  }
  return [...out.values()]
}

/** Seed: two weeks of approved musters on the fit-out site, yesterday's maintenance sheet waiting approval and today's fit-out sheet as a draft. */
export function seedMusters(d: Data, T: string) {
  d.musters = []
  const open = (d.projects ?? []).filter(p => p.status === 'Open')
  const fit = open.find(p => /fit-out/i.test(p.name)), maint = open.find(p => p !== fit)
  const wd = (iso: string) => { const k = new Date(iso + 'T00:00:00Z').getUTCDay(); return k !== 0 && k !== 6 }
  const usedDays = (empId: string) => new Set([...(d.timesheets ?? []).filter(t => t.empId === empId).map(t => t.date), ...checkins(d).filter(c => c.empId === empId).map(c => c.date)])
  let yday = addDays(T, -1); while (!wd(yday)) yday = addDays(yday, -1)
  // the last working day is left for the demo: import the site punching machine's log and take that muster from it
  const days: string[] = []
  for (let k = 14; k >= 2; k--) { const day = addDays(T, -k); if (wd(day) && !locked(d, day) && day < yday) days.push(day) }
  if (fit) {
    const crew = d.employees.filter(e => e.missionProjectId === fit.id && e.status !== 'Left').map(e => e.id)
    days.forEach((day, n) => {
      if (day < fit.start) return
      const people = crew.filter(id => { const e = d.employees.find(x => x.id === id)!; return e.joinDate <= day && !usedDays(id).has(day) })
      if (!people.length) return
      const s = startMuster(d, { projectId: fit.id, date: day, crew: people }, 'u5')
      s.lines.forEach((l, i) => {
        if ((n + i) % 7 === 3) { l.mark = 'A' } else if ((n + i) % 9 === 5) { l.mark = 'H' } else if ((n + 2 * i) % 3 === 0) l.ot = 2
      })
      submitMuster(d, s.id, 'u5'); approveMuster(d, s.id, 'u1')
    })
    if (!locked(d, T) && T >= fit.start) {
      const people = crew.filter(id => d.employees.find(x => x.id === id)!.joinDate <= T && !usedDays(id).has(T))
      if (people.length) startMuster(d, { projectId: fit.id, date: T, crew: people }, 'u5')
    }
  }
  // A sheet waiting approval: the last working day, or the working day before it when that crew already has hours booked then.
  const crewOn = (day: string) => {
    const busy = new Set(checkins(d).filter(c => c.date === day).map(c => c.empId))
    return d.employees.filter(e => e.status !== 'Left' && e.branchId === maint!.branchId && (e.department === 'Warehouse' || e.department === 'Logistics') && e.joinDate <= day && !busy.has(e.id) && !usedDays(e.id).has(day)).map(e => e.id)
  }
  let crew: string[] = []
  for (let k = 0, day = yday; maint && k < 5 && !locked(d, day) && day >= maint.start; k++) {
    if ((crew = crewOn(day)).length) { yday = day; break }
    day = addDays(day, -1); while (!wd(day)) day = addDays(day, -1)
  }
  if (maint && !locked(d, yday) && yday >= maint.start) {
    if (crew.length) {
      const s = startMuster(d, { projectId: maint.id, date: yday, crew }, 'u5')
      if (s.lines[0]) s.lines[0].ot = 1.5
      submitMuster(d, s.id, 'u5')
    }
  }
}
