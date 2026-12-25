/* CRM depth: contacts (the people at each customer and supplier, with marketing consent) and campaigns (an exhibition,
   an email offer or a WhatsApp broadcast) whose enquiries, quotations and orders are traced back so the return on the
   spend shows. Ideas follow ERPNext's Contact, Campaign and Email Campaign; the code is our own. */
import { assignOwner } from './crmplus'
import { actsOn, customerById, dealById, dealsForCustomer, inListOrder, leadById, leadsForCustomer, leadsForDeal, oncePerBooks } from './crmIndex'
import { openStages } from './stages'
import type { Data, Party, Deal, DealStage } from './types'
import { PostingError, nextNo, addParty, createDeal, moveDeal, createEnquiry, quoteEnquiry } from './engine'
import { audit } from './approvals'
import { daysBetween, addDays, round2, today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }

export interface Contact {
  id: string; name: string; partyType: 'customer' | 'supplier'; partyId: string; role: string
  email: string; phone: string; primary?: boolean; optIn: boolean; lastContact?: string; note?: string
  /** Server: the day they agreed or asked us to stop, how we know, and whether they asked to stop. */
  consentOn?: string | null; consentHow?: string; optedOut?: boolean
}
export const CAMPAIGN_CHANNELS = ['Email', 'WhatsApp', 'Exhibition', 'Social media', 'Event'] as const
export type CampaignChannel = typeof CAMPAIGN_CHANNELS[number]
export type CampaignStatus = 'Planned' | 'Running' | 'Completed'
/** Beyond the stage and the city (server): what they buy, their group, type or industry, and whether leads are asked as well. */
export interface Segment { leads?: boolean; categories?: string[]; industries?: string[]; groupIds?: string[]; sku?: string; itemCategory?: string; bought?: 'within' | 'not-within' | 'never'; days?: number; minSales?: number }
export interface Campaign {
  id: string; no: string; name: string; channel: CampaignChannel; start: string; end: string; budget: number; spent: number
  /** Who it goes to: contacts at customers in these lead stages and cities (empty = everyone), who agreed to marketing. */
  stages: string[]; cities: string[]; message: string; sentOn?: string; reached?: number; by: string
  subject?: string; templateId?: string | null; segment?: Segment
}

/** The campaign the Campaigns screen opens on, when another screen asked for one. */
export const CAMPAIGN_KEY = 'qanat.campaign'
export const contacts = (d: Data) => d.contacts ?? []
export const campaigns = (d: Data) => d.campaigns ?? []
export const partyOf = (d: Data, c: Contact): Party | undefined => (c.partyType === 'customer' ? d.customers : d.suppliers).find(p => p.id === c.partyId)
const emailOk = (e: string) => !e || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)

export function addContact(d: Data, p: Omit<Contact, 'id'>, by: string): Contact {
  if (!p.name.trim()) fail('Enter the contact\'s name.')
  const party = (p.partyType === 'customer' ? d.customers : d.suppliers).find(x => x.id === p.partyId) ?? fail('Choose the company they work for.')
  if (!p.email.trim() && !p.phone.trim()) fail('Enter an email or a phone number.')
  if (!emailOk(p.email.trim())) fail('That email address does not look right.')
  if (p.email.trim() && contacts(d).some(c => c.email.toLowerCase() === p.email.trim().toLowerCase())) fail(`${p.email} is already a contact.`)
  const c: Contact = { ...p, id: uid('con'), name: p.name.trim(), email: p.email.trim(), phone: p.phone.trim(), role: p.role.trim() }
  const list = (d.contacts ??= [])
  if (c.primary || !list.some(x => x.partyId === c.partyId && x.partyType === c.partyType)) setPrimaryIn(d, c, party)
  list.push(c)
  audit(d, by, party.id, party.code, 'Contact added', `${c.name}${c.role ? `, ${c.role}` : ''}`)
  return c
}
function setPrimaryIn(d: Data, c: Contact, party: Party) {
  for (const x of contacts(d)) if (x.partyId === c.partyId && x.partyType === c.partyType) x.primary = false
  c.primary = true
  // the company record shows its main contact
  party.contact = c.name; if (c.phone) party.phone = c.phone; if (c.email) party.email = c.email
}
export function editContact(d: Data, id: string, p: Pick<Contact, 'name' | 'role' | 'email' | 'phone'>, by: string) {
  const c = contacts(d).find(x => x.id === id) ?? fail('Contact not found.'), party = partyOf(d, c) ?? fail('Company not found.'), email = p.email.trim()
  if (!p.name.trim()) fail('Enter the contact\'s name.')
  if (!email && !p.phone.trim()) fail('Enter an email or a phone number.')
  if (!emailOk(email)) fail('That email address does not look right.')
  if (email && contacts(d).some(x => x.id !== id && x.email.toLowerCase() === email.toLowerCase())) fail(`${email} is already a contact.`)
  Object.assign(c, { name: p.name.trim(), role: p.role.trim(), email, phone: p.phone.trim() })
  if (c.primary) setPrimaryIn(d, c, party)
  audit(d, by, party.id, party.code, 'Contact changed', c.name)
}
export function makePrimary(d: Data, id: string, by: string) {
  const c = contacts(d).find(x => x.id === id) ?? fail('Contact not found.')
  const party = partyOf(d, c) ?? fail('Company not found.')
  setPrimaryIn(d, c, party)
  audit(d, by, party.id, party.code, 'Main contact changed', c.name)
}
export function setOptIn(d: Data, id: string, on: boolean, by: string) {
  const c = contacts(d).find(x => x.id === id) ?? fail('Contact not found.')
  c.optIn = on
  audit(d, by, c.partyId, c.name, on ? 'Agreed to marketing' : 'Opted out of marketing')
}
export function logTouch(d: Data, id: string, note: string, by: string, date = today()) {
  const c = contacts(d).find(x => x.id === id) ?? fail('Contact not found.')
  if (!note.trim()) fail('Say what was discussed.')
  c.lastContact = date; c.note = note.trim()
  audit(d, by, c.partyId, c.name, 'Contacted', note.trim())
}

/** The contacts a campaign reaches: at customers matching its stages and cities, who agreed to marketing, with the right details for the channel. */
export function audience(d: Data, cp: Pick<Campaign, 'stages' | 'cities' | 'channel'>) {
  return contacts(d).filter(c => {
    if (c.partyType !== 'customer' || !c.optIn) return false
    const p = partyOf(d, c)
    if (!p || p.internal || (cp.stages.length && !cp.stages.includes(p.stage ?? '')) || (cp.cities.length && !cp.cities.includes(p.city))) return false
    return cp.channel === 'Email' ? !!c.email : cp.channel === 'WhatsApp' ? !!c.phone : true
  })
}

