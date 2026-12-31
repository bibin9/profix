/* Customer and supplier master, round 3 (13 Dec, owner's approved list): the VAT status of a party and the fields it
   makes required, the checks shown on the form, and what the country fills in. Kept apart from the form so the
   rules can be tested on their own; the server applies the same rules when the form sends a VAT status. */
import type { Party, VatStatus } from './types'
import { phoneProblem } from './fieldRules'

export const VAT_STATUSES: readonly [VatStatus, string][] = [
  ['registered', 'UAE, VAT registered'], ['unregistered', 'UAE, not VAT registered'], ['designated_zone', 'UAE, designated zone'], ['outside', 'Outside UAE'],
]
export const vatStatusLabel = (s?: string) => VAT_STATUSES.find(([k]) => k === s)?.[1] ?? ''

const inUae = (p: Pick<Party, 'country'>) => (p.country ?? 'AE').toUpperCase() === 'AE'

/** The VAT status a party is on: as saved, or (a record saved before the field) worked out from what it already has. */
export function vatStatusOf(p: Partial<Party>): VatStatus {
  if (p.vatStatus) return p.vatStatus
  if (!inUae(p) || p.vatTreatment === 'zero' || p.vatTreatment === 'overseas') return 'outside'
  if (p.partyZone === 'designated_zone') return 'designated_zone'
  if (p.trn?.trim()) return 'registered'
  return p.partyType === 'individual' ? 'unregistered' : 'registered'
}
/** What a new party starts on in the UAE: a company is VAT registered, an individual is not. */
export const defaultVatStatus = (p: Pick<Party, 'country' | 'partyType'>): VatStatus =>
  !inUae(p) ? 'outside' : p.partyType === 'individual' ? 'unregistered' : 'registered'

/** The VAT treatment that goes with a VAT status (the server works it out the same way). */
export const vatTreatmentFor = (s: VatStatus, kind: 'customers' | 'suppliers'): NonNullable<Party['vatTreatment']> =>
  s === 'outside' ? (kind === 'customers' ? 'zero' : 'overseas') : 'standard'

/** A party's currency suggested from its country (only where the currency is one the company can bill in). */
export const COUNTRY_CURRENCY: Record<string, string> = {
  AE: '', SA: 'SAR', OM: 'OMR', QA: 'QAR', KW: 'KWD', BH: 'BHD', IN: 'INR', CN: 'CNY', JP: 'JPY', GB: 'GBP', US: 'USD',
  DE: 'EUR', FR: 'EUR', IT: 'EUR', ES: 'EUR', NL: 'EUR', BE: 'EUR', AT: 'EUR', IE: 'EUR', PT: 'EUR', FI: 'EUR', GR: 'EUR', PK: 'PKR', EG: 'EGP', TR: 'TRY',
}
/**
 * The billing currency after the country changes on a new party: it follows the country when it was blank (AED) or was
 * the old country's own currency, and the new country's currency is one on offer; a currency chosen by hand is kept.
 */
export function followCurrency(current: string | undefined, oldCountry: string | undefined, newCountry: string, offered: readonly string[]) {
  const cur = current ?? ''
  const was = COUNTRY_CURRENCY[(oldCountry ?? 'AE').toUpperCase()] ?? ''
  if (cur && cur !== was) return cur
  const next = COUNTRY_CURRENCY[newCountry.toUpperCase()] ?? ''
  return offered.includes(next) ? next : ''
}

/** What a foreign party's own tax number is called. */
export const FOREIGN_TAX_LABEL: Record<string, string> = { SA: 'VAT number', OM: 'VATIN', QA: 'TIN', IN: 'GSTIN', GB: 'VAT number', BH: 'VAT number', KW: 'Tax number' }
export const foreignTaxLabel = (country?: string) => FOREIGN_TAX_LABEL[(country ?? '').toUpperCase()] ?? 'Tax number'

