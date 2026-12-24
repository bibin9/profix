/* Leads, many at a time (CRM stage 1): one lead for one person, a sheet of leads checked row by row, changes to the ticked
   leads, and merging two that are the same. These are the offline demo's rules; the server keeps the same ones
   (server/src/routes/crmplus.ts and leadtools.ts). */
import type { Data } from './types'
import { PostingError } from './engine'
import { audit } from './approvals'
import { campaigns, contacts, leads, activities, partyOf, saveLead, setLeadStatus, LEAD_RATINGS, LEAD_SOURCES, type Lead, type LeadItem, type LeadStatus } from './crm'
import type { ImportCol, ImportDef, ImportKind } from './dataimport'
import type { BulkOutcome } from './selection'
import { today } from './util'

const COMMON = new Set(['llc', 'l', 'c', 'fze', 'fzco', 'fzc', 'fz', 'dmcc', 'pjsc', 'psc', 'spc', 'co', 'company', 'est', 'establishment', 'the', 'ltd', 'limited', 'inc', 'and', 'trading', 'general', 'group', 'branch', 'sole', 'proprietorship'])
/** A company name without the words that many names share. */
export const nameKey = (s: string) => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(w => !COMMON.has(w)).join(' ')
const alike = (a: string, b: string) => !!a && !!b && (a === b || (Math.min(a.length, b.length) >= 5 && (a.startsWith(b + ' ') || b.startsWith(a + ' '))))
export interface Alike { kind: 'lead' | 'customer' | 'contact'; id: string; label: string }
/** Records that look like this lead but may be another, for the person to judge. */
export function similarTo(d: Data, b: { company: string; phone: string }, id?: string): Alike[] {
  const out: Alike[] = [], key = nameKey(b.company), ph = phoneKey(b.phone)
  if (ph) for (const c of contacts(d)) if (c.partyType === 'customer' && phoneKey(c.phone) === ph) out.push({ kind: 'contact', id: c.partyId, label: `${c.name}, contact at ${partyOf(d, c)?.name ?? ''}` })
  if (key.length >= 3) {
    for (const c of d.customers) if (!c.internal && alike(nameKey(c.name), key) && !out.some(o => o.id === c.id)) out.push({ kind: 'customer', id: c.id, label: `${c.name} (${c.code})` })
    for (const l of leads(d)) if (l.id !== id && l.status !== 'Converted' && alike(nameKey(l.company), key)) out.push({ kind: 'lead', id: l.id, label: `${l.no} ${l.name}, ${l.company}` })
  }
  return out.slice(0, 6)
}
/** The last nine digits, so +971 50 123 4567 and 050 123 4567 are the same number. */
export function phoneKey(s: string) { const d = s.replace(/\D/g, ''); return d.length >= 7 ? d.slice(-9) : '' }

