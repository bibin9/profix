/* CRM stage 2d: the figures of the CRM dashboard on CRM Home (BRD CRM-12). Each one is worked out from the same rows as the CRM
   reports (src/lib/crmReports.ts), so a figure here and the report it opens always agree. */
import { activities, leads } from './crm'
import { AGE_BANDS, dealAgeRows, followRows, leadRows, personRows, quietRows, quoteRows, lostRows, retentionRows, soldLines, wonRows, type CrmFilter } from './crmReports'
import { targetFor } from './crmplus'
import { goalLines, periodStart, type GoalPeriod } from './goals'
import type { Index } from './engine'
import { addMonths, daysInMonth, previousPeriod, targetForPeriod } from './salesperf'
import { salesmenOf } from './trade'
import type { Filters } from './types'
import { addDays, round2, today } from './util'

export type DashPeriod = 'This month' | 'Last month' | 'This quarter' | 'This year' | 'Last 30 days' | 'Last 90 days'
export const DASH_PERIODS: DashPeriod[] = ['This month', 'Last month', 'This quarter', 'This year', 'Last 30 days', 'Last 90 days']
/** The days of a period, up to today when it is still running. */
export function dashRange(p: DashPeriod, on = today()): { from: string; to: string } {
  const m = on.slice(0, 7), last = addMonths(m, -1)
  switch (p) {
    case 'This month': return { from: `${m}-01`, to: on }
    case 'Last month': return { from: `${last}-01`, to: `${last}-${daysInMonth(last)}` }
    case 'This quarter': return { from: `${periodStart('quarter', m)}-01`, to: on }
    case 'This year': return { from: `${m.slice(0, 4)}-01-01`, to: on }
    case 'Last 30 days': return { from: addDays(on, -29), to: on }
    case 'Last 90 days': return { from: addDays(on, -89), to: on }
  }
}
/** What a period is compared with: the same days of the months before when it starts on the 1st, else as many days just before it. */
export function dashBefore(from: string, to: string): { from: string; to: string } {
  if (!from.endsWith('-01')) return previousPeriod(from, to)
  const a = from.slice(0, 7), b = to.slice(0, 7), n = (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5)) - Number(a.slice(5)) + 1
  const end = addMonths(b, -n), day = Number(to.slice(8)), full = day === daysInMonth(b)
  return { from: `${addMonths(a, -n)}-01`, to: `${end}-${String(full ? daysInMonth(end) : Math.min(day, daysInMonth(end))).padStart(2, '0')}` }
}

/** The filters of the dashboard; `period` tells a month from a quarter or a year that has only just begun. */
export interface DashFilter extends CrmFilter { period?: GoalPeriod }
export const PERIOD_KIND: Partial<Record<DashPeriod, GoalPeriod>> = { 'This month': 'month', 'Last month': 'month', 'This quarter': 'quarter', 'This year': 'year' }
export type DashView = 'owner' | 'manager' | 'salesperson'
export type KpiId = 'leads' | 'pipeline' | 'overdue' | 'closing' | 'sales' | 'target' | 'conversion' | 'quoteRate' | 'winRate' | 'wonValue' | 'today' | 'newLeads' | 'retention' | 'inactive' | 'waiting'
/** Where a figure leads: a CRM screen, a CRM report narrowed to the same records, or the list behind it in a popup. */
export type DashGo = { page: string } | { report: string; patch: Partial<Filters> } | { list: 'sales' | 'won' }
export interface DashKpi {
  id: KpiId; label: string; type: 'aed' | 'num' | 'pct'; value: number | null; before?: number | null; /** false: a rise is bad news */ good?: boolean
  sub: [string, Record<string, string | number>?]; tone?: 'warn'; go: DashGo
}
/** In the order they are offered. */
export const KPI_LABELS: Record<KpiId, string> = {
  leads: 'Open leads', pipeline: 'Open pipeline', overdue: 'Follow-ups overdue', closing: 'Closing this month', sales: 'Sales', target: 'Target achieved', conversion: 'Lead conversion', quoteRate: 'Quotation conversion',
  winRate: 'Deals won of those decided', wonValue: 'Value won', today: 'Follow-ups due today', newLeads: 'New leads', retention: 'Customer retention', inactive: 'Inactive customers', waiting: 'Quotations waiting',
}
export const KPI_IDS = Object.keys(KPI_LABELS) as KpiId[]
export const USUAL: Record<DashView, KpiId[]> = {
  owner: ['leads', 'pipeline', 'overdue', 'closing', 'sales', 'target', 'conversion', 'retention'],
  manager: ['leads', 'pipeline', 'overdue', 'closing', 'sales', 'target', 'conversion', 'quoteRate'],
  salesperson: ['leads', 'pipeline', 'overdue', 'closing', 'sales', 'target', 'today', 'waiting'],
}
/** The four that CRM Home starts with; the others come with Show more. */
export const TOP: Record<DashView, KpiId[]> = { owner: ['sales', 'target', 'pipeline', 'overdue'], manager: ['sales', 'target', 'pipeline', 'overdue'], salesperson: ['overdue', 'today', 'pipeline', 'target'] }
const isAll = (v?: string) => !v || v === 'all'
const total = <T,>(a: T[], f: (x: T) => number) => round2(a.reduce((s, x) => s + f(x), 0))
const rate = (part: number, whole: number) => (whole ? part / whole : null)