export function createCampaign(d: Data, p: Omit<Campaign, 'id' | 'no' | 'spent' | 'by' | 'sentOn' | 'reached'> & { spent?: number }, by: string): Campaign {
  if (!p.name.trim()) fail('Name the campaign.')
  if (!p.start || !p.end || p.end < p.start) fail('The end date must be on or after the start date.')
  if (!(p.budget >= 0)) fail('Enter the budget.')
  const c: Campaign = { ...p, name: p.name.trim(), id: uid('cmp'), no: nextNo(d, 'CMP'), spent: round2(p.spent ?? 0), by }
  ;(d.campaigns ??= []).push(c)
  audit(d, by, c.id, c.no, 'Campaign created', `${c.channel}: ${c.name}`)
  return c
}
export const campaignStatus = (c: Campaign, on = today()): CampaignStatus => (on < c.start ? 'Planned' : on > c.end ? 'Completed' : 'Running')

/** Send an email or WhatsApp campaign to its audience (in the demo nothing leaves the browser). */
export function sendCampaign(d: Data, id: string, by: string, on = today()) {
  const c = campaigns(d).find(x => x.id === id) ?? fail('Campaign not found.')
  if (c.channel !== 'Email' && c.channel !== 'WhatsApp') fail(`A ${c.channel.toLowerCase()} campaign is not sent from here. Record its enquiries as they come.`)
  if (c.sentOn) fail(`${c.no} was already sent on ${c.sentOn}.`)
  if (campaignStatus(c, on) !== 'Running') fail('Send it while the campaign is running, between its start and end dates.')
  if (!c.message.trim()) fail('Write the message first.')
  const to = audience(d, c)
  if (!to.length) fail('Nobody in the audience: check the stages and cities, and that contacts agreed to marketing.')
  c.sentOn = on; c.reached = to.length
  for (const x of to) x.lastContact = on
  audit(d, by, c.id, c.no, 'Sent', `${c.channel} to ${to.length} contacts`)
  return to.length
}
export function recordSpend(d: Data, id: string, amount: number, by: string) {
  const c = campaigns(d).find(x => x.id === id) ?? fail('Campaign not found.')
  if (!(amount > 0)) fail('Enter an amount above zero.')
  c.spent = round2(c.spent + amount)
  audit(d, by, c.id, c.no, 'Spend recorded', `AED ${amount.toFixed(2)}`)
}

/** What the campaign brought in: enquiries tagged with it, the quotations made from them and the orders won. */
export function campaignResults(d: Data, c: Campaign) {
  const enq = d.enquiries.filter(e => e.campaignId === c.id)
  const qs = d.quotations.filter(q => q.enquiryId && enq.some(e => e.id === q.enquiryId)), qIds = new Set(qs.map(q => q.id))
  // the server names the order on its quotation (also when several quotations made one order); the sample company names the quotation on the order
  const soIds = new Set(qs.map(q => q.soId).filter(Boolean))
  const orders = d.salesOrders.filter(s => ((s.quoteId && qIds.has(s.quoteId)) || soIds.has(s.id)) && s.status !== 'Cancelled')
  const won = round2(orders.reduce((s, o) => s + o.lines.reduce((t, l) => t + l.qty * l.price, 0), 0))
  return { enquiries: enq.length, quotes: qIds.size, orders: orders.length, won, roi: c.spent ? round2(won / c.spent) : null, costPerEnquiry: enq.length ? round2(c.spent / enq.length) : null }
}

/** Seed: a contact or two per company, three campaigns, and past enquiries traced to the two that have run. */
export function seedCrm(d: Data, T: string) {
  d.contacts = []
  const roles = ['Procurement Manager', 'Project Engineer', 'Facilities Manager', 'Accounts Payable', 'Site Supervisor']
  const extra: Record<string, [string, string]> = { c1: ['Deepa Nair', 'Project Engineer'], c3: ['Khalid Mansoori', 'Procurement Officer'], c5: ['Tomás Ruiz', 'Chief Engineer'], c7: ['Bilal Aziz', 'Accounts Payable'], c10: ['Nadia Farouk', 'Leasing & Operations'] }
  d.customers.filter(c => !c.internal && c.contact).forEach((c, i) => {
    d.contacts!.push({ id: uid('con'), name: c.contact, partyType: 'customer', partyId: c.id, role: roles[i % roles.length], email: c.email, phone: c.phone, primary: true, optIn: i % 4 !== 3, lastContact: addDays(T, -((i * 7) % 40) - 2) })
    const x = extra[c.id]
    if (x) d.contacts!.push({ id: uid('con'), name: x[0], partyType: 'customer', partyId: c.id, role: x[1], email: `${x[0].split(' ')[0].toLowerCase()}@${c.email.split('@')[1] ?? 'example.com'}`, phone: c.phone.replace(/\d{2}$/, '77'), optIn: true })
  })
  d.suppliers.filter(s => !s.internal && s.contact).forEach(s => d.contacts!.push({ id: uid('con'), name: s.contact, partyType: 'supplier', partyId: s.id, role: 'Sales', email: s.email, phone: s.phone, primary: true, optIn: false }))
  const expo = createCampaign(d, { name: 'Middle East Electricity expo stand', channel: 'Exhibition', start: addDays(T, -75), end: addDays(T, -72), budget: 18000, spent: 16450, stages: [], cities: [], message: 'Stand H4-12: LED retrofit and switchgear for contractors.' }, 'u1')
  const mail = createCampaign(d, { name: 'Year-end LED retrofit offer', channel: 'Email', start: addDays(T, -30), end: addDays(T, 20), budget: 2500, spent: 900, stages: ['Customer', 'Qualified'], cities: [], message: 'Swap old tubes for LED panels before year end: 8% off orders over AED 5,000, free delivery in the UAE.' }, 'u4')
  mail.sentOn = addDays(T, -28); mail.reached = audience(d, mail).length
  createCampaign(d, { name: 'Contractor WhatsApp broadcast: cable prices', channel: 'WhatsApp', start: addDays(T, 5), end: addDays(T, 19), budget: 600, stages: ['Customer', 'Lead', 'Qualified'], cities: ['Dubai', 'Sharjah'], message: 'This week\'s cable prices for contractors. Reply with your BOQ for a same-day quote.' }, 'u4')
  // trace enquiries: tenders and walk-ins in the fortnight after the expo, emails since the offer went out
  for (const e of d.enquiries) {
    if ((e.source === 'Tender' || e.source === 'Walk-in') && e.date >= expo.start && e.date <= addDays(expo.end, 14)) e.campaignId = expo.id
    else if (e.source === 'Email' && e.date >= mail.sentOn!) e.campaignId = mail.id
  }
}


