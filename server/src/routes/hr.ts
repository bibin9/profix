import type { FastifyInstance } from 'fastify'
import * as proc from '../process/engine.js'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { closeAccess } from '../leavers.js'
import { SESSION_COOKIE } from '../session.js'
import { LoginIn, SalesIn, checkManager, givableRoles, matchPerson, personOf, savePerson, sessionHashOf, unmatched } from '../people.js'
import { requirePerm, requireBranch, canBranch, can, forbidden, notFound, badRequest, conflict, type Principal } from '../access.js'
import { nextDocNo, nextCode } from '../numbering.js'
import { D, parseDec, Decimal } from '../money.js'
import { checkListValue } from '../lists.js'
import { employeeCostCentres, postJournal, type PostLine } from '../ledger.js'
import { today } from '../stock.js'
import { forPayroll, payWithPayroll } from '../commission/service.js'
import { me } from '../app.js'
import { gatePosting } from '../process/posting.js'
import { checkFields } from '../masterFields.js'

/* Functionality list item 7: HR and payroll. Employees with their visa, Emirates ID and passport dates; monthly
   attendance; leave; the monthly payroll (prepared by HR, approved and paid by Finance) with its WPS salary file;
   end-of-service gratuity accrued every month and paid in the final settlement. UAE rules, simplified (Decree-Law 33
   of 2021): check current MOHRE rules and the bank's WPS file layout before real use. Ideas follow ERPNext HRMS and
   Zoho Payroll; the code is our own. */

