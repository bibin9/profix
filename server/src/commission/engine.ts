import { Decimal, D, r2 } from '../money.js'
import { compile, needsDues, FIGURES, work as workOut, type Compiled, type OwnFigure, type Unit, type Worked } from './logic.js'
import { lastDay, nextDay } from '../../../src/lib/commissionDays.js'
import { calcOn, logicOf, payOn, periodOf, type Basis, type Component, type Config, type Metric, type Period, type Slab } from './policy.js'

/* The calculation of commission: figures in, figures out. It reads and writes nothing, so the same code works out real commission,
   the simulator's figures and the tests. A sale is given as it stands now (what was returned, what is paid), and commission is
   always worked out from that, never by adding and taking away events. That is why a return, a bounced cheque or a deleted
   invoice needs no rule of its own: the figure changes, and only the difference to what was approved goes for approval. */

export interface SaleLine { no: number; sku: string; name: string; category: string; brand: string; qty: Decimal; net: Decimal; profit: Decimal
  /** The categories the item is filed under, the closest first: a rate on a main category covers everything below it. */ cats?: string[]
  /** What the goods sold cost; not given: sales less profit. */ cost?: Decimal }
export interface Money { date: string; no: string; amount: Decimal }
export interface Sale {
  /** 'period': no sale at all, for commission of a period in which the salesman sold nothing (custom logic only). */
  kind: 'invoice' | 'credit' | 'period'; id: string; no: string; date: string; branchId: string; customerId: string; customer: string; groupId: string | null
  currency: string; rate: string
  /** The net amount of the whole document before VAT and after returns, and what is left to pay in all (VAT included). */
  net: Decimal; due: Decimal; paid: Decimal; money: Money[]
  discountPct: Decimal; till: boolean; newCustomer: boolean
  sellers: { userId: string; percent: string }[]
  lines: SaleLine[]
  /** Before discount, the discount, and what came back, all before VAT. */
  list?: Decimal; cut?: Decimal; returned?: Decimal
}
/** An invoice as money to collect, VAT included and after returns, for the overdue figures of custom logic. */
export interface Due { id: string; date: string; dueDate: string; branchId: string; customerId: string; groupId: string | null; amount: Decimal; money: Money[]; sellers: { userId: string; percent: string }[] }
export interface PolicyVersion { no: number; appliesFrom: string; effectiveFrom: string; effectiveTo: string | null; priority: number; name: string; config: Config }
export interface Policy { id: string; code: string; inactiveFrom: string | null; versions: PolicyVersion[]; /** period start → the version it is held to */ pinned: Map<string, number> }
export interface World {
  sales: Sale[]; policies: Policy[]; today: string
  teams: Map<string, Set<string>>
  /** A salesman's target from Sales Targets, for one measure and period; null: none set. */
  targetOf: (userId: string, metric: Metric, p: Period) => Decimal | null
  /** What is approved already: policy|seller|document → line numbers. It keeps its policy whatever masters say later. */
  held?: Map<string, Set<number>>
  /** seller|invoice already paid by the monthly plans of Sales Commissions. */
  elsewhere?: Set<string>
  /* for custom logic */
  dues?: Due[]; limits?: Map<string, Decimal>; own?: OwnFigure[]
  /** What was entered for a salesman's own figure; null: nothing yet. */
  ownOf?: (userId: string, name: string, p: Period) => Decimal | null
  /** Who has figures entered, and the branch each person belongs to. */
  ownUsers?: Set<string>; branchOf?: Map<string, string>
  /** A test: a period that is not over counts as it stands, and nothing after this day is looked at. */
  until?: string
}
export interface LogicDetail { earned: string; share: string; steps: { name: string; unit: Unit; text: string; value: string }[]; figures: { name: string; unit: Unit; value: string }[]; releases: { start: string; end: string; share: string; on?: string }[]; total: string }
export interface EarnedLine { no: number; sku: string; name: string; category: string; brand: string; qty: string; sales: string; profit: string; amount: string }
export interface EarnedPart { method: Component['method'] | 'logic'; label: string; base: string; amount: string }
export interface Earned {
  policyId: string; version: number; period: Period; userId: string; sellerId: string; kind: Sale['kind']; ref: string; no: string; date: string; customerId: string; branchId: string
  sales: Decimal; profit: Decimal; collected: Decimal; qty: Decimal; calculated: Decimal; released: Decimal; waits: string
  parts: EarnedPart[]; lines: EarnedLine[]; currency: string; rate: string; share: string; credit: string; paidPct: string; logic?: LogicDetail
  /** With a calculation day: the day this is worked out on, and the day what is released is paid. */
  calcOn?: string; payOn?: string
  /** The overhead taken off the profit of this sale before commission. */
  overhead?: { of: string; percent: string; amount: string }
}
export interface Summary { policyId: string; version: number; period: Period; sellerId: string; sales: Decimal; profit: Decimal; collected: Decimal; qty: Decimal; target: Decimal | null; achieved: Decimal | null; commission: Decimal; notes: string[]; logic?: LogicDetail }
export interface Skipped { policyId: string; sellerId: string; ref: string; no: string; why: string }

const zero = D(0)
const sum = <T>(xs: T[], f: (x: T) => Decimal) => xs.reduce((s, x) => s.plus(f(x)), zero)
export const heldKey = (policyId: string, sellerId: string, ref: string) => `${policyId}|${sellerId}|${ref}`