/* =====================================================================================================================
   Leads, activities and the deal workflow. The flow follows the usual CRM pattern (Zoho CRM, HubSpot, ERPNext):
   a lead is a person who may buy, kept apart from customers until qualified; converting it makes the customer
   (the account), the contact and, if there is business in view, a deal. Tasks, calls and meetings hang off a lead,
   a customer or a deal, so every follow-up has a date and an owner. The code is our own.
   ===================================================================================================================== */
export const LEAD_SOURCES = ['Website', 'Referral', 'Exhibition', 'Cold call', 'Email campaign', 'WhatsApp', 'Walk-in', 'Social media', 'Partner'] as const
export const LEAD_STATUSES = ['New', 'Contacted', 'Qualified', 'Unqualified', 'Converted'] as const
export const LEAD_RATINGS = ['Hot', 'Warm', 'Cold'] as const
export const LEAD_INDUSTRIES = ['Contracting', 'Facilities management', 'Hospitality', 'Retail', 'Real estate', 'Education', 'Healthcare', 'Government', 'Manufacturing', 'Other'] as const
export type LeadStatus = typeof LEAD_STATUSES[number]
export type LeadRating = typeof LEAD_RATINGS[number]
/** A product a lead asked about (CRM stage 1). */
export interface LeadItem { sku: string; qty: number; note: string }
export interface Lead {
  id: string; no: string; name: string; company: string; designation?: string; email: string; phone: string; city: string
  industry?: string; source: string; status: LeadStatus; rating: LeadRating; owner: string; estValue: number
  campaignId?: string; notes?: string; created: string; lastActivity?: string
  /** Set when an assignment rule picked the owner. */
  assignedBy?: string
  /** Server: the user it belongs to (owner is their name) and its branch; no branch is every branch (CRM stage 0). */
  ownerId?: string; branchId?: string
  disqualifyReason?: string; convertedOn?: string; customerId?: string; contactId?: string; dealId?: string
  /** CRM stage 1: a company (the default) or a person, its TRN, the products it asked about, and the leads merged into it. */
  partyType?: 'company' | 'individual'; trn?: string; items?: LeadItem[]; mergedFrom?: { id: string; no: string; name: string; on: string }[]
  /** Agreed to marketing; the rest as on a contact (server). */
  optIn?: boolean; optedOut?: boolean; consentOn?: string | null; consentHow?: string
}
export const ACTIVITY_TYPES = ['Task', 'Call', 'Meeting', 'Visit', 'Email'] as const
export const REPEATS = ['Daily', 'Weekly', 'Monthly'] as const
export type Repeat = typeof REPEATS[number]
/** How long before an activity its owner is reminded, in minutes. */
export const REMINDERS: [number, string][] = [[0, 'At the time'], [15, '15 minutes before'], [60, '1 hour before'], [1440, '1 day before'], [2880, '2 days before']]
export type ActivityType = typeof ACTIVITY_TYPES[number]
export type RelatedKind = 'lead' | 'customer' | 'deal'
export interface Activity {
  id: string; no: string; type: ActivityType; subject: string; due: string; time?: string; owner: string
  priority: 'High' | 'Normal' | 'Low'; status: 'Open' | 'Done' | 'Cancelled'
  related: { kind: RelatedKind; id: string }
  /** Calls: inbound or outbound and minutes talked. Meetings: where, and how long. */
  direction?: 'Outbound' | 'Inbound'; minutes?: number; location?: string
  notes?: string; outcome?: string; doneOn?: string; created: string; by: string
  /** Server: the user it belongs to and its branch (CRM stage 0). */
  ownerId?: string; branchId?: string
  /** CRM stage 1: done, the next one is made (counted from repeatFrom, until repeatUntil); and the reminder before it. */
  repeat?: Repeat; repeatFrom?: string; repeatUntil?: string; remindMin?: number
}
export const leads = (d: Data) => d.leads ?? []
export const activities = (d: Data) => d.activities ?? []
export const CRM_OWNERS = (d: Data) => ownersOnce(d, '')
const ownersOnce = oncePerBooks((d: Data) => [...new Set([...d.deals.map(x => x.owner), ...leads(d).map(x => x.owner), ...activities(d).map(x => x.owner)].filter(x => x && x !== 'Unassigned'))].sort())

