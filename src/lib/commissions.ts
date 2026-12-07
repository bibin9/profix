/* Sales commissions: each salesperson earns a percentage of what their customers actually pay (net of VAT), with a
   higher rate on collections above a monthly target. A month's commissions are approved once and go into the next
   payroll that is not yet approved. Ideas follow ERPNext's Sales Person, commission rate and Sales Partner
   commission; the code is our own. */
import type { Data, Employee, Invoice } from './types'
import { PostingError, nextNo } from './engine'
import { audit } from './approvals'
import { monthEnd, monthOf, recalcPayroll } from './hr'
import { round2, today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }

export interface CommissionPlan { empId: string; rate: number; target: number; bonusRate: number }
export interface CommissionLine { empId: string; collected: number; commission: number; invoices: { invoiceId: string; paymentNo: string; date: string; net: number }[] }
export interface CommissionRun { id: string; no: string; month: string; payMonth: string; date: string; by: string; lines: CommissionLine[] }

export const plans = (d: Data) => d.commissionPlans ?? []
const empByFirstName = (d: Data, name?: string) => name ? d.employees.find(e => e.name.split(' ')[0].toLowerCase() === name.split(' ')[0].toLowerCase()) : undefined

/** Who sold it: the owner of the quotation the order came from, otherwise the customer's salesperson. Till sales and group companies earn none. */
export function salespersonOf(d: Data, inv: Invoice): Employee | undefined {
  if (inv.posShiftId || inv.interco) return undefined
  const so = inv.soId ? d.salesOrders.find(s => s.id === inv.soId) : undefined
  const q = so?.quoteId ? d.quotations.find(x => x.id === so.quoteId) : undefined
  const owner = empByFirstName(d, q?.owner)
  if (owner && plans(d).some(p => p.empId === owner.id)) return owner
  const rep = d.customers.find(c => c.id === inv.customerId)?.salesRep
  return rep ? d.employees.find(e => e.id === rep) : undefined
}

/** Commission on a month's collections: rate on everything up to the target, bonus rate on the part above it. */
export function commissionOn(plan: CommissionPlan, collected: number) {
  const base = Math.min(collected, plan.target || Infinity), extra = Math.max(0, collected - (plan.target || Infinity))
  return round2(base * plan.rate / 100 + extra * (plan.bonusRate || plan.rate) / 100)
}

/** Each salesperson's collections in a month (cash received against their invoices, VAT taken out) and the commission on them. */
export function commissionsFor(d: Data, month: string): CommissionLine[] {
  const by = new Map<string, CommissionLine>()
  for (const p of plans(d)) by.set(p.empId, { empId: p.empId, collected: 0, commission: 0, invoices: [] })
  for (const pay of d.payments) {
    if (pay.kind !== 'receipt' || monthOf(pay.date) !== month) continue
    for (const a of pay.allocations) {
      const inv = d.invoices.find(i => i.id === a.docId)
      if (!inv || !(inv.total > 0)) continue
      const sp = salespersonOf(d, inv)
      const line = sp && by.get(sp.id)
      if (!line) continue
      const net = round2(a.amount * inv.net / inv.total)
      line.invoices.push({ invoiceId: inv.id, paymentNo: pay.no, date: pay.date, net })
      line.collected = round2(line.collected + net)
    }
  }
  return [...by.values()].map(l => ({ ...l, commission: commissionOn(plans(d).find(p => p.empId === l.empId)!, l.collected) }))
}

export const runFor = (d: Data, month: string) => (d.commissionRuns ?? []).find(r => r.month === month)
/** The first payroll month from this one on that is not yet approved: where approved commissions get paid. */
export function payMonthFor(d: Data, month: string) {
  let m = month
  for (let i = 0; i < 24 && d.payrolls.some(r => r.month === m && r.status !== 'Draft'); i++) { const [y, mm] = m.split('-').map(Number); m = mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, '0')}` }
  return m
}

/** Approve a month's commissions and send them to payroll. A draft payroll for that month is recalculated straight away. */
export function approveCommissions(d: Data, month: string, by: string, date = today()): CommissionRun {
  if (!/^\d{4}-\d{2}$/.test(month)) fail('Choose a month.')
  if (month > monthOf(date)) fail('That month has not started yet.')
  if (runFor(d, month)) fail(`Commissions for ${month} are already approved.`)
  const lines = commissionsFor(d, month).filter(l => l.commission > 0)
  if (!lines.length) fail(`No commission was earned in ${month}: nothing was collected on salespeople's invoices.`)
  const run: CommissionRun = { id: uid('com'), no: nextNo(d, 'COM'), month, payMonth: payMonthFor(d, month), date, by, lines }
  ;(d.commissionRuns ??= []).push(run)
  audit(d, by, run.id, run.no, 'Commissions approved', `${month}: AED ${round2(lines.reduce((s, l) => s + l.commission, 0)).toFixed(2)} for ${lines.length} salespeople, paid with ${run.payMonth} payroll`)
  const draft = d.payrolls.find(r => r.month === run.payMonth && r.status === 'Draft')
  if (draft) recalcPayroll(d, draft.id)
  return run
}

/** Approved commission for one employee to pay in a payroll month. */
export const commissionToPay = (d: Data, empId: string, payMonth: string) =>
  round2((d.commissionRuns ?? []).filter(r => r.payMonth === payMonth).reduce((s, r) => s + (r.lines.find(l => l.empId === empId)?.commission ?? 0), 0))

export function setPlan(d: Data, p: CommissionPlan) {
  if (!d.employees.some(e => e.id === p.empId)) fail('Choose a salesperson.')
  if (!(p.rate >= 0 && p.rate <= 20)) fail('Commission rate must be between 0% and 20%.')
  if (p.target < 0) fail('Target cannot be negative.')
  if (p.bonusRate && p.bonusRate < p.rate) fail('The rate above target should be at least the normal rate.')
  const list = (d.commissionPlans ??= [])
  const i = list.findIndex(x => x.empId === p.empId)
  if (i >= 0) list[i] = p; else list.push(p)
}

/** Seed: three salespeople with plans, customers shared between them. */
export function seedCommissions(d: Data) {
  d.commissionPlans = [
    { empId: 'e4', rate: 1.5, target: 150000, bonusRate: 2.5 },
    { empId: 'e6', rate: 2, target: 200000, bonusRate: 3 },
    { empId: 'e7', rate: 1.5, target: 100000, bonusRate: 2.5 },
  ]
  const reps = ['e6', 'e4', 'e7']
  d.customers.forEach((c, i) => { if (!c.internal && c.id !== 'c-walkin') c.salesRep = c.city === 'Abu Dhabi' ? 'e7' : reps[i % 2] })
}
export const monthLabel = (ym: string) => new Date(monthEnd(ym) + 'T00:00:00Z').toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