/** Split an amount by weights so that the parts, in fils, add up to it exactly. */
export function spread(total: Decimal, weights: Decimal[]): Decimal[] {
  const t = r2(total), w = sum(weights, x => x)
  if (!weights.length) return []
  if (w.isZero()) return weights.map((_, i) => (i === 0 ? t : zero))
  let left = t, seen = zero
  // each part is what the running total has come to, less what was given out: no part is ever more than a fil away from its share
  return weights.map((x, i) => {
    seen = seen.plus(x)
    const upTo = i === weights.length - 1 ? t : r2(t.mul(seen).div(w)), part = upTo.minus(t.minus(left))
    left = left.minus(part)
    return part
  })
}

const LABEL: Record<Basis, string> = { sales: 'sales', profit: 'gross profit', collection: 'money collected' }
const f = (v: Decimal.Value) => D(v).toString()

/** The rate on `base`, by slab. `measure` is what the slabs are read against (an amount, a quantity, or % of target). */
export function slabAmount(slabs: Slab[], mode: 'progressive' | 'flat', pay: 'rate' | 'unit' | 'amount', measure: Decimal, base: Decimal, qty: Decimal): Decimal {
  if (!measure.gt(0)) return zero
  const by = (rate: string, part: Decimal) => pay === 'rate' ? base.mul(part).mul(rate).div(100) : pay === 'unit' ? qty.mul(part).mul(rate) : D(rate)
  const at = [...slabs].sort((a, b) => D(a.from).cmp(b.from))
  if (mode === 'flat') {
    // a slab holds everything above "from" up to and including "to": exactly 50,000 is still in 0 to 50,000
    const s = at.find(x => measure.gt(x.from) && (x.to === null || measure.lte(x.to)))
    return s ? by(s.rate, D(1)) : zero
  }
  return sum(at, s => {
    const top = s.to === null ? measure : Decimal.min(measure, s.to), part = top.minus(s.from)
    return part.gt(0) ? by(s.rate, part.div(measure)) : zero
  })
}

interface Work { sale: Sale; weight: Decimal; lines: SaleLine[]; /** sold in this period, not only paid in it */ sold: boolean; sales: Decimal; profit: Decimal; /** the policy's overhead on it, not taken off `profit` */ over: Decimal; qty: Decimal; collected: Decimal }

const has = (list: string[], v: string | null) => !list.length || (v !== null && list.includes(v))
const fold = (s: string) => s.trim().toLowerCase()

/** The overhead of a line: a share of what was sold and delivered, of its cost, or of its profit. A return takes its own overhead back; a loss has none on profit. */
function overheadOf(c: Config, sale: Sale, l: SaleLine): Decimal {
  if (!c.overhead) return zero
  const cost = l.cost ?? l.net.minus(l.profit), on = c.overhead.of === 'sales' ? l.profit.plus(cost) : c.overhead.of === 'cost' ? cost : sale.kind === 'invoice' ? Decimal.max(0, l.profit) : l.profit
  return on.mul(c.overhead.percent).div(100)
}
const netOf = (x: Work) => x.profit.minus(x.over)

/** How close a category is to a line: 0 the item's own, more the further up; -1 not its category. */
const catAt = (id: string, l: SaleLine) => { const k = l.cats?.indexOf(id) ?? -1; return k >= 0 ? k : fold(id) === fold(l.category) ? 1000 : -1 }
function lineFits(c: Config, l: SaleLine) {
  const s = c.scope
  return (!s.items.length || s.items.includes(l.sku)) && (!s.categories.length || s.categories.some(x => catAt(x, l) >= 0)) && (!s.brands.length || s.brands.some(x => fold(x) === fold(l.brand)))
}
/** The version that rules a period: the one it is held to, else the latest that applies from its first day or before. */
export function versionFor(p: Policy, period: Period): PolicyVersion {
  const pin = p.pinned.get(period.start), held = pin === undefined ? undefined : p.versions.find(v => v.no === pin)
  if (held) return held
  const at = [...p.versions].sort((a, b) => a.no - b.no)
  return at.filter(v => v.appliesFrom <= period.start).at(-1) ?? at[0]!
}

type Book = { period: Period; version: PolicyVersion; work: Work[] }
type Books = Map<string, Map<string, Book>>
const dayBefore = (d: string) => dayAfter(d, -1)
const dayAfter = (d: string, n = 1) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10)
const inScope = (c: Config, x: { branchId: string; customerId: string; groupId: string | null }) => has(c.scope.branches, x.branchId) && ((!c.scope.customers.length && !c.scope.customerGroups.length) || c.scope.customers.includes(x.customerId) || (!!x.groupId && c.scope.customerGroups.includes(x.groupId)))

