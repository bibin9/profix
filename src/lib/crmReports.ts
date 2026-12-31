/* CRM stage 2c: the rows behind the CRM reports (BRD CRM-13), one row for each record, so every figure on a report opens the
   records it was made from. Money is before VAT in the company's own currency, and sales are the invoices and credit notes of
   the books. Nothing is kept for these reports: they are worked out each time from the same records the CRM and Sales screens
   show, and a role limited to its own or its team's records gets the figures of those people only. */
import { NO } from './noName'
import type { Data, Deal, Quotation } from './types'
import { dealValue, quoteExpired, type Index } from './engine'
import { activities, campaigns, campaignStatus, dealTouched, leads, partyOf, relatedLabel, contacts, type Activity, type Campaign, type Lead } from './crm'
import { wonOn } from './crmplus'
import { stageLabel, stageProb } from './stages'
import { categoryName, hoursTaken, inTime, isLate, statusWord, tickets } from './tickets'
import { salesmanName, salesmenOf } from './trade'
import { profitLines, type ProfitLine } from '../reports/mis/profit'
import { addDays, daysBetween, round2, today } from './util'

export interface CrmFilter { from: string; to: string; asOf: string; branch: string; customer: string; sku: string; person?: string; /** the city of the customer, or of the lead before there is one */ city?: string }
export const NOBODY = NO.salesperson
const isAll = (v?: string) => !v || v === 'all'
const pct = (part: number, whole: number) => (whole ? part / whole : 0)
const sum = <T,>(a: T[], f: (x: T) => number) => round2(a.reduce((s, x) => s + f(x), 0))

/** The people this user may see in the CRM; null is everyone. */
export const scopePeople = (d: Data): Set<string> | null => (d.crmSetup && d.crmSetup.scope !== 'all' ? new Set(d.crmSetup.people.map(p => p.name)) : null)
const seesPerson = (d: Data) => { const s = scopePeople(d); return (name: string) => !s || s.has(name) }
/** Everyone who can stand on a CRM report, for its Salesperson filter. */
export function crmPeople(d: Data): string[] {
  const all = [...leads(d).map(x => x.owner), ...d.deals.map(x => x.owner), ...activities(d).map(x => x.owner), ...tickets(d).map(x => x.owner ?? ''), ...salesmenOf(d).filter(s => s.active).map(s => s.name), ...(d.crmSetup?.people ?? []).map(p => p.name)]
  const sees = seesPerson(d)
  return [...new Set(all)].filter(n => n && n !== 'Unassigned' && sees(n)).sort((a, b) => a.localeCompare(b))
}

const person = (name: string | undefined) => (!name || name === 'Unassigned' ? NOBODY : name)
/** A record with no branch belongs to every branch, as on the CRM lists. */
const inBranch = (f: CrmFilter, branchId: string | undefined) => isAll(f.branch) || !branchId || branchId === f.branch
const inCity = (f: CrmFilter, city: string | undefined) => isAll(f.city) || (city || NO.city) === f.city
const isCust = (f: CrmFilter, id: string | undefined) => isAll(f.customer) || id === f.customer
const custCity = (idx: Index, id: string | undefined) => (id ? idx.customers.get(id)?.city : undefined)
/** Every city a customer or a lead is in, for the Territory filter. */
export const crmCities = (d: Data): string[] => [...new Set([...d.customers.filter(c => !c.internal).map(c => c.city), ...leads(d).map(l => l.city)].map(c => c || NO.city))].sort((a, b) => a.localeCompare(b))
const byPerson = (f: CrmFilter, name: string) => isAll(f.person) || f.person === name
const dealBranch = (idx: Index, x: Deal) => x.branchId ?? (x.noStore ? undefined : idx.whs.get(x.wh)?.branchId)
const branchName = (idx: Index, id: string | undefined) => (id ? idx.branches.get(id)?.name ?? '' : 'All branches')
const custName = (idx: Index, id: string) => idx.customers.get(id)?.name ?? ''
const monthOf = (date: string) => date.slice(0, 7)

/** What a deal is worth, or only its lines of one item when the report is narrowed to that item. */
const dealWorth = (x: Deal, sku: string) => (isAll(sku) ? dealValue(x) : sum(x.lines.filter(l => l.sku === sku), l => l.qty * l.price))
const hasSku = (lines: { sku: string }[] | undefined, sku: string) => isAll(sku) || !!lines?.some(l => l.sku === sku)

