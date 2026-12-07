import { wpsAccount } from './eos'
import { endOfService } from './country'
/* HR and payroll for the demo. UAE-style rules, simplified: not a substitute for a payroll provider or legal advice. */
import type { Attendance, Data, Employee, LeaveRequest, LeaveType, PayrollLine, PayrollRun } from './types'
import { PostingError, nextNo } from './engine'
import { commissionToPay } from './commissions'
import { addDays, daysBetween, round2, today, uid } from './util'

const fail = (msg: string): never => { throw new PostingError(msg) }

export const DEPARTMENTS = ['Management', 'Sales', 'Warehouse', 'Logistics', 'Finance', 'HR & Admin'] as const
export const monthOf = (iso: string) => iso.slice(0, 7)
export const monthEnd = (ym: string) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }
export const monthStart = (ym: string) => `${ym}-01`
export const prevMonth = (ym: string) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 2, 1)); return d.toISOString().slice(0, 7) }
export const fixedPay = (e: Employee) => round2(e.basic + e.housing + e.transport + e.other)

/** Working days (Monday to Friday) between two dates, inclusive. */
export function workingDays(from: string, to: string) {
  let n = 0
  for (let d = from; d <= to; d = addDays(d, 1)) { const wd = new Date(d + 'T00:00:00Z').getUTCDay(); if (wd !== 0 && wd !== 6) n++ }
  return n
}

/** Service in whole years, months and days by calendar anniversary, and as decimal years for the formula.
 *  Counting by anniversary (not days / 365) means a full year of service is always a full year. */
export function serviceLength(join: string, last: string) {
  const [jy, jm, jd] = join.split('-').map(Number), [ly, lm, ld] = last.split('-').map(Number)
  let years = ly - jy, months = lm - jm, days = ld - jd
  if (days < 0) { months -= 1; days += new Date(Date.UTC(ly, lm - 1, 0)).getUTCDate() }
  if (months < 0) { years -= 1; months += 12 }
  if (last < join) return { years: 0, months: 0, days: 0, decimal: 0, text: '—' }
  const since = `${jy + years}-${String(jm).padStart(2, '0')}-${String(jd).padStart(2, '0')}`
  const until = `${jy + years + 1}-${String(jm).padStart(2, '0')}-${String(jd).padStart(2, '0')}`
  const decimal = years + Math.min(1, daysBetween(since, last) / Math.max(1, daysBetween(since, until)))
  return { years, months, days, decimal, text: `${years}y ${months}m ${days}d` }
}
/** End-of-service benefit to date under the company's country pack (UAE: 21 days a year for 5 years, then 30; none under 1 year; capped at 2 years' pay). */
export function gratuity(e: Employee, asOf: string) {
  const s = serviceLength(e.joinDate, asOf)
  const r = endOfService(e.basic, s.decimal)
  return { years: round2(s.decimal), days: r.days, amount: r.amount }
}

export interface DocAlert { emp: Employee; doc: 'Visa' | 'Emirates ID' | 'Passport'; date: string; days: number }
export function docAlerts(d: Data, asOf: string, within = 60): DocAlert[] {
  const out: DocAlert[] = []
  for (const e of d.employees) {
    if (e.status === 'Left') continue
    for (const [doc, date] of [['Visa', e.visaExpiry], ['Emirates ID', e.eidExpiry], ['Passport', e.passportExpiry]] as const) {
      const days = daysBetween(asOf, date)
      if (days <= within) out.push({ emp: e, doc, date, days })
    }
  }
  return out.sort((a, b) => a.days - b.days)
}

export function attendanceFor(d: Data, empId: string, month: string): Attendance | undefined { return d.attendance.find(a => a.empId === empId && a.month === month) }
export function setAttendance(d: Data, empId: string, month: string, patch: Partial<Pick<Attendance, 'absent' | 'late' | 'otHours'>>) {
  if (d.payrolls.some(r => r.month === month && r.status !== 'Draft')) fail(`Payroll for ${month} is already approved. Attendance is locked.`)
  let a = attendanceFor(d, empId, month)
  if (!a) {
    const wd = workingDays(monthStart(month), monthEnd(month))
    a = { id: uid('att'), empId, month, workDays: wd, present: wd, absent: 0, leave: 0, late: 0, otHours: 0 }
    d.attendance.push(a)
  }
  for (const [k, v] of Object.entries(patch)) { if (v == null) continue; if (!(v >= 0) || !Number.isFinite(v)) fail('Enter zero or a positive number.'); (a as unknown as Record<string, number>)[k] = Math.round(v * 10) / 10 }
  a.present = Math.max(0, a.workDays - a.absent - a.leave)
}