/** Custom logic also pays, and reads what was collected, in a period without a sale: each period since the policy started is there. */
function addPeriods(w: World, policy: Policy, books: Books) {
  const last = policy.versions.reduce((a, b) => (b.no > a.no ? b : a)), s = last.config.scope, start = policy.versions.reduce((a, v) => (v.effectiveFrom < a ? v.effectiveFrom : a), last.effectiveFrom)
  const named = [...s.salesmen, ...s.teams.flatMap(t => [...(w.teams.get(t) ?? [])])], who = new Set(named.length ? named : [...books.keys(), ...(w.ownUsers ?? [])])
  const until = [w.until ?? w.today, w.today, last.effectiveTo ?? w.today, policy.inactiveFrom ? dayAfter(policy.inactiveFrom, -1) : w.today].sort()[0]!
  for (const u of who) for (let d = start; d <= until;) {
    const version = versionFor(policy, periodOf(d, last.config.frequency)), period = periodOf(d, version.config.frequency)
    let mine = books.get(u); if (!mine) books.set(u, mine = new Map())
    if (version.config.logic && !mine.has(period.start)) mine.set(period.start, { period, version, work: [] })
    d = dayAfter(period.end)
  }
}
/** A line of its own for commission earned in a period without a sale to put it on. */
const noSale = (w: World, policy: Policy, v: PolicyVersion, userId: string, p: Period): Work => ({ weight: D(1), lines: [], sold: false, sales: zero, profit: zero, over: zero, qty: zero, collected: zero,
  sale: { kind: 'period', id: p.start, no: policy.code, date: p.end < w.today ? p.end : w.today, branchId: v.config.scope.branches[0] ?? w.branchOf?.get(userId) ?? '', customerId: '', customer: '', groupId: null, currency: '', rate: '1', net: zero, due: zero, paid: zero, money: [], discountPct: zero, till: false, newCustomer: false, sellers: [{ userId, percent: '100' }], lines: [] } })

const byUser = new WeakMap<Due[], Map<string, { due: Due; part: Decimal }[]>>()
/** What a salesman had to collect in a period, and what came in. An invoice is overdue from the day after its due date.
    `days`, for a policy with a calculation day: the invoices are still those of the period, but money counts up to and on `upTo`, and what
    the period before counted already (up to and on `since`) is not counted twice. */
export function duesOf(w: Pick<World, 'dues' | 'limits' | 'today'>, userId: string, p: Period, fits: (d: Due) => boolean = () => true, days: { since?: string; upTo?: string } = {}) {
  const end = p.end < w.today ? p.end : w.today, before = dayAfter(p.start, -1), cut = days.upTo ?? end, since = days.since ?? before, all = w.dues ?? [], out = { toCollect: zero, collected: zero, left: zero, over30: zero, over60: zero, over90: zero, open: zero, above: zero, days: zero }
  let lists = byUser.get(all)
  if (!lists) { byUser.set(all, lists = new Map()); for (const due of all) for (const s of due.sellers) { const at = lists.get(s.userId) ?? []; at.push({ due, part: D(s.percent).div(100) }); lists.set(s.userId, at) } }
  const leftOn = (d: Due, day: string) => Decimal.max(0, d.amount.minus(sum(d.money.filter(m => m.date <= day), m => m.amount)))
  const owes = new Map<string, Decimal>(), settled: number[] = [], past = [30, 60, 90].map(n => dayAfter(cut, -n)) as [string, string, string]
  for (const { due: d, part } of lists.get(userId) ?? []) {
    if (d.date > end || !fits(d)) continue
    const left = leftOn(d, cut), mine = left.mul(part)
    if (mine.gt(0)) { owes.set(d.customerId, (owes.get(d.customerId) ?? zero).plus(mine)); out.open = out.open.plus(mine) } else {
      const last = d.money.reduce((a, m) => (m.date <= cut && m.date > a ? m.date : a), '')
      if (last > (d.date <= before ? since : before)) settled.push(Math.max(0, (Date.parse(last) - Date.parse(d.date)) / 86400000))
    }
    if (d.dueDate >= end) continue
    const first = leftOn(d, d.dueDate >= before ? d.dueDate : since).mul(part)
    out.toCollect = out.toCollect.plus(first); out.collected = out.collected.plus(first.minus(mine)); out.left = out.left.plus(mine)
    if (d.dueDate < past[0]) out.over30 = out.over30.plus(mine)
    if (d.dueDate < past[1]) out.over60 = out.over60.plus(mine)
    if (d.dueDate < past[2]) out.over90 = out.over90.plus(mine)
  }
  // a customer above the limit: this salesman's part of what is above it
  const capped = [...owes].filter(([id]) => w.limits?.get(id)?.gt(0)), totals = new Map<string, Decimal>()
  if (capped.length) { const ids = new Set(capped.map(([id]) => id)); for (const d of all) if (ids.has(d.customerId) && d.date <= end) totals.set(d.customerId, (totals.get(d.customerId) ?? zero).plus(leftOn(d, cut))) }
  for (const [id, mine] of capped) { const whole = totals.get(id)!, lim = w.limits!.get(id)!; if (whole.gt(lim)) out.above = out.above.plus(whole.minus(lim).mul(mine).div(whole)) }
  return { ...out, days: settled.length ? D(settled.reduce((s, x) => s + x, 0)).div(settled.length) : zero }
}