type LeadInput = Omit<Lead, 'id' | 'no' | 'status' | 'created' | 'convertedOn' | 'customerId' | 'contactId' | 'dealId' | 'lastActivity'> & { id?: string; status?: LeadStatus; created?: string; followUp?: string }
export function saveLead(d: Data, p: LeadInput, by: string): Lead {
  if (!p.name.trim()) fail('Enter the person\'s name.')
  if (!p.email.trim() && !p.phone.trim()) fail('Enter an email or a phone number, so the lead can be reached.')
  if (!emailOk(p.email.trim())) fail('That email address does not look right.')
  if (!(p.estValue >= 0)) fail('The estimated value cannot be negative.')
  const email = p.email.trim().toLowerCase()
  if (email) {
    const dup = leads(d).find(l => l.id !== p.id && l.email.toLowerCase() === email && l.status !== 'Converted')
    if (dup) fail(`${p.email} is already lead ${dup.no} (${dup.name}).`)
    const con = contacts(d).find(c => c.email.toLowerCase() === email)
    if (con && !p.id) fail(`${p.email} is already a contact at ${partyOf(d, con)?.name ?? 'a customer'}. Add a deal for them instead.`)
  }
  // the same mobile (however typed) or TRN is the same lead; on a lead already here only what changed is looked for
  const cur = p.id ? leads(d).find(l => l.id === p.id) : undefined
  const digits = (s?: string) => { const x = (s ?? '').replace(/\D/g, ''); return x.length >= 7 ? x.slice(-9) : '' }
  const ph = digits(p.phone), trn = (p.trn ?? '').trim()
  if (trn && !/^\d{15}$/.test(trn)) fail('The TRN has 15 digits.')
  if (ph && ph !== digits(cur?.phone)) { const dup = leads(d).find(l => l.id !== p.id && l.status !== 'Converted' && digits(l.phone) === ph); if (dup) fail(`${p.phone} is already lead ${dup.no} (${dup.name}).`) }
  if (trn && trn !== (cur?.trn ?? '')) {
    const dup = leads(d).find(l => l.id !== p.id && l.status !== 'Converted' && l.trn === trn); if (dup) fail(`${trn} is already lead ${dup.no} (${dup.name}).`)
    const cust = d.customers.find(c => c.trn === trn); if (cust && !p.id) fail(`${trn} is already the TRN of customer ${cust.name}. Add a deal for them instead.`)
  }
  for (const i of p.items ?? []) { if (!d.items.some(x => x.sku === i.sku)) fail(`Item ${i.sku} is not on the item list.`); if (!(i.qty > 0)) fail('Enter how many of each product.') }
  const { followUp, ...rest } = p
  const clean = { ...rest, trn: trn || undefined, name: p.name.trim(), company: p.company.trim(), email: p.email.trim(), phone: p.phone.trim(), city: p.city.trim(), estValue: round2(p.estValue || 0), notes: p.notes?.trim() || undefined }
  if (p.id) {
    const l = leads(d).find(x => x.id === p.id) ?? fail('Lead not found.')
    if (l.status === 'Converted') fail(`${l.no} has been converted. Edit the customer instead.`)
    Object.assign(l, clean, { id: l.id, no: l.no, status: p.status ?? l.status })
    audit(d, by, l.id, l.no, 'Lead updated')
    return l
  }
  const routed = !clean.owner?.trim() || clean.owner === 'Unassigned' ? assignOwner(d, clean) : null
  const l: Lead = { ...clean, ...(routed ? { owner: routed.owner, assignedBy: routed.why } : { owner: clean.owner?.trim() || 'Unassigned' }), id: uid('lead'), no: nextNo(d, 'LD'), status: p.status ?? 'New', created: p.created ?? today() }
  ;(d.leads ??= []).push(l)
  audit(d, by, l.id, l.no, 'Lead created', `${l.name}${l.company ? `, ${l.company}` : ''} · ${l.source}${routed ? ` · assigned to ${l.owner}: ${routed.why}` : ''}`)
  if (followUp) saveActivity(d, { type: 'Call', subject: `Follow up with ${l.name}`, due: followUp, owner: l.owner, priority: l.rating === 'Hot' ? 'High' : 'Normal', related: { kind: 'lead', id: l.id }, direction: 'Outbound' }, by)
  return l
}
export function setLeadStatus(d: Data, id: string, status: LeadStatus, by: string, reason?: string) {
  const l = leads(d).find(x => x.id === id) ?? fail('Lead not found.')
  if (l.status === 'Converted') fail(`${l.no} has been converted.`)
  if (status === 'Converted') fail('Use Convert to turn the lead into a customer.')
  if (status === 'Unqualified' && !reason?.trim()) fail('Say why the lead is not qualified.')
  l.status = status
  l.disqualifyReason = status === 'Unqualified' ? reason!.trim() : undefined
  audit(d, by, l.id, l.no, `Status: ${status}`, reason)
}
/** Convert a qualified lead: a new customer (or an existing one), the person as its contact, and a deal if there is business in view.
 *  The lead's open tasks, calls and meetings move to the customer, or to the deal when one is made. */
export function convertLead(d: Data, id: string, o: { customerId?: string; deal?: { title: string; amount: number; stage: DealStage; expectedClose: string; wh: string; items?: boolean } }, by: string, on = today()) {
  const l = leads(d).find(x => x.id === id) ?? fail('Lead not found.')
  if (l.status === 'Converted') fail(`${l.no} was already converted on ${l.convertedOn}. A duplicate customer was blocked.`)
  if (l.status === 'Unqualified') fail(`${l.no} is marked unqualified. Reopen it first.`)
  let customer: Party
  if (o.customerId) customer = d.customers.find(c => c.id === o.customerId) ?? fail('Choose the customer.')
  else {
    const person = l.partyType === 'individual', name = (person ? l.name : l.company || l.name).trim()
    const same = d.customers.find(c => c.name.toLowerCase() === name.toLowerCase())
    if (same) fail(`${same.name} is already a customer (${same.code}). Choose it as the existing customer.`)
    customer = addParty(d, 'customers', { name, contact: l.name, phone: l.phone, email: l.email, city: l.city || 'Dubai', trn: l.trn ?? '', creditDays: 30, stage: 'Qualified' })
  }
  const known = l.email ? contacts(d).find(c => c.email.toLowerCase() === l.email.toLowerCase()) : undefined
  const contact = known ?? addContact(d, { name: l.name, partyType: 'customer', partyId: customer.id, role: l.designation ?? '', email: l.email, phone: l.phone, optIn: true, lastContact: l.lastActivity }, by)
  let deal: Deal | undefined
  if (o.deal) {
    deal = createDeal(d, { title: o.deal.title || `${customer.name}: ${l.company || l.name}`, customerId: customer.id, owner: l.owner, stage: o.deal.stage, expectedClose: o.deal.expectedClose, wh: o.deal.wh, lines: o.deal.items ? (l.items ?? []).map(i => { const it = d.items.find(x => x.sku === i.sku)!; if (!(it.price > 0)) fail(`${i.sku} has no list price, so it cannot go on the deal. Untick the products, and add them on the deal later.`); return { sku: i.sku, qty: i.qty, price: it.price } }) : [], amount: o.deal.amount, source: l.source, leadId: l.id, contactId: contact.id, date: on })
  }
  for (const a of activities(d)) if (a.related.kind === 'lead' && a.related.id === l.id && a.status === 'Open') a.related = deal ? { kind: 'deal', id: deal.id } : { kind: 'customer', id: customer.id }
  Object.assign(l, { status: 'Converted' as LeadStatus, convertedOn: on, customerId: customer.id, contactId: contact.id, dealId: deal?.id })
  audit(d, by, l.id, l.no, 'Converted', `${customer.name}${deal ? `, deal ${deal.no}` : ''}`)
  return { customer, contact, deal }
}

