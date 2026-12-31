import { z } from 'zod'
import { nextDay, paidOn } from '../../../src/lib/commissionDays.js'
import { Decimal, D, parseDec } from '../money.js'
import { AFTER_OVERHEAD, compile, LogicZ, needsTarget, type OwnFigure } from './logic.js'

/* Sales Commission Management (28 Dec): what a commission policy holds. Every rate, target, slab and condition is data a company
   types in on the Commission Policies screen; nothing about one company's commission is written in the code. */

const dec = (field: string, o: { min?: string; max?: string; dp?: number } = {}) => z.union([z.string(), z.number()]).transform((v, ctx) => {
  try { return parseDec(v, field, { min: o.min ?? 0, max: o.max ?? '999999999', dp: o.dp ?? 2 }).toString() } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message + '.' }); return z.NEVER }
})
const pct = (field: string) => dec(field, { max: '100', dp: 4 })
/** An amount that may be left empty. */
const maybe = <T extends z.ZodTypeAny>(x: T) => z.preprocess(v => (v === '' || v === undefined ? null : v), x.nullable())
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the date.').refine(v => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, 'Enter a real date.')

/** What a rate is taken on. */
export const BASES = ['sales', 'profit', 'collection'] as const
export type Basis = typeof BASES[number]
export const METRICS = ['sales', 'profit', 'collection', 'quantity'] as const
export type Metric = typeof METRICS[number]

export const SlabZ = z.object({ from: dec('Slab from', { dp: 4 }), to: maybe(dec('Slab to', { dp: 4 })), rate: dec('Slab rate', { dp: 4 }) })
export type Slab = z.infer<typeof SlabZ>

export const ComponentZ = z.discriminatedUnion('method', [
  z.object({ method: z.literal('sales'), rate: pct('Commission %') }),
  z.object({ method: z.literal('profit'), rate: pct('Commission %'), losses: z.boolean().default(false) }),
  z.object({ method: z.literal('collection'), rate: pct('Commission %') }),
  z.object({ method: z.literal('target'), reach: dec('Target to reach', { max: '1000', dp: 2 }), pay: z.enum(['rate', 'amount']), rate: maybe(pct('Commission %')), amount: maybe(dec('Fixed amount')), on: z.enum(['all', 'above']).default('all') }),
  z.object({ method: z.literal('slab'), measure: z.enum(['amount', 'quantity', 'achievement']), mode: z.enum(['progressive', 'flat']), basis: z.enum(BASES), pay: z.enum(['rate', 'unit', 'amount']).default('rate'), slabs: z.array(SlabZ).min(1, 'Add at least one slab.').max(50) }),
  z.object({ method: z.literal('fixed'), per: z.enum(['invoice', 'quantity']), amount: dec('Fixed amount', { dp: 4 }) }),
  z.object({ method: z.literal('product'), basis: z.enum(BASES), otherwise: maybe(pct('Rate for everything else')), rates: z.array(z.object({ by: z.enum(['item', 'category', 'brand']), id: z.string().trim().min(1, 'Choose the item, category or brand.').max(200), pay: z.enum(['rate', 'unit']).default('rate'), rate: dec('Rate', { dp: 4 }) })).min(1, 'Add at least one item, category or brand.').max(500) }),
])
export type Component = z.infer<typeof ComponentZ>