/* ---------------- leads ---------------- */
export interface LeadRow {
  id: string; no: string; name: string; company: string; created: string; month: string; source: string; owner: string; branch: string; city: string; industry: string; campaign: string
  status: string; estValue: number; leads: 1; qualified: 0 | 1; converted: 0 | 1; days: number | null; firstTouch: number | null
  dealId?: string; dealNo: string; quoted: number; won: 0 | 1; wonValue: number
}
/** Leads by the day they came in, with what became of each of them until today. */
export function leadRows(idx: Index, f: CrmFilter): LeadRow[] {
  const d = idx.data, deals = new Map(d.deals.map(x => [x.id, x])), camp = new Map(campaigns(d).map(c => [c.id, c.name])), touch = new Map<string, string>()
  for (const a of activities(d)) if (a.related.kind === 'lead' && a.status === 'Done' && a.doneOn) { const t = touch.get(a.related.id); if (!t || a.doneOn < t) touch.set(a.related.id, a.doneOn) }
  return leads(d).filter(l => l.created >= f.from && l.created <= f.to && inBranch(f, l.branchId) && byPerson(f, person(l.owner)) && isCust(f, l.customerId) && inCity(f, l.city) && hasSku(l.items, f.sku)).map(l => {
    const deal = l.dealId ? deals.get(l.dealId) : undefined, first = touch.get(l.id), won = deal?.stage === 'Won'
    return { id: l.id, no: l.no, name: l.name, company: l.company, created: l.created, month: monthOf(l.created), source: l.source || NO.source, owner: person(l.owner), branch: branchName(idx, l.branchId), city: l.city || NO.city, industry: l.industry || NO.industry, campaign: (l.campaignId && camp.get(l.campaignId)) || 'No campaign',
      status: l.status, estValue: l.estValue, leads: 1, qualified: l.status === 'Qualified' || l.status === 'Converted' ? 1 : 0, converted: l.status === 'Converted' ? 1 : 0,
      days: l.convertedOn ? Math.max(0, daysBetween(l.created, l.convertedOn)) : null, firstTouch: first ? Math.max(0, daysBetween(l.created, first)) : null,
      ...(deal ? { dealId: deal.id } : {}), dealNo: deal?.no ?? '', quoted: deal?.quoteId ? dealValue(deal) : 0, won: won ? 1 : 0, wonValue: won ? dealValue(deal!) : 0 }
  })
}

/* ---------------- the funnel ---------------- */
export const FUNNEL_STEPS = ['Lead', 'Contacted', 'Qualified', 'Deal opened', 'Quoted', 'Won'] as const
export type FunnelStep = typeof FUNNEL_STEPS[number]
export interface FunnelRow { id: string; kind: 'lead' | 'deal'; no: string; title: string; date: string; month: string; owner: string; branch: string; source: string; start: number; reached: number; step: FunnelStep; state: 'Open' | 'Won' | 'Lost' | 'Not qualified'; value: number }
/** One row for each piece of business: a lead with the deal it became, or a deal that was opened without a lead. */
export function funnelRows(idx: Index, f: CrmFilter): FunnelRow[] {
  const d = idx.data, dealOf = new Map(d.deals.map(x => [x.id, x])), fromLead = new Set(leads(d).map(l => l.dealId).filter(Boolean))
  const spoken = new Set(activities(d).filter(a => a.related.kind === 'lead' && a.status === 'Done').map(a => a.related.id))
  const at = (x: Deal) => (x.stage === 'Won' ? 5 : x.quoteId || x.soId ? 4 : 3)
  const state = (x: Deal): FunnelRow['state'] => (x.stage === 'Won' ? 'Won' : x.stage === 'Lost' ? 'Lost' : 'Open')
  const row = (o: Omit<FunnelRow, 'step' | 'month'>): FunnelRow => ({ ...o, step: FUNNEL_STEPS[o.reached]!, month: monthOf(o.date) })
  const inRange = (day: string) => day >= f.from && day <= f.to
  const out: FunnelRow[] = []
  for (const l of leads(d)) {
    if (!inRange(l.created) || !inBranch(f, l.branchId) || !byPerson(f, person(l.owner)) || !isCust(f, l.customerId) || !inCity(f, l.city)) continue
    const deal = l.dealId ? dealOf.get(l.dealId) : undefined
    if (!hasSku([...(l.items ?? []), ...(deal?.lines ?? [])], f.sku)) continue
    const reached = deal ? at(deal) : l.status === 'Qualified' || l.status === 'Converted' ? 2 : l.status === 'Contacted' || spoken.has(l.id) ? 1 : 0
    out.push(row({ id: l.id, kind: 'lead', no: l.no, title: l.company || l.name, date: l.created, owner: person(l.owner), branch: branchName(idx, l.branchId), source: l.source || NO.source, start: 0, reached,
      state: deal ? state(deal) : l.status === 'Unqualified' ? 'Not qualified' : 'Open', value: deal ? dealValue(deal) : l.estValue }))
  }
  for (const x of d.deals) {
    const b = dealBranch(idx, x)
    if (fromLead.has(x.id) || x.leadId || !inRange(x.created) || !inBranch(f, b) || !byPerson(f, person(x.owner)) || !isCust(f, x.customerId) || !inCity(f, custCity(idx, x.customerId)) || !hasSku(x.lines, f.sku)) continue
    out.push(row({ id: x.id, kind: 'deal', no: x.no, title: x.title, date: x.created, owner: person(x.owner), branch: branchName(idx, b), source: x.source || NO.source, start: 3, reached: at(x), state: state(x), value: dealValue(x) }))
  }
  return out.sort((a, b) => b.date.localeCompare(a.date))
}
/** How many reached each step, how many of them started there, and how many of the step before came through. */
export function funnelSteps(rows: Pick<FunnelRow, 'start' | 'reached' | 'value'>[]) {
  return FUNNEL_STEPS.map((step, i) => {
    const here = rows.filter(r => r.start <= i && r.reached >= i), before = rows.filter(r => r.start < i && r.reached >= i - 1)
    return { step, count: here.length, started: rows.filter(r => r.start === i).length, through: i && before.length ? pct(before.filter(r => r.reached >= i).length, before.length) : null, value: sum(here, r => r.value) }
  })
}