/* ---------------- activities: tasks, calls and meetings ---------------- */
type ActivityInput = Omit<Activity, 'id' | 'no' | 'status' | 'created' | 'by' | 'doneOn' | 'outcome'> & { id?: string; done?: boolean; outcome?: string }
export function relatedLabel(d: Data, r: Activity['related']) {
  if (r.kind === 'lead') { const l = leadById(d, r.id); return l ? `${l.no} · ${l.name}${l.company ? `, ${l.company}` : ''}` : 'Lead' }
  if (r.kind === 'deal') { const x = dealById(d, r.id); return x ? `${x.no} · ${x.title}` : 'Deal' }
  return customerById(d, r.id)?.name ?? 'Customer'
}
function touch(d: Data, r: Activity['related'], on: string) {
  if (r.kind === 'lead') { const l = leads(d).find(x => x.id === r.id); if (l) { l.lastActivity = on; if (l.status === 'New') l.status = 'Contacted' } }
  const cid = r.kind === 'customer' ? r.id : r.kind === 'deal' ? d.deals.find(x => x.id === r.id)?.customerId : undefined
  if (cid) for (const c of contacts(d)) if (c.partyId === cid && c.partyType === 'customer' && c.primary) c.lastContact = on
}
export function saveActivity(d: Data, p: ActivityInput, by: string, on = today()): Activity {
  if (!p.subject.trim()) fail('Give the activity a subject, such as "Call about the BOQ".')
  if (!p.due) fail('Choose the date.')
  const ok = p.related.kind === 'lead' ? leads(d).some(x => x.id === p.related.id) : p.related.kind === 'deal' ? d.deals.some(x => x.id === p.related.id) : d.customers.some(x => x.id === p.related.id)
  if (!ok) fail('Choose the lead, customer or deal it is about.')
  if (p.minutes != null && !(p.minutes >= 0)) fail('Minutes cannot be negative.')
  if (p.done && p.due > on) fail('A completed activity cannot be dated in the future.')
  if (p.repeat && p.repeatUntil && p.repeatUntil < p.due) fail('The last date of a repeating activity cannot be before its first.')
  const base = { type: p.type, subject: p.subject.trim(), due: p.due, time: p.time || undefined, owner: p.owner || 'Unassigned', priority: p.priority, related: p.related,
    repeat: p.done ? undefined : p.repeat, repeatFrom: p.done || !p.repeat ? undefined : p.due, repeatUntil: p.done || !p.repeat ? undefined : p.repeatUntil || undefined, remindMin: p.done ? undefined : p.remindMin,
    direction: p.type === 'Call' || p.type === 'Email' ? p.direction ?? 'Outbound' : undefined, minutes: p.type === 'Task' || p.type === 'Email' ? undefined : p.minutes, location: p.type === 'Meeting' || p.type === 'Visit' ? p.location?.trim() || undefined : undefined, notes: p.notes?.trim() || undefined }
  if (p.id) {
    const a = activities(d).find(x => x.id === p.id) ?? fail('Activity not found.')
    Object.assign(a, base)
    audit(d, by, a.id, a.no, `${a.type} updated`)
    return a
  }
  const a: Activity = { ...base, id: uid('act'), no: nextNo(d, 'ACT'), status: p.done ? 'Done' : 'Open', created: on, by, ...(p.done ? { doneOn: p.due, outcome: p.outcome?.trim() || undefined } : {}) }
  ;(d.activities ??= []).push(a)
  if (p.done) touch(d, a.related, a.due)
  audit(d, by, a.id, a.no, p.done ? `${a.type} logged` : `${a.type} scheduled`, `${a.subject} · ${relatedLabel(d, a.related)}`)
  return a
}
/** The date of a repeating activity after `last`: counted from its first date, and never one already missed (the server does the same). */
export function nextRepeat(from: string, repeat: Repeat, last: string, on: string): string {
  const [y, m, d] = from.split('-').map(Number), iso = (x: Date) => x.toISOString().slice(0, 10), floor = on > last ? on : last
  const at = (k: number) => (repeat !== 'Monthly' ? iso(new Date(Date.UTC(y, m - 1, d + k * (repeat === 'Weekly' ? 7 : 1)))) : iso(new Date(Date.UTC(y, m - 1 + k, Math.min(d, new Date(Date.UTC(y, m + k, 0)).getUTCDate())))))
  let k = 1; while (at(k) <= floor) k++
  return at(k)
}
function repeatIt(d: Data, a: Activity, by: string, on: string) {
  if (!a.repeat) return
  const due = nextRepeat(a.repeatFrom ?? a.due, a.repeat, a.due, on)
  if (a.repeatUntil && due > a.repeatUntil) return
  const l = a.related.kind === 'lead' ? leads(d).find(x => x.id === a.related.id) : undefined
  if (l && (l.status === 'Converted' || l.status === 'Unqualified')) return
  if (a.related.kind === 'deal' && d.deals.find(x => x.id === a.related.id)?.stage === 'Lost') return
  const from = a.repeatFrom ?? a.due, n = saveActivity(d, { ...a, id: undefined, done: false, outcome: undefined, due }, by, on)
  n.repeatFrom = from
}
/** Give open activities to someone else; each keeps a line of who had it. */
export function handOver(d: Data, ids: string[], owner: string, reason: string, by: string): { id: string; ok: boolean; name?: string; error?: string }[] {
  if (!owner.trim() || owner === 'Unassigned') fail('Choose who takes them over.')
  return ids.map(id => {
    const a = activities(d).find(x => x.id === id), name = a ? `${a.no} ${a.subject}` : undefined
    const error = !a ? 'Activity not found.' : a.status !== 'Open' ? `${a.no} is already ${a.status.toLowerCase()}.` : a.owner === owner ? `${a.no} is already with ${owner}.` : ''
    if (!a || error) return { id, ok: false, name, error }
    audit(d, by, a.id, a.no, 'Given to someone else', `${a.owner} → ${owner}${reason.trim() ? `: ${reason.trim()}` : ''}`)
    a.owner = owner
    return { id, ok: true, name }
  })
}
/** Close an activity with what came of it; optionally book the next follow-up straight away. */
export function completeActivity(d: Data, id: string, outcome: string, by: string, followUp?: { type: ActivityType; subject: string; due: string }, on = today()) {
  const a = activities(d).find(x => x.id === id) ?? fail('Activity not found.')
  if (a.status !== 'Open') fail(`${a.no} is already ${a.status.toLowerCase()}.`)
  if (a.type !== 'Task' && !outcome.trim()) fail(`Note what came of the ${a.type.toLowerCase()}.`)
  a.status = 'Done'; a.doneOn = on; a.outcome = outcome.trim() || undefined
  touch(d, a.related, on)
  audit(d, by, a.id, a.no, `${a.type} completed`, outcome.trim())
  repeatIt(d, a, by, on)
  if (followUp?.subject.trim()) return saveActivity(d, { type: followUp.type, subject: followUp.subject, due: followUp.due, owner: a.owner, priority: a.priority, related: a.related }, by, on)
}
/** skip: of a repeating one, only this date; the next is kept. */
export function cancelActivity(d: Data, id: string, by: string, skip = false, on = today()) {
  const a = activities(d).find(x => x.id === id) ?? fail('Activity not found.')
  if (a.status !== 'Open') fail(`${a.no} is already ${a.status.toLowerCase()}.`)
  a.status = 'Cancelled'
  audit(d, by, a.id, a.no, `${a.type} cancelled`)
  if (skip) repeatIt(d, a, by, on)
}
/** Does the record belong to this user? Before owners were users, and in the demo, the owner is a name. */
export const isOwn = (x: { owner: string; ownerId?: string }, u: { id: string; name: string }) => (x.ownerId ? x.ownerId === u.id : x.owner === u.name || x.owner === u.name.split(' ')[0])
export const activityBucket = (a: Activity, on = today()) => (a.status !== 'Open' ? a.status : a.due < on ? 'Overdue' : a.due === on ? 'Today' : 'Upcoming')
/** Activities about a lead, a customer (including its deals) or a deal, newest first. */
export function activitiesFor(d: Data, kind: RelatedKind, id: string) {
  const leadsOf = kind === 'customer' ? leadsForCustomer(d, id) : kind === 'deal' ? leadsForDeal(d, id) : []
  return inListOrder(d, [actsOn(d, kind, id), ...(kind === 'customer' ? dealsForCustomer(d, id).map(x => actsOn(d, 'deal', x.id)) : []), ...leadsOf.map(l => actsOn(d, 'lead', l.id))])
    .sort((a, b) => (a.status === 'Open') !== (b.status === 'Open') ? (a.status === 'Open' ? -1 : 1) : a.status === 'Open' ? a.due.localeCompare(b.due) : (b.doneOn ?? b.due).localeCompare(a.doneOn ?? a.due))
}