/* ---------------- leave ---------------- */
export function requestLeave(d: Data, p: { empId: string; type: LeaveType; from: string; to: string; note?: string; date?: string }): LeaveRequest {
  const e = d.employees.find(x => x.id === p.empId) ?? fail('Choose an employee.')
  if (!p.from || !p.to || p.to < p.from) fail('The end date must be on or after the start date.')
  const days = workingDays(p.from, p.to)
  if (!days) fail('The dates chosen are all weekend days.')
  if (d.leaves.some(l => l.empId === e.id && l.status !== 'Rejected' && !(l.to < p.from || l.from > p.to))) fail(`${e.name} already has leave booked on some of these days.`)
  const l: LeaveRequest = { id: uid('lv'), no: nextNo(d, 'LV'), empId: e.id, type: p.type, from: p.from, to: p.to, days, status: 'Requested', note: p.note ?? '', requested: p.date ?? today() }
  d.leaves.push(l)
  return l
}
export function decideLeave(d: Data, id: string, approve: boolean) {
  const l = d.leaves.find(x => x.id === id) ?? fail('Leave request not found.')
  if (l.status !== 'Requested') fail(`${l.no} is already ${l.status.toLowerCase()}.`)
  const e = d.employees.find(x => x.id === l.empId)!
  if (approve && l.type === 'Annual' && l.days > e.leaveBalance) fail(`${e.name} has ${e.leaveBalance} days of annual leave left; this request needs ${l.days}.`)
  l.status = approve ? 'Approved' : 'Rejected'
  if (approve && l.type === 'Annual') e.leaveBalance = round2(e.leaveBalance - l.days)
}
/** Approved leave days of a type that fall in a month. */
export function leaveDaysIn(d: Data, empId: string, month: string, type?: LeaveType) {
  const ms = monthStart(month), me = monthEnd(month)
  return d.leaves.filter(l => l.empId === empId && l.status === 'Approved' && (!type || l.type === type) && !(l.to < ms || l.from > me))
    .reduce((s, l) => s + workingDays(l.from > ms ? l.from : ms, l.to < me ? l.to : me), 0)
}
export const onLeave = (d: Data, empId: string, date: string) => d.leaves.some(l => l.empId === empId && l.status === 'Approved' && l.from <= date && l.to >= date)