const r2 = (d: Decimal) => d.toDecimalPlaces(2)
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const monthStr = z.string().regex(/^\d{4}-\d{2}$/, 'Month as YYYY-MM')
const money = (field: string, min = 0) => z.union([z.string(), z.number()]).transform((v, ctx) => {
  try { return parseDec(v, field, { min, dp: 2, max: '9999999' }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)
export const monthEnd = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10)
const monthStart = (m: string) => `${m}-01`
const prevMonth = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7)
/** Working days (Monday to Friday) from one date to another, both included. */
export function workingDays(from: string, to: string) {
  let n = 0
  for (let d = from; d <= to; d = addDays(d, 1)) { const wd = new Date(`${d}T00:00:00Z`).getUTCDay(); if (wd !== 0 && wd !== 6) n++ }
  return n
}
/** Service by calendar anniversary: whole years, months and days, and as decimal years for the gratuity formula. */
export function serviceLength(join: string, last: string) {
  if (last < join) return { years: 0, months: 0, days: 0, decimal: 0, exact: D(0), text: '0y 0m 0d' }
  const [jy, jm, jd] = join.split('-').map(Number) as [number, number, number], [ly, lm, ld] = last.split('-').map(Number) as [number, number, number]
  let years = ly - jy, months = lm - jm, days = ld - jd
  if (days < 0) { months -= 1; days += new Date(Date.UTC(ly, lm - 1, 0)).getUTCDate() }
  if (months < 0) { years -= 1; months += 12 }
  const pad = (n: number) => String(n).padStart(2, '0')
  const since = `${jy + years}-${pad(jm)}-${pad(jd)}`, until = `${jy + years + 1}-${pad(jm)}-${pad(jd)}`
  const decimal = years + Math.min(1, daysBetween(since, last) / Math.max(1, daysBetween(since, until)))
  // the same in exact decimals, for money (gratuity)
  const exact = D(years).plus(Decimal.min(1, D(daysBetween(since, last)).div(Math.max(1, daysBetween(since, until)))))
  return { years, months, days, decimal, exact, text: `${years}y ${months}m ${days}d` }
}
/**
 * End-of-service gratuity, UAE rule (Federal Decree-Law 33 of 2021, Article 51): on the last basic wage, 21 days' wage
 * for each of the first 5 years and 30 days' wage for each year after; parts of a year in proportion once a full year
 * is served; none under a year; days of absence without pay are left out of the service; never more than 2 years' wage.
 * A day's wage is the basic wage / 30 (the owner confirmed the UAE rule on 9 Dec). Worked in exact decimals.
 */
export function gratuityOf(basic: Decimal.Value, join: string, asOf: string, unpaidDays: Decimal.Value = 0) {
  const s = serviceLength(join, asOf)
  const unpaid = D(unpaidDays)
  // service in years, less the unpaid days (a year of service is 365 days for that)
  const years = Decimal.max(0, s.exact.minus(unpaid.div(365)))
  const text = unpaid.gt(0) ? `${s.text}, less ${unpaid.toFixed()} unpaid day${unpaid.eq(1) ? '' : 's'}` : s.text
  if (years.lt(1)) return { years: years.toDecimalPlaces(2), days: D(0), amount: D(0), text }
  const days = Decimal.min(years, 5).mul(21).plus(Decimal.max(0, years.minus(5)).mul(30))
  const raw = days.mul(basic).div(30)
  return { years: years.toDecimalPlaces(2), days: days.toDecimalPlaces(2), amount: r2(Decimal.min(raw, D(basic).mul(24))), text }
}

/** Days of absence without pay up to a date, by employee: absences entered in attendance (months up to and including the
 *  date's month) and approved unpaid leave (working days, as payroll deducts them), up to the date. */
export async function unpaidDaysTo(tx: Tx, companyId: string, empIds: string[], asOf: string) {
  const out = new Map<string, Decimal>(empIds.map(id => [id, D(0)]))
  if (!empIds.length) return out
  for (const r of (await tx.query<{ emp_id: string; n: string }>(
    `SELECT emp_id, sum(absent) AS n FROM attendance WHERE company_id=$1 AND emp_id = ANY($2) AND month <= $3 GROUP BY emp_id`, [companyId, empIds, asOf.slice(0, 7)])).rows)
    out.set(r.emp_id, out.get(r.emp_id)!.plus(r.n))
  for (const l of (await tx.query<{ emp_id: string; from: string; to: string }>(
    `SELECT emp_id, to_char(from_date,'YYYY-MM-DD') AS from, to_char(to_date,'YYYY-MM-DD') AS to FROM leave_request
      WHERE company_id=$1 AND emp_id = ANY($2) AND status='Approved' AND type='Unpaid' AND from_date <= $3`, [companyId, empIds, asOf])).rows)
    out.set(l.emp_id, out.get(l.emp_id)!.plus(workingDays(l.from, l.to < asOf ? l.to : asOf)))
  return out
}

interface Emp {
  id: string; empNo: string; name: string; nationality: string; department: string; designation: string; branchId: string; branchName: string; joinDate: string; status: 'Active' | 'Left'; leftOn: string | null
  leaveReason: string | null; email: string; phone: string; basic: string; housing: string; transport: string; other: string; visaType: string; visaExpiry: string | null; eidNo: string; eidExpiry: string | null
  passportNo: string; passportExpiry: string | null; laborCardNo: string; payMethod: 'bank' | 'card' | 'cash'; bankName: string; iban: string; routingCode: string; leaveBalance: string; advance: string; userId: string | null; userName: string | null; managerId: string | null; managerName: string | null; lastDay: string | null; costCentre: string | null; signsIn: boolean; sells: boolean; version: number
}
const EMP_COLS = `e.id, e.emp_no AS "empNo", e.name, e.nationality, e.department, e.designation, e.branch_id AS "branchId", b.name AS "branchName", to_char(e.join_date,'YYYY-MM-DD') AS "joinDate", e.status,
  to_char(e.left_on,'YYYY-MM-DD') AS "leftOn", e.leave_reason AS "leaveReason", e.email, e.phone, e.basic, e.housing, e.transport, e.other, e.visa_type AS "visaType", to_char(e.visa_expiry,'YYYY-MM-DD') AS "visaExpiry",
  e.eid_no AS "eidNo", to_char(e.eid_expiry,'YYYY-MM-DD') AS "eidExpiry", e.passport_no AS "passportNo", to_char(e.passport_expiry,'YYYY-MM-DD') AS "passportExpiry", e.labor_card_no AS "laborCardNo",
  e.pay_method AS "payMethod", e.bank_name AS "bankName", e.iban, e.routing_code AS "routingCode", e.leave_balance AS "leaveBalance", e.advance, e.user_id AS "userId", u.name AS "userName", e.manager_emp_id AS "managerId", me.name AS "managerName", to_char(e.last_day,'YYYY-MM-DD') AS "lastDay", e.cost_centre AS "costCentre",
  COALESCE(u.active AND NOT u.agent, false) AS "signsIn", COALESCE(u.active AND COALESCE(sp.active, u.role_id='sales' AND NOT u.agent), false) AS sells, e.version`
const EMP_FROM = `FROM employee e JOIN branch b ON b.company_id=e.company_id AND b.id=e.branch_id LEFT JOIN app_user u ON u.company_id=e.company_id AND u.id=e.user_id
  LEFT JOIN salesman_profile sp ON sp.company_id=e.company_id AND sp.user_id=e.user_id LEFT JOIN employee me ON me.company_id=e.company_id AND me.id=e.manager_emp_id`
const fixedPay = (e: { basic: string; housing: string; transport: string; other: string }) => D(e.basic).plus(e.housing).plus(e.transport).plus(e.other)
const branchesOf = (p: Principal) => p.branches === 'all' ? null : p.branches

/** The nearest visa, Emirates ID or passport expiry, when it is within the days given. */
function docAlert(e: Emp, asOf: string, within = 60) {
  const docs = ([['Visa', e.visaExpiry], ['Emirates ID', e.eidExpiry], ['Passport', e.passportExpiry]] as const).filter(([, d]) => !!d).map(([doc, d]) => ({ doc, date: d!, days: daysBetween(asOf, d!) }))
  return docs.filter(d => d.days <= within).sort((a, b) => a.days - b.days)
}
async function readEmp(tx: Tx, p: Principal, id: string, lock = false) {
  if (lock) await tx.query('SELECT 1 FROM employee WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
  const e = (await tx.query<Emp>(`SELECT ${EMP_COLS} ${EMP_FROM} WHERE e.company_id=$1 AND e.id=$2`, [p.companyId, id])).rows[0]
  if (!e || !canBranch(p, e.branchId)) throw notFound('Employee')
  return e
}
const empActions = (p: Principal, e: Emp) => e.status === 'Left' ? [] : [...(can(p, 'hr', 'create') ? ['edit', ...((e.signsIn || e.sells) && e.userId !== p.userId ? ['stop_access'] : [])] : []), ...(can(p, 'hr', 'post') ? ['advance', 'settle'] : [])]
/** Gratuity accrued for an employee through approved payrolls. */
const accrued = async (tx: Tx, companyId: string, empId: string) => D((await tx.query<{ s: string }>(
  `SELECT coalesce(sum(l.gratuity_accrual),0) AS s FROM payroll_line l JOIN payroll_run r ON r.company_id=l.company_id AND r.id=l.run_id WHERE l.company_id=$1 AND l.emp_id=$2 AND r.status <> 'Draft'`, [companyId, empId])).rows[0]!.s)
export const lockedMonth = async (tx: Tx, companyId: string, month: string) => (await tx.query<{ doc_no: string; status: string }>(`SELECT doc_no, status FROM payroll_run WHERE company_id=$1 AND month=$2 AND status <> 'Draft'`, [companyId, month])).rows[0]
export async function bankAcc(tx: Tx, companyId: string, code: string) {
  const a = (await tx.query<{ bank: boolean; active: boolean }>('SELECT bank, active FROM account WHERE company_id=$1 AND code=$2', [companyId, code])).rows[0]
  if (!a || !a.bank || !a.active) throw badRequest('Choose the bank or cash account to pay from.')
}
/** The bank account's own branch pays; another branch's share goes through inter-branch clearing so each branch balances. */
export async function payLines(tx: Tx, companyId: string, bank: string, shares: Map<string, Decimal>, purpose: string): Promise<{ lines: PostLine[]; payer: string }> {
  const payer = (await tx.query<{ branch_id: string | null }>('SELECT branch_id FROM bank_account WHERE company_id=$1 AND account=$2', [companyId, bank])).rows[0]?.branch_id ?? [...shares.keys()][0]!
  const total = [...shares.values()].reduce((s, v) => s.plus(v), D(0))
  const lines: PostLine[] = [{ account: bank, credit: total, branchId: payer }]
  for (const [b, v] of shares) {
    lines.push({ purpose, debit: v, branchId: b })
    if (b !== payer) { lines.push({ purpose: 'inter_branch', credit: v, branchId: b }); lines.push({ purpose: 'inter_branch', debit: v, branchId: payer }) }
  }
  return { lines, payer }
}

/* ---------------- payroll lines ---------------- */
interface Line { empId: string; branchId: string; basic: Decimal; housing: Decimal; transport: Decimal; other: Decimal; overtime: Decimal; commission: Decimal; unpaidDays: Decimal; absenceDeduction: Decimal; advanceDeduction: Decimal; gross: Decimal; net: Decimal; gratuityAccrual: Decimal; commissionLines: { runId: string; userId: string }[]; managed: Decimal; settlements: string[] }
async function computeLines(tx: Tx, companyId: string, month: string): Promise<Line[]> {
  const ms = monthStart(month), me = monthEnd(month), calDays = daysBetween(ms, me) + 1
  const emps = (await tx.query<Emp>(`SELECT ${EMP_COLS} ${EMP_FROM} WHERE e.company_id=$1 AND e.status='Active' AND e.join_date <= $2 ORDER BY e.emp_no`, [companyId, me])).rows
  const att = new Map((await tx.query<{ emp_id: string; absent: string; ot_hours: string }>('SELECT emp_id, absent, ot_hours FROM attendance WHERE company_id=$1 AND month=$2', [companyId, month])).rows.map(a => [a.emp_id, a]))
  const leaves = (await tx.query<{ emp_id: string; from: string; to: string }>(
    `SELECT emp_id, to_char(from_date,'YYYY-MM-DD') AS from, to_char(to_date,'YYYY-MM-DD') AS to FROM leave_request WHERE company_id=$1 AND status='Approved' AND type='Unpaid' AND from_date <= $3 AND to_date >= $2`, [companyId, ms, me])).rows
  const comm = (await tx.query<{ run_id: string; user_id: string; commission: string }>(
    `SELECT l.run_id, l.user_id, l.commission FROM commission_run_line l JOIN commission_run r ON r.company_id=l.company_id AND r.id=l.run_id WHERE l.company_id=$1 AND l.paid_run_id IS NULL AND r.month <= $2`, [companyId, month])).rows
  // 28 Dec: commission settled through payroll on Commission Settlements
  const settled = await forPayroll(tx, companyId, me)
  // service for gratuity leaves out days of absence without pay (Article 51), up to each month end
  const prevEnd = monthEnd(prevMonth(month))
  const unpaidTo = await unpaidDaysTo(tx, companyId, emps.map(e => e.id), me), unpaidPrev = await unpaidDaysTo(tx, companyId, emps.map(e => e.id), prevEnd)
  return emps.map(e => {
    const share = e.joinDate > ms ? D(Math.max(0, daysBetween(e.joinDate, me) + 1)).div(calDays) : D(1)
    const basic = r2(D(e.basic).mul(share)), housing = r2(D(e.housing).mul(share)), transport = r2(D(e.transport).mul(share)), other = r2(D(e.other).mul(share))
    const a = att.get(e.id)
    const unpaidLeave = leaves.filter(l => l.emp_id === e.id).reduce((s, l) => s + workingDays(l.from > ms ? l.from : ms, l.to < me ? l.to : me), 0)
    const unpaidDays = D(a?.absent ?? 0).plus(unpaidLeave)
    const overtime = r2(D(e.basic).div(30).div(8).mul('1.25').mul(a?.ot_hours ?? 0))
    const earned = basic.plus(housing).plus(transport).plus(other).plus(overtime)
    const absenceDeduction = Decimal.min(r2(fixedPay(e).div(30).mul(unpaidDays)), earned)
    const mine = e.userId ? comm.filter(c => c.user_id === e.userId) : []
    const sent = e.userId ? settled.filter(s => s.userId === e.userId) : []
    const managed = sent.reduce((s, c) => s.plus(c.total), D(0))
    const commission = mine.reduce((s, c) => s.plus(c.commission), managed)
    const gross = earned.minus(absenceDeduction).plus(commission)
    const advanceDeduction = Decimal.min(D(e.advance), D(1000), gross)
    const gratuityAccrual = Decimal.max(0, gratuityOf(e.basic, e.joinDate, me, unpaidTo.get(e.id)).amount.minus(gratuityOf(e.basic, e.joinDate, prevEnd, unpaidPrev.get(e.id)).amount))
    return { empId: e.id, branchId: e.branchId, basic, housing, transport, other, overtime, commission, unpaidDays, absenceDeduction, advanceDeduction, gross, net: gross.minus(advanceDeduction), gratuityAccrual,
      commissionLines: mine.map(c => ({ runId: c.run_id, userId: c.user_id })), managed, settlements: sent.map(s => s.id) }
  })
}
const LINE_KEYS = ['basic', 'housing', 'transport', 'other', 'overtime', 'commission', 'unpaidDays', 'absenceDeduction', 'advanceDeduction', 'gross', 'net', 'gratuityAccrual'] as const
async function saveLines(tx: Tx, companyId: string, runId: string, lines: Line[]) {
  await tx.query('DELETE FROM payroll_line WHERE company_id=$1 AND run_id=$2', [companyId, runId])
  for (const l of lines) await tx.query(`INSERT INTO payroll_line (company_id, run_id, emp_id, branch_id, basic, housing, transport, other, overtime, commission, unpaid_days, absence_deduction, advance_deduction, gross, net, gratuity_accrual)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`, [companyId, runId, l.empId, l.branchId, ...LINE_KEYS.map(k => l[k].toFixed(k === 'unpaidDays' ? 1 : 2))])
}
interface RunRow { id: string; docNo: string; month: string; status: 'Draft' | 'Approved' | 'Paid'; createdBy: string | null; createdByName: string | null; approvedBy: string | null; approvedByName: string | null; approvedOn: string | null; paidOn: string | null; bankAccount: string | null }
const RUN_COLS = `r.id, r.doc_no AS "docNo", r.month, r.status, r.created_by AS "createdBy", cu.name AS "createdByName", r.approved_by AS "approvedBy", au.name AS "approvedByName", to_char(r.approved_on,'YYYY-MM-DD') AS "approvedOn",
  to_char(r.paid_on,'YYYY-MM-DD') AS "paidOn", r.bank_account AS "bankAccount"`
const RUN_FROM = `FROM payroll_run r LEFT JOIN app_user cu ON cu.company_id=r.company_id AND cu.id=r.created_by LEFT JOIN app_user au ON au.company_id=r.company_id AND au.id=r.approved_by`
export const runActions = (p: Principal, r: Pick<RunRow, 'status' | 'createdBy'>) => r.status === 'Draft' ? [...(can(p, 'hr', 'create') ? ['recalc', 'discard'] : []), ...(can(p, 'hr', 'post') && (r.createdBy !== p.userId || p.roleId === 'owner') ? ['approve'] : [])]
  : r.status === 'Approved' ? [...(can(p, 'hr', 'post') ? ['pay'] : []), ...(can(p, 'hr', 'export') ? ['sif'] : [])] : can(p, 'hr', 'export') ? ['sif'] : []
async function readRun(tx: Tx, p: Principal, id: string, lock = false) {
  if (lock) await tx.query('SELECT 1 FROM payroll_run WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
  const r = (await tx.query<RunRow>(`SELECT ${RUN_COLS} ${RUN_FROM} WHERE r.company_id=$1 AND r.id=$2`, [p.companyId, id])).rows[0]
  if (!r) throw notFound('Payroll run')
  const lines = (await tx.query(`SELECT l.emp_id AS "empId", e.emp_no AS "empNo", e.name, e.designation, b.name AS "branchName", e.pay_method AS "payMethod", l.basic, l.housing, l.transport, l.other, l.overtime, l.commission, l.unpaid_days AS "unpaidDays",
      l.absence_deduction AS "absenceDeduction", l.advance_deduction AS "advanceDeduction", l.gross, l.net, l.gratuity_accrual AS "gratuityAccrual"
     FROM payroll_line l JOIN employee e ON e.company_id=l.company_id AND e.id=l.emp_id JOIN branch b ON b.company_id=l.company_id AND b.id=l.branch_id WHERE l.company_id=$1 AND l.run_id=$2 ORDER BY e.emp_no`, [p.companyId, id])).rows as Record<string, string>[]
  const sum = (k: string) => lines.reduce((s, l) => s.plus(l[k] ?? 0), D(0)).toFixed(2)
  const journals = (await tx.query<{ docNo: string; type: string }>(`SELECT doc_no AS "docNo", source_type AS type FROM journal WHERE company_id=$1 AND source_id=$2 ORDER BY doc_no`, [p.companyId, id])).rows
  return { ...r, lines, totals: { gross: sum('gross'), net: sum('net'), overtime: sum('overtime'), commission: sum('commission'), deductions: D(sum('absenceDeduction')).plus(sum('advanceDeduction')).toFixed(2), gratuity: sum('gratuityAccrual'), employees: lines.length },
    journals, actions: runActions(p, r) }
}

/* Workflow Studio 3B (23 Dec): a rule may ask for approvals before Finance approves a run. The run stays a draft meanwhile. */
/** Where these runs stand with the rules. `held`: Finance cannot approve it yet. */
export async function payrollHolds(tx: Tx, p: Principal, ids: string[]) {
  const got = await proc.decorate(tx, p, 'payroll', ids.map(id => ({ id, actions: ['submit'] })))
  return new Map(got.map(g => [g.id, { held: !g.actions.includes('submit'), approval: g.approval, steps: g.actions.filter(a => a !== 'submit' && (a !== 'submit_approval' || (can(p, 'hr', 'create') && p.branches === 'all'))) }]))
}
/** A run with its approval and what this user may do about it (`approvalActions`); its own steps stay in `actions`. */
async function withRules<T extends { id: string; actions: string[] }>(tx: Tx, p: Principal, rows: T[]) {
  const by = await payrollHolds(tx, p, rows.map(r => r.id))
  return rows.map(r => { const h = by.get(r.id); return !h?.approval ? r : { ...r, actions: h.held ? r.actions.filter(a => a !== 'approve') : r.actions, approval: h.approval, approvalActions: h.steps } })
}
const runOut = async (tx: Tx, p: Principal, id: string) => (await withRules(tx, p, [await readRun(tx, p, id)]))[0]!
export const mayApprovePayroll = async (tx: Tx, p: Principal, id: string) => can(p, 'hr', 'post') && p.branches === 'all' && (await readRun(tx, p, id)).actions.includes('approve')

/** The figures of a draft against attendance, leave, pay and commissions as they are now. */
function linesDiffer(lines: Record<string, string>[], fresh: Awaited<ReturnType<typeof computeLines>>) {
  const saved = new Map(lines.map(l => [l.empId, l]))
  return fresh.length !== lines.length || fresh.some(f => { const s = saved.get(f.empId); return !s || LINE_KEYS.some(k => !D(s[k]!).eq(f[k])) })
}
/** Finance approves: salaries are booked by each employee's branch, advances recovered, commissions paid and gratuity accrued. */
export async function approvePayroll(tx: Tx, p: Principal, id: string, ip?: string) {
  const r = await readRun(tx, p, id, true)
  if (r.status !== 'Draft') throw conflict(`${r.docNo} is already ${r.status.toLowerCase()}.`)
  if (!r.actions.includes('approve')) throw forbidden('You prepared this payroll. Someone else approves it.')
  // a rule of Workflow Studio may ask for other approvals first
  await proc.assertGate(tx, p, 'payroll', id)
  const prev = (await tx.query<{ doc_no: string; month: string }>(`SELECT doc_no, month FROM payroll_run WHERE company_id=$1 AND month < $2 AND status='Draft' ORDER BY month LIMIT 1`, [p.companyId, r.month])).rows[0]
  if (prev) throw conflict(`Approve ${prev.doc_no} for ${prev.month} first.`)
  // the draft must still match attendance, leave, pay and commissions as they are now
  const fresh = await computeLines(tx, p.companyId, r.month)
  if (linesDiffer(r.lines, fresh)) throw conflict('Attendance, leave, pay or commissions changed since this draft was made. Recalculate it, check it, then approve.')
  const t = today(), me_ = monthEnd(r.month)
  const date = t < me_ ? t : me_
  const lines: PostLine[] = [], ccs = await employeeCostCentres(tx, p.companyId, fresh.map(f => f.empId))
  for (const f of fresh) {
    const br = f.branchId, ccDefault = ccs.get(f.empId) ?? null
    lines.push({ purpose: 'salaries_expense', debit: f.gross.minus(f.commission), branchId: br, ccDefault }, { purpose: 'commission_payable', debit: f.commission.minus(f.managed), branchId: br },
      { purpose: 'salaries_payable', credit: f.net, branchId: br }, { purpose: 'staff_advance', credit: f.advanceDeduction, branchId: br },
      { purpose: 'gratuity_expense', debit: f.gratuityAccrual, branchId: br, ccDefault }, { purpose: 'eosb_provision', credit: f.gratuityAccrual, branchId: br })
    for (const s of f.settlements) lines.push(...await payWithPayroll(tx, p.companyId, s, id, br))
    if (f.advanceDeduction.gt(0)) await tx.query('UPDATE employee SET advance = advance - $3, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, f.empId, f.advanceDeduction.toFixed(2)])
    for (const c of f.commissionLines) await tx.query('UPDATE commission_run_line SET paid_run_id=$4 WHERE company_id=$1 AND run_id=$2 AND user_id=$3', [p.companyId, c.runId, c.userId, id])
  }
  const branch = fresh[0]!.branchId
  const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: branch, sourceType: 'payroll', sourceId: id, narration: `Payroll ${r.docNo} for ${r.month}: ${fresh.length} employees`, lines })
  await tx.query(`UPDATE payroll_run SET status='Approved', approved_by=$3, approved_on=$4 WHERE company_id=$1 AND id=$2`, [p.companyId, id, p.userId, date])
  await audit(tx, p, 'approve', 'payroll_run', id, { status: 'Draft' }, { status: 'Approved', journal: j?.docNo, net: r.totals.net }, ip)
  return runOut(tx, p, id)
}

const EmpIn = z.object({
  name: z.string().trim().min(2, 'Enter the name as on the passport.').max(120), nationality: z.string().trim().max(60).default(''), department: z.string().trim().max(60).default(''), designation: z.string().trim().max(80).default(''),
  branchId: z.string().min(1, 'Choose the branch.'), joinDate: dateStr, email: z.string().trim().max(120).default(''), phone: z.string().trim().max(40).default(''),
  basic: money('Basic salary', 0.01), housing: money('Housing allowance').optional().transform(v => v ?? D(0)), transport: money('Transport allowance').optional().transform(v => v ?? D(0)), other: money('Other allowance').optional().transform(v => v ?? D(0)),
  visaType: z.enum(['Employment', 'Mission', 'Own visa', 'National']).default('Employment'), visaExpiry: dateStr.nullable().optional(), eidNo: z.string().trim().max(30).default(''), eidExpiry: dateStr.nullable().optional(),
  passportNo: z.string().trim().max(30).default(''), passportExpiry: dateStr.nullable().optional(), laborCardNo: z.string().trim().max(30).default(''),
  payMethod: z.enum(['bank', 'card', 'cash']).default('bank'), bankName: z.string().trim().max(60).default(''), iban: z.string().trim().toUpperCase().max(34).default(''), routingCode: z.string().trim().max(20).default(''),
  leaveBalance: z.number().min(0).max(365).default(0), userId: z.string().trim().max(60).nullable().optional(),
  // 26 Dec: the expiry dates are required; this says one is not issued yet (a new joiner), and the alerts ask for it until it is filled in
  docsLater: z.boolean().default(false),
  // 29 Dec, one Employee master: who they report to, the planned last working day, their sign-in and their sales setup. Left out, each stays as it is
  managerId: z.string().max(60).nullable().optional(), lastDay: dateStr.nullable().optional(), login: LoginIn.nullish(), sales: SalesIn.nullish(),
  /** where their pay and claims count; empty = their department's */ costCentre: z.string().max(20).nullable().optional(),
})
const EMP_TEXT = { name: 'person', nationality: 'person', email: 'email', phone: 'phone', eidNo: 'eid', passportNo: 'passport', laborCardNo: 'labourCard', iban: 'iban', routingCode: 'routing', bankName: 'name' } as const
type DocDates = { visaType: string; visaExpiry?: string | null; eidExpiry?: string | null; passportExpiry?: string | null }
/** The expiry dates an employee must have and does not: a UAE national has no visa. */
export const missingDocs = (e: DocDates) => ([['Visa', e.visaType === 'National' || !!e.visaExpiry], ['Emirates ID', !!e.eidExpiry], ['Passport', !!e.passportExpiry]] as const).filter(([, ok]) => !ok).map(([doc]) => doc)
function checkEmp(b: z.infer<typeof EmpIn>, before?: DocDates) {
  if (b.joinDate > today()) throw badRequest('The joining date cannot be in the future.')
  if (b.payMethod === 'bank' && !/^AE\d{21}$/.test(b.iban.replace(/\s/g, ''))) throw badRequest('Enter the UAE IBAN for salary by bank: AE and 21 digits.')
  if (b.payMethod !== 'cash' && !b.laborCardNo) throw badRequest('Enter the labour card (MOHRE person) number: the WPS salary file needs it.')
  if (b.lastDay && b.lastDay < b.joinDate) throw badRequest('The last working day cannot be before the joining date.')
  // a mission visa gets its dates when the mission is started; a date missing since before the rule does not stop other changes
  const old = before ? missingDocs(before) : []
  const miss = missingDocs(b).filter(d => !(d === 'Visa' && b.visaType === 'Mission') && !old.includes(d))
  if (miss.length && !b.docsLater) throw badRequest(`Enter the expiry date of: ${miss.join(', ')}. If one is not issued yet, tick "Some documents are not issued yet".`)
}

/** Keep the employee's own cost centre, when the form sends one. */
async function saveCostCentre(tx: Tx, companyId: string, id: string, cc: string | null | undefined, before?: string | null) {
  if (cc === undefined || (cc || null) === (before ?? null)) return
  await tx.query('UPDATE employee SET cost_centre=$3 WHERE company_id=$1 AND id=$2', [companyId, id, cc ? (await checkListValue(tx, companyId, 'cost_centre', cc)).code : null])
}
/** The next valid steps for this user on a leave request; nobody approves their own (the Owner may). */
export const leaveActions = (p: Principal, l: { status: string; empUserId: string | null; from: string }) => !can(p, 'hr', 'create') ? [] : l.status === 'Requested' ? (l.empUserId === p.userId && p.roleId !== 'owner' ? [] : ['approve', 'reject']) : l.status === 'Approved' && l.from > today() ? ['cancel'] : []

/* ---------------- leave ---------------- */
const LEAVE_COLS = `l.id, l.doc_no AS "docNo", l.emp_id AS "empId", e.emp_no AS "empNo", e.name, e.branch_id AS "branchId", e.user_id AS "empUserId", e.leave_balance AS "balance", l.type, to_char(l.from_date,'YYYY-MM-DD') AS "from", to_char(l.to_date,'YYYY-MM-DD') AS "to",
  l.days, l.status, l.note, l.requested_by AS "requestedBy", ru.name AS "requestedByName", to_char(l.requested_at AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD') AS "requested", du.name AS "decidedByName", l.decide_note AS "decideNote"`
const LEAVE_FROM = `FROM leave_request l JOIN employee e ON e.company_id=l.company_id AND e.id=l.emp_id LEFT JOIN app_user ru ON ru.company_id=l.company_id AND ru.id=l.requested_by LEFT JOIN app_user du ON du.company_id=l.company_id AND du.id=l.decided_by`
type Leave = { id: string; docNo: string; empId: string; name: string; branchId: string; empUserId: string | null; balance: string; type: string; from: string; to: string; days: string; status: string }
export async function readLeave(tx: Tx, p: Principal, id: string, lock = false) {
  if (lock) await tx.query('SELECT 1 FROM leave_request WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
  const l = (await tx.query<Leave>(`SELECT ${LEAVE_COLS} ${LEAVE_FROM} WHERE l.company_id=$1 AND l.id=$2`, [p.companyId, id])).rows[0]
  if (!l || !canBranch(p, l.branchId)) throw notFound('Leave request')
  return { ...l, actions: leaveActions(p, l) }
}
/** A month whose payroll is approved cannot have its leave changed. */
const checkLeaveMonths = async (tx: Tx, companyId: string, from: string, to: string) => {
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = monthEnd(m) < to ? addDays(monthEnd(m), 1).slice(0, 7) : '9999-99') {
    const lock = await lockedMonth(tx, companyId, m)
    if (lock) throw conflict(`Payroll ${lock.doc_no} for ${m} is ${lock.status.toLowerCase()}. Leave in that month cannot change.`)
  }
}
/** Ask for an employee's leave. Called by the screen, and by an approved draft that goes on by itself (process/follow.ts). */
export async function createLeave(tx: Tx, p: Principal, body: unknown, ip?: string) {
  requirePerm(p, 'hr', 'create')
  const b = z.object({ empId: z.string().min(1, 'Choose the employee.'), type: z.enum(['Annual', 'Sick', 'Unpaid']), from: dateStr, to: dateStr, note: z.string().trim().max(300).default('') }).parse(body)
  if (b.to < b.from) throw badRequest('The last day must be on or after the first day.')
  const days = workingDays(b.from, b.to)
  if (!days) throw badRequest('Those dates are all weekend days.')
  if (b.type === 'Sick' && !b.note) throw badRequest('Note the medical certificate for sick leave.')
  const e = await readEmp(tx, p, b.empId)
  if (e.status === 'Left') throw conflict(`${e.name} has left.`)
  if (b.from < e.joinDate) throw badRequest('Leave cannot start before the joining date.')
  const clash = (await tx.query<{ doc_no: string }>(`SELECT doc_no FROM leave_request WHERE company_id=$1 AND emp_id=$2 AND status IN ('Requested','Approved') AND from_date <= $4 AND to_date >= $3`, [p.companyId, b.empId, b.from, b.to])).rows[0]
  if (clash) throw conflict(`${e.name} already has leave ${clash.doc_no} on some of these days.`)
  await checkLeaveMonths(tx, p.companyId, b.from, b.to)
  const id = randomUUID()
  const docNo = await nextDocNo(tx, p.companyId, 'LV', b.from)
  await tx.query(`INSERT INTO leave_request (company_id, id, doc_no, emp_id, type, from_date, to_date, days, note, requested_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [p.companyId, id, docNo, b.empId, b.type, b.from, b.to, days, b.note, p.userId])
  gatePosting(tx, p, 'leave', id)
  await audit(tx, p, 'create', 'leave_request', id, null, { docNo, empId: b.empId, type: b.type, from: b.from, to: b.to, days }, ip)
  return readLeave(tx, p, id)
}
/** HR's decision on a leave request, or its cancellation. */
export async function decideLeave(tx: Tx, p: Principal, id: string, decision: 'approve' | 'reject' | 'cancel', note: string, ip?: string) {
  const l = await readLeave(tx, p, id, true)
  if (!l.actions.includes(decision)) {
    if (l.status === 'Requested' && decision !== 'cancel') throw forbidden('Nobody approves their own leave. Ask HR or your manager.')
    throw conflict(`${l.docNo} is ${l.status.toLowerCase()}${decision === 'cancel' && l.status === 'Approved' ? ' and has started' : ''}.`)
  }
  if (decision === 'reject' && note.length < 3) throw badRequest('Give the reason for rejecting the leave.')
  await checkLeaveMonths(tx, p.companyId, l.from, l.to)
  if (l.type === 'Annual') {
    await tx.query('SELECT 1 FROM employee WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, l.empId])
    const bal = D((await tx.query<{ b: string }>('SELECT leave_balance AS b FROM employee WHERE company_id=$1 AND id=$2', [p.companyId, l.empId])).rows[0]!.b)
    if (decision === 'approve' && D(l.days).gt(bal)) throw conflict(`${l.name} has ${bal.toFixed()} days of annual leave left; this request needs ${D(l.days).toFixed()}. Approve part of it as unpaid instead.`)
    if (decision !== 'reject') await tx.query(`UPDATE employee SET leave_balance = leave_balance ${decision === 'approve' ? '-' : '+'} $3, version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, l.empId, l.days])
  }
  const status = decision === 'approve' ? 'Approved' : decision === 'reject' ? 'Rejected' : 'Cancelled'
  await tx.query('UPDATE leave_request SET status=$3, decided_by=$4, decided_at=now(), decide_note=$5 WHERE company_id=$1 AND id=$2', [p.companyId, id, status, p.userId, note || null])
  await audit(tx, p, decision, 'leave_request', id, { status: l.status }, { status, note }, ip)
  return readLeave(tx, p, id)
}

