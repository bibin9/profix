/* CRM stage 2b: targets beside each salesperson's monthly sales target. For a person, a team, a branch or the company; for a month, a
   quarter or a year; on sales, gross profit, money collected, quantity of products or new customers. What is achieved is always worked
   out from the invoices and receipts, by the rules of Sales Performance (before VAT, group companies and opening balances left out),
   and every figure is the sum of the documents behind it. Also the monthly forecast rolled up by team and by branch. */
import type { Data } from './types'
import { PostingError, dealValue, type Index } from './engine'
import { audit } from './approvals'
import { forecast, targetFor, wonOn, type ForecastRow } from './crmplus'
import { addMonths, daysInMonth, factLines, salesFacts } from './salesperf'
import { isCommitted, stageProb } from './stages'
import { salesmenOf } from './trade'
import { daysBetween, round2, today, uid } from './util'

export type GoalScope = 'person' | 'team' | 'branch' | 'company'
export type GoalMetric = 'revenue' | 'profit' | 'collections' | 'quantity' | 'new_customers'
export type GoalPeriod = 'month' | 'quarter' | 'year'
export interface GoalIn { scope: GoalScope; scopeId: string; metric: GoalMetric; period: GoalPeriod; /** the first month, YYYY-MM */ starts: string; sku: string; category: string; amount: number }
export interface Goal extends GoalIn { id: string; name: string; /** a team's people */ members?: string[] }
export interface GoalTeam { id: string; name: string; members: string[] }