/* ---------------- deals ---------------- */
export const AGE_BANDS = ['Up to 30 days', '31 to 60 days', '61 to 90 days', 'Over 90 days'] as const
export const ageBand = (days: number) => AGE_BANDS[days <= 30 ? 0 : days <= 60 ? 1 : days <= 90 ? 2 : 3]!
export interface DealAgeRow { id: string; no: string; title: string; customerId: string; customer: string; city: string; owner: string; branch: string; stage: string; created: string; days: number; inStage: number; quiet: number; close: string; late: number; band: string; value: number; weighted: number }
/** Open deals today: how long each has been open, in its stage and without anything happening. */
export function dealAgeRows(idx: Index, f: CrmFilter, on = today()): DealAgeRow[] {
  const d = idx.data
  return d.deals.filter(x => x.stage !== 'Won' && x.stage !== 'Lost' && inBranch(f, dealBranch(idx, x)) && byPerson(f, person(x.owner)) && isCust(f, x.customerId) && inCity(f, custCity(idx, x.customerId)) && hasSku(x.lines, f.sku)).map(x => {
    const days = Math.max(0, daysBetween(x.created, on)), since = x.history.at(-1)?.date ?? x.created, value = dealWorth(x, f.sku)
    return { id: x.id, no: x.no, title: x.title, customerId: x.customerId, customer: custName(idx, x.customerId), city: idx.customers.get(x.customerId)?.city || NO.city, owner: person(x.owner), branch: branchName(idx, dealBranch(idx, x)), stage: stageLabel(d, x.stage), created: x.created,
      days, inStage: Math.max(0, daysBetween(since, on)), quiet: Math.max(0, daysBetween(dealTouched(d, x), on)), close: x.expectedClose, late: x.expectedClose && x.expectedClose < on ? daysBetween(x.expectedClose, on) : 0, band: ageBand(days), value, weighted: round2(value * stageProb(d, x.stage)) }
  }).sort((a, b) => b.days - a.days)
}
export interface LostRow { id: string; no: string; title: string; customer: string; city: string; owner: string; branch: string; source: string; reason: string; competitor: string; from: string; lostOn: string; month: string; days: number; deals: 1; value: number }
export const lostOn = (x: Deal) => [...x.history].reverse().find(h => h.stage === 'Lost')?.date ?? x.expectedClose
/** Deals lost in the period, by the day they were lost. */
export function lostRows(idx: Index, f: CrmFilter): LostRow[] {
  const d = idx.data
  return d.deals.filter(x => x.stage === 'Lost' && lostOn(x) >= f.from && lostOn(x) <= f.to && inBranch(f, dealBranch(idx, x)) && byPerson(f, person(x.owner)) && isCust(f, x.customerId) && inCity(f, custCity(idx, x.customerId)) && hasSku(x.lines, f.sku)).map(x => {
    const before = [...x.history].reverse().find(h => h.stage !== 'Lost')
    return { id: x.id, no: x.no, title: x.title, customer: custName(idx, x.customerId), city: idx.customers.get(x.customerId)?.city || NO.city, owner: person(x.owner), branch: branchName(idx, dealBranch(idx, x)), source: x.source || NO.source, reason: x.lostReason || 'Not recorded', competitor: x.competitor || 'Not recorded',
      from: before ? stageLabel(d, before.stage) : '', lostOn: lostOn(x), month: monthOf(lostOn(x)), days: Math.max(0, daysBetween(x.created, lostOn(x))), deals: 1 as const, value: dealWorth(x, f.sku) }
  }).sort((a, b) => b.lostOn.localeCompare(a.lostOn))
}