/* ---------------- deals: quotation, lost reason ---------------- */
/** The deal's quotation while it is still being worked on: the deal goes on through it, not beside it. A declined one is over. */
export const liveQuote = (d: Data, deal: Deal) => (deal.quoteId ? d.quotations.find(q => q.id === deal.quoteId && q.status !== 'Declined' && q.status !== 'Revised') : undefined)
/** The last day something happened with a deal: it was made, moved, changed, quoted, or an activity was booked or done. */
export const dealTouched = (d: Data, deal: Deal): string => deal.lastTouch ?? [deal.created, ...deal.history.map(h => h.date), ...activitiesFor(d, 'deal', deal.id).flatMap(a => [a.created, a.doneOn ?? ''])].reduce((m, x) => (x > m ? x : m), '')
/** How many days an open deal has been quiet, when that is long enough to be shown as inactive; else 0. */
export function dealQuietDays(d: Data, deal: Deal, on = today()): number {
  if (deal.stage === 'Won' || deal.stage === 'Lost') return 0
  const n = daysBetween(dealTouched(d, deal), on)
  return n >= (d.crmSetup?.inactiveDays ?? 14) ? n : 0
}
export const LOST_REASONS = ['Price too high', 'Went with a competitor', 'No budget', 'Project cancelled or delayed', 'No response', 'Delivery time', 'Other'] as const
/** Turn a deal into a draft quotation with its lines (through an enquiry, so the sales flow stays one path). The deal moves to Proposal. */
export function quoteDeal(d: Data, id: string, by: string, on = today()) {
  const deal = d.deals.find(x => x.id === id) ?? fail('Deal not found.')
  { const q = liveQuote(d, deal); if (q) fail(`${deal.no} already has quotation ${q.no}.`) }
  if (deal.soId) fail(`${deal.no} is already converted to a sales order.`)
  if (deal.stage === 'Lost') fail(`${deal.no} is lost. Reopen it by moving it to another stage first.`)
  if (!deal.lines.length) fail(`${deal.no} has no item lines yet. Edit the deal and add the items to quote.`)
  const e = createEnquiry(d, { customerId: deal.customerId, source: 'Email', subject: deal.title, owner: deal.owner, wh: deal.wh, lines: deal.lines, date: on })
  const q = quoteEnquiry(d, e.id, { draft: true, by, date: on, ...(deal.fx ? { fx: deal.fx } : {}) })
  deal.quoteId = q.id
  if (['Lead', 'Qualified'].includes(deal.stage) && openStages(d).some(s => s.key === 'Proposal')) moveDeal(d, deal.id, 'Proposal', on)
  audit(d, by, deal.id, deal.no, 'Quotation prepared', q.no)
  return q
}
export function loseDeal(d: Data, id: string, reason: string, by: string, on = today()) {
  const deal = d.deals.find(x => x.id === id) ?? fail('Deal not found.')
  if (!reason.trim()) fail('Choose why the deal was lost.')
  moveDeal(d, id, 'Lost', on)
  deal.lostReason = reason.trim()
  audit(d, by, deal.id, deal.no, 'Lost', reason.trim())
}
/** Edit a deal's heading details (title, owner, close date, amount, next step). Lines stay as quoted. */
export function updateDeal(d: Data, id: string, p: { title: string; owner: string; expectedClose: string; amount?: number; nextStep?: string; contactId?: string }, by: string) {
  const deal = d.deals.find(x => x.id === id) ?? fail('Deal not found.')
  if (deal.soId) fail(`${deal.no} is closed: it became a sales order.`)
  if (!p.title.trim()) fail('Give the deal a short title.')
  if (!deal.lines.length && !(p.amount && p.amount > 0)) fail('Enter the estimated amount.')
  deal.title = p.title.trim(); deal.owner = p.owner || 'Unassigned'; deal.expectedClose = p.expectedClose; deal.nextStep = p.nextStep?.trim() || undefined; deal.contactId = p.contactId || undefined
  if (!deal.lines.length) deal.amount = round2(p.amount ?? 0)
  audit(d, by, deal.id, deal.no, 'Deal updated')
}