/** A UAE TRN: 15 digits starting with 1. Blank is no problem here (whether it is needed is decided by the VAT status). */
export function trnProblem(trn?: string) {
  const t = (trn ?? '').replace(/\s/g, '')
  if (!t) return ''
  return /^1\d{14}$/.test(t) ? '' : 'A UAE TRN is 15 digits starting with 1.'
}
/** An email the server would refuse. */
export const emailProblem = (email?: string) => {
  const e = (email ?? '').trim()
  return !e || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? '' : 'This email address is not complete, such as name@company.ae.'
}
/** A phone the form would hold back (fieldRules.ts). A number saved long ago is only warned about, until it is changed. */
export const phoneWarning = (phone?: string, code?: string) => phoneProblem(phone ?? '', code)

/** The segments of the one-page form (BRD v1.3 BR-75): who they are with their address, Tax / E-Invoice, Finance, More.
 *  'address' is kept for older callers; the address now sits in the first segment, under the name (BR-78). */
export type PartyTab = 'basic' | 'address' | 'tax' | 'finance' | 'more'
export interface MissingField { key: string; label: string; tab: PartyTab }
/** Fields the VAT status and party type make required that are still blank, each with the segment it is in. */
export function partyMissing(p: Partial<Party>, kind: 'customers' | 'suppliers'): MissingField[] {
  const out: MissingField[] = []
  const add = (key: string, label: string, tab: PartyTab = 'basic') => out.push({ key, label, tab })
  const blank = (v: unknown) => !String(v ?? '').trim()
  const s = vatStatusOf(p)
  const indiv = p.partyType === 'individual'
  // 26 Dec: tax details are asked of companies only. A person may give a TRN (it is still checked), but none is required
  const taxed = !indiv && (s === 'registered' || s === 'designated_zone')
  if (indiv) { if (blank(p.title)) add('title', 'Title'); if (blank(p.firstName)) add('firstName', 'First name') }
  else if (blank(p.name)) add('name', 'Company name')
  // 25 Dec: a customer's documents name the contact person, phone, email and full address, so none may be left out
  if (kind === 'customers' && !indiv && blank(p.contact)) add('contact', 'Contact person')
  if (blank(p.phone)) add('phone', 'Phone')
  if (kind === 'customers' && blank(p.email)) add('email', 'Email')
  if (s === 'outside' && inUae(p)) add('country', 'Country')
  if (blank(p.city)) add('city', 'City')
  if (taxed) {
    if (blank(p.trn)) add('trn', 'TRN', 'tax')
    if (blank(p.address)) add('address', 'Address line 1')
    if (blank(p.state)) add('state', 'Emirate')
  }
  if (taxed && s === 'designated_zone' && blank(p.freeZoneNo)) add('freeZoneNo', 'Free Zone Number', 'tax')
  if (s === 'unregistered' && !indiv && blank(p.tradeLicenceNo)) add('tradeLicenceNo', 'Trade licence number', 'tax')
  // 26 Dec: every UAE company's trade licence ends on a day, and the expiry alert needs it
  if (s !== 'outside' && !indiv && blank(p.tradeLicenceExpiry)) add('tradeLicenceExpiry', 'Trade licence expiry', 'tax')
  if ((s === 'outside' || (kind === 'customers' && !taxed)) && blank(p.address)) add('address', 'Address line 1')
  return out
}
/** The counter's walk-in customer has no details to print, and a branch or sister company is not an outside customer. */
const NO_DETAILS = 'c-walkin'
/** What a document to this customer has blank about them, listed above it as a reminder (25 Dec; it never stops the document, 26 Dec). */
export function documentMissing(p: Partial<Party> | undefined): MissingField[] {
  if (!p || p.id === NO_DETAILS || p.internal) return []
  const printed = ['name', 'title', 'firstName', 'contact', 'phone', 'email', 'address', 'city', 'country', 'trn']
  return partyMissing(p, 'customers').filter(m => printed.includes(m.key))
}
/** Problems that stop the save even when every required field is filled. */
export function partyProblems(p: Partial<Party>): string[] {
  const s = vatStatusOf(p)
  const out: string[] = []
  if (s !== 'unregistered') { const t = trnProblem(p.trn); if (t && s !== 'outside') out.push(t) }
  if (s === 'unregistered' && p.trn?.trim()) out.push('A party not registered for VAT has no TRN. Clear the TRN, or choose "UAE, VAT registered".')
  const e = emailProblem(p.email); if (e) out.push(e)
  return out
}