/* ---------------- quotations ---------------- */
/** Whose quotation it is: the deal's owner, else the enquiry's, else whoever made it. */
export function quoteOwners(d: Data): (q: Quotation) => string {
  const deal = new Map(d.deals.filter(x => x.quoteId).map(x => [x.quoteId!, x.owner])), enq = new Map(d.enquiries.map(e => [e.id, e.owner]))
  const user = new Map([...(d.crmSetup?.people ?? []), ...d.users].map(u => [u.id, u.name]))
  return q => person(deal.get(q.id) || (q.enquiryId && enq.get(q.enquiryId)) || q.owner || (q.madeBy && user.get(q.madeBy)))
}
const quoteWorth = (q: Quotation, sku: string) => sum(q.lines.filter(l => isAll(sku) || l.sku === sku), l => l.lineNet ?? l.qty * l.price)
export interface QuoteRow { id: string; no: string; date: string; month: string; customer: string; city: string; owner: string; branch: string; from: string; result: 'Waiting' | 'Accepted' | 'Partly accepted' | 'Declined' | 'Expired'; quotes: 1; accepted: 0 | 1; value: number; acceptedValue: number; days: number | null }
/** Quotations that went to a customer, by their date, and what the customer answered. */
export function quoteRows(idx: Index, f: CrmFilter, on = today()): QuoteRow[] {
  const d = idx.data, owner = quoteOwners(d), sees = seesPerson(d), withDeal = new Set(d.deals.map(x => x.quoteId).filter(Boolean))
  return d.quotations.filter(q => (q.status === 'Sent' || q.status === 'Accepted' || q.status === 'Declined' || q.status === 'Expired') && q.date >= f.from && q.date <= f.to && inBranch(f, idx.whs.get(q.wh)?.branchId)
    && isCust(f, q.customerId) && inCity(f, custCity(idx, q.customerId)) && hasSku(q.lines, f.sku) && sees(owner(q)) && byPerson(f, owner(q))).map(q => {
    const value = quoteWorth(q, f.sku), ok = q.status === 'Accepted', refused = ok ? sum((q.declines ?? []).filter(x => isAll(f.sku) || x.sku === f.sku), x => x.value) : 0
    const decided = q.accepted?.on ?? q.decidedOn
    return { id: q.id, no: q.no, date: q.date, month: monthOf(q.date), customer: custName(idx, q.customerId), city: idx.customers.get(q.customerId)?.city || NO.city, owner: owner(q), branch: branchName(idx, idx.whs.get(q.wh)?.branchId), from: withDeal.has(q.id) ? 'From a deal' : q.enquiryId ? 'From an enquiry' : 'Made directly',
      result: (ok ? (refused > 0.005 ? 'Partly accepted' : 'Accepted') : q.status === 'Declined' ? 'Declined' : q.status === 'Expired' || quoteExpired(q, on) ? 'Expired' : 'Waiting') as QuoteRow['result'], quotes: 1 as const, accepted: (ok ? 1 : 0) as 0 | 1, value, acceptedValue: ok ? round2(Math.max(0, value - refused)) : 0,
      days: ok && decided ? Math.max(0, daysBetween(q.date, decided)) : null }
  }).sort((a, b) => b.date.localeCompare(a.date))
}

/* ---------------- customers ---------------- */
const facts = new WeakMap<Index, ProfitLine[]>()
/** Every sale and credit note line to an outside customer: group companies, counter sales and balances brought in are left out. */
function salesLines(idx: Index): ProfitLine[] {
  let l = facts.get(idx)
  if (!l) { const inter = new Set(idx.data.invoices.filter(i => i.interco).map(i => i.id)); l = profitLines(idx).filter(x => !inter.has(x.invoiceId) && x.customerId !== 'c-walkin'); facts.set(idx, l) }
  return l
}
const keeper = (d: Data) => { const last = new Map<string, string>(); for (const i of [...d.invoices].sort((a, b) => a.date.localeCompare(b.date))) if (i.salesmanId) last.set(i.customerId, i.salesmanId)
  return (id: string, own?: string) => person(salesmanName(d, own ?? last.get(id))) }