function custom(w: World) {
  const byToday = (d: string) => (d < w.today ? d : w.today)
  /** Up to which day the money of a period counts, and up to which day the period before it counted. */
  const countedIn = (policy: Policy, c: Config, p: Period) => {
    const before = dayAfter(p.start, -1), first = policy.versions.reduce((a, v) => (v.effectiveFrom < a ? v.effectiveFrom : a), p.end), was = versionFor(policy, periodOf(before, c.frequency)).config
    const calc = calcOn(c, p), prev = before < first ? null : calcOn(was, periodOf(before, was.frequency))
    return { ...(calc ? { upTo: byToday(calc) } : {}), ...(prev ? { since: byToday(prev) } : {}) }
  }
  const rules = new Map<PolicyVersion, Compiled | null>(), nos = new Map<PolicyVersion, number>(), done = new Map<string, Worked & { figures: { name: string; unit: Unit; value: Decimal }[] }>(), dues = new Map<string, ReturnType<typeof duesOf>>()
  const logicFor = (v: PolicyVersion) => { let c = rules.get(v); if (c === undefined) rules.set(v, c = compile(logicOf(v.config)!, w.own).ok); return c }
  const runLogic = (rule: Compiled, v: PolicyVersion, userId: string, p: Period, books: Books, policy: Policy) => {
    if (!nos.has(v)) nos.set(v, nos.size)
    const key = `${nos.get(v)}|${userId}|${p.start}|${p.end}`, was = done.get(key)
    if (was) return was
    const c = v.config, notes: string[] = [], used = new Map<string, Decimal>()
    const worksOf = (u: string) => [...(books.get(u)?.values() ?? [])].filter(b => b.period.start >= p.start && b.period.start <= p.end).flatMap(b => b.work), mine = worksOf(userId), sold = mine.filter(x => x.sold)
    const team = () => new Set([...(c.scope.teams.map(t => w.teams.get(t)).find(t => t?.has(userId)) ?? [...w.teams.values()].find(t => t.has(userId)) ?? [userId])])
    const targetFor = (u: string) => !c.target ? null : c.target.source === 'policy' ? D(c.target.amount) : w.targetOf(u, c.target.metric, p)
    const target = () => { const t = targetFor(userId); if (!t?.gt(0)) notes.push('No target is set for this period'); return t?.gt(0) ? t : zero }
    const total = { sales: () => sum(sold, x => x.sales), profit: () => sum(sold, x => x.profit), collection: () => sum(mine, x => x.collected), quantity: () => sum(sold, x => x.qty) }
    const over = (a: Decimal, b: Decimal) => (b.isZero() ? zero : a.div(b))
    const owed = () => { let d = dues.get(key); if (!d) dues.set(key, d = duesOf(w, userId, p, x => inScope(c, x), countedIn(policy, c, p))); return d }
    const read: Record<string, () => Decimal> = {
      'Sales': total.sales, 'Gross profit': total.profit, 'Overhead cost': () => sum(sold, x => x.over), 'Profit after overhead': () => sum(sold, netOf), 'Margin %': () => over(total.profit(), total.sales()), 'Quantity sold': total.quantity, 'Money collected': total.collection,
      'Invoices': () => D(sold.filter(x => x.sale.kind === 'invoice').length), 'New customers': () => D(sold.filter(x => x.sale.kind === 'invoice' && x.sale.newCustomer).length),
      'Discount %': () => over(sum(sold, x => (x.sale.cut ?? zero).mul(x.weight)), sum(sold, x => (x.sale.list ?? zero).mul(x.weight))), 'Returns': () => sum(sold, x => (x.sale.returned ?? zero).mul(x.weight)),
      'Overdue to collect': () => owed().toCollect, 'Overdue collected': () => owed().collected, 'Overdue collected %': () => (owed().toCollect.isZero() ? D(1) : owed().collected.div(owed().toCollect)), 'Overdue left': () => owed().left,
      'Overdue over 30 days': () => owed().over30, 'Overdue over 60 days': () => owed().over60, 'Overdue over 90 days': () => owed().over90, 'Open balance': () => owed().open, 'Above credit limit': () => owed().above, 'Average days to pay': () => owed().days,
      'Target': target, 'Target reached %': () => { const t = target(); return t.isZero() ? zero : total[c.target!.metric]().div(t) },
      'Team sales': () => sum([...team()], u => sum(worksOf(u), x => x.sales)), 'Team profit': () => sum([...team()], u => sum(worksOf(u), x => x.profit)), 'Team target': () => sum([...team()], u => targetFor(u) ?? zero), 'Team members': () => D(team().size),
    }
    const figure = (name: string) => {
      const have = used.get(name); if (have) return have
      const own = w.own?.find(o => o.name === name), got = own ? w.ownOf?.(userId, name, p) ?? null : read[name]!()
      if (got === null) notes.push(`${name} is not entered for this period, counted as 0`)
      used.set(name, got ?? zero); return got ?? zero
    }
    const r = workOut(rule, figure)
    // what the overdue share is made of is shown beside it, though the rule names only the share
    if (used.has('Overdue collected %')) { figure('Overdue to collect'); figure('Overdue collected') }
    const unit = (name: string): Unit => w.own?.find(o => o.name === name)?.unit ?? FIGURES.find(f => f.name === name)!.unit
    const out = { ...r, notes: [...new Set([...notes, ...r.notes])], figures: [...used].map(([name, value]) => ({ name, unit: unit(name), value })) }
    done.set(key, out)
    return out
  }
  /** The share released of what a period earned: by its own period once it is over, then by each period after it when what is held is carried on. */
  const releases = (rule: Compiled, v: PolicyVersion, userId: string, p: Period, books: Books, policy: Policy) => {
    const out: { start: string; end: string; share: Decimal; on?: string }[] = [], until = w.until && w.until < w.today ? w.until : w.today
    for (let q = p; q.start <= until && (w.until || (calcOn(v.config, q) ?? dayAfter(q.end)) <= w.today); q = periodOf(dayAfter(q.end), v.config.frequency)) {
      const share = runLogic(rule, v, userId, q, books, policy).share, on = calcOn(v.config, q)
      out.push({ ...q, share, ...(on ? { on } : {}) })
      if (rule.held === 'drop' || share.eq(1)) break
    }
    return out
  }
  return { logicFor, runLogic, releases }
}
export const wantsDues = (policies: Policy[], own: OwnFigure[]) => policies.some(p => p.versions.some(v => { const r = v.config.logic && compile(logicOf(v.config)!, own).ok; return !!r && needsDues(r.uses) }))