/** The emirate a UAE city is in, filled in when the city is picked (round 3, 13 Dec). */
export const EMIRATE_OF_CITY: Record<string, string> = { Dubai: 'Dubai', 'Jebel Ali': 'Dubai', 'Abu Dhabi': 'Abu Dhabi', 'Al Ain': 'Abu Dhabi', Sharjah: 'Sharjah', Ajman: 'Ajman',
  'Umm Al Quwain': 'Umm Al Quwain', 'Ras Al Khaimah': 'Ras Al Khaimah', Fujairah: 'Fujairah' }

/**
 * UAT 31 Dec: details on file that do not agree with each other, said on the form and the profile so they can be put right.
 * They never stop a save, and they change no tax. Each is an English sentence with its values.
 */
export interface PartyCheck { key: string; text: string; vars?: Record<string, string> }
export function partyChecks(p: Partial<Party>, side: 'customers' | 'suppliers'): PartyCheck[] {
  const out: PartyCheck[] = [], s = vatStatusOf(p), home = p.city ? EMIRATE_OF_CITY[p.city] : undefined
  if (home && !inUae(p)) out.push({ key: 'country', text: '{city} is in the UAE, but the country on this record is not. Check the country and the VAT status.', vars: { city: p.city! } })
  else if (home && p.state && p.state !== home) out.push({ key: 'emirate', text: '{city} is in {home}, but the emirate on this record is {state}.', vars: { city: p.city!, home, state: p.state } })
  if (p.partyZone === 'designated_zone' && s !== 'designated_zone') out.push({ key: 'zone', text: 'The record is marked as a designated zone, but its VAT status is "{status}". Choose the VAT status that is right.', vars: { status: vatStatusLabel(s) } })
  else if (s === 'designated_zone') out.push({ key: 'zone-vat', text: side === 'customers' ? 'Designated zone: documents still charge 5% VAT. If the goods stay in a designated zone, ask your tax adviser and change the tax code on the line.'
    : 'Designated zone: bills still carry 5% VAT. If the goods stay in a designated zone, ask your tax adviser and change the tax code on the line.' })
  return out
}

/** BRD v1.3 BR-74: a TRN is at most 15 characters; the box stops the 16th (typed or pasted). */
export const TRN_MAX = 15
/** BRD v1.3 BR-80: the CT registration number, at most 15 characters until the client confirms its format. */
export const CT_MAX = 15

/**
 * BRD v1.3 BR-73: a company is printed and shown as "M/s <name>"; an individual keeps the title in the name (Mr Ahmed Ali).
 * The name is stored without the prefix, so search, sorting and the duplicate check are unchanged, and a name that
 * already starts with M/s never gets it twice.
 */
export const MS_PREFIX = 'M/s'
export function partyShownName(p?: Pick<Party, 'name'> & Partial<Pick<Party, 'partyType'>> | null): string {
  const name = (p?.name ?? '').trim()
  if (!name || p?.partyType === 'individual' || /^m\/s\.?(\s|$)/i.test(name)) return name
  return `${MS_PREFIX} ${name}`
}

/** BRD v1.3 BR-81: where a trade licence expiry stands on a day: none, fine, within 30 days, or past. */
export const LICENCE_WARN_DAYS = 30
export function licenceExpiryState(expiry: string | undefined, asOf: string): { state: 'none' | 'ok' | 'soon' | 'expired'; days: number } {
  if (!expiry || !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) return { state: 'none', days: 0 }
  const days = Math.round((Date.parse(`${expiry}T00:00:00Z`) - Date.parse(`${asOf}T00:00:00Z`)) / 86_400_000)
  return { state: days < 0 ? 'expired' : days <= LICENCE_WARN_DAYS ? 'soon' : 'ok', days }
}
/** The warning said beside the date, on the form and the profile; blank when there is nothing to warn about. */
export function licenceExpiryNote(expiry: string | undefined, asOf: string): string {
  const { state, days } = licenceExpiryState(expiry, asOf)
  if (state === 'expired') return days === -1 ? 'The trade licence expired yesterday.' : `The trade licence expired ${-days} days ago.`
  if (state === 'soon') return days === 0 ? 'The trade licence expires today.' : days === 1 ? 'The trade licence expires tomorrow.' : `The trade licence expires in ${days} days.`
  return ''
}