export interface CustomerValueRow { id: string; customer: string; city: string; owner: string; first: string; last: string; months: number; invoices: number; sales: number; cost: number | null; profit: number | null; margin: number | null; average: number; monthly: number; yearly: number; since: number }
/** What each customer has been worth from their first invoice until the date. */
export function customerValueRows(idx: Index, f: CrmFilter): CustomerValueRow[] {
  const d = idx.data, who = keeper(d), by = new Map<string, ProfitLine[]>()
  for (const l of salesLines(idx)) if (l.date <= f.asOf && inBranch(f, l.branchId) && (isAll(f.sku) || l.sku === f.sku)) { const a = by.get(l.customerId) ?? []; a.push(l); by.set(l.customerId, a) }
  const out: CustomerValueRow[] = []
  for (const [id, ls] of by) {
    const c = idx.customers.get(id), owner = who(id, c?.salesmanId)
    if (!c || c.internal || !byPerson(f, owner) || !isCust(f, id) || !inCity(f, c.city)) continue
    const sales = ls.filter(l => l.kind === 'sale'); if (!sales.length) continue
    const first = sales.reduce((m, l) => (l.date < m ? l.date : m), sales[0]!.date), last = sales.reduce((m, l) => (l.date > m ? l.date : m), sales[0]!.date)
    const net = sum(ls, l => l.net), n = new Set(sales.map(l => l.invoiceId)).size, months = Math.max(1, round2((daysBetween(first, f.asOf) + 1) / 30.4375)), known = ls.every(l => l.cost != null)
    const profit = known ? sum(ls, l => l.gp!) : null, monthly = round2(net / months)
    out.push({ id, customer: c.name, city: c.city || NO.city, owner, first, last, months: Math.round(months), invoices: n, sales: net, cost: known ? round2(net - profit!) : null, profit, margin: profit != null && net ? profit / net : null, average: round2(net / n), monthly, yearly: round2(monthly * 12), since: daysBetween(last, f.asOf) })
  }
  return out.sort((a, b) => b.sales - a.sales)
}
export const QUIET_BANDS = ['31 to 60 days', '61 to 90 days', '91 to 180 days', 'Over 180 days', 'Never bought'] as const
export interface QuietRow { id: string; customer: string; city: string; phone: string; owner: string; last: string | null; days: number | null; band: string; every: number | null; invoices: number; sales: number; contacted: string | null; openDeals: number }
/** Customers with no invoice for more than 30 days on the date, and those who never bought. */
export function quietRows(idx: Index, f: CrmFilter): QuietRow[] {
  const d = idx.data, who = keeper(d), value = new Map(customerValueRows(idx, { ...f, person: 'all', customer: 'all', city: 'all' }).map(r => [r.id, r])), dealCust = new Map(d.deals.map(x => [x.id, x.customerId])), spoke = new Map<string, string>()
  const note = (id: string | undefined, day: string | undefined) => { if (id && day && day <= f.asOf && day > (spoke.get(id) ?? '')) spoke.set(id, day) }
  for (const a of activities(d)) if (a.status === 'Done') note(a.related.kind === 'customer' ? a.related.id : a.related.kind === 'deal' ? dealCust.get(a.related.id) : undefined, a.doneOn)
  for (const c of contacts(d)) if (c.partyType === 'customer') note(partyOf(d, c)?.id, c.lastContact)
  const out: QuietRow[] = []
  for (const c of d.customers) {
    if (c.internal || c.inactive || c.mergedInto || c.id === 'c-walkin' || (!isAll(f.customer) && c.id !== f.customer)) continue
    const v = value.get(c.id), owner = who(c.id, c.salesmanId)
    if (!byPerson(f, owner) || !inCity(f, c.city) || (v && v.since <= 30)) continue
    out.push({ id: c.id, customer: c.name, city: c.city || NO.city, phone: c.phone, owner, last: v?.last ?? null, days: v?.since ?? null, band: !v ? 'Never bought' : v.since <= 60 ? QUIET_BANDS[0] : v.since <= 90 ? QUIET_BANDS[1] : v.since <= 180 ? QUIET_BANDS[2] : QUIET_BANDS[3],
      every: v && v.invoices > 1 ? Math.round(daysBetween(v.first, v.last) / (v.invoices - 1)) : null, invoices: v?.invoices ?? 0, sales: v?.sales ?? 0, contacted: spoke.get(c.id) ?? null, openDeals: d.deals.filter(x => x.customerId === c.id && x.stage !== 'Won' && x.stage !== 'Lost').length })
  }
  return out.sort((a, b) => (b.days ?? 1e9) - (a.days ?? 1e9) || a.customer.localeCompare(b.customer))
}
export interface RetentionRow { key: string; id: string; month: string; customer: string; city: string; owner: string; status: 'New' | 'Kept' | 'Came back' | 'Not kept'; bought: 0 | 1; kept: 0 | 1; before: 0 | 1; sales: number }
const nextMonth = (m: string, n: number) => { const t = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + n, 1)); return t.toISOString().slice(0, 7) }
/** Month by month: who bought for the first time, who bought in the month before too, who came back and who was not kept. */
export function retentionRows(idx: Index, f: CrmFilter): RetentionRow[] {
  const d = idx.data, who = keeper(d), by = new Map<string, Map<string, number>>()
  for (const l of salesLines(idx)) {
    if (l.date > f.to || !inBranch(f, l.branchId) || (!isAll(f.customer) && l.customerId !== f.customer)) continue
    const m = by.get(l.customerId) ?? new Map<string, number>(); by.set(l.customerId, m)
    // a credit note alone is not a purchase, but it takes its value off a month the customer bought in
    if (l.kind === 'sale' && !m.has(l.month)) m.set(l.month, 0)
    if (m.has(l.month) || l.kind === 'sale') m.set(l.month, round2((m.get(l.month) ?? 0) + l.net))
  }
  const out: RetentionRow[] = []
  for (const [id, m] of by) {
    const c = idx.customers.get(id), owner = who(id, c?.salesmanId), months = [...m.keys()].sort()
    if (!c || c.internal || !months.length || !byPerson(f, owner) || !inCity(f, c.city)) continue
    for (let k = monthOf(f.from); k <= monthOf(f.to); k = nextMonth(k, 1)) {
      const now = m.has(k), prev = m.has(nextMonth(k, -1))
      if (!now && !prev) continue
      out.push({ key: `${k}|${id}`, id, month: k, customer: c.name, city: c.city || NO.city, owner, status: !now ? 'Not kept' : months[0] === k ? 'New' : prev ? 'Kept' : 'Came back', bought: now ? 1 : 0, kept: now && prev ? 1 : 0, before: prev ? 1 : 0, sales: now ? m.get(k)! : 0 })
    }
  }
  return out.sort((a, b) => b.month.localeCompare(a.month) || b.sales - a.sales)
}