/* ---------------- a sheet of leads ---------------- */
const C = (key: string, label: string, hint: string, example: string, aliases: string[] = []): ImportCol => ({ key, label, hint, example, aliases })
export const LEAD_IMPORT: ImportDef = { id: 'leads' as ImportKind, label: 'Leads', blurb: '', perm: ['crm', 'create'], posts: false, cols: [
  C('name', 'Name', 'The person. Blank: the company name.', 'Omar Haddad', ['full name', 'contact', 'contact name', 'contact person', 'lead name', 'person']),
  C('company', 'Company', 'Where they work.', 'Sky Towers Facilities LLC', ['company name', 'account', 'organisation', 'organization', 'account name']),
  C('phone', 'Mobile', 'A mobile or an email is needed.', '+971 50 123 4567', ['phone', 'mobile whatsapp', 'whatsapp', 'telephone', 'tel', 'mobile no', 'phone number', 'mobile number', 'contact no']),
  C('email', 'Email', 'A mobile or an email is needed.', 'omar@skytowers.example', ['e mail', 'mail', 'email address']),
  C('partyType', 'Type', 'Company or Individual. Blank: Company.', 'Company', ['lead type', 'customer type']),
  C('designation', 'Job title', '', 'Facilities Manager', ['title', 'designation', 'position']),
  C('city', 'City', 'City or emirate.', 'Dubai', ['emirate', 'location', 'city emirate']),
  C('industry', 'Industry', '', 'Facilities management', ['sector']),
  C('trn', 'TRN', '15 digits.', '100123456700003', ['vat no', 'vat number', 'tax number']),
  C('source', 'Source', `${LEAD_SOURCES.join(', ')}. Blank: Website.`, 'Exhibition', ['lead source']),
  C('rating', 'Rating', `${LEAD_RATINGS.join(', ')}. Blank: Warm.`, 'Hot', ['priority', 'temperature']),
  C('estValue', 'Estimated value', 'In AED.', '25000', ['value', 'amount', 'expected value', 'budget', 'est value']),
  C('products', 'Products', 'SKUs or item names, with ; between them.', 'LED-12; LED-24', ['products of interest', 'items', 'interested in', 'product']),
  C('owner', 'Owner', 'Full name or email of the user. Blank: your lead assignment rules, or nobody yet.', 'Aisha Karim', ['assigned to', 'salesperson', 'sales person', 'lead owner', 'salesman']),
  C('branch', 'Branch', 'Branch name or code. Blank: the owner’s branch.', 'Dubai', ['office']),
  C('campaign', 'Campaign', 'Campaign name or number.', '', ['campaign name']),
  C('optIn', 'Agreed to marketing', 'Yes only when they said so. Blank: No.', 'No', ['marketing', 'opt in', 'consent', 'marketing consent']),
  C('notes', 'Notes', '', 'Asked for a price on 40 panels', ['note', 'remarks', 'comments', 'description']),
] }
export interface LeadRow { line: number; ok: boolean; label: string; errors: string[]; notes: string[]; no?: string }
/** Check every row as a new lead; the good ones are added to d when save is set (give a copy of the books to check only). */
export function importLeads(d: Data, rows: { line: number; values: Record<string, string> }[], by: string): LeadRow[] {
  // a row that has an error already is still checked for the others, on a copy made once
  let copy: Data | undefined
  const given = new Map<string, number>()
  return rows.map(r => {
    const g = (k: string) => (r.values[k] ?? '').trim(), errors: string[] = []
    const one = <T extends string>(k: string, label: string, list: readonly T[], or: T): T => {
      if (!g(k)) return or
      const hit = list.find(x => x.toLowerCase() === g(k).toLowerCase())
      if (!hit) errors.push(`${label} "${g(k)}" is not one of ${list.join(', ')}.`)
      return hit ?? or
    }
    const value = Number(g('estValue').replace(/^(aed|dhs?)\.?\s*/i, '').replace(/,/g, '') || 0)
    if (!Number.isFinite(value) || value < 0) errors.push(`Estimated value "${g('estValue')}" is not an amount.`)
    const items: LeadItem[] = []
    for (const p of g('products').split(/[;,\n]/).map(x => x.trim()).filter(Boolean)) {
      const it = d.items.find(i => i.sku.toLowerCase() === p.toLowerCase() || i.name.toLowerCase() === p.toLowerCase())
      if (!it) errors.push(`Product "${p}" is not on the item list.`); else if (!items.some(i => i.sku === it.sku)) items.push({ sku: it.sku, qty: 1, note: '' })
    }
    const camp = g('campaign') ? campaigns(d).find(c => [c.name, c.no].some(x => x.toLowerCase() === g('campaign').toLowerCase())) : undefined
    if (g('campaign') && !camp) errors.push(`Campaign "${g('campaign')}" is not on the list.`)
    const f = { name: g('name') || g('company'), company: g('company'), designation: g('designation'), email: g('email'), phone: g('phone'), city: g('city'), industry: g('industry') || undefined, source: one('source', 'Source', LEAD_SOURCES, 'Website'), rating: one('rating', 'Rating', LEAD_RATINGS, 'Warm'),
      partyType: one('partyType', 'Type', ['Company', 'Individual'] as const, 'Company').toLowerCase() as Lead['partyType'], trn: g('trn').replace(/[\s-]/g, ''), owner: g('owner'), estValue: Number.isFinite(value) ? value : 0, notes: g('notes'), campaignId: camp?.id, items, ...(g('optIn') ? { optIn: one('optIn', 'Agreed to marketing', ['Yes', 'No'] as const, 'No') === 'Yes' } : {}) }
    const label = [f.name, f.company].filter((x, i, a) => x && a.indexOf(x) === i).join(', ') || `Row ${r.line}`
    const notes = similarTo(d, f).map(s => `Looks like ${s.label}.`)
    let no: string | undefined
    try { if (errors.length) saveLead(copy ??= structuredClone(d), f, by); else { no = saveLead(d, f, by).no; given.set(no, r.line) } } catch (e) { errors.push((e as Error).message.replace(/ is already lead (\S+) /, (m, x: string) => (given.has(x) ? ` is the same as row ${given.get(x)} ` : m))) }
    return { line: r.line, ok: !errors.length, label, errors: [...new Set(errors)], notes, no }
  })
}