/** A calendar month, quarter or year, over or running until today. */
function wholePeriod(f: DashFilter, on: string): GoalPeriod | null {
  if (!f.from.endsWith('-01')) return null
  const end = f.to === on ? null : f.to
  for (const [p, n] of [['month', 1], ['quarter', 3], ['year', 12]] as const) {
    const from = f.from.slice(0, 7), last = addMonths(from, n - 1)
    if (periodStart(p, from) === from && (end ? end === `${last}-${daysInMonth(last)}` : on.slice(0, 7) <= last && (f.period ? f.period === p : p === 'month'))) return p
  }
  return null
}
/** The target of the period: the company's or the branch's own where it has one for exactly this period, else the monthly targets of the
 *  salespeople, for the days gone by when a month is cut short. Null when there is none, or when a filter has no targets of its own. */
export function dashTarget(idx: Index, f: DashFilter, on = today()): { target: number; sales: number } | null {
  if (!isAll(f.customer) || !isAll(f.sku) || !isAll(f.city)) return null
  const d = idx.data, sold = soldLines(idx, f)
  if (isAll(f.person) && (d.crmSetup?.scope ?? 'all') === 'all') {
    const kind = wholePeriod(f, on), goal = kind && (d.salesGoals ?? []).find(g => g.metric === 'revenue' && g.period === kind && `${g.starts}-01` === f.from && (isAll(f.branch) ? g.scope === 'company' : g.scope === 'branch' && g.scopeId === f.branch))
    if (goal) return { target: goal.amount, sales: total(goalLines(idx, goal, f.to), l => l.amount) }
  }
  const own = d.crmSetup && d.crmSetup.scope !== 'all' ? new Set(d.crmSetup.people.map(p => p.name)) : null
  const people = salesmenOf(d).filter(s => (!own || own.has(s.name)) && (isAll(f.person) || s.name === f.person) && (isAll(f.branch) || s.branchId === f.branch))
  // a month still running counts with its whole target, as on Forecast & Targets
  const to = f.to === on && f.from.endsWith('-01') ? `${f.to.slice(0, 7)}-${daysInMonth(f.to.slice(0, 7))}` : f.to
  const target = total(people, s => d.targetsBySalesman ? targetForPeriod(d, s.id, f.from, to) : f.from.slice(0, 7) === f.to.slice(0, 7) ? targetFor(d, s.name, f.from.slice(0, 7)) : 0), names = new Set(people.map(s => s.name))
  return target ? { target, sales: total(sold.filter(l => names.has(l.salesman)), l => l.net) } : null
}