/* ---------------- follow-ups ---------------- */
export interface FollowRow { id: string; no: string; type: string; subject: string; about: string; owner: string; branch: string; due: string; month: string; doneOn: string | null; result: 'On time' | 'Late' | 'Overdue' | 'Planned'; planned: 1; done: 0 | 1; onTime: 0 | 1; overdue: 0 | 1; moved: 0 | 1; outcome: string }
/** The step a deal took forward, or the lead's conversion, within 14 days after the activity was done. */
function movedAfter(a: Activity, deals: Map<string, Deal>, leadOf: Map<string, Lead>): boolean {
  if (!a.doneOn) return false
  const end = addDays(a.doneOn, 14), within = (day?: string) => !!day && day >= a.doneOn! && day <= end
  if (a.related.kind === 'lead') return within(leadOf.get(a.related.id)?.convertedOn)
  const x = a.related.kind === 'deal' ? deals.get(a.related.id) : undefined
  return !!x && x.history.slice(1).some(h => h.stage !== 'Lost' && within(h.date))
}
/** Whether an activity is about a customer, a place and an item the figures are narrowed to. */
function aboutFilter(idx: Index, f: CrmFilter): (a: Activity) => boolean {
  if (isAll(f.customer) && isAll(f.city) && isAll(f.sku)) return () => true
  const deals = new Map(idx.data.deals.map(x => [x.id, x])), leadOf = new Map(leads(idx.data).map(l => [l.id, l]))
  return ({ related: { kind, id } }) => {
    const x = kind === 'deal' ? deals.get(id) : undefined, l = kind === 'lead' ? leadOf.get(id) : undefined, c = kind === 'customer' ? id : x?.customerId ?? l?.customerId
    return isCust(f, c) && inCity(f, l ? l.city : custCity(idx, c)) && hasSku(x?.lines ?? l?.items, f.sku)
  }
}
/** Activities planned for the period, by their due date. Cancelled ones are left out. */
export function followRows(idx: Index, f: CrmFilter, on = today()): FollowRow[] {
  const d = idx.data, deals = new Map(d.deals.map(x => [x.id, x])), leadOf = new Map(leads(d).map(l => [l.id, l])), about = aboutFilter(idx, f)
  return activities(d).filter(a => a.status !== 'Cancelled' && a.due >= f.from && a.due <= f.to && inBranch(f, a.branchId) && byPerson(f, person(a.owner)) && about(a)).map(a => {
    const done = a.status === 'Done', day = done ? a.doneOn ?? a.due : null, onTime = done && day! <= a.due
    return { id: a.id, no: a.no, type: a.type, subject: a.subject, about: relatedLabel(d, a.related), owner: person(a.owner), branch: branchName(idx, a.branchId), due: a.due, month: monthOf(a.due), doneOn: day, result: (onTime ? 'On time' : done ? 'Late' : a.due < on ? 'Overdue' : 'Planned') as FollowRow['result'],
      planned: 1 as const, done: (done ? 1 : 0) as 0 | 1, onTime: (onTime ? 1 : 0) as 0 | 1, overdue: (!done && a.due < on ? 1 : 0) as 0 | 1, moved: (movedAfter(a, deals, leadOf) ? 1 : 0) as 0 | 1, outcome: a.outcome ?? '' }
  }).sort((a, b) => b.due.localeCompare(a.due))
}

