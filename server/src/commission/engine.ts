import { Decimal, D, r2 } from '../money.js'
import { periodOf, type Basis, type Component, type Config, type Metric, type Period, type Slab } from './policy.js'

/* The calculation of commission: figures in, figures out. It reads and writes nothing, so the same code works out real commission,
   the simulator's figures and the tests. A sale is given as it stands now (what was returned, what is paid), and commission is
   always worked out from that, never by adding and taking away events. That is why a return, a bounced cheque or a deleted
   invoice needs no rule of its own: the figure changes, and only the difference to what was approved goes for approval. */

export interface SaleLine { no: number; sku: string; name: string; category: string; brand: string; qty: Decimal; net: Decimal; profit: Decimal
  /** The categories the item is filed under, the closest first: a rate on a main category covers everything below it. */ cats?: string[] }
export interface Money { date: string; no: string; amount: Decimal }
export interface Sale {
  kind: 'invoice' | 'credit'; id: string; no: string; date: string; branchId: string; customerId: string; customer: string; groupId: string | null
  currency: string; rate: string
  /** The net amount of the whole document before VAT and after returns, and what is left to pay in all (VAT included). */
  net: Decimal; due: Decimal; paid: Decimal; money: Money[]
  discountPct: Decimal; till: boolean; newCustomer: boolean
  sellers: { userId: string; percent: string }[]
  lines: SaleLine[]
}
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
}
export interface EarnedLine { no: number; sku: string; name: string; category: string; brand: string; qty: string; sales: string; profit: string; amount: string }
export interface EarnedPart { method: Component['method']; label: string; base: string; amount: string }
export interface Earned {
  policyId: string; version: number; period: Period; userId: string; sellerId: string; kind: Sale['kind']; ref: string; no: string; date: string; customerId: string; branchId: string
  sales: Decimal; profit: Decimal; collected: Decimal; qty: Decimal; calculated: Decimal; released: Decimal; waits: string
  parts: EarnedPart[]; lines: EarnedLine[]; currency: string; rate: string; share: string; credit: string; paidPct: string
}
export interface Summary { policyId: string; version: number; period: Period; sellerId: string; sales: Decimal; profit: Decimal; collected: Decimal; qty: Decimal; target: Decimal | null; achieved: Decimal | null; commission: Decimal; notes: string[] }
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

interface Work { sale: Sale; weight: Decimal; lines: SaleLine[]; /** sold in this period, not only paid in it */ sold: boolean; sales: Decimal; profit: Decimal; qty: Decimal; collected: Decimal }

