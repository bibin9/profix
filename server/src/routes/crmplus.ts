import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, requirePerm, requireBranch, notFound, badRequest, conflict, forbidden, type Principal } from '../access.js'
import { nextDocNo, nextCode } from '../numbering.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { newMaster, type Waiting } from '../process/masters.js'
import { checkFields } from '../masterFields.js'
import { newer, since } from './reportData.js'
import { branchFor, crmSql, outcomesOf, crmVisible, ownerFor, requireStage, userByName, type CrmTable, type Owner } from '../crmAccess.js'

/* CRM on the server (same rules as the screens, src/lib/crm.ts): contacts at customers and suppliers, campaigns sent to
   the contacts who agreed to marketing, leads kept apart from customers until converted (conversion makes the customer,
   the contact and, if asked, a deal, and moves the lead's open follow-ups to them), and tasks, calls and meetings about a
   lead, a customer or a deal. Viewing needs CRM view; adding and editing CRM create; converting a lead CRM post. */
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const emailOk = (e: string) => !e || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const LEAD_STATUSES = ['New', 'Contacted', 'Qualified', 'Unqualified', 'Converted'] as const
const view = (p: Principal) => requirePerm(p, 'crm', 'view')
const edit = (p: Principal) => { if (!can(p, 'crm', 'create')) throw forbidden('Your role cannot change CRM records.') }

const CONTACT = `c.id, c.name, p.kind AS "partyType", c.party_id AS "partyId", c.role, c.email, c.phone, c.is_primary AS primary, c.opt_in AS "optIn", to_char(c.last_contact,'YYYY-MM-DD') AS "lastContact", c.note`
const CAMPAIGN = `id, doc_no AS no, name, channel, to_char(start_date,'YYYY-MM-DD') AS start, to_char(end_date,'YYYY-MM-DD') AS "end", budget::float AS budget, spent::float AS spent, stages, cities, message,
  to_char(sent_on,'YYYY-MM-DD') AS "sentOn", reached, created_by AS by`
const LEAD = `x.id, doc_no AS no, name, company, designation, email, phone, city, industry, source, status, rating, owner, owner_id AS "ownerId", branch_id AS "branchId", assigned_by AS "assignedBy", est_value::float AS "estValue", campaign_id AS "campaignId", notes,
  to_char(created,'YYYY-MM-DD') AS created, to_char(last_activity,'YYYY-MM-DD') AS "lastActivity", disqualify_reason AS "disqualifyReason", to_char(converted_on,'YYYY-MM-DD') AS "convertedOn",
  customer_id AS "customerId", contact_id AS "contactId", deal_id AS "dealId", party_type AS "partyType", trn, merged_into AS "mergedInto", version,
  COALESCE((SELECT json_agg(json_build_object('sku', li.sku, 'qty', li.qty::float, 'note', li.note) ORDER BY li.line_no) FROM crm_lead_item li WHERE li.company_id=x.company_id AND li.lead_id=x.id), '[]'::json) AS items,
  COALESCE((SELECT json_agg(json_build_object('id', ml.id, 'no', ml.doc_no, 'name', ml.name, 'on', to_char(ml.merged_on,'YYYY-MM-DD')) ORDER BY ml.doc_no) FROM crm_lead ml WHERE ml.company_id=x.company_id AND ml.merged_into=x.id), '[]'::json) AS "mergedFrom"`
const ACTIVITY = `id, doc_no AS no, type, subject, to_char(due,'YYYY-MM-DD') AS due, time, owner, owner_id AS "ownerId", branch_id AS "branchId", priority, status, rel_kind AS "relKind", rel_id AS "relId", direction, minutes, location, notes, outcome,
  repeat, to_char(repeat_from,'YYYY-MM-DD') AS "repeatFrom", to_char(repeat_until,'YYYY-MM-DD') AS "repeatUntil", remind_min AS "remindMin",
  to_char(done_on,'YYYY-MM-DD') AS "doneOn", to_char(created,'YYYY-MM-DD') AS created, created_by AS by, version`
const contactById = async (tx: Tx, companyId: string, id: string) => (await tx.query(`SELECT ${CONTACT} FROM crm_contact c JOIN party p ON p.company_id=c.company_id AND p.id=c.party_id WHERE c.company_id=$1 AND c.id=$2`, [companyId, id])).rows[0]
export const leadById = async (tx: Tx, companyId: string, id: string) => (await tx.query(`SELECT ${LEAD} FROM crm_lead x WHERE x.company_id=$1 AND x.id=$2`, [companyId, id])).rows[0] as Lead | undefined
export const activityById = async (tx: Tx, companyId: string, id: string) => (await tx.query(`SELECT ${ACTIVITY} FROM crm_activity WHERE company_id=$1 AND id=$2`, [companyId, id])).rows[0] as Act | undefined
export interface Lead { id: string; no: string; name: string; company: string; email: string; phone: string; city: string; industry: string; source: string; status: typeof LEAD_STATUSES[number]; owner: string; ownerId: string | null; branchId: string | null; designation: string; trn: string; partyType: 'company' | 'individual'; mergedInto: string | null; rating: string; campaignId: string | null; notes: string | null; items: { sku: string; qty: number; note: string }[]; estValue: number; lastActivity: string | null; convertedOn: string | null; version: number }
const ACT_TYPES = ['Task', 'Call', 'Meeting', 'Visit', 'Email'] as const
type ActType = typeof ACT_TYPES[number]
const plusDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
type Repeat = 'Daily' | 'Weekly' | 'Monthly'
export interface Act { id: string; no: string; type: typeof ACT_TYPES[number]; subject: string; due: string; repeat: Repeat | null; repeatFrom: string | null; repeatUntil: string | null; status: string; relKind: 'lead' | 'customer' | 'deal'; relId: string; owner: string; ownerId: string | null; branchId: string | null; priority: string }

/** A lead or an activity this person may see; any other is not found, whichever way its id was learned. */
export const seen = async <T,>(tx: Tx, p: Principal, table: CrmTable, id: string, what: string, read: (tx: Tx, companyId: string, id: string) => Promise<T | undefined>): Promise<T> => {
  const x = await read(tx, p.companyId, id)
  if (!x || !(await crmVisible(tx, p, table, id))) throw notFound(what)
  return x
}
export const requireUnmerged = (l: Lead) => { if (l.mergedInto) throw conflict(`${l.no} was merged into another lead. Open that lead instead.`) }
export const ownerOf = (x: { owner: string; ownerId: string | null }): Owner => ({ id: x.ownerId, name: x.owner })