/* ---------------- campaigns ---------------- */
/** What a campaign led to, through both its enquiries and its leads; an order reached by both counts once. */
export function campaignTrace(d: Data, c: Campaign) {
  const enq = d.enquiries.filter(e => e.campaignId === c.id), ids = new Set(enq.map(e => e.id)), ls = leads(d).filter(l => l.campaignId === c.id)
  const dealIds = new Set(ls.map(l => l.dealId).filter(Boolean)), deals = d.deals.filter(x => dealIds.has(x.id))
  const quotes = new Set([...d.quotations.filter(q => q.enquiryId && ids.has(q.enquiryId) && q.status !== 'Revised').map(q => q.id), ...deals.map(x => x.quoteId).filter((x): x is string => !!x)])
  const soIds = new Set([...deals.map(x => x.soId), ...d.quotations.filter(q => quotes.has(q.id)).map(q => q.soId)].filter(Boolean))
  const orders = d.salesOrders.filter(s => s.status !== 'Cancelled' && ((s.quoteId && quotes.has(s.quoteId)) || soIds.has(s.id)))
  return { leads: ls.length, enquiries: enq.length, converted: ls.filter(l => l.status === 'Converted').length, quotes: quotes.size, orders: orders.length, won: sum(orders, o => sum(o.lines, l => l.qty * l.price)) }
}
export interface CampaignRow { id: string; no: string; name: string; channel: string; start: string; end: string; status: string; budget: number; spent: number; leads: number; enquiries: number; responses: number; converted: number; quotes: number; orders: number; won: number; costEach: number | null; back: number | null; roi: number | null }
/** Campaigns that ran at any time in the period, with everything they led to until today. */
export function campaignRows(idx: Index, f: CrmFilter, on = today()): CampaignRow[] {
  const d = idx.data
  return campaigns(d).filter(c => c.start <= f.to && c.end >= f.from).map(c => {
    const r = campaignTrace(d, c), responses = r.leads + r.enquiries
    return { id: c.id, no: c.no, name: c.name, channel: c.channel, start: c.start, end: c.end, status: campaignStatus(c, on), budget: c.budget, spent: c.spent, ...r, responses, costEach: responses ? round2(c.spent / responses) : null, back: c.spent ? round2(r.won / c.spent) : null, roi: c.spent ? (r.won - c.spent) / c.spent : null }
  }).sort((a, b) => b.start.localeCompare(a.start))
}

/* ---------------- complaints (stage 3c) ---------------- */
export interface ComplaintRow { id: string; no: string; opened: string; month: string; customer: string; subject: string; category: string; priority: string; owner: string; team: string; item: string; status: string; branch: string; resolved: string | null; hours: number | null
  done: 0 | 1; onTime: 0 | 1; late: 0 | 1; escalated: 0 | 1; reopened: number; result: string; rating: number | null; warranty: 0 | 1 }
/** Complaints by the day they were recorded, with what became of each until now. */
export function complaintRows(idx: Index, f: CrmFilter, now = Date.now()): ComplaintRow[] {
  const d = idx.data, bit = (x: unknown) => (x ? 1 : 0) as 0 | 1
  return tickets(d).filter(x => x.status !== 'Cancelled' && x.opened >= f.from && x.opened <= f.to && inBranch(f, x.branchId ?? undefined) && isCust(f, x.customerId) && inCity(f, custCity(idx, x.customerId)) && byPerson(f, person(x.owner ?? undefined)) && (isAll(f.sku) || x.sku === f.sku)).map(x => ({
    id: x.id, no: x.no, opened: x.opened, month: monthOf(x.opened), customer: x.customerName, subject: x.subject, category: categoryName(d, x.category), priority: x.priority, owner: person(x.owner ?? undefined), team: x.team ?? 'No team', item: x.sku ? `${x.sku} · ${idx.items.get(x.sku)?.name ?? ''}` : '', status: statusWord(x.status), branch: branchName(idx, x.branchId ?? undefined),
    resolved: x.resolvedOn, hours: hoursTaken(x), done: bit(x.resolvedAt), onTime: bit(inTime(x)), late: bit(isLate(x, now)), escalated: bit(x.escalatedAt), reopened: x.reopened, result: x.result ?? '', rating: x.rating, warranty: bit(x.warranty) })).sort((a, b) => b.opened.localeCompare(a.opened) || b.no.localeCompare(a.no))
}