/* ---------------- payroll ---------------- */
export function computeLine(d: Data, e: Employee, month: string): PayrollLine {
  const ms = monthStart(month), me = monthEnd(month)
  const calDays = daysBetween(ms, me) + 1
  // new joiners are paid from their joining date
  const share = e.joinDate > ms ? Math.max(0, daysBetween(e.joinDate, me) + 1) / calDays : 1
  const att = attendanceFor(d, e.id, month)
  const unpaidDays = (att?.absent ?? 0) + leaveDaysIn(d, e.id, month, 'Unpaid')
  const basic = round2(e.basic * share), housing = round2(e.housing * share), transport = round2(e.transport * share), other = round2(e.other * share)
  const overtime = round2((e.basic / 30 / 8) * 1.25 * (att?.otHours ?? 0))
  const absenceDeduction = round2((fixedPay(e) / 30) * unpaidDays)
  const commission = commissionToPay(d, e.id, month)
  const gross = round2(basic + housing + transport + other + overtime + commission - absenceDeduction)
  const advanceDeduction = round2(Math.min(e.advance, 1000, Math.max(0, gross)))
  const gratuityAccrual = round2(Math.max(0, gratuity(e, me).amount - gratuity(e, monthEnd(prevMonth(month))).amount))
  return { empId: e.id, basic, housing, transport, other, overtime, ...(commission ? { commission } : {}), unpaidDays, absenceDeduction, advanceDeduction, gross, net: round2(gross - advanceDeduction), gratuityAccrual }
}
export function createPayroll(d: Data, month: string, date = today()): PayrollRun {
  if (!/^\d{4}-\d{2}$/.test(month)) fail('Choose a payroll month.')
  if (d.payrolls.some(r => r.month === month)) fail(`A payroll run for ${month} already exists.`)
  const me = monthEnd(month)
  const emps = d.employees.filter(e => e.status !== 'Left' && e.joinDate <= me)
  if (!emps.length) fail('No active employees for this month.')
  const run: PayrollRun = { id: uid('pr'), no: nextNo(d, 'PR'), month, created: date, status: 'Draft', lines: emps.map(e => computeLine(d, e, month)) }
  d.payrolls.push(run)
  return run
}
export function recalcPayroll(d: Data, id: string) {
  const r = d.payrolls.find(x => x.id === id) ?? fail('Payroll run not found.')
  if (r.status !== 'Draft') fail('Only a draft payroll can be recalculated.')
  r.lines = r.lines.map(l => computeLine(d, d.employees.find(e => e.id === l.empId)!, r.month))
}
export function approvePayroll(d: Data, id: string, date = today()) {
  const r = d.payrolls.find(x => x.id === id) ?? fail('Payroll run not found.')
  if (r.status !== 'Draft') fail(`${r.no} is already ${r.status.toLowerCase()}.`)
  const me = monthEnd(r.month)
  r.status = 'Approved'; r.approvedOn = date < me ? date : me
  for (const l of r.lines) { const e = d.employees.find(x => x.id === l.empId); if (e) e.advance = round2(e.advance - l.advanceDeduction) }
}
export function payPayroll(d: Data, id: string, bankAccount: string, date = today()) {
  const r = d.payrolls.find(x => x.id === id) ?? fail('Payroll run not found.')
  if (r.status === 'Draft') fail('Approve the payroll before paying it.')
  if (r.status === 'Paid') fail(`${r.no} is already paid. Duplicate salary transfer blocked.`)
  if (!d.accounts.find(a => a.code === bankAccount && a.bank)) fail('Choose a bank account.')
  const amount = round2(r.lines.reduce((s, l) => s + l.net, 0))
  const payDate = date < (r.approvedOn ?? date) ? r.approvedOn! : date
  d.payments.push({ id: uid('wps'), no: nextNo(d, 'WPS'), date: payDate, kind: 'payroll', partyId: r.id, bankAccount, amount, ref: `${r.no} ${r.month}`, allocations: [] })
  r.status = 'Paid'; r.paidOn = payDate; r.bankAccount = bankAccount
}
export const runTotals = (r: PayrollRun) => ({
  gross: round2(r.lines.reduce((s, l) => s + l.gross, 0)), net: round2(r.lines.reduce((s, l) => s + l.net, 0)),
  overtime: round2(r.lines.reduce((s, l) => s + l.overtime, 0)), commission: round2(r.lines.reduce((s, l) => s + (l.commission ?? 0), 0)), deductions: round2(r.lines.reduce((s, l) => s + l.absenceDeduction + l.advanceDeduction, 0)),
  gratuity: round2(r.lines.reduce((s, l) => s + l.gratuityAccrual, 0)),
})

/** WPS-style Salary Information File (SIF). Demo layout based on the common EDR/SCR record structure; check the bank's current spec before real use. */
export function sifFile(d: Data, r: PayrollRun, now = new Date()) {
  const [y, m] = r.month.split('-')
  const ms = monthStart(r.month), me = monthEnd(r.month)
  const lines: string[] = []
  for (const l of r.lines) {
    const e = d.employees.find(x => x.id === l.empId)!
    const fixed = round2(l.basic + l.housing + l.transport + l.other - l.absenceDeduction - l.advanceDeduction)
    const acct = wpsAccount(e)
    lines.push(['EDR', e.laborCardNo, acct.routing, acct.account, ms, me, String(workingDays(ms, me) - l.unpaidDays), fixed.toFixed(2), (l.overtime + (l.commission ?? 0)).toFixed(2), String(l.unpaidDays)].join(','))
  }
  const total = round2(r.lines.reduce((s, l) => s + l.net, 0))
  const hhmm = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`
  lines.push(['SCR', '0000001234567', '808610001', now.toISOString().slice(0, 10), hhmm, `${m}${y}`, String(r.lines.length), total.toFixed(2), 'AED', r.no].join(','))
  return lines.join('\n') + '\n'
}
