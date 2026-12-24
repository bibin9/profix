/* CRM depth in the spirit of Zoho CRM (ideas only, the code is our own):
   - Sales targets and forecast: a monthly target per salesperson, measured against deals won, deals committed
     (in a stage marked as committed, Negotiation at first, closing that month), best case (every open deal closing that month) and the weighted pipeline.
   - Lead scoring: points for how good and how warm a lead is, so the team calls the best leads first.
   - Lead assignment rules: a new lead with no owner goes to a salesperson by city, or in turn (round robin). */
import type { Data, Deal } from './types'
import { isCommitted, stageProb } from './stages'
import { PostingError, dealValue } from './engine'
import { audit } from './approvals'
import { activitiesFor, leads, type Lead } from './crm'
import { targetOf } from './salesperf'
import { daysBetween, round2, today } from './util'

const fail = (m: string): never => { throw new PostingError(m) }

/* ================= targets and forecast ================= */
export interface SalesTarget { owner: string; month: string; amount: number }
export const targets = (d: Data) => d.salesTargets ?? []
/** One set of targets on the server: the salesman's for the month, or their standing one (Sales Performance shows the same). */
const salesmanCalled = (d: Data, name: string) => (d.salesmen ?? []).find(s => s.name === name)
export const targetFor = (d: Data, owner: string, month: string) => d.targetsBySalesman ? (s => (s ? targetOf(d, s.id, month) : 0))(salesmanCalled(d, owner)) : targets(d).find(t => t.owner === owner && t.month === month)?.amount ?? 0
export function setTarget(d: Data, owner: string, month: string, amount: number, by: string) {
  if (!owner.trim()) fail('Choose the salesperson.')
  if (!/^\d{4}-\d{2}$/.test(month)) fail('Choose the month.')
  if (!(amount >= 0)) fail('The target cannot be negative.')
  const list = (d.salesTargets ??= [])
  const t = list.find(x => x.owner === owner && x.month === month)
  if (t) t.amount = round2(amount); else list.push({ owner, month, amount: round2(amount) })
  audit(d, by, `target-${owner}-${month}`, `${owner} ${month}`, 'Sales target set', `AED ${round2(amount).toFixed(2)}`)
}
/** Copy one month's targets to the next months that have none. */
export function copyTargets(d: Data, from: string, months: string[], by: string) {
  const src = targets(d).filter(t => t.month === from)
  if (!src.length) fail(`No targets set for ${from} to copy.`)
  let n = 0
  for (const m of months) for (const t of src) if (!targets(d).some(x => x.owner === t.owner && x.month === m)) { d.salesTargets!.push({ owner: t.owner, month: m, amount: t.amount }); n++ }
  audit(d, by, `targets-${from}`, from, 'Sales targets copied', `${n} targets to ${months.join(', ')}`)
  return n
}
export const wonOn = (x: Deal) => [...x.history].reverse().find(h => h.stage === 'Won')?.date
export interface ForecastRow { owner: string; target: number; won: number; commit: number; best: number; pipeline: number; weighted: number; gap: number; pct: number | null; deals: Deal[] }
/** One month: won, committed (the stages marked as committed), best case (all open closing in the month) and weighted pipeline per salesperson. */
export function forecast(d: Data, month: string): ForecastRow[] {
  // a role that sees its own or its team's records gets the targets of those people only
  const mineOnly = d.crmSetup && d.crmSetup.scope !== 'all' ? new Set(d.crmSetup.people.map(p => p.name)) : null
  const withTarget = d.targetsBySalesman ? (d.salesmen ?? []).filter(s => s.active && targetOf(d, s.id, month) > 0 && (!mineOnly || mineOnly.has(s.name))).map(s => s.name) : targets(d).filter(t => t.month === month).map(t => t.owner)
  const owners = [...new Set([...d.deals.map(x => x.owner), ...withTarget].filter(o => o && o !== 'Unassigned'))].sort()
  return owners.map(owner => {
    const mine = d.deals.filter(x => x.owner === owner)
    const won = mine.filter(x => x.stage === 'Won' && (wonOn(x) ?? x.expectedClose).slice(0, 7) === month)
    const open = mine.filter(x => x.stage !== 'Won' && x.stage !== 'Lost' && x.expectedClose.slice(0, 7) === month)
    const sum = (l: Deal[]) => round2(l.reduce((s, x) => s + dealValue(x), 0))
    const target = targetFor(d, owner, month)
    const wonV = sum(won), commit = sum(open.filter(x => isCommitted(d, x.stage))), best = sum(open)
    return { owner, target, won: wonV, commit, best, pipeline: best, weighted: round2(open.reduce((s, x) => s + dealValue(x) * stageProb(d, x.stage), 0)),
      gap: round2(Math.max(0, target - wonV)), pct: target ? wonV / target : null, deals: [...won, ...open] }
  })
}
export const monthsFrom = (m: string, n: number) => Array.from({ length: n }, (_, i) => { const [y, mm] = m.split('-').map(Number); const t = new Date(Date.UTC(y, mm - 1 + i, 1)); return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}` })

/* ================= lead scoring ================= */
export interface ScorePart { label: string; points: number }
export function leadScore(d: Data, l: Lead, on = today()): { score: number; grade: 'A' | 'B' | 'C' | 'D'; parts: ScorePart[] } {
  const parts: ScorePart[] = []
  const add = (label: string, points: number) => { if (points) parts.push({ label, points }) }
  add(`Rated ${l.rating}`, l.rating === 'Hot' ? 30 : l.rating === 'Warm' ? 15 : 0)
  add(`Estimated value AED ${Math.round(l.estValue).toLocaleString('en-US')}`, l.estValue >= 100000 ? 20 : l.estValue >= 50000 ? 12 : l.estValue >= 20000 ? 6 : 0)
  add(`Came by ${l.source}`, ['Referral', 'Partner'].includes(l.source) ? 12 : ['Exhibition', 'Website'].includes(l.source) ? 8 : l.source === 'Cold call' ? 0 : 4)
  add('Email and phone both known', l.email && l.phone ? 5 : 0)
  add('Job title known', l.designation ? 3 : 0)
  if (l.status === 'Qualified') add('Qualified', 20); else if (l.status === 'Contacted') add('Contacted', 8)
  const acts = activitiesFor(d, 'lead', l.id)
  const done = acts.filter(a => a.status === 'Done')
  add(`${done.length} call${done.length === 1 ? '' : 's'} or meeting${done.length === 1 ? '' : 's'} held`, Math.min(15, done.length * 5))
  const last = done.map(a => a.doneOn ?? a.due).sort().pop() ?? l.lastActivity
  if (last && daysBetween(last, on) <= 14) add('Talked in the last 2 weeks', 10)
  else if (!last && daysBetween(l.created, on) > 7) add('Never contacted after a week', -15)
  else if (last && daysBetween(last, on) > 30) add('No contact for a month', -10)
  if (acts.some(a => a.status === 'Open' && a.due < on)) add('Follow-up overdue', -10)
  if (acts.some(a => a.status === 'Open' && a.due >= on)) add('Next step booked', 5)
  const score = Math.max(0, Math.min(100, parts.reduce((s, p) => s + p.points, 0)))
  return { score, grade: score >= 60 ? 'A' : score >= 40 ? 'B' : score >= 20 ? 'C' : 'D', parts }
}

/* ================= lead assignment rules ================= */
export type RoutingMode = 'round-robin' | 'by-city' | 'manual'
/** CRM stage 2a: a rule tried before the usual way, from the top. Every condition that is set must fit the lead; its people take turns. */
export interface LeadRule { id: string; name: string; sources: string[]; industries: string[]; cities: string[]; branchIds: string[]; minValue?: number | null; owners: string[] }
export interface LeadRouting { mode: RoutingMode; owners: string[]; cityOwners: Record<string, string>; next: number; rules?: LeadRule[]; ruleNext?: Record<string, number> }
const sameText = (a: string, b?: string) => a.trim().toLowerCase() === (b ?? '').trim().toLowerCase()
export const ruleFits = (r: LeadRule, l: RoutedLead) => (!r.sources.length || r.sources.some(x => sameText(x, l.source))) && (!r.industries.length || r.industries.some(x => sameText(x, l.industry)))
  && (!r.cities.length || r.cities.some(x => sameText(x, l.city))) && (!r.branchIds.length || (!!l.branchId && r.branchIds.includes(l.branchId))) && (r.minValue == null || l.estValue >= r.minValue)
export interface RoutedLead { source: string; industry?: string; city: string; branchId?: string | null; estValue: number }
export const routing = (d: Data): LeadRouting => d.leadRouting ?? { mode: 'manual', owners: [], cityOwners: {}, next: 0 }
export function saveRouting(d: Data, p: { mode: RoutingMode; owners: string[]; cityOwners: Record<string, string>; rules?: LeadRule[] }, by: string) {
  const owners = [...new Set(p.owners.map(o => o.trim()).filter(Boolean))]
  if (p.mode !== 'manual' && !owners.length) fail('Pick at least one salesperson to receive new leads.')
  const cityOwners = Object.fromEntries(Object.entries(p.cityOwners).filter(([c, o]) => c.trim() && o.trim()).map(([c, o]) => [c.trim(), o.trim()]))
  for (const r of p.rules ?? []) if (!r.name.trim()) fail('Give each rule a name.'); else if (!r.owners.length) fail('Choose who gets the leads of each rule.')
  d.leadRouting = { mode: p.mode, owners, cityOwners, next: Math.min(routing(d).next, Math.max(0, owners.length - 1)), rules: p.rules ?? routing(d).rules ?? [], ruleNext: routing(d).ruleNext ?? {} }
  audit(d, by, 'lead-routing', 'Lead assignment', 'Lead assignment rules saved', p.mode === 'manual' ? 'Manual' : `${p.mode}: ${owners.join(', ')}`)
}
/** Who a new lead with no owner goes to, and why. Moves the round-robin pointer on. */
export function assignOwner(d: Data, lead: RoutedLead): { owner: string; why: string } | null {
  const r = routing(d), { city } = lead
  const rule = r.rules?.find(x => ruleFits(x, lead))
  if (rule) {
    const at = (r.ruleNext?.[rule.id] ?? 0) % rule.owners.length
    d.leadRouting = { ...r, ruleNext: { ...r.ruleNext, [rule.id]: (at + 1) % rule.owners.length } }
    return { owner: rule.owners[at], why: `rule “${rule.name}”` }
  }
  if (r.mode === 'manual' || !r.owners.length) return null
  if (r.mode === 'by-city') {
    const hit = Object.entries(r.cityOwners).find(([c]) => c.toLowerCase() === city.trim().toLowerCase())
    if (hit) return { owner: hit[1], why: `${hit[0]} leads go to ${hit[1]}` }
  }
  const owner = r.owners[r.next % r.owners.length]
  d.leadRouting = { ...r, next: (r.next + 1) % r.owners.length }
  return { owner, why: r.mode === 'by-city' ? `no rule for ${city || 'this city'}, so in turn` : 'in turn (round robin)' }
}
/** Open leads per owner, to keep the load even. */
export const loadByOwner = (d: Data) => {
  const m = new Map<string, number>()
  for (const l of leads(d).filter(x => !['Converted', 'Unqualified'].includes(x.status))) m.set(l.owner, (m.get(l.owner) ?? 0) + 1)
  return m
}

export function seedCrmPlus(d: Data, T: string) {
  const m0 = T.slice(0, 7)
  const [y, mm] = m0.split('-').map(Number); const pt = new Date(Date.UTC(y, mm - 2, 1))
  const mPrev = `${pt.getUTCFullYear()}-${String(pt.getUTCMonth() + 1).padStart(2, '0')}`
  const base: Record<string, number> = { Aisha: 60000, Rohan: 45000, Fatima: 50000, Layla: 30000 }
  for (const m of [mPrev, ...monthsFrom(m0, 3)]) for (const [o, a] of Object.entries(base)) if (d.deals.some(x => x.owner === o)) setTarget(d, o, m, a, 'u1')
  d.leadRouting = { mode: 'by-city', owners: ['Aisha', 'Rohan', 'Fatima'], cityOwners: { 'Abu Dhabi': 'Fatima', Sharjah: 'Rohan' }, next: 0 }
}