/* ---------------- CRM figures for the dashboard and reports ---------------- */
export const crmSummary = (d: Data, on = today()) => summaryOnce(d, on)
const summaryOnce = oncePerBooks((d: Data, on: string) => {
  const L = leads(d), A = activities(d)
  const monthStart = on.slice(0, 7) + '-01'
  const isOpenLead = (l: Lead) => l.status === 'New' || l.status === 'Contacted' || l.status === 'Qualified'
  const open = L.filter(isOpenLead)
  const decided = L.filter(l => l.status === 'Converted' || l.status === 'Unqualified')
  const bySource = LEAD_SOURCES.map(src => { const ls = L.filter(l => l.source === src); const conv = ls.filter(l => l.status === 'Converted'); return { source: src, leads: ls.length, open: ls.filter(l => isOpenLead(l)).length, converted: conv.length, rate: ls.length ? conv.length / ls.length : 0, value: round2(ls.reduce((s, l) => s + l.estValue, 0)) } }).filter(x => x.leads)
  const byStatus = LEAD_STATUSES.map(st => ({ status: st, leads: L.filter(l => l.status === st).length }))
  const owners = CRM_OWNERS(d)
  const deals = d.deals
  const openDeals = deals.filter(x => x.stage !== 'Won' && x.stage !== 'Lost')
  const dv = (x: Deal) => (x.lines.length ? x.lines.reduce((s, l) => s + l.qty * l.price, 0) : x.amount ?? 0)
  const byOwner = owners.map(o => {
    const mine = deals.filter(x => x.owner === o), act = A.filter(a => a.owner === o)
    const won = mine.filter(x => x.stage === 'Won'), lost = mine.filter(x => x.stage === 'Lost')
    return { owner: o, leads: L.filter(l => l.owner === o && isOpenLead(l)).length, openDeals: mine.filter(x => x.stage !== 'Won' && x.stage !== 'Lost').length, pipeline: round2(mine.filter(x => x.stage !== 'Won' && x.stage !== 'Lost').reduce((s, x) => s + dv(x), 0)),
      won: round2(won.reduce((s, x) => s + dv(x), 0)), winRate: won.length + lost.length ? won.length / (won.length + lost.length) : 0,
      openActs: act.filter(a => a.status === 'Open').length, overdue: act.filter(a => activityBucket(a, on) === 'Overdue').length, done30: act.filter(a => a.status === 'Done' && (a.doneOn ?? '') >= addDays(on, -30)).length }
  })
  const lostReasons = [...new Set(deals.filter(x => x.stage === 'Lost').map(x => x.lostReason ?? 'Not recorded'))].map(r => { const ls = deals.filter(x => x.stage === 'Lost' && (x.lostReason ?? 'Not recorded') === r); return { reason: r, deals: ls.length, value: round2(ls.reduce((s, x) => s + dv(x), 0)) } })
  return {
    openLeads: open.length, hotLeads: open.filter(l => l.rating === 'Hot').length, newThisMonth: L.filter(l => l.created >= monthStart).length,
    convertedThisMonth: L.filter(l => (l.convertedOn ?? '') >= monthStart).length, conversionRate: decided.length ? decided.filter(l => l.status === 'Converted').length / decided.length : 0,
    overdue: A.filter(a => activityBucket(a, on) === 'Overdue').length, dueToday: A.filter(a => activityBucket(a, on) === 'Today').length,
    upcoming7: A.filter(a => a.status === 'Open' && a.due > on && a.due <= addDays(on, 7)).length,
    closingThisMonth: openDeals.filter(x => x.expectedClose.slice(0, 7) === on.slice(0, 7)),
    staleDeals: openDeals.filter(x => !activitiesFor(d, 'deal', x.id).some(a => a.status === 'Open' || (a.doneOn ?? '') >= addDays(on, -14))),
    bySource, byStatus, byOwner, lostReasons,
  }
})