/* ---------------- salespeople ---------------- */
export interface WonRow { id: string; no: string; title: string; customer: string; owner: string; wonOn: string; value: number }
/** Deals won in the period, by the day they were won. */
export function wonRows(idx: Index, f: CrmFilter): WonRow[] {
  return idx.data.deals.filter(x => x.stage === 'Won' && inBranch(f, dealBranch(idx, x)) && byPerson(f, person(x.owner)) && isCust(f, x.customerId) && inCity(f, custCity(idx, x.customerId)) && hasSku(x.lines, f.sku))
    .map(x => ({ id: x.id, no: x.no, title: x.title, customer: custName(idx, x.customerId), owner: person(x.owner), wonOn: wonOn(x) ?? x.expectedClose, value: dealWorth(x, f.sku) }))
    .filter(x => x.wonOn >= f.from && x.wonOn <= f.to).sort((a, b) => b.wonOn.localeCompare(a.wonOn))
}
/** The sales and credit note lines of the period, of the people this user may see. */
export function soldLines(idx: Index, f: CrmFilter): ProfitLine[] {
  const own = scopePeople(idx.data)
  return salesLines(idx).filter(l => l.date >= f.from && l.date <= f.to && inBranch(f, l.branchId) && (!own || own.has(l.salesman)) && (isAll(f.person) || (l.salesmanId ? l.salesman : NOBODY) === f.person)
    && isCust(f, l.customerId) && (isAll(f.sku) || l.sku === f.sku) && inCity(f, custCity(idx, l.customerId)))
}
export interface PersonRow { owner: string; leads: number; converted: number; leadRate: number | null; quotes: number; accepted: number; quoteRate: number | null; quoted: number; acceptedValue: number; won: number; wonValue: number; lost: number; pipeline: number; visits: number; calls: number; done: number; planned: number; onTime: number | null; overdue: number; sales: number }
/** Each salesperson's work and results in the period, from the same rows as the other CRM reports. */
export function personRows(idx: Index, f: CrmFilter, on = today()): PersonRow[] {
  const d = idx.data, about = aboutFilter(idx, f)
  const L = leadRows(idx, f), Q = quoteRows(idx, f, on), F = followRows(idx, f, on), open = dealAgeRows(idx, f, on), lost = lostRows(idx, f)
  const wonDeals = wonRows(idx, f)
  const doneIn = activities(d).filter(a => a.status === 'Done' && (a.doneOn ?? a.due) >= f.from && (a.doneOn ?? a.due) <= f.to && inBranch(f, a.branchId) && about(a))
  const sold = new Map<string, number>()
  for (const l of soldLines(idx, f)) if (l.salesmanId) sold.set(l.salesman, (sold.get(l.salesman) ?? 0) + l.net)
  return crmPeople(d).filter(n => byPerson(f, n)).map(owner => {
    const l = L.filter(x => x.owner === owner), q = Q.filter(x => x.owner === owner), a = F.filter(x => x.owner === owner), w = wonDeals.filter(x => x.owner === owner), mine = doneIn.filter(x => person(x.owner) === owner), done = a.filter(x => x.done)
    return { owner, leads: l.length, converted: l.filter(x => x.converted).length, leadRate: l.length ? pct(l.filter(x => x.converted).length, l.length) : null, quotes: q.length, accepted: q.filter(x => x.accepted).length, quoteRate: q.length ? pct(q.filter(x => x.accepted).length, q.length) : null,
      quoted: sum(q, x => x.value), acceptedValue: sum(q, x => x.acceptedValue), won: w.length, wonValue: sum(w, x => x.value), lost: lost.filter(x => x.owner === owner).length, pipeline: sum(open.filter(x => x.owner === owner), x => x.value),
      visits: mine.filter(x => x.type === 'Visit' || x.type === 'Meeting').length, calls: mine.filter(x => x.type === 'Call').length, done: done.length, planned: a.length, onTime: done.length ? pct(done.filter(x => x.onTime).length, done.length) : null, overdue: a.filter(x => x.overdue).length, sales: round2(sold.get(owner) ?? 0) }
  }).filter(r => r.leads || r.quotes || r.won || r.lost || r.pipeline || r.visits || r.calls || r.planned || r.sales).sort((a, b) => b.sales - a.sales || b.wonValue - a.wonValue || a.owner.localeCompare(b.owner))
}