/** Make a contact the company's main one: the others stop being main, and the company record shows its name and details. */
async function makeMain(tx: Tx, companyId: string, contactId: string) {
  const c = (await tx.query<{ party_id: string; name: string; email: string; phone: string }>('SELECT party_id, name, email, phone FROM crm_contact WHERE company_id=$1 AND id=$2', [companyId, contactId])).rows[0]!
  await tx.query('UPDATE crm_contact SET is_primary = (id = $3), version=version+1 WHERE company_id=$1 AND party_id=$2 AND (is_primary OR id = $3)', [companyId, c.party_id, contactId])
  await tx.query(`UPDATE party SET contact=$3, phone=CASE WHEN $4 <> '' THEN $4 ELSE phone END, email=CASE WHEN $5 <> '' THEN $5 ELSE email END, version=version+1 WHERE company_id=$1 AND id=$2`,
    [companyId, c.party_id, c.name, c.phone, c.email])
}
async function insertContact(tx: Tx, p: Principal, b: { name: string; partyId: string; role: string; email: string; phone: string; optIn: boolean; primary?: boolean; lastContact?: string | null }) {
  if (b.email && (await tx.query('SELECT 1 FROM crm_contact WHERE company_id=$1 AND lower(email)=lower($2)', [p.companyId, b.email])).rowCount) throw conflict(`${b.email} is already a contact.`)
  const id = randomUUID()
  await tx.query(`INSERT INTO crm_contact (company_id, id, name, party_id, role, email, phone, opt_in, last_contact, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [p.companyId, id, b.name, b.partyId, b.role, b.email, b.phone, b.optIn, b.lastContact ?? null, p.userId])
  const first = !(await tx.query('SELECT 1 FROM crm_contact WHERE company_id=$1 AND party_id=$2 AND id <> $3', [p.companyId, b.partyId, id])).rowCount
  if (b.primary || first) await makeMain(tx, p.companyId, id)
  return id
}
/** Something happened with a lead, customer or deal: the lead is contacted; the customer's main contact was last spoken to then. */
async function touch(tx: Tx, companyId: string, kind: Act['relKind'], id: string, on: string) {
  if (kind === 'lead') await tx.query(`UPDATE crm_lead SET last_activity=$3, status=CASE WHEN status='New' THEN 'Contacted' ELSE status END, version=version+1 WHERE company_id=$1 AND id=$2`, [companyId, id, on])
  const cid = kind === 'customer' ? id : kind === 'deal' ? (await tx.query<{ customer_id: string }>('SELECT customer_id FROM deal WHERE company_id=$1 AND id=$2', [companyId, id])).rows[0]?.customer_id : undefined
  if (cid) await tx.query('UPDATE crm_contact SET last_contact=$3 WHERE company_id=$1 AND party_id=$2 AND is_primary', [companyId, cid, on])
}


/* Lead assignment rules (full test 9 Dec): who a new lead with no owner goes to, and why. Moves the turn on. */
/** CRM stage 2a: rules tried first, from the top. Every condition that is set must fit the lead; its people take turns. */
const RuleZ = z.object({ id: z.string().trim().min(1).max(60), name: z.string().trim().min(1, 'Give each rule a name.').max(80), sources: z.array(z.string().max(60)).max(50).default([]), industries: z.array(z.string().max(60)).max(50).default([]),
  cities: z.array(z.string().trim().min(1).max(60)).max(100).default([]), branchIds: z.array(z.string().max(80)).max(100).default([]), minValue: z.number().min(0).max(1e12).nullish(), owners: z.array(z.string().trim().min(1).max(80)).min(1, 'Choose who gets the leads of each rule.').max(50) }).strict()
type LeadRule = z.infer<typeof RuleZ>
interface Routing { mode: 'manual' | 'round-robin' | 'by-city'; owners: string[]; cityOwners: Record<string, string>; next: number; rules: LeadRule[]; ruleNext: Record<string, number> }
const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
export const ruleFits = (r: LeadRule, l: { source: string; industry: string; city: string; branchId?: string | null; estValue: number }) => (!r.sources.length || r.sources.some(x => sameText(x, l.source))) && (!r.industries.length || r.industries.some(x => sameText(x, l.industry)))
  && (!r.cities.length || r.cities.some(x => sameText(x, l.city))) && (!r.branchIds.length || !!l.branchId && r.branchIds.includes(l.branchId)) && (r.minValue == null || l.estValue >= r.minValue)
async function routingOf(tx: Tx, companyId: string): Promise<Routing> {
  const r = (await tx.query<{ mode: Routing['mode']; owners: string[]; city_owners: Record<string, string>; next: number; rules: LeadRule[]; rule_next: Record<string, number> }>('SELECT mode, owners, city_owners, next, rules, rule_next FROM lead_routing WHERE company_id=$1', [companyId])).rows[0]
  return r ? { mode: r.mode, owners: r.owners, cityOwners: r.city_owners, next: r.next, rules: r.rules, ruleNext: r.rule_next } : { mode: 'manual', owners: [], cityOwners: {}, next: 0, rules: [], ruleNext: {} }
}
async function assignOwner(tx: Tx, companyId: string, lead: Pick<LeadBody, 'source' | 'industry' | 'city' | 'branchId' | 'estValue'>): Promise<{ owner: string; why: string } | null> {
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`lead_routing:${companyId}`])
  const r = await routingOf(tx, companyId), { city } = lead
  for (const rule of r.rules) if (ruleFits(rule, lead)) {
    // someone who has left is passed over; a rule with nobody left is as if it were not there
    const here = (await tx.query<{ name: string }>('SELECT name FROM app_user WHERE company_id=$1 AND active AND name = ANY($2)', [companyId, rule.owners])).rows.map(u => u.name), owners = rule.owners.filter(o => here.includes(o))
    if (!owners.length) continue
    const at = (r.ruleNext[rule.id] ?? 0) % owners.length
    await tx.query('UPDATE lead_routing SET rule_next = rule_next || $2::jsonb WHERE company_id=$1', [companyId, JSON.stringify({ [rule.id]: (at + 1) % owners.length })])
    return { owner: owners[at]!, why: `rule “${rule.name}”`.slice(0, 200) }
  }
  if (r.mode === 'manual' || !r.owners.length) return null
  if (r.mode === 'by-city') {
    const hit = Object.entries(r.cityOwners).find(([c]) => c.toLowerCase() === city.trim().toLowerCase())
    if (hit) return { owner: hit[1], why: `${hit[0]} leads go to ${hit[1]}` }
  }
  const owner = r.owners[r.next % r.owners.length]!
  await tx.query('UPDATE lead_routing SET next=$2 WHERE company_id=$1', [companyId, (r.next + 1) % r.owners.length])
  return { owner, why: r.mode === 'by-city' ? `no rule for ${city || 'this city'}, so in turn` : 'in turn (round robin)' }
}

export const LeadIn = z.object({
  name: z.string().trim().max(120).default(''), company: z.string().trim().max(160).default(''), designation: z.string().trim().max(80).default(''), email: z.string().trim().max(120).default(''),
  phone: z.string().trim().max(40).default(''), city: z.string().trim().max(60).default(''), industry: z.string().trim().max(60).default(''), source: z.string().trim().min(1, 'Choose where the lead came from.').max(60),
  rating: z.enum(['Hot', 'Warm', 'Cold']).default('Warm'), owner: z.string().trim().max(80).default(''), ownerId: z.string().nullish(), branchId: z.string().nullish(), assignedBy: z.string().trim().max(200).nullish(), estValue: z.number().min(0, 'The estimated value cannot be negative.').max(1e12).default(0),
  campaignId: z.string().nullish(), notes: z.string().trim().max(2000).nullish(),
  // CRM stage 1: a company or a person, its TRN, the products it asked about (left out: kept as they are) and, on a new lead, the first call
  partyType: z.enum(['company', 'individual']).default('company'), trn: z.string().trim().max(20).default(''),
  items: z.array(z.object({ sku: z.string().trim().toUpperCase().min(1), qty: z.number().positive('Enter how many of each product.').max(1e9).default(1), note: z.string().trim().max(200).default('') })).max(50).optional(),
  followUp: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
})
export type LeadBody = z.infer<typeof LeadIn>
const DoneIn = {
  outcomeId: z.string().max(60).nullish(),
  /** Left out: the one the outcome books by itself. Null: none. */
  followUp: z.object({ type: z.enum(ACT_TYPES), subject: z.string().trim().max(200), due: dateStr }).nullish(),
}
const ActIn = z.object({
  type: z.enum(ACT_TYPES), subject: z.string().trim().max(200).default(''), due: z.string().default(''), time: z.string().regex(/^\d{2}:\d{2}$/).or(z.literal('')).nullish(), owner: z.string().trim().max(80).default(''), ownerId: z.string().nullish(), branchId: z.string().nullish(),
  priority: z.enum(['High', 'Normal', 'Low']).default('Normal'), related: z.object({ kind: z.enum(['lead', 'customer', 'deal']), id: z.string().default('') }), direction: z.enum(['Outbound', 'Inbound']).nullish(),
  minutes: z.number().int().nullish(), location: z.string().trim().max(200).nullish(), notes: z.string().trim().max(2000).nullish(), done: z.boolean().default(false), outcome: z.string().trim().max(500).nullish(),
  // CRM stage 1: a new one is made when this one is done; and how long before it the owner is reminded (null: not)
  repeat: z.enum(['Daily', 'Weekly', 'Monthly']).nullish(), repeatUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).nullish(), remindMin: z.number().int().min(0).max(10080).nullish(),
  // CRM stage 2e: for one that has happened, what came of it from the company's list, and the follow-up it leads to
  ...DoneIn,
})
/** Answered instead of the rows written since when the list has to be read whole: no list has -1 rows. */
const READ_ALL = { rows: [], total: -1, parts: -1 }
/** A team leader sees the records of the team: who is in it changed, so other records are seen though none was written. */
const teamsMoved = async (tx: Tx, p: Principal, at: string) => p.crmScope === 'team'
  && !!(await tx.query(`SELECT 1 FROM crm_team t WHERE t.company_id=$1 AND ${newer('t', '$2')} UNION ALL SELECT 1 FROM crm_team_member m WHERE m.company_id=$1 AND ${newer('m', '$2')} LIMIT 1`, [p.companyId, at])).rowCount

/** The date of a repeating activity after `last`: counted from its first date, and never in the past (days missed are not caught up). */
export function nextRepeat(from: string, repeat: Repeat, last: string, on: string): string {
  const [y, m, d] = from.split('-').map(Number) as [number, number, number], iso = (x: Date) => x.toISOString().slice(0, 10)
  const floor = on > last ? on : last
  const at = (k: number) => {
    if (repeat !== 'Monthly') return iso(new Date(Date.UTC(y, m - 1, d + k * (repeat === 'Weekly' ? 7 : 1))))
    const days = new Date(Date.UTC(y, m + k, 0)).getUTCDate()
    return iso(new Date(Date.UTC(y, m - 1 + k, Math.min(d, days))))
  }
  // near the answer at once, then step to it
  let k = Math.max(1, Math.floor((Date.parse(floor) - Date.parse(from)) / 86_400_000 / (repeat === 'Daily' ? 1 : repeat === 'Weekly' ? 7 : 31)) - 1)
  while (at(k) <= floor) k++
  return at(k)
}

/* ---- one lead for one person (CRM stage 1) ---- */
/** The last nine digits of a phone number, so +971 50 123 4567 and 050 123 4567 are the same; '' when there are too few to tell. */
export const phoneKey = (s: string) => { const d = s.replace(/\D/g, ''); return d.length >= 7 ? d.slice(-9) : '' }
const PHONE_SQL = (c: string) => `right(regexp_replace(${c}, '\\D', '', 'g'), 9)`
const COMMON = new Set(['llc', 'l', 'c', 'fze', 'fzco', 'fzc', 'fz', 'dmcc', 'pjsc', 'psc', 'spc', 'co', 'company', 'est', 'establishment', 'the', 'ltd', 'limited', 'inc', 'and', 'trading', 'general', 'group', 'branch', 'sole', 'proprietorship'])
/** A company name without the words that many names share, to see that "Gulf Lights Trading LLC" is "Gulf Lights". */
export const nameKey = (s: string) => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(w => !COMMON.has(w)).join(' ')
const alike = (a: string, b: string) => !!a && !!b && (a === b || (Math.min(a.length, b.length) >= 5 && (a.startsWith(b + ' ') || b.startsWith(a + ' '))))
type Reach = { email: string; phone: string; trn: string }
/** The lead or the customer that already has this email, phone number or TRN; only what changed is looked for on a lead already here. */
export async function sameLead(tx: Tx, p: Principal, b: Reach, id?: string, cur?: Reach | null): Promise<string> {
  const other = `x.company_id=$1 AND x.status <> 'Converted' AND x.merged_into IS NULL AND x.id <> $3`
  const looks: [string, string, string, string | null][] = [
    [b.email, b.email.toLowerCase(), `lower(x.email)=$2`, `SELECT p.name FROM crm_contact c JOIN party p ON p.company_id=c.company_id AND p.id=c.party_id WHERE c.company_id=$1 AND lower(c.email)=$2`],
    [b.phone, phoneKey(b.phone), `${PHONE_SQL('x.phone')}=$2`, null],
    [b.trn, b.trn.replace(/\D/g, ''), `x.trn=$2`, `SELECT p.name FROM party p WHERE p.company_id=$1 AND p.kind='customer' AND p.trn=$2`],
  ]
  const was = cur ? [cur.email.toLowerCase(), phoneKey(cur.phone), cur.trn] : null
  for (const [i, [shown, k, cond, customers]] of looks.entries()) {
    if (!k || (was && was[i] === k)) continue
    const dup = (await tx.query<{ id: string; no: string; name: string }>(`SELECT x.id, x.doc_no AS no, x.name FROM crm_lead x WHERE ${other} AND ${cond} ORDER BY x.created LIMIT 1`, [p.companyId, k, id ?? ''])).rows[0]
    // someone else's lead is not described to a person who may not see it
    if (dup && !(await crmVisible(tx, p, 'crm_lead', dup.id))) return `${shown} is already a lead of another salesperson or branch. Ask your sales manager.`
    if (dup) return `${shown} is already lead ${dup.no} (${dup.name}).`
    if (!id && customers) {
      const c = (await tx.query<{ name: string }>(`${customers} LIMIT 1`, [p.companyId, k])).rows[0]
      if (c) return `${shown} is already ${i === 0 ? 'a contact at' : 'the TRN of customer'} ${c.name}. Add a deal for them instead.`
    }
  }
  return ''
}
export interface Alike { kind: 'lead' | 'customer' | 'contact'; id: string; label: string }
/** Records that look like this lead but may be another: the same company name, or a customer contact on the same phone. For the person to judge. */
export async function similarTo(tx: Tx, p: Principal, b: { company: string; phone: string }, id?: string): Promise<Alike[]> {
  const out: Alike[] = [], key = nameKey(b.company), ph = phoneKey(b.phone)
  if (ph) for (const c of (await tx.query<{ id: string; name: string; party: string }>(`SELECT p.id, c.name, p.name AS party FROM crm_contact c JOIN party p ON p.company_id=c.company_id AND p.id=c.party_id
      WHERE c.company_id=$1 AND p.kind='customer' AND ${PHONE_SQL('c.phone')}=$2 LIMIT 3`, [p.companyId, ph])).rows) out.push({ kind: 'contact', id: c.id, label: `${c.name}, contact at ${c.party}` })
  if (key.length < 3) return out
  const first = `%${key.split(' ')[0]!.replace(/[%_\\]/g, '')}%`
  const cs = (await tx.query<{ id: string; name: string; code: string }>(`SELECT id, name, code FROM party WHERE company_id=$1 AND kind='customer' AND name ILIKE $2 LIMIT 200`, [p.companyId, first])).rows
  for (const c of cs) if (alike(nameKey(c.name), key) && !out.some(o => o.id === c.id)) out.push({ kind: 'customer', id: c.id, label: `${c.name} (${c.code})` })
  const ls = (await tx.query<{ id: string; no: string; name: string; company: string }>(`SELECT x.id, x.doc_no AS no, x.name, x.company FROM crm_lead x WHERE x.company_id=$1 AND x.company ILIKE $2 AND x.status <> 'Converted' AND x.merged_into IS NULL AND x.id <> $3${crmSql(p, 'x', 'crm_lead')} LIMIT 200`, [p.companyId, first, id ?? ''])).rows
  for (const l of ls) if (alike(nameKey(l.company), key)) out.push({ kind: 'lead', id: l.id, label: `${l.no} ${l.name}, ${l.company}` })
  return out.slice(0, 6)
}

/** What a lead must have; one that is already here, or that is already a customer, is refused. */
export async function checkLead(tx: Tx, p: Principal, b: LeadBody, id?: string) {
  if (!b.name) throw badRequest('Enter the person\'s name.')
  if (!b.email && !b.phone) throw badRequest('Enter an email or a phone number, so the lead can be reached.')
  if (!emailOk(b.email)) throw badRequest('That email address does not look right.')
  const cur = id ? await leadById(tx, p.companyId, id) : null
  checkFields(b, cur ?? null, { name: 'person', company: 'name', email: 'email', phone: 'phone', trn: 'trn' })
  const dup = await sameLead(tx, p, b, id, cur)
  if (dup) throw conflict(dup)
  if (b.campaignId && !(await tx.query('SELECT 1 FROM crm_campaign WHERE company_id=$1 AND id=$2', [p.companyId, b.campaignId])).rowCount) throw badRequest('Choose the campaign.')
  for (const i of b.items ?? []) if (!(await tx.query('SELECT 1 FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, i.sku])).rowCount) throw badRequest(`Item ${i.sku} is not on the item list.`)
}
async function saveItems(tx: Tx, companyId: string, id: string, items: LeadBody['items']) {
  if (!items) return
  await tx.query('DELETE FROM crm_lead_item WHERE company_id=$1 AND lead_id=$2', [companyId, id])
  let n = 0
  for (const i of items) await tx.query('INSERT INTO crm_lead_item (company_id, lead_id, line_no, sku, qty, note) VALUES ($1,$2,$3,$4,$5,$6)', [companyId, id, ++n, i.sku, i.qty, i.note])
}
/** A new lead: checked, numbered, given to its owner (named, or by the assignment rules), with its first follow-up booked if a date is given. */
export async function addLead(tx: Tx, p: Principal, b: LeadBody, ip: string, how: { importRow?: number } = {}): Promise<Lead> {
  await checkLead(tx, p, b)
  const id = randomUUID(), t = today(), no = await nextDocNo(tx, p.companyId, 'LD', t)
  // no owner given: the assignment rules pick one, and say why
  // (a role that keeps its own records only is always the owner of what it adds)
  let owner: Owner | null = null
  if (!b.ownerId && (!b.owner || b.owner === 'Unassigned') && p.crmScope !== 'own') {
    const a = await assignOwner(tx, p.companyId, b)
    if (a) { const u = await userByName(tx, p.companyId, a.owner); owner = { id: u?.id ?? null, name: u?.name.slice(0, 80) ?? a.owner }; b.assignedBy = a.why }
  }
  owner ??= await ownerFor(tx, p, b)
  const branchId = await branchFor(tx, p, { branchId: b.branchId, ownerId: owner.id })
  await tx.query(`INSERT INTO crm_lead (company_id, id, doc_no, name, company, designation, email, phone, city, industry, source, rating, owner, assigned_by, est_value, campaign_id, notes, created, created_by, owner_id, branch_id, party_type, trn)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
    [p.companyId, id, no, b.name, b.company, b.designation, b.email, b.phone, b.city, b.industry, b.source, b.rating, owner.name, b.assignedBy || null, round2(b.estValue), b.campaignId || null, b.notes || null, t, p.userId, owner.id, branchId, b.partyType, b.trn])
  await saveItems(tx, p.companyId, id, b.items)
  await audit(tx, p, 'create', 'lead', id, null, { no, name: b.name, source: b.source, owner: owner.name, branchId, ...how }, ip)
  if (b.followUp) {
    const aid = randomUUID(), ano = await nextDocNo(tx, p.companyId, 'ACT', t)
    await tx.query(`INSERT INTO crm_activity (company_id, id, doc_no, type, subject, due, owner, priority, rel_kind, rel_id, direction, created, created_by, owner_id, branch_id) VALUES ($1,$2,$3,'Call',$4,$5,$6,$7,'lead',$8,'Outbound',$9,$10,$11,$12)`,
      [p.companyId, aid, ano, `Follow up with ${b.name}`.slice(0, 200), b.followUp, owner.name, b.rating === 'Hot' ? 'High' : 'Normal', id, t, p.userId, owner.id, branchId])
  }
  return (await leadById(tx, p.companyId, id))!
}