export const METRICS: { id: GoalMetric; label: string }[] = [{ id: 'revenue', label: 'Sales' }, { id: 'profit', label: 'Gross profit' }, { id: 'collections', label: 'Money collected' }, { id: 'quantity', label: 'Quantity of products' }, { id: 'new_customers', label: 'New customers' }]
export const isMoney = (m: GoalMetric) => m === 'revenue' || m === 'profit' || m === 'collections'
export const PERIODS: { id: GoalPeriod; label: string }[] = [{ id: 'month', label: 'Month' }, { id: 'quarter', label: 'Quarter' }, { id: 'year', label: 'Year' }]
const LENGTH: Record<GoalPeriod, number> = { month: 1, quarter: 3, year: 12 }
/** The first month of the period a month is in. */
export const periodStart = (p: GoalPeriod, month: string) => p === 'month' ? month : p === 'year' ? `${month.slice(0, 4)}-01` : `${month.slice(0, 4)}-${String(Math.floor((Number(month.slice(5)) - 1) / 3) * 3 + 1).padStart(2, '0')}`
export const periodRange = (p: GoalPeriod, starts: string) => { const last = addMonths(starts, LENGTH[p] - 1); return { from: `${starts}-01`, to: `${last}-${daysInMonth(last)}` } }
export const periodLabel = (p: GoalPeriod, starts: string) => p === 'year' ? starts.slice(0, 4) : p === 'quarter' ? `Q${(Number(starts.slice(5)) + 2) / 3} ${starts.slice(0, 4)}` : new Date(`${starts}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })
/** The period before this one, this one and the ones after, to choose from. */
export const periodChoices = (p: GoalPeriod, on = today()) => { const s = periodStart(p, on.slice(0, 7)); return Array.from({ length: p === 'month' ? 14 : p === 'quarter' ? 6 : 3 }, (_, i) => addMonths(s, (i - 1) * LENGTH[p])) }

/** One document (or new customer) that counts towards a target. */
export interface GoalLine { id: string; invoiceId: string; no: string; date: string; customer: string; amount: number }
/** What counts towards a target: the documents behind it. Their sum is what is achieved. */
export function goalLines(idx: Index, g: GoalIn & { members?: string[] }, asOf = today()): GoalLine[] {
  const d = idx.data, r = periodRange(g.period, g.starts), to = r.to < asOf ? r.to : asOf
  if (r.from > asOf) return []
  const who = g.scope === 'person' ? new Set([g.scopeId]) : g.scope === 'team' ? new Set(g.members ?? []) : null
  const theirs = (salesmanId: string | undefined, branchId: string) => (!who || who.has(salesmanId ?? '')) && (g.scope !== 'branch' || branchId === g.scopeId)
  const inv = new Map(d.invoices.map(i => [i.id, i])), counts = (id: string) => { const i = inv.get(id); return !!i && !i.interco && !i.opening && theirs(i.salesmanId, i.branchId) }
  const customer = (id: string) => idx.customers.get(id)?.name ?? 'Walk-in customer'
  if (g.metric === 'collections') return d.payments.filter(p => p.kind === 'receipt' && !p.reversed && p.date >= r.from && p.date <= to).flatMap(p => p.allocations.filter(a => counts(a.docId)).map((a, n) => {
    const i = inv.get(a.docId)!
    return { id: `${p.id}:${n}`, invoiceId: i.id, no: `${p.no} · ${i.no}`, date: p.date, customer: customer(i.customerId), amount: i.total ? round2(a.amount * i.net / i.total) : 0 }
  }))
  if (g.metric === 'new_customers') {
    // whose first invoice ever falls in the period, and who made it
    const first = new Map<string, typeof d.invoices[number]>()
    for (const i of d.invoices) { if (i.interco || i.opening || i.customerId === 'c-walkin') continue; const f = first.get(i.customerId); if (!f || i.date < f.date || (i.date === f.date && i.no < f.no)) first.set(i.customerId, i) }
    return [...first.values()].filter(i => i.date >= r.from && i.date <= to && theirs(i.salesmanId, i.branchId)).map(i => ({ id: i.id, invoiceId: i.id, no: i.no, date: i.date, customer: customer(i.customerId), amount: 1 }))
  }
  const facts = salesFacts(idx, r.from, to).filter(f => counts(f.invoiceId))
  if (g.metric === 'quantity') return factLines(idx, facts).filter(l => (!g.sku || l.sku === g.sku) && (!g.category || l.category === g.category)).map((l, n) => ({ id: `${l.fact.invoiceId}:${n}`, invoiceId: l.fact.invoiceId, no: `${l.fact.no} · ${l.item}`, date: l.fact.date, customer: l.fact.customer, amount: l.qty }))
  return facts.map(f => ({ id: f.invoiceId, invoiceId: f.invoiceId, no: f.no, date: f.date, customer: f.customer, amount: g.metric === 'profit' ? f.margin : f.net }))
}
export type GoalPace = 'Achieved' | 'On track' | 'Behind' | 'Missed' | 'Not started'
export interface GoalRow { goal: Goal; achieved: number; pct: number; /** the part of the period gone by */ gone: number; pace: GoalPace }
/** A target against what is achieved. On track is at least as far as the days gone by (no working-day or season weighting). */
export function goalRow(idx: Index, goal: Goal, asOf = today()): GoalRow {
  const achieved = round2(goalLines(idx, goal, asOf).reduce((s, l) => s + l.amount, 0)), r = periodRange(goal.period, goal.starts)
  const days = daysBetween(r.from, r.to) + 1, gone = asOf < r.from ? 0 : asOf >= r.to ? 1 : (daysBetween(r.from, asOf) + 1) / days, pct = goal.amount ? achieved / goal.amount : 0
  return { goal, achieved, pct, gone, pace: pct >= 1 ? 'Achieved' : asOf < r.from ? 'Not started' : asOf > r.to ? 'Missed' : pct >= gone ? 'On track' : 'Behind' }
}
/** Running now, or not over yet. */
export const isCurrent = (g: GoalIn, on = today()) => periodRange(g.period, g.starts).to >= on

/* ---- the demo keeps them in its own books ---- */
const fail = (m: string): never => { throw new PostingError(m) }
export function saveGoal(d: Data, g: GoalIn, by: string, id?: string) {
  if (!(g.amount > 0)) fail('Enter a target above zero, with up to 2 decimals.')
  if (g.scope !== 'company' && !g.scopeId) fail('Choose who the target is for.')
  if (g.scope === 'person' && g.metric === 'revenue' && g.period === 'month') fail('A person\'s sales for a month is their monthly sales target. Set it with Set targets.')
  const list = (d.salesGoals ??= []), same = (x: GoalIn) => [x.scope, x.scopeId, x.metric, x.period, x.starts, x.sku, x.category].join('|')
  if (list.some(x => x.id !== id && same(x) === same(g))) fail('There is already a target for the same period and the same measure. Change that one.')
  const name = g.scope === 'person' ? salesmenOf(d).find(s => s.id === g.scopeId)?.name ?? '' : g.scope === 'branch' ? d.branches.find(b => b.id === g.scopeId)?.name ?? '' : ''
  const row: Goal = { ...g, id: id ?? uid('goal'), name }, i = list.findIndex(x => x.id === id)
  if (i >= 0) list[i] = row; else list.push(row)
  audit(d, by, row.id, name || 'Company', 'Sales target set', `${METRICS.find(m => m.id === g.metric)!.label}, ${periodLabel(g.period, g.starts)}: ${g.amount}`)
}
export function removeGoal(d: Data, id: string, by: string) {
  const g = (d.salesGoals ?? []).find(x => x.id === id) ?? fail('Target not found.')
  d.salesGoals = d.salesGoals!.filter(x => x.id !== id); audit(d, by, id, g.name || 'Company', 'Sales target removed', periodLabel(g.period, g.starts))
}

/* ---- the forecast, by team and by branch ---- */
export type RollBy = 'owner' | 'team' | 'branch'
export const NO_TEAM = 'No team', NO_BRANCH = 'Every branch'
/** The month's forecast per salesperson, team or branch. By team, someone in two teams counts in both; by branch, a deal counts where it
 *  belongs and a salesperson's target in their own branch. */
export function rollUp(d: Data, month: string, by: RollBy, teams: GoalTeam[]): ForecastRow[] {
  const rows = forecast(d, month)
  if (by === 'owner') return rows
  const make = (owner: string, target: number, deals: ForecastRow['deals']): ForecastRow => {
    const sum = (l: typeof deals) => round2(l.reduce((s, x) => s + dealValue(x), 0)), won = sum(deals.filter(x => x.stage === 'Won' && (wonOn(x) ?? x.expectedClose).slice(0, 7) === month)), open = deals.filter(x => x.stage !== 'Won')
    return { owner, target, won, commit: sum(open.filter(x => isCommitted(d, x.stage))), best: sum(open), pipeline: sum(open), weighted: round2(open.reduce((s, x) => s + dealValue(x) * stageProb(d, x.stage), 0)), gap: round2(Math.max(0, target - won)), pct: target ? won / target : null, deals }
  }
  const idOf = (name: string) => d.crmSetup?.people.find(p => p.name === name)?.id ?? salesmenOf(d).find(s => s.name === name)?.id ?? ''
  if (by === 'team') {
    const inTeam = (t: GoalTeam) => rows.filter(r => t.members.includes(idOf(r.owner))), out = teams.map(t => { const m = inTeam(t); return make(t.name, round2(m.reduce((s, r) => s + r.target, 0)), m.flatMap(r => r.deals)) })
    const rest = rows.filter(r => !teams.some(t => t.members.includes(idOf(r.owner))))
    return [...out, ...(rest.length ? [make(NO_TEAM, round2(rest.reduce((s, r) => s + r.target, 0)), rest.flatMap(r => r.deals))] : [])]
  }
  const branch = (id?: string | null) => d.branches.find(b => b.id === id)?.name ?? NO_BRANCH, deals = new Map<string, ForecastRow['deals']>(), target = new Map<string, number>()
  for (const x of rows.flatMap(r => r.deals)) { const k = branch(x.branchId ?? d.warehouses.find(w => w.id === x.wh)?.branchId); deals.set(k, [...(deals.get(k) ?? []), x]) }
  for (const r of rows) if (r.target) { const s = salesmenOf(d).find(x => x.name === r.owner), k = branch(s?.branchId); target.set(k, round2((target.get(k) ?? 0) + targetFor(d, r.owner, month))) }
  return [...new Set([...deals.keys(), ...target.keys()])].sort().map(k => make(k, target.get(k) ?? 0, deals.get(k) ?? []))
}
