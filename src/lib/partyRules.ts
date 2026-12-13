/* Customer and supplier master, round 3 (13 Dec, owner's approved list): the VAT status of a party and the fields it
   makes required, the checks shown on the form, and what the country fills in. Kept apart from the form so the
   rules can be tested on their own; the server applies the same rules when the form sends a VAT status. */
import type { Party, VatStatus } from './types'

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
/** A warning, never a block: a UAE number is 8 digits (landline) or 9 (mobile) after the calling code; a leading 0 is dropped. */
export function phoneWarning(phone?: string, code?: string) {
  const raw = (phone ?? '').trim()
  if (!raw) return ''
  if (/[^\d\s+()-]/.test(raw)) return 'Use digits only in the phone number.'
  const c = (code ?? '').trim()
  if (c && c !== '+971') return ''
  const digits = raw.replace(/\D/g, '').replace(/^971/, '').replace(/^0/, '')
  return digits.length === 8 || digits.length === 9 ? '' : 'A UAE number has 9 digits for a mobile (50 123 4567) or 8 for a landline (4 123 4567). Check it before saving.'
}

export type PartyTab = 'basic' | 'address' | 'tax' | 'finance' | 'more'
export interface MissingField { key: string; label: string; tab: PartyTab }
/** Fields the VAT status and party type make required that are still blank, each with the tab it is on. */
export function partyMissing(p: Partial<Party>, _kind: 'customers' | 'suppliers'): MissingField[] {
  const out: MissingField[] = []
  const add = (key: string, label: string, tab: PartyTab = 'basic') => out.push({ key, label, tab })
  const blank = (v: unknown) => !String(v ?? '').trim()
  const s = vatStatusOf(p)
  const indiv = p.partyType === 'individual'
  if (indiv) { if (blank(p.title)) add('title', 'Title'); if (blank(p.firstName)) add('firstName', 'First name') }
  else if (blank(p.name)) add('name', 'Company name')
  if (blank(p.phone)) add('phone', 'Phone')
  if (s === 'outside' && inUae(p)) add('country', 'Country')
  if (blank(p.city)) add('city', 'City')
  if (s === 'registered' || s === 'designated_zone') {
    if (blank(p.trn)) add('trn', 'TRN')
    if (blank(p.address)) add('address', 'Address line 1')
    if (blank(p.state)) add('state', 'Emirate')
  }
  if (s === 'designated_zone' && blank(p.freeZoneNo)) add('freeZoneNo', 'Free Zone Number')
  if (s === 'unregistered' && !indiv && blank(p.tradeLicenceNo)) add('tradeLicenceNo', 'Trade licence number')
  if (s === 'outside' && blank(p.address)) add('address', 'Address line 1')
  return out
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