export async function crmPlusRoutes(app: FastifyInstance) {
  const db = app.db

  /* ---------------- contacts ---------------- */
  app.get('/contacts', async req => {
    const p = me(req); view(p)
    return withCompany(db, p.companyId, async tx => (await tx.query(`SELECT ${CONTACT} FROM crm_contact c JOIN party p ON p.company_id=c.company_id AND p.id=c.party_id WHERE c.company_id=$1 ORDER BY c.name`, [p.companyId])).rows)
  })
  app.post('/contacts', async req => {
    const p = me(req); edit(p)
    const b = z.object({ name: z.string().trim().max(120).default(''), partyId: z.string().default(''), role: z.string().trim().max(80).default(''), email: z.string().trim().max(120).default(''), phone: z.string().trim().max(40).default(''),
      optIn: z.boolean().default(false), primary: z.boolean().default(false) }).parse(req.body)
    if (!b.name) throw badRequest('Enter the contact\'s name.')
    if (!b.email && !b.phone) throw badRequest('Enter an email or a phone number.')
    if (!emailOk(b.email)) throw badRequest('That email address does not look right.')
    checkFields(b, null, { name: 'person', email: 'email', phone: 'phone' })
    return withCompany(db, p.companyId, async tx => {
      if (!(await tx.query('SELECT 1 FROM party WHERE company_id=$1 AND id=$2', [p.companyId, b.partyId])).rowCount) throw badRequest('Choose the company they work for.')
      const id = await insertContact(tx, p, b)
      await audit(tx, p, 'create', 'contact', id, null, { name: b.name, partyId: b.partyId }, req.ip)
      return contactById(tx, p.companyId, id)
    })
  })
  app.post('/contacts/:id/primary', async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }
    return withCompany(db, p.companyId, async tx => {
      if (!(await contactById(tx, p.companyId, id))) throw notFound('Contact')
      await makeMain(tx, p.companyId, id)
      await audit(tx, p, 'main_contact', 'contact', id, null, null, req.ip)
      return contactById(tx, p.companyId, id)
    })
  })
  app.post('/contacts/:id/opt-in', async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }
    const b = z.object({ on: z.boolean() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const r = await tx.query('UPDATE crm_contact SET opt_in=$3, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.on])
      if (!r.rowCount) throw notFound('Contact')
      await audit(tx, p, b.on ? 'opt_in' : 'opt_out', 'contact', id, null, null, req.ip)
      return contactById(tx, p.companyId, id)
    })
  })
  app.post('/contacts/:id/touch', async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }
    const b = z.object({ note: z.string().trim().max(500).default('') }).parse(req.body)
    if (!b.note) throw badRequest('Say what was discussed.')
    return withCompany(db, p.companyId, async tx => {
      const r = await tx.query('UPDATE crm_contact SET last_contact=$3, note=$4, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, today(), b.note])
      if (!r.rowCount) throw notFound('Contact')
      await audit(tx, p, 'contacted', 'contact', id, null, { note: b.note }, req.ip)
      return contactById(tx, p.companyId, id)
    })
  })

  /* ---------------- campaigns ---------------- */
  app.get('/campaigns', async req => {
    const p = me(req); view(p)
    return withCompany(db, p.companyId, async tx => (await tx.query(`SELECT ${CAMPAIGN} FROM crm_campaign WHERE company_id=$1 ORDER BY start_date, doc_no`, [p.companyId])).rows)
  })
  app.post('/campaigns', async req => {
    const p = me(req); edit(p)
    const b = z.object({ name: z.string().trim().max(160).default(''), channel: z.enum(['Email', 'WhatsApp', 'Exhibition', 'Social media', 'Event']), start: z.string().default(''), end: z.string().default(''),
      budget: z.number().min(0, 'Enter the budget.').max(1e12).default(0), stages: z.array(z.enum(['Lead', 'Qualified', 'Customer', 'Inactive'])).max(4).default([]), cities: z.array(z.string().trim().max(60)).max(30).default([]),
      message: z.string().trim().max(2000).default('') }).parse(req.body)
    if (!b.name) throw badRequest('Name the campaign.')
    if (!dateStr.safeParse(b.start).success || !dateStr.safeParse(b.end).success || b.end < b.start) throw badRequest('The end date must be on or after the start date.')
    return withCompany(db, p.companyId, async tx => {
      const id = randomUUID(), no = await nextDocNo(tx, p.companyId, 'CMP', today())
      await tx.query(`INSERT INTO crm_campaign (company_id, id, doc_no, name, channel, start_date, end_date, budget, stages, cities, message, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [p.companyId, id, no, b.name, b.channel, b.start, b.end, round2(b.budget), b.stages, b.cities.filter(Boolean), b.message, p.userId])
      await audit(tx, p, 'create', 'campaign', id, null, { no, name: b.name, channel: b.channel }, req.ip)
      return (await tx.query(`SELECT ${CAMPAIGN} FROM crm_campaign WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]
    })
  })
  /** Email or WhatsApp to everyone in its audience, once, while it runs (the message itself is sent by the mail or WhatsApp service). */
  app.post('/campaigns/:id/send', async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }
    return withCompany(db, p.companyId, async tx => {
      const c = (await tx.query<{ no: string; channel: string; start: string; end: string; sentOn: string | null; message: string; stages: string[]; cities: string[] }>(`SELECT ${CAMPAIGN} FROM crm_campaign WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]
      if (!c) throw notFound('Campaign')
      if (c.channel !== 'Email' && c.channel !== 'WhatsApp') throw badRequest(`A ${c.channel.toLowerCase()} campaign is not sent from here. Record its enquiries as they come.`)
      if (c.sentOn) throw conflict(`${c.no} was already sent on ${c.sentOn}.`)
      const t = today()
      if (t < c.start || t > c.end) throw badRequest('Send it while the campaign is running, between its start and end dates.')
      if (!c.message.trim()) throw badRequest('Write the message first.')
      const to = (await tx.query<{ id: string }>(`SELECT c.id FROM crm_contact c JOIN party p ON p.company_id=c.company_id AND p.id=c.party_id
          WHERE c.company_id=$1 AND p.kind='customer' AND c.opt_in AND (cardinality($2::text[]) = 0 OR p.stage = ANY($2)) AND (cardinality($3::text[]) = 0 OR p.city = ANY($3))
            AND (CASE WHEN $4 = 'Email' THEN c.email <> '' ELSE c.phone <> '' END)`, [p.companyId, c.stages, c.cities, c.channel])).rows
      if (!to.length) throw badRequest('Nobody in the audience: check the stages and cities, and that contacts agreed to marketing.')
      const r = await tx.query(`UPDATE crm_campaign SET sent_on=$3, reached=$4, version=version+1 WHERE company_id=$1 AND id=$2 AND sent_on IS NULL`, [p.companyId, id, t, to.length])
      if (!r.rowCount) throw conflict(`${c.no} was already sent.`)
      await tx.query('UPDATE crm_contact SET last_contact=$3 WHERE company_id=$1 AND id = ANY($2)', [p.companyId, to.map(x => x.id), t])
      await audit(tx, p, 'send', 'campaign', id, null, { channel: c.channel, reached: to.length }, req.ip)
      return (await tx.query(`SELECT ${CAMPAIGN} FROM crm_campaign WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]
    })
  })
  app.post('/campaigns/:id/spend', async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }
    const b = z.object({ amount: z.number() }).parse(req.body)
    if (!(b.amount > 0)) throw badRequest('Enter an amount above zero.')
    return withCompany(db, p.companyId, async tx => {
      const r = await tx.query('UPDATE crm_campaign SET spent = spent + $3, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, round2(b.amount)])
      if (!r.rowCount) throw notFound('Campaign')
      await audit(tx, p, 'spend', 'campaign', id, null, { amount: round2(b.amount) }, req.ip)
      return (await tx.query(`SELECT ${CAMPAIGN} FROM crm_campaign WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]
    })
  })

  /* ---------------- leads ---------------- */
  app.get('/leads', async req => {
    const p = me(req); view(p)
    const q = since.parse(req.query), seen = `x.company_id=$1 AND x.merged_into IS NULL${crmSql(p, 'x', 'crm_lead')}`
    return withCompany(db, p.companyId, async tx => {
      if (!q.changedSince) return (await tx.query(`SELECT ${LEAD} FROM crm_lead x WHERE ${seen} ORDER BY created, doc_no`, [p.companyId])).rows
      if (await teamsMoved(tx, p, q.changedSince)) return READ_ALL
      const rows = (await tx.query(`SELECT ${LEAD} FROM crm_lead x WHERE ${seen} AND (${newer('x', '$2')}
          OR x.id IN (SELECT li.lead_id FROM crm_lead_item li WHERE li.company_id=$1 AND ${newer('li', '$2')})
          OR x.id IN (SELECT ml.merged_into FROM crm_lead ml WHERE ml.company_id=$1 AND ml.merged_into IS NOT NULL AND ${newer('ml', '$2')})) ORDER BY created, doc_no`, [p.companyId, q.changedSince])).rows
      return { rows, ...(await tx.query<{ total: number; parts: number }>(`SELECT count(*)::int AS total, COALESCE(sum(x.version),0)::float AS parts FROM crm_lead x WHERE ${seen}`, [p.companyId])).rows[0]! }
    })
  })
  app.get('/lead-routing', async req => {
    const p = me(req)
    requirePerm(p, 'crm', 'view')
    return withCompany(db, p.companyId, async tx => ({ ...(await routingOf(tx, p.companyId)), canEdit: can(p, 'crm', 'post') }))
  })
  app.put('/lead-routing', async req => {
    const p = me(req)
    requirePerm(p, 'crm', 'post')
    const b = z.object({ mode: z.enum(['manual', 'round-robin', 'by-city']), owners: z.array(z.string().trim().max(80)).max(50), cityOwners: z.record(z.string().max(60), z.string().max(80)).default({}), /** left out: kept as they are */ rules: z.array(RuleZ).max(50).optional() }).parse(req.body)
    if (b.rules && new Set(b.rules.map(r => r.id)).size !== b.rules.length) throw badRequest('Two rules have the same id.')
    const owners = [...new Set(b.owners.filter(Boolean))]
    if (b.mode !== 'manual' && !owners.length) throw badRequest('Pick at least one salesperson to receive new leads.')
    const cityOwners = Object.fromEntries(Object.entries(b.cityOwners).filter(([c, o]) => c.trim() && o.trim()).map(([c, o]) => [c.trim(), o.trim()]))
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`lead_routing:${p.companyId}`])
      const before = await routingOf(tx, p.companyId), rules = b.rules ?? before.rules
      if (b.rules) for (const r of b.rules) {
        const off = (await tx.query<{ n: string }>('SELECT o AS n FROM unnest($2::text[]) o WHERE NOT EXISTS (SELECT 1 FROM app_user u WHERE u.company_id=$1 AND u.active AND u.name=o)', [p.companyId, r.owners])).rows[0]
        if (off) throw badRequest(`${r.name}: ${off.n} is not an active user. Choose someone else.`)
        if (r.branchIds.length && (await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id = ANY($2)', [p.companyId, r.branchIds])).rowCount !== new Set(r.branchIds).size) throw badRequest(`${r.name}: one of the branches does not exist.`)
      }
      const next = Math.min(before.next, Math.max(0, owners.length - 1))
      await tx.query(`INSERT INTO lead_routing (company_id, mode, owners, city_owners, next, updated_by, rules) VALUES ($1,$2,$3,$4,$5,$6,$7)
                      ON CONFLICT (company_id) DO UPDATE SET mode=$2, owners=$3, city_owners=$4, next=$5, updated_by=$6, rules=$7, updated_at=now()`,
        [p.companyId, b.mode, JSON.stringify(owners), JSON.stringify(cityOwners), next, p.userId, JSON.stringify(rules)])
      await audit(tx, p, 'update', 'lead_routing', p.companyId, before, { mode: b.mode, owners, cityOwners, rules }, req.ip)
      return { mode: b.mode, owners, cityOwners, next, rules, ruleNext: before.ruleNext, canEdit: true }
    })
  })

  app.post('/leads', async req => {
    const p = me(req); edit(p)
    const b = LeadIn.parse(req.body)
    return withCompany(db, p.companyId, tx => addLead(tx, p, b, req.ip))
  })
  app.put('/leads/:id', async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }
    const b = LeadIn.extend({ version: z.number().int() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const l = await seen(tx, p, 'crm_lead', id, 'Lead', leadById)
      requireUnmerged(l)
      if (l.status === 'Converted') throw conflict(`${l.no} has been converted. Edit the customer instead.`)
      await checkLead(tx, p, b, id)
      const owner = await ownerFor(tx, p, b, ownerOf(l))
      const branchId = await branchFor(tx, p, { branchId: b.branchId, ownerId: owner.id }, l)
      const r = await tx.query(`UPDATE crm_lead SET name=$3, company=$4, designation=$5, email=$6, phone=$7, city=$8, industry=$9, source=$10, rating=$11, owner=$12, est_value=$13, campaign_id=$14, notes=$15, owner_id=$17, branch_id=$18, party_type=$19, trn=$20, version=version+1
        WHERE company_id=$1 AND id=$2 AND version=$16 AND status <> 'Converted'`,
        [p.companyId, id, b.name, b.company, b.designation, b.email, b.phone, b.city, b.industry, b.source, b.rating, owner.name, round2(b.estValue), b.campaignId || null, b.notes || null, b.version, owner.id, branchId, b.partyType, b.trn])
      if (!r.rowCount) throw conflict('Someone else changed this lead. Reload and try again.')
      await saveItems(tx, p.companyId, id, b.items)
      await audit(tx, p, 'update', 'lead', id, { owner: l.owner, branchId: l.branchId }, { name: b.name, owner: owner.name, branchId }, req.ip)
      return leadById(tx, p.companyId, id)
    })
  })
  app.post('/leads/:id/status', async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }
    const b = z.object({ status: z.enum(LEAD_STATUSES), reason: z.string().trim().max(300).default('') }).parse(req.body)
    if (b.status === 'Converted') throw badRequest('Use Convert to turn the lead into a customer.')
    if (b.status === 'Unqualified' && !b.reason) throw badRequest('Say why the lead is not qualified.')
    return withCompany(db, p.companyId, async tx => {
      const l = await seen(tx, p, 'crm_lead', id, 'Lead', leadById)
      requireUnmerged(l)
      const r = await tx.query(`UPDATE crm_lead SET status=$3, disqualify_reason=$4, version=version+1 WHERE company_id=$1 AND id=$2 AND status <> 'Converted'`, [p.companyId, id, b.status, b.status === 'Unqualified' ? b.reason : null])
      if (!r.rowCount) throw conflict(`${l.no} has been converted.`)
      await audit(tx, p, 'status', 'lead', id, { status: l.status }, { status: b.status, reason: b.reason || undefined }, req.ip)
      return leadById(tx, p.companyId, id)
    })
  })
  /** The customer (new or existing), the person as its contact, a deal if asked; the lead's open follow-ups move to the deal or the customer. */
  app.post('/leads/:id/convert', async req => {
    const p = me(req)
    requirePerm(p, 'crm', 'post')
    const { id } = req.params as { id: string }
    const b = z.object({ customerId: z.string().nullish(), deal: z.object({ title: z.string().trim().max(200).default(''), amount: z.number().min(0).max(1e12), stage: z.string().trim().min(1).max(40),
      expectedClose: dateStr, wh: z.string().nullish(), items: z.boolean().default(false) }).nullish() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const l = await seen(tx, p, 'crm_lead', id, 'Lead', leadById)
      requireUnmerged(l)
      if (l.status === 'Converted') throw conflict(`${l.no} was already converted on ${l.convertedOn}. A duplicate customer was blocked.`)
      if (l.status === 'Unqualified') throw conflict(`${l.no} is marked unqualified. Reopen it first.`)
      const t = today()
      let customer: { id: string; name: string }, waiting: Waiting | null = null
      if (b.customerId) {
        const c = (await tx.query<{ id: string; name: string }>(`SELECT id, name FROM party WHERE company_id=$1 AND id=$2 AND kind='customer'`, [p.companyId, b.customerId])).rows[0]
        if (!c) throw badRequest('Choose the customer.')
        customer = c
      } else {
        if (!can(p, 'crm', 'create') && !can(p, 'sales', 'create')) throw forbidden('Your role cannot create customers.')
        const person = l.partyType === 'individual', name = (person ? l.name : l.company || l.name).trim(), [first, ...rest] = l.name.trim().split(/\s+/)
        const same = (await tx.query<{ name: string; code: string }>(`SELECT name, code FROM party WHERE company_id=$1 AND kind='customer' AND lower(name)=lower($2)`, [p.companyId, name])).rows[0]
        if (same) throw conflict(`${same.name} is already a customer (${same.code}). Choose it as the existing customer.`)
        const cid = randomUUID(), code = await nextCode(tx, p.companyId, 'CUSTOMER', 'C')
        await tx.query(`INSERT INTO party (company_id, id, kind, code, name, contact, phone, email, city, credit_days, stage, trn, party_type, first_name, last_name) VALUES ($1,$2,'customer',$3,$4,$5,$6,$7,$8,30,'Qualified',$9,$10,$11,$12)`,
          [p.companyId, cid, code, name, l.name, l.phone, l.email, l.city || 'Dubai', l.trn || null, l.partyType, person ? first : '', person ? rest.join(' ') : ''])
        await audit(tx, p, 'create', 'customer', cid, null, { code, name, fromLead: l.no }, req.ip)
        waiting = await newMaster(tx, p, 'customer', cid, { ip: req.ip })
        customer = { id: cid, name }
      }
      const known = l.email ? (await tx.query<{ id: string }>('SELECT id FROM crm_contact WHERE company_id=$1 AND lower(email)=lower($2)', [p.companyId, l.email])).rows[0] : undefined
      const contactId = known?.id ?? await insertContact(tx, p, { name: l.name, partyId: customer.id, role: l.designation, email: l.email, phone: l.phone, optIn: true, lastContact: l.lastActivity })
      let dealId: string | null = null, dealNo: string | null = null
      if (b.deal) {
        if (!(b.deal.amount > 0) && !(b.deal.items && l.items.length)) throw badRequest('Enter the estimated amount.')
        if (b.deal.stage === 'Won' || b.deal.stage === 'Lost') throw badRequest('A new deal starts open.')
        await requireStage(tx, p.companyId, b.deal.stage)
        let wh: string | null = null, whBranch: string | null = null
        if (b.deal.wh) {
          const w = (await tx.query<{ id: string; branch_id: string }>('SELECT id, branch_id FROM warehouse WHERE company_id=$1 AND id=$2', [p.companyId, b.deal.wh])).rows[0]
          if (!w) throw badRequest('Choose one of the stores.')
          requireBranch(p, w.branch_id); wh = w.id; whBranch = w.branch_id
        }
        dealId = randomUUID(); dealNo = await nextDocNo(tx, p.companyId, 'DEAL', t)
        await tx.query(`INSERT INTO deal (company_id, id, doc_no, title, customer_id, owner, stage, created, expected_close, wh, amount, source, next_step, created_by, owner_id, branch_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'',$13,$14,$15)`,
          [p.companyId, dealId, dealNo, b.deal.title || `${customer.name}: ${l.company || l.name}`, customer.id, l.owner || 'Unassigned', b.deal.stage, t, b.deal.expectedClose, wh, b.deal.items && l.items.length ? null : round2(b.deal.amount), l.source, p.userId, l.ownerId, whBranch ?? l.branchId])
        // the products the lead asked about become the deal's lines, at their list price
        if (b.deal.items) {
          let n = 0
          for (const i of l.items) {
            const it = (await tx.query<{ sale_price: string; active: boolean }>('SELECT sale_price, active FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, i.sku])).rows[0]!
            if (!it.active || !(Number(it.sale_price) > 0)) throw badRequest(`${i.sku} ${it.active ? 'has no list price' : 'is inactive'}, so it cannot go on the deal. Untick the products, and add them on the deal later.`)
            await tx.query('INSERT INTO deal_line VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, dealId, ++n, i.sku, i.qty, it.sale_price])
          }
        }
        await tx.query('INSERT INTO deal_stage_log VALUES ($1,$2,1,$3,$4,$5)', [p.companyId, dealId, t, b.deal.stage, p.userId])
        await audit(tx, p, 'create', 'deal', dealId, null, { docNo: dealNo, fromLead: l.no }, req.ip)
      }
      await tx.query(`UPDATE crm_activity SET rel_kind=$4, rel_id=$5, version=version+1 WHERE company_id=$1 AND rel_kind='lead' AND rel_id=$2 AND status=$3`, [p.companyId, id, 'Open', dealId ? 'deal' : 'customer', dealId ?? customer.id])
      const r = await tx.query(`UPDATE crm_lead SET status='Converted', converted_on=$3, customer_id=$4, contact_id=$5, deal_id=$6, version=version+1 WHERE company_id=$1 AND id=$2 AND status NOT IN ('Converted','Unqualified')`,
        [p.companyId, id, t, customer.id, contactId, dealId])
      if (!r.rowCount) throw conflict(`${l.no} has moved on. Reload and try again.`)
      await audit(tx, p, 'convert', 'lead', id, { status: l.status }, { customerId: customer.id, dealNo }, req.ip)
      return { lead: await leadById(tx, p.companyId, id), customerId: customer.id, contactId, dealId, dealNo, ...(waiting ? { waiting } : {}) }
    })
  })

  /* ---------------- tasks, calls and meetings ---------------- */
  app.get('/activities', async req => {
    const p = me(req); view(p)
    const q = since.parse(req.query), some = crmSql(p, 'x', 'crm_activity'), seen = `x.company_id=$1${some}`
    return withCompany(db, p.companyId, async tx => {
      const all = async () => (await tx.query(`SELECT ${ACTIVITY} FROM crm_activity x WHERE ${seen} ORDER BY due, doc_no`, [p.companyId])).rows
      if (!q.changedSince) return all()
      // someone who sees an activity through its lead or deal may gain or lose it when that changes hands: -1 reads the list whole
      if (some && (await tx.query(`SELECT 1 FROM crm_lead l WHERE l.company_id=$1 AND ${newer('l', '$2')} UNION ALL SELECT 1 FROM deal l WHERE l.company_id=$1 AND ${newer('l', '$2')} UNION ALL SELECT 1 FROM deal_member l WHERE l.company_id=$1 AND ${newer('l', '$2')} LIMIT 1`, [p.companyId, q.changedSince])).rowCount || await teamsMoved(tx, p, q.changedSince)) return READ_ALL
      const rows = (await tx.query(`SELECT ${ACTIVITY} FROM crm_activity x WHERE ${seen} AND ${newer('x', '$2')} ORDER BY due, doc_no`, [p.companyId, q.changedSince])).rows
      return { rows, ...(await tx.query<{ total: number; parts: number }>(`SELECT count(*)::int AS total, COALESCE(sum(x.version),0)::float AS parts FROM crm_activity x WHERE ${seen}`, [p.companyId])).rows[0]! }
    })
  })
  /** A lead that is converted, not qualified or merged, and a deal that is lost: nothing more is booked on it by itself. */
  const closedRecord = async (tx: Tx, companyId: string, kind: string, id: string) =>
    (kind === 'lead' && !!(await tx.query(`SELECT 1 FROM crm_lead WHERE company_id=$1 AND id=$2 AND (status IN ('Converted','Unqualified') OR merged_into IS NOT NULL)`, [companyId, id])).rowCount)
    || (kind === 'deal' && !(await tx.query(`SELECT 1 FROM deal WHERE company_id=$1 AND id=$2 AND stage <> 'Lost'`, [companyId, id])).rowCount)
  const checkAct = async (tx: Tx, p: Principal, b: z.infer<typeof ActIn>, on: string) => {
    if (!b.subject) throw badRequest('Give the activity a subject, such as "Call about the BOQ".')
    if (!dateStr.safeParse(b.due).success) throw badRequest('Choose the date.')
    const rel = b.related
    const ok = rel.id && (rel.kind === 'lead' ? (await tx.query('SELECT 1 FROM crm_lead WHERE company_id=$1 AND id=$2', [p.companyId, rel.id])).rowCount && await crmVisible(tx, p, 'crm_lead', rel.id)
      : rel.kind === 'deal' ? (await tx.query('SELECT 1 FROM deal WHERE company_id=$1 AND id=$2', [p.companyId, rel.id])).rowCount && await crmVisible(tx, p, 'deal', rel.id)
        : (await tx.query(`SELECT 1 FROM party WHERE company_id=$1 AND id=$2 AND kind='customer'`, [p.companyId, rel.id])).rowCount)
    if (!ok) throw badRequest('Choose the lead, customer or deal it is about.')
    if (rel.kind === 'lead' && (await tx.query(`SELECT 1 FROM crm_lead WHERE company_id=$1 AND id=$2 AND (status='Converted' OR merged_into IS NOT NULL)`, [p.companyId, rel.id])).rowCount)
      throw badRequest('This lead is converted: add the follow-up on the customer or the deal.')
    if (b.minutes != null && b.minutes < 0) throw badRequest('Minutes cannot be negative.')
    if (b.done && b.due > on) throw badRequest('A completed activity cannot be dated in the future.')
    if (b.repeat && b.repeatUntil && b.repeatUntil < b.due) throw badRequest('The last date of a repeating activity cannot be before its first.')
    const open = !b.done
    return { direction: b.type === 'Call' || b.type === 'Email' ? b.direction ?? 'Outbound' : null, minutes: b.type === 'Task' || b.type === 'Email' ? null : b.minutes ?? null, location: b.type === 'Meeting' || b.type === 'Visit' ? b.location || null : null,
      repeat: open ? b.repeat ?? null : null, until: open && b.repeat ? b.repeatUntil || null : null, remind: open ? b.remindMin ?? null : null }
  }
  /** The branch of the lead or deal an activity is about. */
  const relBranch = async (tx: Tx, companyId: string, rel: { kind: string; id: string }) => rel.kind === 'customer' ? null
    : (await tx.query<{ b: string | null }>(`SELECT branch_id AS b FROM ${rel.kind === 'lead' ? 'crm_lead' : 'deal'} WHERE company_id=$1 AND id=$2`, [companyId, rel.id])).rows[0]?.b ?? null
  /** What came of an activity in words, and the follow-up it leads to: the one asked for, or else the one the company set for that outcome. */
  const cameOf = async (tx: Tx, p: Principal, b: { outcome?: string | null; outcomeId?: string | null; followUp?: { type: ActType; subject: string; due: string } | null }, a: { relKind: string; relId: string; repeat?: string | null }, t: string) => {
    const rule = b.outcomeId ? (await outcomesOf(tx, p.companyId)).find(o => o.id === b.outcomeId) : undefined
    if (b.outcomeId && !rule) throw badRequest('Choose the outcome from the list.')
    const text = [rule?.label, b.outcome].filter(Boolean).join(': ').slice(0, 500)
    if (b.followUp !== undefined || !rule?.next) return { text, follow: b.followUp?.subject ? b.followUp : null, auto: false }
    // a repeating one comes back by itself, and nothing is booked on a record that is closed
    if (a.repeat || await closedRecord(tx, p.companyId, a.relKind, a.relId)) return { text, follow: null, auto: false }
    return { text, follow: { type: rule.next, subject: rule.subject, due: plusDays(t, rule.days) }, auto: true }
  }
  const bookNext = async (tx: Tx, p: Principal, a: Act, f: { type: ActType; subject: string; due: string }, t: string) => {
    const nid = randomUUID(), no = await nextDocNo(tx, p.companyId, 'ACT', t)
    await tx.query(`INSERT INTO crm_activity (company_id, id, doc_no, type, subject, due, owner, priority, rel_kind, rel_id, direction, minutes, created, created_by, owner_id, branch_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [p.companyId, nid, no, f.type, f.subject, f.due, a.owner, a.priority, a.relKind, a.relId, f.type === 'Call' || f.type === 'Email' ? 'Outbound' : null, null, t, p.userId, a.ownerId, a.branchId])
    return activityById(tx, p.companyId, nid)
  }
  app.post('/activities', async req => {
    const p = me(req); edit(p)
    const b = ActIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const t = today()
      const x = await checkAct(tx, p, b, t)
      const owner = await ownerFor(tx, p, b), branchId = await branchFor(tx, p, { branchId: b.branchId, whBranch: await relBranch(tx, p.companyId, b.related), ownerId: owner.id })
      const done = b.done ? await cameOf(tx, p, b, { relKind: b.related.kind, relId: b.related.id }, t) : null
      const id = randomUUID(), no = await nextDocNo(tx, p.companyId, 'ACT', t)
      await tx.query(`INSERT INTO crm_activity (company_id, id, doc_no, type, subject, due, time, owner, priority, status, rel_kind, rel_id, direction, minutes, location, notes, outcome, done_on, created, created_by, owner_id, branch_id, repeat, repeat_from, repeat_until, remind_min)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)`,
        [p.companyId, id, no, b.type, b.subject, b.due, b.time || null, owner.name, b.priority, b.done ? 'Done' : 'Open', b.related.kind, b.related.id, x.direction, x.minutes, x.location, b.notes || null,
          done?.text || null, b.done ? b.due : null, t, p.userId, owner.id, branchId, x.repeat, x.repeat ? b.due : null, x.until, x.remind])
      if (b.done) await touch(tx, p.companyId, b.related.kind, b.related.id, b.due)
      await audit(tx, p, b.done ? 'log' : 'schedule', 'activity', id, null, { no, type: b.type, subject: b.subject, owner: owner.name }, req.ip)
      const made = await activityById(tx, p.companyId, id)
      if (done?.follow && made) await bookNext(tx, p, made, done.follow, t)
      return made
    })
  })
  app.put('/activities/:id', async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }
    const b = ActIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const a = await seen(tx, p, 'crm_activity', id, 'Activity', activityById)
      if (a.status !== 'Open') throw conflict(`${a.no} is already ${a.status.toLowerCase()}.`)
      const x = await checkAct(tx, p, { ...b, done: false }, today())
      const owner = await ownerFor(tx, p, b, ownerOf(a)), branchId = await branchFor(tx, p, { branchId: b.branchId, ownerId: owner.id }, a)
      const r = await tx.query(`UPDATE crm_activity SET subject=$3, due=$4, time=$5, owner=$6, priority=$7, rel_kind=$8, rel_id=$9, direction=$10, minutes=$11, location=$12, notes=$13, owner_id=$14, branch_id=$15,
          repeat=$16, repeat_from=CASE WHEN $16::text IS NULL THEN NULL WHEN repeat IS NOT DISTINCT FROM $16 AND due=$4 THEN COALESCE(repeat_from,$4) ELSE $4 END, repeat_until=$17, remind_min=$18,
          -- another date, time or notice is a new reminder; another date is a new chance before the manager is told
          reminded_at=CASE WHEN due=$4 AND time IS NOT DISTINCT FROM $5 AND remind_min IS NOT DISTINCT FROM $18 AND owner_id IS NOT DISTINCT FROM $14 THEN reminded_at END, escalated_on=CASE WHEN due=$4 THEN escalated_on END, version=version+1
        WHERE company_id=$1 AND id=$2 AND status='Open'`, [p.companyId, id, b.subject, b.due, b.time || null, owner.name, b.priority, b.related.kind, b.related.id, x.direction, x.minutes, x.location, b.notes || null, owner.id, branchId, x.repeat, x.until, x.remind])
      if (!r.rowCount) throw conflict(`${a.no} has moved on. Reload and try again.`)
      await audit(tx, p, 'update', 'activity', id, { owner: a.owner, due: a.due }, { subject: b.subject, owner: owner.name, due: b.due }, req.ip)
      return activityById(tx, p.companyId, id)
    })
  })
  /** The next one of a repeating activity, once this one is done or skipped; none after its last date. */
  const repeatIt = async (tx: Tx, p: Principal, a: Act, t: string): Promise<Act | null> => {
    if (!a.repeat) return null
    const due = nextRepeat(a.repeatFrom ?? a.due, a.repeat, a.due, t)
    if (a.repeatUntil && due > a.repeatUntil) return null
    // the record it is about is closed: nothing more to repeat
    if (await closedRecord(tx, p.companyId, a.relKind, a.relId)) return null
    const id = randomUUID(), no = await nextDocNo(tx, p.companyId, 'ACT', t)
    await tx.query(`INSERT INTO crm_activity (company_id, id, doc_no, type, subject, due, time, owner, priority, rel_kind, rel_id, direction, minutes, location, notes, created, created_by, owner_id, branch_id, repeat, repeat_from, repeat_until, remind_min)
      SELECT company_id, $3, $4, type, subject, $5, time, owner, priority, rel_kind, rel_id, direction, minutes, location, notes, $6, $7, owner_id, branch_id, repeat, COALESCE(repeat_from, due), repeat_until, remind_min FROM crm_activity WHERE company_id=$1 AND id=$2`, [p.companyId, a.id, id, no, due, t, p.userId])
    return (await activityById(tx, p.companyId, id))!
  }
  /** Done, with what came of it; and the next follow-up booked in the same step if asked. */
  app.post('/activities/:id/complete', async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }
    const b = z.object({ outcome: z.string().trim().max(500).default(''), ...DoneIn }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const a = await seen(tx, p, 'crm_activity', id, 'Activity', activityById)
      if (a.status !== 'Open') throw conflict(`${a.no} is already ${a.status.toLowerCase()}.`)
      if (a.type !== 'Task' && !b.outcome && !b.outcomeId) throw badRequest(`Note what came of the ${a.type.toLowerCase()}.`)
      const t = today(), came = await cameOf(tx, p, b, a, t)
      const r = await tx.query(`UPDATE crm_activity SET status='Done', done_on=$3, outcome=$4, version=version+1 WHERE company_id=$1 AND id=$2 AND status='Open'`, [p.companyId, id, t, came.text || null])
      if (!r.rowCount) throw conflict(`${a.no} is already done.`)
      await touch(tx, p.companyId, a.relKind, a.relId, t)
      const next = came.follow ? await bookNext(tx, p, a, came.follow, t) : null
      const repeated = await repeatIt(tx, p, a, t)
      await audit(tx, p, 'complete', 'activity', id, null, { outcome: came.text, ...(repeated ? { next: repeated.due } : next ? { next: next.due } : {}) }, req.ip)
      return { activity: await activityById(tx, p.companyId, id), next, repeated }
    })
  })
  /** Cancelled. Of a repeating one, `skip` cancels this date only and keeps the next; without it the repeating ends. */
  app.post('/activities/:id/cancel', async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }
    const { skip } = z.object({ skip: z.boolean().default(false) }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const a = await seen(tx, p, 'crm_activity', id, 'Activity', activityById)
      const r = await tx.query(`UPDATE crm_activity SET status='Cancelled', version=version+1 WHERE company_id=$1 AND id=$2 AND status='Open'`, [p.companyId, id])
      if (!r.rowCount) throw conflict(`${a.no} is already ${a.status.toLowerCase()}.`)
      const repeated = skip ? await repeatIt(tx, p, a, today()) : null
      await audit(tx, p, 'cancel', 'activity', id, null, repeated ? { next: repeated.due } : null, req.ip)
      return activityById(tx, p.companyId, id)
    })
  })
}