/** Sample leads and a fortnight of calls, meetings and tasks, so the CRM screens show a working sales team. */
export function seedCrmActivity(d: Data, T: string) {
  d.leads = []; d.activities = []
  const exhibition = campaigns(d).find(c => c.channel === 'Exhibition')?.id, mail = campaigns(d).find(c => c.channel === 'Email')?.id
  const rows: [string, string, string, string, string, string, string, LeadRating, string, number, number, LeadStatus][] = [
    ['Omar Haddad', 'Sky Towers Facilities LLC', 'Facilities Manager', 'Dubai', 'Facilities management', 'Website', 'Aisha', 'Hot', '+971 50 412 7788', 86000, -2, 'New'],
    ['Priya Raman', 'Marina Heights Owners Association', 'Property Manager', 'Dubai', 'Real estate', 'Referral', 'Rohan', 'Warm', '+971 55 230 1144', 42000, -5, 'Contacted'],
    ['Hamad Al Ketbi', 'Ketbi Building Contracting', 'Purchase Manager', 'Abu Dhabi', 'Contracting', 'Exhibition', 'Fatima', 'Hot', '+971 50 661 2290', 150000, -70, 'Qualified'],
    ['Sara Lindqvist', 'Nordic Bistro Group', 'Operations Director', 'Dubai', 'Hospitality', 'Email campaign', 'Aisha', 'Warm', '+971 52 117 4400', 28000, -20, 'Contacted'],
    ['Vikram Shetty', 'Shetty Interiors', 'Owner', 'Sharjah', 'Contracting', 'WhatsApp', 'Rohan', 'Warm', '+971 56 884 2310', 19500, -9, 'Qualified'],
    ['Layal Khoury', 'Cedar International School', 'Facilities Coordinator', 'Sharjah', 'Education', 'Cold call', 'Fatima', 'Cold', '+971 6 554 3021', 35000, -16, 'Contacted'],
    ['Daniel Okafor', 'Okafor Logistics FZE', 'Warehouse Manager', 'Dubai', 'Other', 'Website', 'Aisha', 'Cold', '+971 4 887 1200', 12000, -31, 'Unqualified'],
    ['Mei Lin', 'Jade Retail Trading', 'Store Development', 'Dubai', 'Retail', 'Social media', 'Rohan', 'Warm', '+971 58 300 9912', 24000, -4, 'New'],
    ['Abdullah Al Nuaimi', 'Ajman Medical Centre', 'Admin Manager', 'Ajman', 'Healthcare', 'Referral', 'Fatima', 'Hot', '+971 50 902 4471', 64000, -11, 'Qualified'],
    ['Grace Thomas', 'Thomas & Sons Electromechanical', 'Estimator', 'Dubai', 'Contracting', 'Exhibition', 'Aisha', 'Warm', '+971 55 760 3381', 52000, -72, 'Converted'],
    ['Faisal Qureshi', 'Al Noor Mosque Committee', 'Trustee', 'Sharjah', 'Government', 'Walk-in', 'Rohan', 'Cold', '+971 6 533 7720', 9000, -1, 'New'],
    ['Elena Petrova', 'Palm Vista Residences', 'Community Manager', 'Dubai', 'Real estate', 'Partner', 'Fatima', 'Warm', '+971 54 220 8899', 47000, -7, 'Contacted'],
  ]
  for (const [name, company, designation, city, industry, source, owner, rating, phone, est, ago, status] of rows) {
    const email = `${name.split(' ')[0].toLowerCase()}@${company.toLowerCase().replace(/[^a-z]+/g, '').slice(0, 14)}.example`
    const l = saveLead(d, { name, company, designation, city, industry, source, owner, rating, phone, email, estValue: est, created: addDays(T, ago), campaignId: source === 'Exhibition' ? exhibition : source === 'Email campaign' ? mail : undefined,
      notes: status === 'Unqualified' ? undefined : `${industry} prospect from ${source.toLowerCase()}.` }, 'u4')
    if (status === 'Unqualified') setLeadStatus(d, l.id, 'Unqualified', 'u4', 'Only buys through their head office in Lagos')
    else if (status === 'Converted') convertLead(d, l.id, { deal: { title: 'Thomas & Sons: villa project lighting package', amount: est, stage: 'Qualified', expectedClose: addDays(T, 25), wh: 'WH-DXB-MAIN' } }, 'u4', addDays(T, ago + 6))
    else if (status !== 'New') l.status = status
  }
  const L = (n: number) => d.leads![n]
  const deal = (title: string) => d.deals.find(x => x.title.startsWith(title))
  const act = (type: ActivityType, subject: string, rel: Activity['related'] | undefined, owner: string, due: number, o: Partial<ActivityInput> & { outcome?: string } = {}) => {
    if (!rel) return
    const a = saveActivity(d, { type, subject, due: addDays(T, due), owner, priority: o.priority ?? 'Normal', related: rel, direction: o.direction, minutes: o.minutes ?? (type === 'Call' ? 10 : type === 'Meeting' ? 45 : undefined), location: o.location, notes: o.notes, time: o.time,
      done: due < 0 && o.done !== false, outcome: o.outcome }, 'u4', T)
    return a
  }
  const lead = (n: number): Activity['related'] => ({ kind: 'lead', id: L(n).id })
  const dl = (t: string): Activity['related'] | undefined => { const x = deal(t); return x ? { kind: 'deal', id: x.id } : undefined }
  act('Call', 'Intro call: lobby and car park lighting', lead(0), 'Aisha', 0, { priority: 'High', time: '10:30' })
  act('Call', 'Discussed common-area retrofit', lead(1), 'Rohan', -3, { outcome: 'Wants a site visit before the AGM' })
  act('Meeting', 'Site visit, Marina Heights', lead(1), 'Rohan', 2, { location: 'Marina Heights, Tower B', time: '14:00' })
  act('Meeting', 'Met at the expo stand', lead(2), 'Fatima', -71, { outcome: 'Tendering two villa compounds next quarter', location: 'Expo stand H4-12' })
  act('Task', 'Send prequalification documents', lead(2), 'Fatima', -2, { priority: 'High', done: false })
  act('Call', 'Follow up on emailed offer', lead(3), 'Aisha', -18, { outcome: 'Interested for the new Jumeirah branch' })
  act('Task', 'Send kitchen extract fan options', lead(3), 'Aisha', 1)
  act('Call', 'WhatsApp voice call about panel lights', lead(4), 'Rohan', -8, { direction: 'Inbound', outcome: 'Needs 60 panels for a villa, wants samples' })
  act('Task', 'Arrange LED panel samples', lead(4), 'Rohan', -1, { done: false })
  act('Call', 'Cold call to facilities office', lead(5), 'Fatima', -15, { outcome: 'Call back after the term break' })
  act('Call', 'Call back after the term break', lead(5), 'Fatima', 3)
  act('Meeting', 'Walk-through of the clinic', lead(8), 'Fatima', -6, { outcome: 'Emergency lighting audit needed', location: 'Ajman Medical Centre' })
  act('Task', 'Prepare emergency lighting estimate', lead(8), 'Fatima', 0, { priority: 'High' })
  act('Call', 'Intro call', lead(11), 'Fatima', -6, { outcome: 'Sent brochure' })
  act('Task', 'Qualify budget and timeline', lead(7), 'Rohan', 2)
  act('Call', 'Confirm car park layout drawings', dl('Rimal Mall'), 'Rohan', -4, { outcome: 'Drawings received' })
  act('Meeting', 'Price negotiation with procurement', dl('Al Majaz'), 'Fatima', 1, { location: 'Al Majaz office, Sharjah', time: '11:00', priority: 'High' })
  act('Task', 'Revise quote with 5% volume discount', dl('Qasba Retail'), 'Aisha', -1, { priority: 'High', done: false })
  act('Call', 'Check decision date', dl('Blue Dhow'), 'Rohan', -9, { outcome: 'Board meets next week' })
  act('Task', 'Send switchgear datasheets', dl('Corniche FM'), 'Fatima', 4)
  act('Meeting', 'Kick-off with Thomas & Sons estimator', dl('Thomas & Sons'), 'Aisha', 3, { location: 'Our Dubai showroom', time: '09:30' })
  for (const [t, r] of [['Desert Rose', 'Went with a competitor'], ['Seaview Schools', undefined]] as const) { const x = deal(t); if (x && r) x.lostReason = r }
  for (const [t, step] of [['Al Majaz', 'Negotiation meeting with procurement'], ['Qasba Retail', 'Send revised quote'], ['Blue Dhow', 'Board decision next week'], ['Rimal Mall', 'Prepare quotation from drawings']] as const) { const x = deal(t); if (x) x.nextStep = step }
  const srcs = ['Referral', 'Exhibition', 'Website', 'Cold call', 'Referral', 'Email campaign', 'Partner', 'WhatsApp', 'Referral', 'Website']
  d.deals.forEach((x, i) => { x.source ??= srcs[i % srcs.length]; x.contactId ??= contacts(d).find(c => c.partyType === 'customer' && c.partyId === x.customerId && c.primary)?.id })
}