/** Retention is read over whole months: a month that is not over yet would always look bad. */
function wholeMonths(f: DashFilter): { from: string; to: string } {
  const m = f.to.slice(0, 7), last = f.to === `${m}-${daysInMonth(m)}` ? m : addMonths(m, -1), first = f.from.slice(0, 7) < last ? f.from.slice(0, 7) : last
  return { from: `${first}-01`, to: `${last}-${daysInMonth(last)}` }
}
export function dashKpis(idx: Index, f: DashFilter, before: { from: string; to: string }, on = today()): Record<KpiId, DashKpi> {
  const d = idx.data, was: DashFilter = { ...f, ...before }, ever: DashFilter = { ...f, from: '2000-01-01', to: '2999-12-31' }, month = on.slice(0, 7)
  const patch: Partial<Filters> = { from: f.from, to: f.to, asOf: on, customer: f.customer, sku: f.sku, person: f.person ?? 'all', city: f.city ?? 'all' }
  const report = (id: string, more: Partial<Filters> = {}): DashGo => ({ report: id, patch: { ...patch, ...more } })
  const seg = (key: string, value: string, label: string): Partial<Filters> => ({ segment: { key, value, label } })
  const narrowed = ![f.customer, f.sku, f.person, f.city].every(isAll)
  const open = dealAgeRows(idx, f, on), L = leadRows(idx, f), L0 = leadRows(idx, was), known = leadRows(idx, ever), isDecided = (l: { status: string }) => l.status === 'Converted' || l.status === 'Unqualified', decided = known.filter(isDecided), everLeads = known.filter(l => !isDecided(l))
  const hot = new Set(leads(d).filter(l => l.rating === 'Hot').map(l => l.id)), F = followRows(idx, ever, on).filter(a => !a.done), late = F.filter(a => a.overdue), due = F.filter(a => a.due === on)
  const closing = open.filter(x => x.close.slice(0, 7) === month)
  const sales = total(soldLines(idx, f), l => l.net), T = dashTarget(idx, f, on), Q = quoteRows(idx, f, on), Q0 = quoteRows(idx, was, on), waiting = quoteRows(idx, ever, on).filter(q => q.result === 'Waiting')
  const W = wonRows(idx, f), W0 = wonRows(idx, was), X = lostRows(idx, f), X0 = lostRows(idx, was), M = wholeMonths(f), M0 = dashBefore(M.from, M.to), R = retentionRows(idx, { ...f, ...M }), R0 = retentionRows(idx, { ...f, ...M0 }), quiet = quietRows(idx, f)
  const conv = (r: typeof L) => rate(r.filter(x => x.converted).length, r.length), accepted = (r: typeof Q) => rate(r.filter(x => x.accepted).length, r.length), kept = (r: typeof R) => rate(r.filter(x => x.kept).length, r.filter(x => x.before).length)
  const oldest = (dates: string[]) => dates.reduce((m, x) => (x < m ? x : m), on)
  const kpi = (id: KpiId, k: Omit<DashKpi, 'id' | 'label'>): DashKpi => ({ id, label: KPI_LABELS[id], ...k })
  return {
    leads: kpi('leads', { type: 'num', value: everLeads.length, sub: ['{n} hot · {rate} convert', { n: everLeads.filter(l => hot.has(l.id)).length, rate: `${Math.round((rate(decided.filter(l => l.converted).length, decided.length) ?? 0) * 100)}%` }], go: { page: 'leads' } }),
    pipeline: kpi('pipeline', { type: 'aed', value: total(open, x => x.value), sub: ['Open deals today: {n}', { n: open.length }], go: report('crm-ageing') }),
    overdue: kpi('overdue', { type: 'num', value: late.length, sub: ['{n} due today', { n: due.length }], tone: late.length ? 'warn' : undefined, go: narrowed ? report('crm-follow-ups', { from: oldest(late.map(a => a.due)), to: on, ...seg('result', 'Overdue', 'Overdue') }) : { page: 'activities' } }),
    closing: kpi('closing', { type: 'num', value: closing.length, sub: ['{value} in all', { value: total(closing, x => x.value) }], go: { page: 'reports' } }),
    sales: kpi('sales', { type: 'aed', value: sales, before: total(soldLines(idx, was), l => l.net), sub: ['Invoices less credit notes, before VAT'], go: { list: 'sales' } }),
    target: kpi('target', { type: 'pct', value: T && T.target ? T.sales / T.target : null, sub: T ? ['{sales} of {target}', { sales: T.sales, target: T.target }] : ['No target for this choice'], go: { page: 'forecast' } }),
    conversion: kpi('conversion', { type: 'pct', value: conv(L), before: conv(L0), sub: ['{part} of {n} new leads', { part: L.filter(x => x.converted).length, n: L.length }], go: report('crm-leads') }),
    quoteRate: kpi('quoteRate', { type: 'pct', value: accepted(Q), before: accepted(Q0), sub: ['{part} of {n} quotations', { part: Q.filter(x => x.accepted).length, n: Q.length }], go: report('crm-conversion') }),
    winRate: kpi('winRate', { type: 'pct', value: rate(W.length, W.length + X.length), before: rate(W0.length, W0.length + X0.length), sub: ['{won} won, {lost} lost', { won: W.length, lost: X.length }], go: { list: 'won' } }),
    wonValue: kpi('wonValue', { type: 'aed', value: total(W, x => x.value), before: total(W0, x => x.value), sub: ['Deals won: {n}', { n: W.length }], go: { list: 'won' } }),
    today: kpi('today', { type: 'num', value: due.length, sub: ['{n} overdue', { n: late.length }], go: { page: 'my-work' } }),
    newLeads: kpi('newLeads', { type: 'num', value: L.length, before: L0.length, sub: ['Added in the period'], go: report('crm-leads') }),
    retention: kpi('retention', { type: 'pct', value: kept(R), before: kept(R0), sub: ['Bought again the month after, full months only'], go: report('crm-retention', M) }),
    inactive: kpi('inactive', { type: 'num', value: quiet.filter(q => q.last).length, good: false, sub: ['No invoice for over 30 days'], go: report('crm-inactive') }),
    waiting: kpi('waiting', { type: 'num', value: waiting.length, sub: ['{value} not answered yet', { value: total(waiting, q => q.value) }], go: report('crm-conversion', { from: oldest(waiting.map(q => q.date)), to: on, ...seg('result', 'Waiting', 'Waiting') }) }),
  }
}