export function calculate(w: World): { earned: Earned[]; summaries: Summary[]; skipped: Skipped[] } {
  const earned: Earned[] = [], summaries: Summary[] = [], skipped: Skipped[] = [], held = w.held ?? new Map<string, Set<number>>()
  /** Which policies already took a line: seller|document|line → only policies that allow others may join. */
  const taken = new Map<string, { alone: boolean; by: string }>(), lineKey = (seller: string, ref: string, no: number) => `${seller}|${ref}|${no}`
  const latest = (p: Policy) => p.versions.reduce((a, b) => (b.no > a.no ? b : a)), allows = new Map(w.policies.map(p => [p.id, latest(p).config.allowOthers]))
  for (const [k, nos] of held) {
    const [policyId, seller, ref] = k.split('|') as [string, string, string]
    for (const no of nos) { const key = lineKey(seller, ref, no), was = taken.get(key); taken.set(key, { alone: !!was?.alone || !allows.get(policyId), by: policyId }) }
  }
  /** The period a day belongs to under a policy, by the version that rules it. */
  const placeOf = (p: Policy, date: string) => { const at = versionFor(p, periodOf(date, latest(p).config.frequency)); return { at, period: periodOf(date, at.config.frequency) } }
  const order = [...w.policies].sort((a, b) => latest(a).priority - latest(b).priority || a.code.localeCompare(b.code))

  const { logicFor, runLogic, releases } = custom(w)
  for (const policy of order) {
    /** seller → period start → what they sold (or collected) in it */
    const books = new Map<string, Map<string, { period: Period; version: PolicyVersion; work: Work[] }>>()
    for (const sale of w.sales) for (const seller of sale.sellers) {
      if (w.elsewhere?.has(`${seller.userId}|${sale.id}`)) continue
      const keep = held.get(heldKey(policy.id, seller.userId, sale.id))
      const { at, period: soldIn } = placeOf(policy, sale.date)
      const no = (why: string) => { skipped.push({ policyId: policy.id, sellerId: seller.userId, ref: sale.id, no: sale.no, why }) }
      const c = at.config
      const inTime = sale.date >= at.effectiveFrom && (!at.effectiveTo || sale.date <= at.effectiveTo) && (!policy.inactiveFrom || sale.date < policy.inactiveFrom)
      const early = sale.date < at.effectiveFrom && c.conditions.oldInvoices && c.components.length > 0 && c.components.every(x => x.method === 'collection')
      if (!keep) {
        if (!inTime && !early) continue
        if (!has(c.scope.branches, sale.branchId)) continue
        if (c.scope.salesmen.length || c.scope.teams.length) { if (!c.scope.salesmen.includes(seller.userId) && !c.scope.teams.some(t => w.teams.get(t)?.has(seller.userId))) continue }
        if (c.scope.customers.length || c.scope.customerGroups.length) { if (!c.scope.customers.includes(sale.customerId) && !(sale.groupId && c.scope.customerGroups.includes(sale.groupId))) continue }
        if (sale.till && !c.conditions.till) continue
        if (c.conditions.newCustomers && !sale.newCustomer) continue
      }
      let lines = keep ? sale.lines.filter(l => keep.has(l.no)) : sale.lines.filter(l => lineFits(c, l))
      if (!lines.length) continue
      const eligible = sum(lines, l => l.net), profit = sum(lines, l => l.profit)
      if (sale.kind === 'invoice' && !keep) {
        if (c.conditions.minInvoice !== null && sale.net.lt(c.conditions.minInvoice)) { no(`Below the smallest invoice of ${f(c.conditions.minInvoice)}`); continue }
        if (c.conditions.maxDiscount !== null && sale.discountPct.gt(c.conditions.maxDiscount)) { no(`The discount of ${sale.discountPct.toFixed(2)}% is more than ${f(c.conditions.maxDiscount)}%`); continue }
      }
      if (sale.kind === 'invoice' && c.minMargin !== null && eligible.gt(0) && profit.div(eligible).mul(100).lt(c.minMargin)) { no(`The margin of ${profit.div(eligible).mul(100).toFixed(2)}% is below ${f(c.minMargin)}%`); continue }
      if (sale.kind === 'invoice' && c.conditions.paidWithin !== null) {
        const last = new Date(Date.parse(sale.date) + c.conditions.paidWithin * 86400000).toISOString().slice(0, 10)
        const inDays = sum(sale.money.filter(m => m.date <= last), m => m.amount)
        if (w.today > last && inDays.lt(sale.due.minus('0.005'))) { no(`Not paid in full within ${c.conditions.paidWithin} days`); continue }
      }
      if (!keep) {
        lines = lines.filter(l => { const t = taken.get(lineKey(seller.userId, sale.id, l.no)); return !t || (!t.alone && c.allowOthers) })
        if (!lines.length) { no('Another policy with a higher priority applies'); continue }
        for (const l of lines) taken.set(lineKey(seller.userId, sale.id, l.no), { alone: !c.allowOthers, by: policy.id })
      }
      const weight = D(seller.percent).div(100), share = sale.net.isZero() ? zero : sum(lines, l => l.net).div(sale.net)
      const put = (period: Period, collected: Decimal, sold: boolean) => {
        const version = versionFor(policy, period)
        let mine = books.get(seller.userId); if (!mine) books.set(seller.userId, mine = new Map())
        let b = mine.get(period.start); if (!b) mine.set(period.start, b = { period, version, work: [] })
        let x = b.work.find(y => y.sale === sale)
        if (!x) b.work.push(x = { sale, weight, lines, sold: false, sales: zero, profit: zero, over: zero, qty: zero, collected: zero })
        x.collected = x.collected.plus(collected)
        if (sold) { x.sold = true; x.sales = sum(lines, l => l.net).mul(weight); x.profit = sum(lines, l => l.profit).mul(weight); x.over = sum(lines, l => overheadOf(version.config, sale, l)).mul(weight); x.qty = sum(lines, l => l.qty).mul(weight) }
      }
      if (!early) put(soldIn, zero, true)
      // money received counts in the period it came in, before VAT, for the lines the policy covers
      const gross = sale.due.isZero() ? zero : sale.net.div(sale.due)
      let open = Decimal.max(0, sale.due)
      for (const m of [...sale.money].sort((a, b) => a.date.localeCompare(b.date))) {
        // money above what the invoice is worth after returns belongs to the customer, so it earns nothing
        const amount = Decimal.min(open, m.amount)
        open = open.minus(amount)
        if (amount.isZero() || (early && m.date < at.effectiveFrom)) continue
        put(placeOf(policy, m.date).period, amount.mul(gross).mul(share).mul(weight), false)
      }
    }

    if (policy.versions.some(v => v.config.logic)) addPeriods(w, policy, books)
    for (const [sellerId, periods] of books) for (const { period, version, work } of periods.values()) {
      const c = version.config, notes: string[] = [], rule = c.logic && logicFor(version)
      const ran = rule ? runLogic(rule, version, sellerId, period, books, policy) : null
      if (ran?.earned.gt(0) && !work.some(x => x.sales.gt(0) || x.collected.gt(0))) work.push(noSale(w, policy, version, sellerId, period))
      const tot = { sales: sum(work, x => x.sales), profit: sum(work, x => x.profit), collection: sum(work, x => x.collected), quantity: sum(work, x => x.qty) }
      const target = !c.target ? null : c.target.source === 'policy' ? D(c.target.amount) : w.targetOf(sellerId, c.target.metric, period)
      const achieved = target?.gt(0) ? tot[c.target!.metric].div(target).mul(100) : null
      // the target is read on gross profit, as Sales Targets counts it; what is paid on profit is paid on what is left after the overhead
      const net = sum(work, netOf), paidOnTot = { ...tot, profit: net }, PROFIT = c.overhead ? 'profit after overhead' : LABEL.profit, label = { ...LABEL, profit: PROFIT }
      const base = (x: Work, b: Basis) => b === 'sales' ? x.sales : b === 'profit' ? netOf(x) : x.collected
      const totals: Decimal[] = work.map(() => zero), parts: EarnedPart[][] = work.map(() => []), byLine: Map<number, Decimal>[] = work.map(() => new Map()), fromMoney: Decimal[] = work.map(() => zero)
      const give = (i: number, method: EarnedPart['method'], label: string, b: Decimal, amount: Decimal, basis: Basis, perLine?: Decimal[]) => {
        if (amount.isZero()) return
        if (basis === 'collection') fromMoney[i] = fromMoney[i]!.plus(amount)
        totals[i] = totals[i]!.plus(amount); parts[i]!.push({ method, label, base: r2(b).toFixed(2), amount: amount.toFixed(4) })
        const x = work[i]!, ws = perLine ?? x.lines.map(l => (basis === 'profit' && netOf(x).gt(0) ? Decimal.max(0, l.profit.minus(overheadOf(c, x.sale, l))) : l.net.abs())), all = sum(ws, v => v)
        x.lines.forEach((l, k) => byLine[i]!.set(l.no, (byLine[i]!.get(l.no) ?? zero).plus(all.isZero() ? amount.div(x.lines.length) : amount.mul(ws[k]!).div(all))))
      }
      /** An amount for the whole period, given to its sales by what each brought. */
      const share = (method: EarnedPart['method'], label: string, amount: Decimal, basis: Basis, by: (x: Work) => Decimal) => {
        const ws = work.map(by), all = sum(ws, v => v)
        if (all.isZero()) return
        work.forEach((_, i) => give(i, method, label, ws[i]!, amount.mul(ws[i]!).div(all), basis))
      }
      const enough = c.minSales === null || tot.sales.gte(c.minSales)
      if (!enough) notes.push(`Sales of ${r2(tot.sales).toFixed(2)} are below the minimum of ${f(c.minSales!)}`)
      if (c.target && !target?.gt(0)) notes.push('No target is set for this period')
      if (ran) notes.push(...ran.notes)
      if (enough && ran) {
        const by = work.some(x => x.sales.gt(0)) ? (x: Work) => Decimal.max(0, x.sales) : work.some(x => x.collected.gt(0)) ? (x: Work) => x.collected : () => D(1)
        share('logic', rule!.earned, ran.earned, 'sales', by)
      }
      if (enough) for (const comp of c.components) switch (comp.method) {
        case 'sales': case 'collection':
          work.forEach((x, i) => { const b = base(x, comp.method as Basis); give(i, comp.method, `${f(comp.rate)}% of ${label[comp.method as Basis]}`, b, b.mul(comp.rate).div(100), comp.method as Basis) }); break
        case 'profit':
          work.forEach((x, i) => { const b = comp.losses || x.sale.kind === 'credit' ? netOf(x) : Decimal.max(0, netOf(x)); give(i, 'profit', `${f(comp.rate)}% of ${PROFIT}`, b, b.mul(comp.rate).div(100), 'profit') }); break
        case 'fixed':
          work.forEach((x, i) => {
            if (comp.per === 'quantity') give(i, 'fixed', `${f(comp.amount)} for each unit sold`, x.qty, x.qty.mul(comp.amount), 'sales')
            else if (x.sale.kind === 'invoice' && x.sold && x.sales.gt(0)) give(i, 'fixed', `${f(comp.amount)} for each invoice`, D(1), D(comp.amount).mul(x.weight), 'sales')
          }); break
        case 'product':
          work.forEach((x, i) => {
            const rows = x.lines.map(l => {
              const r = comp.rates.find(z => z.by === 'item' && fold(z.id) === fold(l.sku)) ?? comp.rates.filter(z => z.by === 'category' && catAt(z.id, l) >= 0).sort((a, b) => catAt(a.id, l) - catAt(b.id, l))[0] ?? comp.rates.find(z => z.by === 'brand' && fold(z.id) === fold(l.brand))
              const all = sum(x.lines, y => y.net), b = comp.basis === 'sales' ? (x.sold ? l.net.mul(x.weight) : zero) : comp.basis === 'profit' ? (x.sold ? l.profit.minus(overheadOf(c, x.sale, l)).mul(x.weight) : zero) : all.isZero() ? zero : x.collected.mul(l.net).div(all)
              const amount = !r ? b.mul(comp.otherwise ?? 0).div(100) : r.pay === 'unit' ? (x.sold ? l.qty.mul(x.weight).mul(r.rate) : zero) : b.mul(r.rate).div(100)
              return { b, amount: comp.basis === 'profit' && x.sale.kind === 'invoice' ? Decimal.max(0, amount) : amount }
            })
            give(i, 'product', `Item, category and brand rates on ${label[comp.basis]}`, sum(rows, r => r.b), sum(rows, r => r.amount), comp.basis, rows.map(r => r.amount.abs()))
          }); break
        case 'slab': {
          const total = paidOnTot[comp.basis], measure = comp.measure === 'amount' ? total : comp.measure === 'quantity' ? tot.quantity : achieved ?? zero
          const amount = slabAmount(comp.slabs, comp.mode, comp.pay, measure, total, tot.quantity)
          const what = comp.measure === 'amount' ? label[comp.basis] : comp.measure === 'quantity' ? 'quantity sold' : 'target achieved'
          share('slab', `${comp.mode === 'flat' ? 'Flat' : 'Progressive'} slabs on ${what}`, amount, comp.basis, x => comp.pay === 'unit' ? x.qty : base(x, comp.basis)); break
        }
        case 'target': {
          const metric = c.target!.metric, b: Basis = metric === 'quantity' ? 'sales' : metric
          if (!achieved || achieved.lt(comp.reach)) { notes.push(`${achieved ? achieved.toFixed(1) : 0}% of the target is reached; commission starts at ${f(comp.reach)}%`); break }
          const by = (x: Work) => base(x, b)
          if (comp.pay === 'amount') share('target', `Target reached (${achieved.toFixed(1)}%)`, D(comp.amount), b, by)
          else { const on = comp.on === 'above' ? Decimal.max(0, tot[metric].minus(target!)).mul(metric === 'profit' && tot.profit.gt(0) ? Decimal.max(0, net).div(tot.profit) : 1) : paidOnTot[b]; share('target', `${f(comp.rate!)}% ${comp.on === 'above' ? 'above target' : 'for reaching target'} (${achieved.toFixed(1)}%)`, on.mul(comp.rate!).div(100), b, by) }
        }
      }
      // the most one salesman can earn in the period: everything is scaled down by the same share
      const all = sum(totals, x => x), cap = c.maxCommission === null ? null : D(c.maxCommission), k = cap && all.gt(cap) ? cap.div(all) : D(1)
      if (cap && all.gt(cap)) notes.push(`Kept to the most of ${f(cap)}; ${r2(all).toFixed(2)} was earned`)
      // what is worked out for the whole period (slabs, targets, the cap) comes to exactly that in fils
      const whole = k.lt(1) || (all.gt(0) && (!!ran || c.components.some(x => x.method === 'slab' || x.method === 'target')))
      const amounts = whole ? spread(k.lt(1) ? cap! : all, totals) : totals.map(x => r2(x))
      const after = ran && c.release.on === 'logic' ? releases(rule!, version, sellerId, period, books, policy) : null
      const kept = after ? after.reduce((s, x) => s.mul(D(1).minus(x.share)), D(1)) : zero
      const said: LogicDetail | undefined = ran ? { earned: rule!.earned, share: rule!.share ?? '', total: sum(amounts, x => x).toFixed(2), steps: ran.steps.map((s, i) => ({ name: s.name, unit: s.unit, text: rule!.steps[i]!.text, value: s.value.toDecimalPlaces(6).toString() })), figures: ran.figures.map(x => ({ ...x, value: x.value.toDecimalPlaces(6).toString() })), releases: (after ?? []).map(x => ({ start: x.start, end: x.end, share: x.share.toDecimalPlaces(6).toString(), ...(x.on ? { on: x.on } : {}) })) } : undefined
      const targetReached = achieved !== null && c.release.reach !== null && achieved.gte(c.release.reach)
      // someone named in the shares who also made the sale has one row, with both shares
      const parted = new Map<string, Decimal>()
      for (const x of c.sharing.length ? c.sharing : [{ userId: 'seller', percent: '100' }]) { const id = x.userId === 'seller' ? sellerId : x.userId; parted.set(id, (parted.get(id) ?? zero).plus(x.percent)) }
      const people = [...parted].map(([userId, percent]) => ({ userId, percent }))
      // with a calculation day nothing is released before it, and from then on what is paid counts as of the last such day; a test shows it as it stands
      const calc = calcOn(c, period), asOf = !calc ? null : calc <= w.today ? lastDay(w.today, c.release.calcDay!) : w.until ? w.today : null, early = !!calc && !asOf
      work.forEach((x, i) => {
        const amount = amounts[i]!, s = x.sale
        if (amount.isZero() && x.collected.isZero() && x.lines.every(l => l.net.isZero() && l.qty.isZero())) return
        const got = asOf ? sum(s.money.filter(m => m.date <= asOf), m => m.amount) : s.paid
        const paid = s.due.gt(0) ? Decimal.min(1, Decimal.max(0, got.div(s.due))) : D(1), full = got.gte(s.due.minus('0.005'))
        // money already collected needs no second share for the part that is paid
        const total = totals[i]!, moneyPart = total.isZero() ? zero : fromMoney[i]!.div(total)
        const ratio = early ? zero : after ? D(1).minus(kept) : s.kind === 'credit' || s.kind === 'period' ? D(1) : c.release.on === 'partial' ? moneyPart.plus(D(1).minus(moneyPart).mul(paid)) : c.release.on === 'full' ? (full ? D(1) : zero) : c.release.on === 'target' ? (targetReached ? D(1) : zero) : D(1)
        const window = c.conditions.paidWithin !== null && s.kind === 'invoice' && !full
        // paid since the last calculation day: it is counted on the next one
        const later = !!asOf && s.paid.gt(got) && (window || c.release.on === 'partial' || c.release.on === 'full')
        // the day it was released on: the first calculation day after what released it
        const shared = after?.filter(z => z.share.gt(0)).at(-1)?.on, lastPaid = c.release.on === 'partial' || c.release.on === 'full' ? s.money.reduce((a, m) => (m.date > a && (!asOf || m.date <= asOf) ? m.date : a), period.end) : period.end
        const on = !calc ? null : later && ratio.isZero() ? nextDay(w.today, c.release.calcDay!) : shared ?? (lastPaid < calc ? calc : nextDay(dayBefore(lastPaid), c.release.calcDay!)), pays = on && payOn(c, on)
        const waits = early || (later && ratio.lt(1)) || (later && window) ? 'day' : after && !window ? (ratio.lt(1) ? (after.length ? 'rule' : 'period') : '') : window || (ratio.lt(1) && (c.release.on === 'partial' || c.release.on === 'full')) ? 'payment' : ratio.lt(1) ? 'target' : c.release.on === 'approval' ? 'approval' : ''
        const each = spread(amount, people.map(q => q.percent))
        // the lines' own commission adds up to the document's
        const lineAmounts = spread(amount, x.lines.map(l => (byLine[i]!.get(l.no) ?? zero).abs()))
        people.forEach((q, n) => {
          const part = q.percent.div(100), mine = each[n]!, split = spread(mine, lineAmounts.map(v => v.abs()))
          earned.push({
            policyId: policy.id, version: version.no, period, userId: q.userId, sellerId, kind: s.kind, ref: s.id, no: s.no, date: s.date, customerId: s.customerId, branchId: s.branchId,
            // the sale's own figures are the seller's: a share of the commission is not a second sale
            sales: q.userId === sellerId ? r2(x.sales) : zero, profit: q.userId === sellerId ? r2(x.profit) : zero, collected: q.userId === sellerId ? r2(x.collected) : zero, qty: q.userId === sellerId ? x.qty.toDecimalPlaces(4) : zero,
            calculated: mine, released: window ? zero : r2(mine.mul(ratio)), waits, currency: s.currency, rate: s.rate, share: q.percent.toString(), credit: x.weight.mul(100).toString(), paidPct: paid.mul(100).toFixed(2), ...(said ? { logic: said } : {}), ...(on ? { calcOn: on } : {}), ...(pays ? { payOn: pays } : {}), ...(c.overhead && !x.over.isZero() && q.userId === sellerId ? { overhead: { ...c.overhead, amount: r2(x.over).toFixed(2) } } : {}),
            parts: parts[i]!.map(z => ({ ...z, amount: D(z.amount).mul(k).mul(part).toFixed(2) })),
            lines: x.lines.map((l, j) => ({ no: l.no, sku: l.sku, name: l.name, category: l.category, brand: l.brand, qty: x.sold ? l.qty.mul(x.weight).toString() : '0', sales: !x.sold ? '0.00' : r2(l.net.mul(x.weight)).toFixed(2), profit: !x.sold ? '0.00' : r2(l.profit.mul(x.weight)).toFixed(2), amount: split[j]!.toFixed(2) })),
          })
        })
      })
      summaries.push({ policyId: policy.id, version: version.no, period, sellerId, sales: r2(tot.sales), profit: r2(tot.profit), collected: r2(tot.collection), qty: tot.quantity, target: target?.gt(0) ? target : null, achieved, commission: sum(amounts, x => x), notes, ...(said ? { logic: said } : {}) })
    }
  }
  return { earned, summaries, skipped }
}