const has = (list: string[], v: string | null) => !list.length || (v !== null && list.includes(v))
const fold = (s: string) => s.trim().toLowerCase()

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
      const early = sale.date < at.effectiveFrom && c.conditions.oldInvoices && c.components.every(x => x.method === 'collection')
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
        if (!x) b.work.push(x = { sale, weight, lines, sold: false, sales: zero, profit: zero, qty: zero, collected: zero })
        x.collected = x.collected.plus(collected)
        if (sold) { x.sold = true; x.sales = sum(lines, l => l.net).mul(weight); x.profit = sum(lines, l => l.profit).mul(weight); x.qty = sum(lines, l => l.qty).mul(weight) }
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

    for (const [sellerId, periods] of books) for (const { period, version, work } of periods.values()) {
      const c = version.config, notes: string[] = []
      const tot = { sales: sum(work, x => x.sales), profit: sum(work, x => x.profit), collection: sum(work, x => x.collected), quantity: sum(work, x => x.qty) }
      const target = !c.target ? null : c.target.source === 'policy' ? D(c.target.amount) : w.targetOf(sellerId, c.target.metric, period)
      const achieved = target?.gt(0) ? tot[c.target!.metric].div(target).mul(100) : null
      const base = (x: Work, b: Basis) => b === 'sales' ? x.sales : b === 'profit' ? x.profit : x.collected
      const totals: Decimal[] = work.map(() => zero), parts: EarnedPart[][] = work.map(() => []), byLine: Map<number, Decimal>[] = work.map(() => new Map()), fromMoney: Decimal[] = work.map(() => zero)
      const give = (i: number, method: Component['method'], label: string, b: Decimal, amount: Decimal, basis: Basis, perLine?: Decimal[]) => {
        if (amount.isZero()) return
        if (basis === 'collection') fromMoney[i] = fromMoney[i]!.plus(amount)
        totals[i] = totals[i]!.plus(amount); parts[i]!.push({ method, label, base: r2(b).toFixed(2), amount: amount.toFixed(4) })
        const x = work[i]!, ws = perLine ?? x.lines.map(l => (basis === 'profit' && x.profit.gt(0) ? Decimal.max(0, l.profit) : l.net.abs())), all = sum(ws, v => v)
        x.lines.forEach((l, k) => byLine[i]!.set(l.no, (byLine[i]!.get(l.no) ?? zero).plus(all.isZero() ? amount.div(x.lines.length) : amount.mul(ws[k]!).div(all))))
      }
      /** An amount for the whole period, given to its sales by what each brought. */
      const share = (method: Component['method'], label: string, amount: Decimal, basis: Basis, by: (x: Work) => Decimal) => {
        const ws = work.map(by), all = sum(ws, v => v)
        if (all.isZero()) return
        work.forEach((_, i) => give(i, method, label, ws[i]!, amount.mul(ws[i]!).div(all), basis))
      }
      const enough = c.minSales === null || tot.sales.gte(c.minSales)
      if (!enough) notes.push(`Sales of ${r2(tot.sales).toFixed(2)} are below the minimum of ${f(c.minSales!)}`)
      if (c.target && !target?.gt(0)) notes.push('No target is set for this period')
      if (enough) for (const comp of c.components) switch (comp.method) {
        case 'sales': case 'collection':
          work.forEach((x, i) => { const b = base(x, comp.method as Basis); give(i, comp.method, `${f(comp.rate)}% of ${LABEL[comp.method as Basis]}`, b, b.mul(comp.rate).div(100), comp.method as Basis) }); break
        case 'profit':
          work.forEach((x, i) => { const b = comp.losses || x.sale.kind === 'credit' ? x.profit : Decimal.max(0, x.profit); give(i, 'profit', `${f(comp.rate)}% of gross profit`, b, b.mul(comp.rate).div(100), 'profit') }); break
        case 'fixed':
          work.forEach((x, i) => {
            if (comp.per === 'quantity') give(i, 'fixed', `${f(comp.amount)} for each unit sold`, x.qty, x.qty.mul(comp.amount), 'sales')
            else if (x.sale.kind === 'invoice' && x.sold && x.sales.gt(0)) give(i, 'fixed', `${f(comp.amount)} for each invoice`, D(1), D(comp.amount).mul(x.weight), 'sales')
          }); break
        case 'product':
          work.forEach((x, i) => {
            const rows = x.lines.map(l => {
              const r = comp.rates.find(z => z.by === 'item' && fold(z.id) === fold(l.sku)) ?? comp.rates.filter(z => z.by === 'category' && catAt(z.id, l) >= 0).sort((a, b) => catAt(a.id, l) - catAt(b.id, l))[0] ?? comp.rates.find(z => z.by === 'brand' && fold(z.id) === fold(l.brand))
              const all = sum(x.lines, y => y.net), b = comp.basis === 'sales' ? (x.sold ? l.net.mul(x.weight) : zero) : comp.basis === 'profit' ? (x.sold ? l.profit.mul(x.weight) : zero) : all.isZero() ? zero : x.collected.mul(l.net).div(all)
              const amount = !r ? b.mul(comp.otherwise ?? 0).div(100) : r.pay === 'unit' ? (x.sold ? l.qty.mul(x.weight).mul(r.rate) : zero) : b.mul(r.rate).div(100)
              return { b, amount: comp.basis === 'profit' && x.sale.kind === 'invoice' ? Decimal.max(0, amount) : amount }
            })
            give(i, 'product', `Item, category and brand rates on ${LABEL[comp.basis]}`, sum(rows, r => r.b), sum(rows, r => r.amount), comp.basis, rows.map(r => r.amount.abs()))
          }); break
        case 'slab': {
          const total = tot[comp.basis], measure = comp.measure === 'amount' ? total : comp.measure === 'quantity' ? tot.quantity : achieved ?? zero
          const amount = slabAmount(comp.slabs, comp.mode, comp.pay, measure, total, tot.quantity)
          const what = comp.measure === 'amount' ? LABEL[comp.basis] : comp.measure === 'quantity' ? 'quantity sold' : 'target achieved'
          share('slab', `${comp.mode === 'flat' ? 'Flat' : 'Progressive'} slabs on ${what}`, amount, comp.basis, x => comp.pay === 'unit' ? x.qty : base(x, comp.basis)); break
        }
        case 'target': {
          const metric = c.target!.metric, b: Basis = metric === 'quantity' ? 'sales' : metric
          if (!achieved || achieved.lt(comp.reach)) { notes.push(`${achieved ? achieved.toFixed(1) : 0}% of the target is reached; commission starts at ${f(comp.reach)}%`); break }
          const by = (x: Work) => base(x, b)
          if (comp.pay === 'amount') share('target', `Target reached (${achieved.toFixed(1)}%)`, D(comp.amount), b, by)
          else { const on = comp.on === 'above' ? Decimal.max(0, tot[metric].minus(target!)) : tot[b]; share('target', `${f(comp.rate!)}% ${comp.on === 'above' ? 'above target' : 'for reaching target'} (${achieved.toFixed(1)}%)`, on.mul(comp.rate!).div(100), b, by) }
        }
      }
      // the most one salesman can earn in the period: everything is scaled down by the same share
      const all = sum(totals, x => x), cap = c.maxCommission === null ? null : D(c.maxCommission), k = cap && all.gt(cap) ? cap.div(all) : D(1)
      if (cap && all.gt(cap)) notes.push(`Kept to the most of ${f(cap)}; ${r2(all).toFixed(2)} was earned`)
      // what is worked out for the whole period (slabs, targets, the cap) comes to exactly that in fils
      const whole = k.lt(1) || (all.gt(0) && c.components.some(x => x.method === 'slab' || x.method === 'target'))
      const amounts = whole ? spread(k.lt(1) ? cap! : all, totals) : totals.map(x => r2(x))
      const targetReached = achieved !== null && c.release.reach !== null && achieved.gte(c.release.reach)
      // someone named in the shares who also made the sale has one row, with both shares
      const parted = new Map<string, Decimal>()
      for (const x of c.sharing.length ? c.sharing : [{ userId: 'seller', percent: '100' }]) { const id = x.userId === 'seller' ? sellerId : x.userId; parted.set(id, (parted.get(id) ?? zero).plus(x.percent)) }
      const people = [...parted].map(([userId, percent]) => ({ userId, percent }))
      work.forEach((x, i) => {
        const amount = amounts[i]!, s = x.sale
        if (amount.isZero() && x.collected.isZero() && x.lines.every(l => l.net.isZero() && l.qty.isZero())) return
        const paid = s.due.gt(0) ? Decimal.min(1, Decimal.max(0, s.paid.div(s.due))) : D(1), full = s.paid.gte(s.due.minus('0.005'))
        // money already collected needs no second share for the part that is paid
        const total = totals[i]!, moneyPart = total.isZero() ? zero : fromMoney[i]!.div(total)
        const ratio = s.kind === 'credit' ? D(1) : c.release.on === 'partial' ? moneyPart.plus(D(1).minus(moneyPart).mul(paid)) : c.release.on === 'full' ? (full ? D(1) : zero) : c.release.on === 'target' ? (targetReached ? D(1) : zero) : D(1)
        const window = c.conditions.paidWithin !== null && s.kind === 'invoice' && !full
        const waits = window || (ratio.lt(1) && (c.release.on === 'partial' || c.release.on === 'full')) ? 'payment' : ratio.lt(1) ? 'target' : c.release.on === 'approval' ? 'approval' : ''
        const each = spread(amount, people.map(q => q.percent))
        // the lines' own commission adds up to the document's
        const lineAmounts = spread(amount, x.lines.map(l => (byLine[i]!.get(l.no) ?? zero).abs()))
        people.forEach((q, n) => {
          const part = q.percent.div(100), mine = each[n]!, split = spread(mine, lineAmounts.map(v => v.abs()))
          earned.push({
            policyId: policy.id, version: version.no, period, userId: q.userId, sellerId, kind: s.kind, ref: s.id, no: s.no, date: s.date, customerId: s.customerId, branchId: s.branchId,
            // the sale's own figures are the seller's: a share of the commission is not a second sale
            sales: q.userId === sellerId ? r2(x.sales) : zero, profit: q.userId === sellerId ? r2(x.profit) : zero, collected: q.userId === sellerId ? r2(x.collected) : zero, qty: q.userId === sellerId ? x.qty.toDecimalPlaces(4) : zero,
            calculated: mine, released: window ? zero : r2(mine.mul(ratio)), waits, currency: s.currency, rate: s.rate, share: q.percent.toString(), credit: x.weight.mul(100).toString(), paidPct: paid.mul(100).toFixed(2),
            parts: parts[i]!.map(z => ({ ...z, amount: D(z.amount).mul(k).mul(part).toFixed(2) })),
            lines: x.lines.map((l, j) => ({ no: l.no, sku: l.sku, name: l.name, category: l.category, brand: l.brand, qty: x.sold ? l.qty.mul(x.weight).toString() : '0', sales: !x.sold ? '0.00' : r2(l.net.mul(x.weight)).toFixed(2), profit: !x.sold ? '0.00' : r2(l.profit.mul(x.weight)).toFixed(2), amount: split[j]!.toFixed(2) })),
          })
        })
      })
      summaries.push({ policyId: policy.id, version: version.no, period, sellerId, sales: r2(tot.sales), profit: r2(tot.profit), collected: r2(tot.collection), qty: tot.quantity, target: target?.gt(0) ? target : null, achieved, commission: sum(amounts, x => x), notes })
    }
  }
  return { earned, summaries, skipped }
}