const ids = z.array(z.string().trim().min(1).max(200)).max(1000).default([]).transform(v => [...new Set(v)])
const ConfigShape = z.object({
  description: z.string().trim().max(1000).default(''),
  components: z.array(ComponentZ).max(8),
  /** Custom logic (31 Dec): the company's own steps, in place of the methods above. */
  logic: LogicZ.nullable().default(null),
  /** What running the company costs (31 Dec), as a share of the sales, the cost or the gross profit: taken off the profit before commission. */
  overhead: z.object({ of: z.enum(['sales', 'cost', 'profit']), percent: pct('Overhead %') }).nullable().default(null),
  /** Each list empty: all of them. */
  scope: z.object({ branches: ids, salesmen: ids, teams: ids, customers: ids, customerGroups: ids, items: ids, categories: ids, brands: ids }),
  frequency: z.enum(['monthly', 'quarterly', 'annually']),
  /** The target of target commission, of slabs by achievement, and of release on target. */
  target: z.object({ source: z.enum(['policy', 'targets']), metric: z.enum(METRICS), amount: maybe(dec('Target', { dp: 2 })) }).nullable().default(null),
  minMargin: maybe(dec('Minimum margin %', { max: '100', dp: 2 })),
  minSales: maybe(dec('Minimum sales')),
  maxCommission: maybe(dec('Most commission')),
  release: z.object({ on: z.enum(['invoice', 'partial', 'full', 'target', 'approval', 'logic']), reach: maybe(dec('Target to reach', { max: '1000', dp: 2 })),
    /** The day of the month (31 Dec) on which the period before is worked out, with what is paid and overdue as of that day; empty: at once, as things happen. */
    calcDay: maybe(z.coerce.number().int('The calculation day is a day of the month, 1 to 31.').min(1, 'The calculation day is a day of the month, 1 to 31.').max(31, 'The calculation day is a day of the month, 1 to 31.')),
    /** The day of the month it is paid on, on or after the calculation day. */
    payDay: maybe(z.coerce.number().int('The payment day is a day of the month, 1 to 31.').min(1, 'The payment day is a day of the month, 1 to 31.').max(31, 'The payment day is a day of the month, 1 to 31.')) }),
  allowOthers: z.boolean().default(false),
  /** Who gets the commission; empty: the salesman who sold. 'seller' stands for that salesman. */
  sharing: z.array(z.object({ userId: z.string().min(1, 'Choose the salesman.').max(80), percent: dec('Share %', { max: '100', dp: 3 }) })).max(20).default([]),
  conditions: z.object({
    till: z.boolean().default(false),
    maxDiscount: maybe(dec('Largest discount %', { max: '100', dp: 2 })),
    paidWithin: maybe(z.coerce.number().int('Whole days only.').min(0).max(3650)),
    minInvoice: maybe(dec('Smallest invoice')),
    newCustomers: z.boolean().default(false),
    oldInvoices: z.boolean().default(false),
  }),
})
export const ConfigZ = ConfigShape.superRefine((c, ctx) => { if (!c.components.length && !c.logic) ctx.addIssue({ code: 'custom', path: ['components'], message: 'Choose how commission is worked out.' }) })
/** The logic as the policy uses it: the share released counts only when the policy releases by it. */
export const logicOf = (c: Config) => c.logic && { ...c.logic, share: c.release.on === 'logic' ? c.logic.share : null }
export type Config = z.infer<typeof ConfigZ>
export const PolicyZ = z.object({
  name: z.string().trim().min(2, 'Give the policy a name.').max(120),
  priority: z.coerce.number().int('Priority is a whole number.').min(1, 'Priority starts at 1.').max(9999),
  effectiveFrom: day, effectiveTo: maybe(day), config: ConfigZ,
})
export type PolicyIn = z.infer<typeof PolicyZ>

/** What is wrong with a grid of slabs, each in words a client reads: gaps, overlaps, wrong ends and rates. */
export function slabProblems(slabs: Slab[], pay: 'rate' | 'unit' | 'amount' = 'rate'): string[] {
  const out: string[] = [], n = (v: string) => D(v).toString().replace(/\B(?=(\d{3})+(?!\d)(?=\.|$))/g, ',')
  if (!slabs.length) return ['Add at least one slab.']
  const at = slabs.map((s, i) => ({ ...s, i: i + 1 })).sort((a, b) => D(a.from).cmp(b.from) || a.i - b.i)
  for (const s of at) {
    if (s.to !== null && !D(s.to).gt(s.from)) out.push(`Slab ${s.i}: "to" must be more than "from".`)
    if (pay === 'rate' && D(s.rate).gt(100)) out.push(`Slab ${s.i}: the rate cannot be more than 100%.`)
    if (D(s.rate).lt(0)) out.push(`Slab ${s.i}: the rate cannot be below zero.`)
  }
  if (!D(at[0]!.from).isZero()) out.push(`The first slab must start at 0; ${n(at[0]!.from)} leaves everything below it without a rate.`)
  for (let k = 1; k < at.length; k++) {
    const a = at[k - 1]!, b = at[k]!
    if (a.to === null) out.push(`Slabs ${a.i} and ${b.i} overlap: slab ${a.i} has no upper limit.`)
    else if (D(b.from).lt(a.to)) out.push(`Slabs ${a.i} and ${b.i} overlap between ${n(b.from)} and ${n(Decimal.min(a.to, b.to ?? a.to).toString())}.`)
    else if (D(b.from).gt(a.to)) out.push(`Nothing covers ${n(a.to)} to ${n(b.from)}. Add a slab or change the limits.`)
  }
  if (at.at(-1)!.to !== null) out.push(`Nothing covers more than ${n(at.at(-1)!.to!)}. Leave the last "to" empty for no upper limit.`)
  return out
}