export interface DashPart { name: string; value: number; /** how many records */ n?: number }
/** The parts under the figures: sales by month, where leads come from, how old the open deals are, and customers kept by month. */
export function dashCharts(idx: Index, f: DashFilter, on = today()) {
  const last = f.to.slice(0, 7), months = Array.from({ length: 12 }, (_, i) => addMonths(last, i - 11)), year: DashFilter = { ...f, from: `${months[0]}-01` }
  const sold = new Map<string, number>(); for (const l of soldLines(idx, year)) sold.set(l.month, (sold.get(l.month) ?? 0) + l.net)
  const src = new Map<string, number>(); for (const l of leadRows(idx, f)) src.set(l.source, (src.get(l.source) ?? 0) + 1)
  const open = dealAgeRows(idx, f, on), full = wholeMonths(f).to.slice(0, 7), six = Array.from({ length: 6 }, (_, i) => addMonths(full, i - 5)), kept = retentionRows(idx, { ...f, from: `${six[0]}-01`, to: `${full}-${daysInMonth(full)}` })
  return {
    sales: months.map(m => ({ name: m, value: round2(sold.get(m) ?? 0) })) as DashPart[],
    sources: [...src].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value) as DashPart[],
    ageing: AGE_BANDS.map(b => { const x = open.filter(r => r.band === b); return { name: b, value: total(x, r => r.value), n: x.length } }) as DashPart[],
    retention: six.map(m => { const r = kept.filter(x => x.month === m), n = r.filter(x => x.before).length; return { name: m, value: n ? r.filter(x => x.kept).length / n : 0, n } }) as DashPart[],
  }
}
/** Each salesperson's period, for whoever sees more people than themselves; what is overdue is counted as it stands today, like the figure above. */
export function dashPeople(idx: Index, f: DashFilter, on = today()) {
  const late = new Map<string, number>(); for (const a of followRows(idx, { ...f, from: '2000-01-01', to: on }, on)) if (a.overdue) late.set(a.owner, (late.get(a.owner) ?? 0) + 1)
  return personRows(idx, f, on).map(p => ({ ...p, late: late.get(p.owner) ?? 0 }))
}
/** What is next for whoever sees only their own records: overdue first, then the coming days. */
export const dashNext = (idx: Index, f: DashFilter, on = today()) => { const due = new Map(activities(idx.data).map(a => [a.id, a.time ?? ''])); return followRows(idx, { ...f, from: '2000-01-01', to: addDays(on, 14) }, on).filter(a => !a.done).sort((a, b) => a.due.localeCompare(b.due) || due.get(a.id)!.localeCompare(due.get(b.id)!)) }