/* ---------------- the ticked leads ---------------- */
export interface BulkChange { ownerId?: string; owner?: string; status?: LeadStatus; reason?: string; campaignId?: string | null }
export function bulkLeads(d: Data, ids: string[], c: BulkChange, by: string): BulkOutcome[] {
  return ids.map(id => {
    const l = leads(d).find(x => x.id === id), name = l ? `${l.no} ${l.name}` : undefined
    try {
      if (!l) throw new PostingError('Lead not found.')
      if (l.status === 'Converted') throw new PostingError(`${l.no} has been converted.`)
      if (c.status) setLeadStatus(d, id, c.status, by, c.reason)
      if (c.owner && c.owner !== l.owner) {
        for (const a of activities(d)) if (a.related.kind === 'lead' && a.related.id === id && a.status === 'Open' && a.owner === l.owner) a.owner = c.owner
        l.owner = c.owner; l.assignedBy = undefined
      }
      if (c.campaignId !== undefined) l.campaignId = c.campaignId || undefined
      audit(d, by, l.id, l.no, 'Lead updated', 'Changed together with others')
      return { id, ok: true, name }
    } catch (e) { return { id, ok: false, name, error: (e as Error).message } }
  })
}

/* ---------------- merging ---------------- */
export const MERGE_FIELDS = [['name', 'Name'], ['company', 'Company'], ['designation', 'Job title'], ['email', 'Email'], ['phone', 'Mobile / WhatsApp'], ['city', 'City / emirate'], ['industry', 'Industry'], ['trn', 'TRN'], ['source', 'Lead source'], ['rating', 'Rating'], ['estValue', 'Estimated value (AED)'], ['campaignId', 'Campaign'], ['notes', 'Notes']] as const
export type MergeField = typeof MERGE_FIELDS[number][0]
export function mergeLeads(d: Data, keepId: string, goneId: string, take: MergeField[], by: string, on = today()): Lead {
  const find = (id: string) => leads(d).find(x => x.id === id) ?? (() => { throw new PostingError('Lead not found.') })()
  if (keepId === goneId) throw new PostingError('Choose another lead to merge into this one.')
  const keep = find(keepId), gone = find(goneId)
  for (const l of [keep, gone]) if (l.status === 'Converted') throw new PostingError(`${l.no} has been converted, so it cannot be merged.`)
  const to = keep as unknown as Record<string, unknown>, from = gone as unknown as Record<string, unknown>
  for (const [f] of MERGE_FIELDS) {
    if (f === 'notes' && !take.includes(f)) { keep.notes = [keep.notes, gone.notes].filter((x, i, a) => x && a.indexOf(x) === i).join('\n') || undefined; continue }
    if (from[f] && (take.includes(f) || !to[f])) to[f] = from[f]
  }
  const rank: LeadStatus[] = ['Unqualified', 'New', 'Contacted', 'Qualified']
  if (rank.indexOf(gone.status) > rank.indexOf(keep.status)) { keep.status = gone.status; keep.disqualifyReason = undefined }
  if (gone.created < keep.created) keep.created = gone.created
  if ((gone.lastActivity ?? '') > (keep.lastActivity ?? '')) keep.lastActivity = gone.lastActivity
  for (const a of activities(d)) if (a.related.kind === 'lead' && a.related.id === goneId) a.related = { kind: 'lead', id: keepId }
  keep.items = [...(keep.items ?? []), ...(gone.items ?? []).filter(i => !(keep.items ?? []).some(k => k.sku === i.sku))]
  keep.mergedFrom = [...(keep.mergedFrom ?? []), ...(gone.mergedFrom ?? []), { id: gone.id, no: gone.no, name: gone.name, on }]
  d.leads = leads(d).filter(l => l.id !== goneId)
  audit(d, by, keep.id, keep.no, 'Leads merged', `${gone.no} ${gone.name} merged into this lead`)
  return keep
}
/** The lead of that id, or the one it was merged into. */
export const leadOf = (d: Data, id: string) => leads(d).find(l => l.id === id) ?? leads(d).find(l => l.mergedFrom?.some(m => m.id === id))