export async function hrRoutes(app: FastifyInstance) {
  const db = app.db

  /* ---------------- employees ---------------- */
  app.get('/employees', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'view')
    const q = z.object({ status: z.enum(['Active', 'Left', 'all']).default('Active'), within: z.coerce.number().int().min(0).max(3650).default(60) }).parse(req.query)
    const t = today()
    return withCompany(db, p.companyId, async tx => {
      const rows = (await tx.query<Emp>(`SELECT ${EMP_COLS} ${EMP_FROM} WHERE e.company_id=$1 AND ($2::text[] IS NULL OR e.branch_id = ANY($2)) AND ($3 = 'all' OR e.status = $3) ORDER BY e.emp_no`,
        [p.companyId, branchesOf(p), q.status])).rows
      const onLeave = new Set((await tx.query<{ emp_id: string }>(`SELECT emp_id FROM leave_request WHERE company_id=$1 AND status='Approved' AND $2::date BETWEEN from_date AND to_date`, [p.companyId, t])).rows.map(r => r.emp_id))
      const waiting = (await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM leave_request l JOIN employee e ON e.company_id=l.company_id AND e.id=l.emp_id WHERE l.company_id=$1 AND l.status='Requested' AND ($2::text[] IS NULL OR e.branch_id = ANY($2))`, [p.companyId, branchesOf(p)])).rows[0]!.n
      const unpaid = await unpaidDaysTo(tx, p.companyId, rows.map(e => e.id), t)
      return {
        rows: rows.map(e => ({ ...e, monthlyPay: fixedPay(e).toFixed(2), onLeave: onLeave.has(e.id), docs: e.status === 'Active' ? docAlert(e, t, q.within) : [], missingDocs: e.status === 'Active' ? missingDocs(e) : [], gratuity: gratuityOf(e.basic, e.joinDate, e.leftOn ?? t, unpaid.get(e.id)).amount.toFixed(2) })),
        leaveWaiting: waiting, canCreate: can(p, 'hr', 'create'),
        users: can(p, 'hr', 'create') ? (await tx.query<{ id: string; name: string }>(`SELECT u.id, u.name FROM app_user u WHERE u.company_id=$1 AND u.active AND NOT EXISTS (SELECT 1 FROM employee e WHERE e.company_id=u.company_id AND e.user_id=u.id) ORDER BY u.name`, [p.companyId])).rows : [],
        // 29 Dec: the roles this user may give on the record, the outside agents, and the people still to be matched to an employee
        roles: await givableRoles(tx, p),
        agents: (await tx.query(`SELECT u.id, u.name, COALESCE(s.code,'') AS code, COALESCE(s.area,'') AS area, s.branch_id AS "branchId", b.name AS "branchName", COALESCE(s.phone,'') AS phone, COALESCE(s.target,0)::text AS target, u.active AND COALESCE(s.active,true) AS active
          FROM app_user u LEFT JOIN salesman_profile s ON s.company_id=u.company_id AND s.user_id=u.id LEFT JOIN branch b ON b.company_id=s.company_id AND b.id=s.branch_id
          WHERE u.company_id=$1 AND u.agent AND u.person_kind='agent' AND ($2::text[] IS NULL OR s.branch_id IS NULL OR s.branch_id = ANY($2)) ORDER BY u.name`, [p.companyId, branchesOf(p)])).rows,
        toMatch: can(p, 'hr', 'create') ? (await unmatched(tx, p.companyId, branchesOf(p))).people.length : 0,
      }
    })
  })

  app.get('/employees/:id', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'view')
    const t = today()
    return withCompany(db, p.companyId, async tx => {
      const e = await readEmp(tx, p, (req.params as { id: string }).id)
      const asOf = e.leftOn ?? t
      const leaves = (await tx.query(`SELECT id, doc_no AS "docNo", type, to_char(from_date,'YYYY-MM-DD') AS "from", to_char(to_date,'YYYY-MM-DD') AS "to", days, status, note FROM leave_request WHERE company_id=$1 AND emp_id=$2 ORDER BY from_date DESC LIMIT 20`, [p.companyId, e.id])).rows
      const pay = (await tx.query(`SELECT r.id AS "runId", r.doc_no AS "docNo", r.month, r.status, l.gross, l.net FROM payroll_line l JOIN payroll_run r ON r.company_id=l.company_id AND r.id=l.run_id WHERE l.company_id=$1 AND l.emp_id=$2 ORDER BY r.month DESC LIMIT 12`, [p.companyId, e.id])).rows
      const advances = (await tx.query(`SELECT doc_no AS "docNo", to_char(doc_date,'YYYY-MM-DD') AS date, amount, note FROM staff_advance WHERE company_id=$1 AND emp_id=$2 ORDER BY doc_date DESC`, [p.companyId, e.id])).rows
      const settlement = (await tx.query(`SELECT doc_no AS "docNo", to_char(doc_date,'YYYY-MM-DD') AS date, to_char(last_day,'YYYY-MM-DD') AS "lastDay", reason, years, gratuity_days AS "gratuityDays", gratuity, leave_days AS "leaveDays", leave_pay AS "leavePay", advance, net
        FROM final_settlement WHERE company_id=$1 AND emp_id=$2`, [p.companyId, e.id])).rows[0] ?? null
      const g = gratuityOf(e.basic, e.joinDate, asOf, (await unpaidDaysTo(tx, p.companyId, [e.id], asOf)).get(e.id))
      return { ...e, ...await personOf(tx, p.companyId, e.userId), monthlyPay: fixedPay(e).toFixed(2), docs: docAlert(e, t, 3650), service: g.text, missingDocs: e.status === 'Active' ? missingDocs(e) : [], gratuity: { years: g.years.toFixed(2), days: g.days.toFixed(2), amount: g.amount.toFixed(2), accrued: (await accrued(tx, p.companyId, e.id)).toFixed(2) },
        leaves, payslips: pay, advances, settlement, actions: empActions(p, e) }
    })
  })

  app.post('/employees', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    // brought in from another system, an employee may keep the number they already have
    const b = EmpIn.extend({ empNo: z.string().trim().max(20).regex(/^[A-Za-z0-9][A-Za-z0-9/._-]*$/, 'The employee number takes letters, digits, dots and dashes.').optional() }).parse(req.body)
    requireBranch(p, b.branchId)
    checkEmp(b)
    checkFields({ ...b, iban: b.iban.replace(/\s/g, '') }, null, EMP_TEXT)
    return withCompany(db, p.companyId, async tx => {
      if (b.userId && (await tx.query('SELECT 1 FROM employee WHERE company_id=$1 AND user_id=$2', [p.companyId, b.userId])).rowCount) throw conflict('That user is already linked to another employee.')
      await checkManager(tx, p.companyId, null, b.managerId)
      const id = randomUUID()
      const taken = async (x: string) => !!(await tx.query('SELECT 1 FROM employee WHERE company_id=$1 AND lower(emp_no)=lower($2)', [p.companyId, x])).rowCount
      if (b.empNo && await taken(b.empNo)) throw conflict(`Employee number ${b.empNo} is already used.`)
      let no = b.empNo ?? ''
      while (!no) { const x = await nextCode(tx, p.companyId, 'EMPLOYEE', 'EMP'); if (!(await taken(x))) no = x }
      await tx.query(`INSERT INTO employee (company_id, id, emp_no, name, nationality, department, designation, branch_id, join_date, email, phone, basic, housing, transport, other, visa_type, visa_expiry, eid_no, eid_expiry,
          passport_no, passport_expiry, labor_card_no, pay_method, bank_name, iban, routing_code, leave_balance, user_id, manager_emp_id, last_day)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30)`,
        [p.companyId, id, no, b.name, b.nationality, b.department, b.designation, b.branchId, b.joinDate, b.email, b.phone, b.basic.toFixed(2), b.housing.toFixed(2), b.transport.toFixed(2), b.other.toFixed(2), b.visaType,
          b.visaExpiry ?? null, b.eidNo, b.eidExpiry ?? null, b.passportNo, b.passportExpiry ?? null, b.laborCardNo, b.payMethod, b.bankName, b.iban.replace(/\s/g, ''), b.routingCode, b.leaveBalance, b.userId || null, b.managerId || null, b.lastDay ?? null])
      await saveCostCentre(tx, p.companyId, id, b.costCentre)
      await audit(tx, p, 'create', 'employee', id, null, { empNo: no, name: b.name, branchId: b.branchId, basic: b.basic.toFixed(2) }, req.ip)
      await savePerson(tx, p, id, { login: b.login?.on ? b.login : undefined, sales: b.sales ?? undefined }, sessionHashOf(req.cookies[SESSION_COOKIE]), req.ip)
      return { id, empNo: no }
    })
  })

  /** 29 Dec: the salesmen and users with no employee record, each with the employees they may be. A person decides; nothing is linked by itself. */
  app.get('/employees/unmatched', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    return withCompany(db, p.companyId, tx => unmatched(tx, p.companyId, branchesOf(p)))
  })
  app.post('/employees/unmatched/:userId', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = z.object({ as: z.enum(['employee', 'staff', 'agent', 'other']), empId: z.string().max(60).optional() }).parse(req.body)
    return withCompany(db, p.companyId, tx => matchPerson(tx, p, (req.params as { userId: string }).userId, b.as, b.empId, req.ip))
  })

  /** 29 Dec: switch off an employee's sign-in and sales setup now, without waiting for the last working day or the final settlement. */
  app.post('/employees/:id/stop-access', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    return withCompany(db, p.companyId, async tx => {
      const e = await readEmp(tx, p, (req.params as { id: string }).id, true)
      if (!e.userId || !(e.signsIn || e.sells)) throw conflict(`${e.name} has no sign-in or sales setup to stop.`)
      if (e.userId === p.userId) throw forbidden('You cannot switch off your own sign-in.')
      await closeAccess(tx, p, e.userId, { employee: e.empNo, name: e.name }, req.ip)
      return { ok: true }
    })
  })

  /** Renew one document from the Visas & Documents list: the new expiry (and number, if it changed), without opening the whole record (full test, 9 Dec). */
  app.post('/employees/:id/renew', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const id = (req.params as { id: string }).id
    const b = z.object({ doc: z.enum(['Visa', 'Emirates ID', 'Passport']), expiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the new expiry date.'), number: z.string().trim().max(40).optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const e = await readEmp(tx, p, id, true)
      if (e.status !== 'Active') throw conflict(`${e.name} has left the company.`)
      const cur = b.doc === 'Visa' ? e.visaExpiry : b.doc === 'Emirates ID' ? e.eidExpiry : e.passportExpiry
      if (b.expiry <= today()) throw badRequest('The new expiry must be after today.')
      if (b.doc !== 'Visa') checkFields({ number: b.number }, null, { number: b.doc === 'Emirates ID' ? 'eid' : 'passport' })
      if (cur && b.expiry <= cur) throw badRequest(`The new expiry must be after the current one, ${cur}.`)
      const [col, noCol] = b.doc === 'Visa' ? ['visa_expiry', null] : b.doc === 'Emirates ID' ? ['eid_expiry', 'eid_no'] : ['passport_expiry', 'passport_no']
      await tx.query(`UPDATE employee SET ${col}=$3${noCol && b.number ? `, ${noCol}=$4` : ''}, version=version+1 WHERE company_id=$1 AND id=$2`, noCol && b.number ? [p.companyId, id, b.expiry, b.number] : [p.companyId, id, b.expiry])
      await audit(tx, p, 'renew', 'employee', id, { doc: b.doc, expiry: cur }, { doc: b.doc, expiry: b.expiry, ...(b.number ? { number: b.number } : {}) }, req.ip)
      return { name: e.name, doc: b.doc, expiry: b.expiry }
    })
  })
  /* ---- mission visas (QAF-109): 90 days for one project, renewable once ---- */
  const MISSION_DAYS = 90
  const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
  app.get('/mission-visas', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'view')
    return withCompany(db, p.companyId, async tx => {
      const rows = (await tx.query<{ branchId: string; until: string | null }>(
        `SELECT e.id, e.emp_no AS "empNo", e.name, e.branch_id AS "branchId", e.mission_renewed AS renewed, to_char(e.mission_start,'YYYY-MM-DD') AS start, to_char(e.visa_expiry,'YYYY-MM-DD') AS until, pr.doc_no AS "projectNo", pr.name AS "projectName"
           FROM employee e LEFT JOIN project pr ON pr.company_id=e.company_id AND pr.id=e.mission_project_id WHERE e.company_id=$1 AND e.visa_type='Mission' AND e.status='Active' ORDER BY e.visa_expiry NULLS FIRST, e.emp_no`, [p.companyId])).rows
      const projects = (await tx.query<{ id: string; no: string; name: string; branchId: string }>(`SELECT id, doc_no AS no, name, branch_id AS "branchId" FROM project WHERE company_id=$1 AND status='Open' ORDER BY doc_no DESC`, [p.companyId])).rows
      return { rows: rows.filter(r => canBranch(p, r.branchId)), projects: projects.filter(x => canBranch(p, x.branchId)), canEdit: can(p, 'hr', 'create') }
    })
  })
  app.post('/employees/:id/mission', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { id } = req.params as { id: string }
    const b = z.object({ projectId: z.string().min(1, 'Choose the project.'), start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the start date.') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const e = await readEmp(tx, p, id, true)
      if (e.status !== 'Active') throw conflict(`${e.name} has left the company.`)
      if (e.visaType === 'National') throw badRequest(`${e.name} is a UAE national and needs no mission visa.`)
      if (e.visaType === 'Mission' && e.visaExpiry) throw conflict(`${e.name} is already on a mission visa.`)
      const pr = (await tx.query<{ doc_no: string; branch_id: string; status: string }>('SELECT doc_no, branch_id, status FROM project WHERE company_id=$1 AND id=$2', [p.companyId, b.projectId])).rows[0]
      if (!pr || !canBranch(p, pr.branch_id)) throw badRequest('Choose the project.')
      if (pr.status !== 'Open') throw conflict(`${pr.doc_no} is not open.`)
      const until = plus(b.start, MISSION_DAYS - 1)
      if (until < today()) throw badRequest('A mission visa from that date has already ended.')
      await tx.query(`UPDATE employee SET visa_type='Mission', visa_expiry=$3, mission_project_id=$4, mission_start=$5, mission_renewed=false, version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, id, until, b.projectId, b.start])
      await audit(tx, p, 'mission_visa', 'employee', id, { visaType: e.visaType, visaExpiry: e.visaExpiry }, { project: pr.doc_no, start: b.start, visaExpiry: until }, req.ip)
      return { name: e.name, until }
    })
  })
  app.post('/employees/:id/mission/renew', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { id } = req.params as { id: string }
    return withCompany(db, p.companyId, async tx => {
      const e = await readEmp(tx, p, id, true)
      if (e.status !== 'Active') throw conflict(`${e.name} has left the company.`)
      if (e.visaType !== 'Mission' || !e.visaExpiry) throw conflict(`${e.name} is not on a mission visa.`)
      if ((await tx.query<{ r: boolean }>('SELECT mission_renewed AS r FROM employee WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows[0]!.r) throw conflict('A mission visa can be renewed only once. Move the worker to an employment visa or end the assignment.')
      const until = plus(e.visaExpiry, MISSION_DAYS)
      if (until < today()) throw badRequest(`This visa ended on ${e.visaExpiry}, too long ago to renew. Start a new one after changing the visa type on the employee.`)
      await tx.query('UPDATE employee SET visa_expiry=$3, mission_renewed=true, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, until])
      await audit(tx, p, 'renew', 'employee', id, { doc: 'Visa', expiry: e.visaExpiry }, { doc: 'Visa', expiry: until, mission: true }, req.ip)
      return { name: e.name, until }
    })
  })
  app.put('/employees/:id', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const id = (req.params as { id: string }).id
    const b = EmpIn.extend({ version: z.number().int() }).parse(req.body)
    requireBranch(p, b.branchId)
    return withCompany(db, p.companyId, async tx => {
      const e = await readEmp(tx, p, id, true)
      checkEmp(b, e)
      if (e.status === 'Left') throw conflict(`${e.name} has left. The record is closed.`)
      if (e.version !== b.version) throw conflict('Someone else changed this employee. Reload and try again.')
      checkFields({ ...b, iban: b.iban.replace(/\s/g, '') }, e, EMP_TEXT)
      if (b.joinDate !== e.joinDate && (await tx.query('SELECT 1 FROM payroll_line WHERE company_id=$1 AND emp_id=$2', [p.companyId, id])).rowCount) throw conflict('The joining date cannot change once the employee has been on a payroll.')
      if (b.userId && b.userId !== e.userId && (await tx.query('SELECT 1 FROM employee WHERE company_id=$1 AND user_id=$2', [p.companyId, b.userId])).rowCount) throw conflict('That user is already linked to another employee.')
      if (b.managerId !== undefined && b.managerId !== e.managerId) await checkManager(tx, p.companyId, id, b.managerId)
      await tx.query(`UPDATE employee SET name=$3, nationality=$4, department=$5, designation=$6, branch_id=$7, join_date=$8, email=$9, phone=$10, basic=$11, housing=$12, transport=$13, other=$14, visa_type=$15, visa_expiry=$16,
          eid_no=$17, eid_expiry=$18, passport_no=$19, passport_expiry=$20, labor_card_no=$21, pay_method=$22, bank_name=$23, iban=$24, routing_code=$25, leave_balance=$26, user_id=$27, manager_emp_id=$28, last_day=$29, version=version+1 WHERE company_id=$1 AND id=$2`,
        [p.companyId, id, b.name, b.nationality, b.department, b.designation, b.branchId, b.joinDate, b.email, b.phone, b.basic.toFixed(2), b.housing.toFixed(2), b.transport.toFixed(2), b.other.toFixed(2), b.visaType, b.visaExpiry ?? null,
          b.eidNo, b.eidExpiry ?? null, b.passportNo, b.passportExpiry ?? null, b.laborCardNo, b.payMethod, b.bankName, b.iban.replace(/\s/g, ''), b.routingCode, b.leaveBalance, b.userId || null, b.managerId === undefined ? e.managerId : b.managerId || null, b.lastDay === undefined ? e.lastDay : b.lastDay])
      await saveCostCentre(tx, p.companyId, id, b.costCentre, e.costCentre)
      await audit(tx, p, 'update', 'employee', id, { basic: e.basic, housing: e.housing, transport: e.transport, other: e.other, branchId: e.branchId, iban: e.iban }, { basic: b.basic.toFixed(2), housing: b.housing.toFixed(2), transport: b.transport.toFixed(2), other: b.other.toFixed(2), branchId: b.branchId, iban: b.iban }, req.ip)
      // the approver was cleared here: their approvals no longer go to that manager
      if (b.managerId === null && e.managerId && b.userId) await tx.query('UPDATE app_user SET manager_user_id=NULL WHERE company_id=$1 AND id=$2', [p.companyId, b.userId])
      const last = b.lastDay === undefined ? e.lastDay : b.lastDay
      if (last && last < today()) {
        // the last working day is over: whatever the form still shows, their access ends
        await savePerson(tx, p, id, {}, '', req.ip)
        if (e.signsIn || e.sells) await closeAccess(tx, p, e.userId!, { employee: e.empNo, name: b.name }, req.ip)
      } else await savePerson(tx, p, id, { login: b.login ?? undefined, sales: b.sales ?? undefined }, sessionHashOf(req.cookies[SESSION_COOKIE]), req.ip)
      return { ok: true }
    })
  })

  /** A salary advance paid from the bank, recovered from the next payrolls (at most AED 1,000 a month). */
  app.post('/employees/:id/advance', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ amount: money('Advance', 0.01), bankAccount: z.string().min(1), note: z.string().trim().max(200).default('') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const e = await readEmp(tx, p, id, true)
      if (e.status === 'Left') throw conflict(`${e.name} has left.`)
      if (D(e.advance).plus(b.amount).gt(fixedPay(e).mul(2))) throw badRequest(`Advances for ${e.name} would be more than two months' pay (${r2(fixedPay(e).mul(2)).toFixed(2)}).`)
      await bankAcc(tx, p.companyId, b.bankAccount)
      const t = today(), advId = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'ADV', t)
      await tx.query('INSERT INTO staff_advance (company_id, id, doc_no, doc_date, emp_id, amount, bank_account, note, by_user) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [p.companyId, advId, docNo, t, id, b.amount.toFixed(2), b.bankAccount, b.note, p.userId])
      await tx.query('UPDATE employee SET advance = advance + $3, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.amount.toFixed(2)])
      const pl = await payLines(tx, p.companyId, b.bankAccount, new Map([[e.branchId, b.amount]]), 'staff_advance')
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: t, branchId: pl.payer, sourceType: 'staff_advance', sourceId: advId, narration: `Salary advance ${docNo} to ${e.name} (${e.empNo})${b.note ? `: ${b.note}` : ''}`, lines: pl.lines })
      await audit(tx, p, 'advance', 'employee', id, { advance: e.advance }, { docNo, amount: b.amount.toFixed(2) }, req.ip)
      return { docNo, journal: j?.docNo ?? null, advance: D(e.advance).plus(b.amount).toFixed(2) }
    })
  })

  /** What the employee would get on leaving on a date: gratuity, unused annual leave, less any advance still owed. */
  const settlementFor = async (tx: Tx, p: Principal, e: Emp, lastDay: string) => {
    const g = gratuityOf(e.basic, e.joinDate, lastDay, (await unpaidDaysTo(tx, p.companyId, [e.id], lastDay)).get(e.id))
    const leaveDays = Decimal.max(0, e.leaveBalance)
    const leavePay = r2(D(e.basic).div(30).mul(leaveDays))
    const gross = g.amount.plus(leavePay)
    const advance = D(e.advance)
    return { years: g.years, gratuityDays: g.days, gratuity: g.amount, service: g.text, leaveDays, leavePay, advance, net: gross.minus(advance), accrued: await accrued(tx, p.companyId, e.id) }
  }
  app.get('/employees/:id/settlement', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'view')
    const q = z.object({ lastDay: dateStr.optional() }).parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const e = await readEmp(tx, p, (req.params as { id: string }).id)
      const s = await settlementFor(tx, p, e, q.lastDay ?? today())
      const signsInAs = e.userId ? (await tx.query<{ name: string }>('SELECT name FROM app_user WHERE company_id=$1 AND id=$2 AND active AND NOT agent', [p.companyId, e.userId])).rows[0]?.name ?? null : null
      return { ...Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v instanceof Decimal ? v.toFixed(2) : v])), signsInAs }
    })
  })
  app.post('/employees/:id/settle', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ lastDay: dateStr, reason: z.enum(['Resignation', 'Termination', 'End of contract', 'Retirement', 'Death']), bankAccount: z.string().min(1) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const e = await readEmp(tx, p, id, true)
      if (e.status === 'Left') throw conflict(`${e.name} has already left; the settlement is done.`)
      if (b.lastDay > today()) throw badRequest('The last working day cannot be in the future.')
      if (b.lastDay < e.joinDate) throw badRequest('The last working day is before the joining date.')
      const draft = (await tx.query<{ doc_no: string }>(`SELECT r.doc_no FROM payroll_line l JOIN payroll_run r ON r.company_id=l.company_id AND r.id=l.run_id WHERE l.company_id=$1 AND l.emp_id=$2 AND r.status='Draft'`, [p.companyId, id])).rows[0]
      if (draft) throw conflict(`${e.name} is on draft payroll ${draft.doc_no}. Approve or discard it first.`)
      const s = await settlementFor(tx, p, e, b.lastDay)
      if (s.net.lt(0)) throw conflict(`${e.name} still owes ${s.advance.toFixed(2)} in advances, more than the settlement of ${s.gratuity.plus(s.leavePay).toFixed(2)}. Recover the rest first.`)
      await bankAcc(tx, p.companyId, b.bankAccount)
      const t = today(), fsId = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'FS', t)
      await tx.query(`INSERT INTO final_settlement (company_id, id, doc_no, doc_date, emp_id, last_day, reason, years, gratuity_days, gratuity, leave_days, leave_pay, advance, net, bank_account, by_user)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [p.companyId, fsId, docNo, t, id, b.lastDay, b.reason, s.years.toFixed(2), s.gratuityDays.toFixed(2), s.gratuity.toFixed(2), s.leaveDays.toFixed(2), s.leavePay.toFixed(2), s.advance.toFixed(2), s.net.toFixed(2), b.bankAccount, p.userId])
      await tx.query(`UPDATE employee SET status='Left', left_on=$3, leave_reason=$4, advance=0, leave_balance=0, version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, id, b.lastDay, b.reason])
      const accessClosed = e.userId ? await closeAccess(tx, p, e.userId, { employee: e.empNo, name: e.name }, req.ip) : false
      // the provision built up by payroll is used first; the rest of the gratuity (or a release of any excess) goes to gratuity expense
      const extra = s.gratuity.minus(s.accrued)
      const lines: PostLine[] = [
        { purpose: 'eosb_provision', debit: s.accrued, branchId: e.branchId },
        ...(extra.gt(0) ? [{ purpose: 'gratuity_expense', debit: extra, branchId: e.branchId }] : extra.lt(0) ? [{ purpose: 'gratuity_expense', credit: extra.neg(), branchId: e.branchId }] : []),
        { purpose: 'salaries_expense', debit: s.leavePay, branchId: e.branchId },
        { purpose: 'staff_advance', credit: s.advance, branchId: e.branchId },
      ]
      if (s.net.gt(0)) lines.push(...(await payLines(tx, p.companyId, b.bankAccount, new Map([[e.branchId, s.net]]), 'salaries_payable')).lines, { purpose: 'salaries_payable', credit: s.net, branchId: e.branchId })
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: t, branchId: e.branchId, sourceType: 'final_settlement', sourceId: fsId,
        narration: `Final settlement ${docNo}: ${e.name} (${e.empNo}), ${b.reason.toLowerCase()}, last day ${b.lastDay}`, costCentre: (await employeeCostCentres(tx, p.companyId, [id])).get(id) ?? null, lines })
      await audit(tx, p, 'settle', 'employee', id, { status: 'Active' }, { status: 'Left', docNo, gratuity: s.gratuity.toFixed(2), leavePay: s.leavePay.toFixed(2), advance: s.advance.toFixed(2), net: s.net.toFixed(2) }, req.ip)
      return { docNo, accessClosed, journal: j?.docNo ?? null, gratuity: s.gratuity.toFixed(2), leavePay: s.leavePay.toFixed(2), advance: s.advance.toFixed(2), net: s.net.toFixed(2) }
    })
  })

  /* ---------------- attendance ---------------- */
  app.get('/attendance', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'view')
    const q = z.object({ month: monthStr.optional() }).parse(req.query)
    const m = q.month ?? today().slice(0, 7)
    const ms = monthStart(m), mEnd = monthEnd(m), wd = workingDays(ms, mEnd)
    return withCompany(db, p.companyId, async tx => {
      const emps = (await tx.query<Emp>(`SELECT ${EMP_COLS} ${EMP_FROM} WHERE e.company_id=$1 AND e.join_date <= $2 AND (e.status='Active' OR e.left_on >= $3) AND ($4::text[] IS NULL OR e.branch_id = ANY($4)) ORDER BY e.emp_no`,
        [p.companyId, mEnd, ms, branchesOf(p)])).rows
      const att = new Map((await tx.query<{ emp_id: string; absent: string; late: number; ot_hours: string }>('SELECT emp_id, absent, late, ot_hours FROM attendance WHERE company_id=$1 AND month=$2', [p.companyId, m])).rows.map(a => [a.emp_id, a]))
      const lv = (await tx.query<{ emp_id: string; type: string; from: string; to: string }>(`SELECT emp_id, type, to_char(from_date,'YYYY-MM-DD') AS from, to_char(to_date,'YYYY-MM-DD') AS to FROM leave_request WHERE company_id=$1 AND status='Approved' AND from_date <= $3 AND to_date >= $2`, [p.companyId, ms, mEnd])).rows
      const lock = await lockedMonth(tx, p.companyId, m)
      return { month: m, workDays: wd, locked: lock ? `${lock.doc_no} is ${lock.status.toLowerCase()}` : null, canEdit: !lock && can(p, 'hr', 'create'),
        rows: emps.map(e => {
          const a = att.get(e.id)
          const leave = lv.filter(l => l.emp_id === e.id).reduce((s, l) => s + workingDays(l.from > ms ? l.from : ms, l.to < mEnd ? l.to : mEnd), 0)
          const absent = Number(a?.absent ?? 0)
          return { empId: e.id, empNo: e.empNo, name: e.name, branchName: e.branchName, absent, late: a?.late ?? 0, otHours: Number(a?.ot_hours ?? 0), leave, present: Math.max(0, wd - absent - leave) }
        }) }
    })
  })
  app.put('/attendance/:empId/:month', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { empId, month } = z.object({ empId: z.string(), month: monthStr }).parse(req.params)
    const b = z.object({ absent: z.number().min(0).max(31).multipleOf(0.5), late: z.number().int().min(0).max(31), otHours: z.number().min(0).max(200).multipleOf(0.5) }).parse(req.body)
    if (month > today().slice(0, 7)) throw badRequest('That month has not started yet.')
    return withCompany(db, p.companyId, async tx => {
      const e = await readEmp(tx, p, empId)
      const lock = await lockedMonth(tx, p.companyId, month)
      if (lock) throw conflict(`Payroll ${lock.doc_no} for ${month} is ${lock.status.toLowerCase()}. Attendance for that month is locked.`)
      const wd = workingDays(monthStart(month), monthEnd(month))
      if (b.absent > wd) throw badRequest(`${month} has ${wd} working days.`)
      const before = (await tx.query('SELECT absent, late, ot_hours FROM attendance WHERE company_id=$1 AND emp_id=$2 AND month=$3', [p.companyId, empId, month])).rows[0] ?? null
      await tx.query(`INSERT INTO attendance (company_id, emp_id, month, absent, late, ot_hours, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (company_id, emp_id, month) DO UPDATE SET absent=EXCLUDED.absent, late=EXCLUDED.late, ot_hours=EXCLUDED.ot_hours, updated_by=EXCLUDED.updated_by`, [p.companyId, empId, month, b.absent, b.late, b.otHours, p.userId])
      await audit(tx, p, 'attendance', 'employee', empId, before, { month, ...b }, req.ip)
      return { ok: true, name: e.name }
    })
  })

  /* ---------------- leave ---------------- */
  app.get('/leaves', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'view')
    return withCompany(db, p.companyId, async tx => {
      const rows = (await tx.query<Leave>(`SELECT ${LEAVE_COLS} ${LEAVE_FROM} WHERE l.company_id=$1 AND ($2::text[] IS NULL OR e.branch_id = ANY($2)) ORDER BY l.from_date DESC, l.doc_no DESC LIMIT 500`, [p.companyId, branchesOf(p)])).rows
      return { rows: rows.map(l => ({ ...l, actions: leaveActions(p, l) })), canCreate: can(p, 'hr', 'create') }
    })
  })
  app.post('/leaves', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    return withCompany(db, p.companyId, tx => createLeave(tx, p, req.body, req.ip))
  })
  app.post('/leaves/:id/:decision', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { id, decision } = z.object({ id: z.string(), decision: z.enum(['approve', 'reject', 'cancel']) }).parse(req.params)
    const b = z.object({ note: z.string().trim().max(300).default('') }).parse(req.body ?? {})
    return withCompany(db, p.companyId, tx => decideLeave(tx, p, id, decision, b.note, req.ip))
  })

  /* ---------------- payroll ---------------- */
  const wholeCompany = (p: Principal) => { if (p.branches !== 'all') throw forbidden('Payroll covers every branch: it needs a user with access to all branches.') }
  app.get('/payroll', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'view')
    // a run covers every branch, so its totals are for users with all branches, like the run itself (security retest N3)
    if (p.branches !== 'all') return { rows: [], next: null, canCreate: false, wholeCompanyOnly: true }
    return withCompany(db, p.companyId, async tx => {
      const runs = (await tx.query<RunRow>(`SELECT ${RUN_COLS} ${RUN_FROM} WHERE r.company_id=$1 ORDER BY r.month DESC`, [p.companyId])).rows
      const out = []
      for (const r of runs) {
        const t = (await tx.query<{ gross: string; net: string; n: number }>('SELECT coalesce(sum(gross),0) AS gross, coalesce(sum(net),0) AS net, count(*)::int AS n FROM payroll_line WHERE company_id=$1 AND run_id=$2', [p.companyId, r.id])).rows[0]!
        out.push({ ...r, gross: t.gross, net: t.net, employees: t.n, actions: runActions(p, r) })
      }
      const cur = today().slice(0, 7)
      const next = runs.length ? (runs[0]!.month < cur ? addDays(monthEnd(runs[0]!.month), 1).slice(0, 7) : null) : cur
      return { rows: await withRules(tx, p, out), next, canCreate: can(p, 'hr', 'create') && p.branches === 'all' }
    })
  })
  app.get('/payroll/:id', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'view')
    wholeCompany(p)
    return withCompany(db, p.companyId, tx => runOut(tx, p, (req.params as { id: string }).id))
  })
  app.post('/payroll', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    wholeCompany(p)
    const b = z.object({ month: monthStr }).parse(req.body)
    if (b.month > today().slice(0, 7)) throw badRequest('That month has not started yet.')
    return withCompany(db, p.companyId, async tx => {
      const ex = (await tx.query<{ doc_no: string }>('SELECT doc_no FROM payroll_run WHERE company_id=$1 AND month=$2', [p.companyId, b.month])).rows[0]
      if (ex) throw conflict(`Payroll ${ex.doc_no} for ${b.month} already exists.`)
      const lines = await computeLines(tx, p.companyId, b.month)
      if (!lines.length) throw conflict(`Nobody was employed in ${b.month}.`)
      const id = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'PR', monthEnd(b.month))
      await tx.query('INSERT INTO payroll_run (company_id, id, doc_no, month, created_by) VALUES ($1,$2,$3,$4,$5)', [p.companyId, id, docNo, b.month, p.userId])
      await saveLines(tx, p.companyId, id, lines)
      await proc.pin(tx, p, 'payroll', id, '')
      await audit(tx, p, 'create', 'payroll_run', id, null, { docNo, month: b.month, employees: lines.length }, req.ip)
      return runOut(tx, p, id)
    })
  })
  app.post('/payroll/:id/recalc', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    wholeCompany(p)
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const r = await readRun(tx, p, id, true)
      if (r.status !== 'Draft') throw conflict(`${r.docNo} is ${r.status.toLowerCase()}; only a draft is recalculated.`)
      const fresh = await computeLines(tx, p.companyId, r.month)
      const changed = linesDiffer(r.lines, fresh)
      await saveLines(tx, p.companyId, id, fresh)
      // other figures are another payroll: an approval given or asked for the old ones no longer counts
      if (changed) {
        await tx.query('UPDATE payroll_run SET version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id])
        await proc.cancelPending(tx, p, 'payroll', id, 'changed', req.ip)
      }
      await audit(tx, p, 'recalc', 'payroll_run', id, null, { docNo: r.docNo }, req.ip)
      return runOut(tx, p, id)
    })
  })
  app.post('/payroll/:id/discard', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    wholeCompany(p)
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const r = await readRun(tx, p, id, true)
      if (r.status !== 'Draft') throw conflict(`${r.docNo} is ${r.status.toLowerCase()}; only a draft is discarded.`)
      await proc.cancelPending(tx, p, 'payroll', id, 'discarded', req.ip)
      await tx.query('DELETE FROM payroll_run WHERE company_id=$1 AND id=$2', [p.companyId, id])
      await audit(tx, p, 'discard', 'payroll_run', id, { docNo: r.docNo, month: r.month }, null, req.ip)
      return { ok: true }
    })
  })

  /** Finance approves (approvePayroll). */
  app.post('/payroll/:id/approve', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'post')
    wholeCompany(p)
    return withCompany(db, p.companyId, tx => approvePayroll(tx, p, (req.params as { id: string }).id, req.ip))
  })

  /** Salaries go out by WPS from the bank account; the bank's branch pays every branch's share. */
  app.post('/payroll/:id/pay', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'post')
    wholeCompany(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ bankAccount: z.string().min(1) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const r = await readRun(tx, p, id, true)
      if (r.status === 'Draft') throw conflict(`Approve ${r.docNo} before paying it.`)
      if (r.status === 'Paid') throw conflict(`${r.docNo} is already paid. A second salary transfer is blocked.`)
      await bankAcc(tx, p.companyId, b.bankAccount)
      const shares = new Map<string, Decimal>()
      for (const l of (await tx.query<{ branch_id: string; net: string }>('SELECT branch_id, sum(net) AS net FROM payroll_line WHERE company_id=$1 AND run_id=$2 GROUP BY branch_id ORDER BY branch_id', [p.companyId, id])).rows)
        if (D(l.net).gt(0)) shares.set(l.branch_id, D(l.net))
      const t = today()
      const date = t < r.approvedOn! ? r.approvedOn! : t
      const pl = await payLines(tx, p.companyId, b.bankAccount, shares, 'salaries_payable')
      const j = shares.size ? await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: pl.payer, sourceType: 'payroll_payment', sourceId: id, narration: `Salaries ${r.docNo} for ${r.month} paid by WPS`, lines: pl.lines }) : null
      await tx.query(`UPDATE payroll_run SET status='Paid', paid_by=$3, paid_on=$4, bank_account=$5 WHERE company_id=$1 AND id=$2`, [p.companyId, id, p.userId, date, b.bankAccount])
      await audit(tx, p, 'pay', 'payroll_run', id, { status: 'Approved' }, { status: 'Paid', bankAccount: b.bankAccount, journal: j?.docNo, net: r.totals.net }, req.ip)
      return runOut(tx, p, id)
    })
  })

  /** The WPS Salary Information File: one EDR record per employee paid by bank or card, then the SCR control record.
   *  Layout follows the common UAE SIF (EDR/SCR); check the bank's or exchange house's current spec before sending it. */
  app.get('/payroll/:id/sif', async (req, reply) => {
    const p = me(req)
    requirePerm(p, 'hr', 'export')
    wholeCompany(p)
    const id = (req.params as { id: string }).id
    const file = await withCompany(db, p.companyId, async tx => {
      const r = await readRun(tx, p, id)
      if (r.status === 'Draft') throw conflict(`Approve ${r.docNo} before making the salary file.`)
      const ms = monthStart(r.month), mEnd = monthEnd(r.month), wd = workingDays(ms, mEnd)
      const emps = new Map((await tx.query<{ id: string; labor_card_no: string; routing_code: string; iban: string; pay_method: string }>('SELECT id, labor_card_no, routing_code, iban, pay_method FROM employee WHERE company_id=$1', [p.companyId])).rows.map(e => [e.id, e]))
      const co = (await tx.query<{ trn: string | null }>('SELECT trn FROM company WHERE id=$1', [p.companyId])).rows[0]
      const out: string[] = []
      let total = D(0), n = 0
      for (const l of r.lines) {
        const e = emps.get(l.empId!)!
        if (e.pay_method === 'cash') continue
        const fixed = D(l.basic!).plus(l.housing!).plus(l.transport!).plus(l.other!).minus(l.absenceDeduction!).minus(l.advanceDeduction!)
        const variable = D(l.overtime!).plus(l.commission!)
        out.push(['EDR', e.labor_card_no, e.routing_code, e.iban, ms, mEnd, String(Math.max(0, wd - Number(l.unpaidDays))), fixed.toFixed(2), variable.toFixed(2), String(Number(l.unpaidDays))].join(','))
        total = total.plus(fixed).plus(variable); n++
      }
      const now = new Date(), hhmm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit', hour12: false }).format(now).replace(':', '')
      out.push(['SCR', (co?.trn ?? '').replace(/\D/g, '').slice(0, 13).padStart(13, '0'), '', today(), hhmm, `${r.month.slice(5, 7)}${r.month.slice(0, 4)}`, String(n), total.toFixed(2), 'AED', r.docNo].join(','))
      await audit(tx, p, 'export_sif', 'payroll_run', id, null, { docNo: r.docNo, records: n }, req.ip)
      return { name: `${r.docNo}-${r.month}.sif`, body: out.join('\n') + '\n' }
    })
    reply.header('content-type', 'text/plain; charset=utf-8').header('content-disposition', `attachment; filename="${file.name}"`)
    return file.body
  })

  /* ---------------- gratuity ---------------- */
  app.get('/gratuity', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'view')
    const q = z.object({ asOf: dateStr.optional() }).parse(req.query)
    const asOf = q.asOf ?? today()
    return withCompany(db, p.companyId, async tx => {
      const emps = (await tx.query<Emp>(`SELECT ${EMP_COLS} ${EMP_FROM} WHERE e.company_id=$1 AND e.status='Active' AND ($2::text[] IS NULL OR e.branch_id = ANY($2)) ORDER BY e.emp_no`, [p.companyId, branchesOf(p)])).rows
      const rows: { empId: string; empNo: string; name: string; branchName: string; joinDate: string; basic: string; service: string; years: string; days: string; amount: string; accrued: string; actions: string[] }[] = []
      const unpaid = await unpaidDaysTo(tx, p.companyId, emps.map(e => e.id), asOf)
      for (const e of emps) {
        const g = gratuityOf(e.basic, e.joinDate, asOf, unpaid.get(e.id)), acc = await accrued(tx, p.companyId, e.id)
        rows.push({ empId: e.id, empNo: e.empNo, name: e.name, branchName: e.branchName, joinDate: e.joinDate, basic: e.basic, service: g.text, years: g.years.toFixed(2), days: g.days.toFixed(2), amount: g.amount.toFixed(2), accrued: acc.toFixed(2), actions: empActions(p, e).filter(a => a === 'settle') })
      }
      const sum = (k: 'amount' | 'accrued') => rows.reduce((s, r) => s.plus(r[k]), D(0)).toFixed(2)
      const ledger = can(p, 'finance', 'view') || can(p, 'hr', 'post') ? (await tx.query<{ b: string }>(`SELECT coalesce(sum(l.credit - l.debit),0) AS b FROM journal_line l JOIN account a ON a.company_id=l.company_id AND a.code=l.account JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id
          WHERE l.company_id=$1 AND a.purpose='eosb_provision' AND j.journal_date <= $2`, [p.companyId, asOf])).rows[0]!.b : null
      const settled = (await tx.query(`SELECT f.doc_no AS "docNo", to_char(f.doc_date,'YYYY-MM-DD') AS date, e.name, e.emp_no AS "empNo", to_char(f.last_day,'YYYY-MM-DD') AS "lastDay", f.reason, f.gratuity, f.leave_pay AS "leavePay", f.advance, f.net
          FROM final_settlement f JOIN employee e ON e.company_id=f.company_id AND e.id=f.emp_id WHERE f.company_id=$1 AND ($2::text[] IS NULL OR e.branch_id = ANY($2)) ORDER BY f.doc_date DESC`, [p.companyId, branchesOf(p)])).rows
      return { asOf, rows, total: sum('amount'), accrued: sum('accrued'), ledger, settled }
    })
  })
}