/** Everything that stops a policy from being used, beyond the shape of each field. */
export function policyProblems(p: PolicyIn, own: OwnFigure[] = []): string[] {
  const out: string[] = [], c = p.config
  if (p.effectiveTo && p.effectiveTo < p.effectiveFrom) out.push('The end date is before the start date.')
  let wantsTarget = false
  for (const x of c.components) {
    if (x.method === 'slab') {
      out.push(...slabProblems(x.slabs, x.pay))
      if (x.measure === 'achievement') wantsTarget = true
      if (x.pay === 'amount' && x.mode === 'progressive') out.push('A fixed amount for a slab needs flat slabs.')
    }
    if (x.method === 'target') {
      wantsTarget = true
      if (x.pay === 'rate' && x.rate === null) out.push('Enter the commission % paid when the target is reached.')
      if (x.pay === 'amount' && x.amount === null) out.push('Enter the amount paid when the target is reached.')
      if (x.pay === 'rate' && c.target?.metric === 'quantity' && x.on === 'above') out.push('On a quantity target, pay on all sales.')
    }
    if (x.method === 'product') {
      const seen = new Set<string>()
      for (const r of x.rates) {
        const k = `${r.by}:${r.id.toLowerCase()}`
        if (seen.has(k)) out.push(`${r.id} is listed twice.`)
        seen.add(k)
        if (r.pay === 'rate' && D(r.rate).gt(100)) out.push(`${r.id}: the rate cannot be more than 100%.`)
      }
    }
  }
  if (c.logic) {
    if (c.components.length) out.push('Use the ready-made methods or custom logic, not both.')
    const r = compile(logicOf(c)!, own)
    out.push(...r.problems.map(x => x.step === null ? x.text : `Step ${x.step + 1}, ${c.logic!.steps[x.step]!.name}: ${x.text}`))
    if (c.release.on === 'logic' && !c.logic.share) out.push('Choose the step that says how much is released.')
    if (r.ok && needsTarget(r.ok.uses)) wantsTarget = true
    if (c.conditions.oldInvoices) out.push('Payments on older invoices count only for a policy on money collected.')
  } else if (c.release.on === 'logic') out.push('Only custom logic can say how much is released.')
  if (c.release.on === 'target') { wantsTarget = true; if (c.release.reach === null || !D(c.release.reach).gt(0)) out.push('Enter how much of the target must be reached before commission is released.') }
  if (c.overhead && !D(c.overhead.percent).gt(0)) out.push('Enter the overhead %, above zero.')
  if (c.overhead && c.logic) { const uses = compile(logicOf(c)!, own).ok?.uses; if (uses && !AFTER_OVERHEAD.some(x => uses.has(x))) out.push('The steps do not take the overhead off. Use "Profit after overhead" in place of "Gross profit".') }
  if (c.release.payDay && !c.release.calcDay) out.push('Choose the calculation day before the payment day.')
  if (wantsTarget) {
    if (!c.target) out.push('Set the target.')
    else if (c.target.source === 'policy' && (c.target.amount === null || !D(c.target.amount).gt(0))) out.push('Enter the target, above zero.')
  }
  if (c.sharing.length) {
    const sum = c.sharing.reduce((s, x) => s.plus(x.percent), D(0))
    if (!sum.eq(100)) out.push(`The shares come to ${sum.toString()}%. They must come to 100%.`)
    if (new Set(c.sharing.map(x => x.userId)).size !== c.sharing.length) out.push('The same person is listed twice in the shares.')
    if (c.sharing.some(x => !D(x.percent).gt(0))) out.push('Every share must be above zero.')
  }
  return out
}

export type Frequency = Config['frequency']
export interface Period { start: string; end: string }
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10)
/** The month, quarter or year a day falls in. */
export function periodOf(date: string, f: Frequency): Period {
  const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7)) - 1
  const len = f === 'monthly' ? 1 : f === 'quarterly' ? 3 : 12, a = Math.floor(m / len) * len
  return { start: iso(y, a, 1), end: iso(y, a + len, 0) }
}
/* ---------------- calculation day and payment day (31 Dec) ---------------- */
/** The day a period is worked out on, and null for a policy without one. */
export const calcOn = (c: Config, p: Period) => (c.release.calcDay ? nextDay(p.end, c.release.calcDay) : null)
/** The day what was worked out on `calc` is paid. */
export const payOn = (c: Config, calc: string) => (!c.release.payDay ? null : paidOn(calc, c.release.payDay))
