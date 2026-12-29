/* Country packs: the rules that change from one country to the next (currency, sales tax, tax number, corporate
   tax, payroll file, end-of-service, statutory screens), kept apart from the core so the same product sells
   anywhere. The UAE pack is complete; the others carry tax, currency and payroll rules and switch off the
   UAE-only screens. Ideas from ERPNext's regional modules (per-country setup and reports); our own code. */
import type { CompanyProfile, Data } from './types'
import { setVatRate } from './engine'
import { setCurrencyCode } from './util'

export type CountryId = 'ae' | 'sa' | 'om' | 'qa' | 'in' | 'gb' | 'other'
export interface EndOfService { name: string; rule: string; minYears: number; daysFirst5: number; daysAfter5: number; divisor: number; capYears?: number }
export interface CountryPack {
  id: CountryId; name: string; flag: string; currency: string; depth: 'full' | 'core'
  tax: { name: string; rate: number; return: string; idLabel: string; idPattern: RegExp; idHint: string }
  corporate: { name: string; rule: string }
  payroll: { wageFile?: string; social: string; eos?: EndOfService; payrollCards?: boolean; visas?: string }
  einvoice: string
  /** Screens that exist only for this country's rules, as module:page. */
  only: string[]
}
const UAE_ONLY = ['finance:vat', 'finance:vat-transactions', 'finance:corporate-tax', 'finance:einvoicing']

export const COUNTRY_PACKS: CountryPack[] = [
  { id: 'ae', name: 'United Arab Emirates', flag: '🇦🇪', currency: 'AED', depth: 'full',
    tax: { name: 'VAT', rate: 0.05, return: 'VAT 201, quarterly, with reverse charge and zero-rated exports', idLabel: 'TRN', idPattern: /^\d{15}$/, idHint: '15 digits' },
    corporate: { name: 'Corporate Tax', rule: '9% on taxable income above AED 375,000 (Federal Decree-Law 47 of 2022)' },
    payroll: { wageFile: 'WPS salary information file (SIF)', social: 'GPSSA pension for UAE and GCC nationals', payrollCards: true, visas: 'Employment, mission (project) and own-visa workers; Emirates ID and labour card tracking',
      eos: { name: 'End-of-service gratuity', rule: '21 days of basic pay a year for the first 5 years, 30 days after; nothing under 1 year; capped at 2 years of pay (Decree-Law 33 of 2021)', minYears: 1, daysFirst5: 21, daysAfter5: 30, divisor: 30, capYears: 2 } },
    einvoice: 'E-invoicing (Peppol PINT AE) being phased in by the FTA', only: [...UAE_ONLY] },
  { id: 'sa', name: 'Saudi Arabia', flag: '🇸🇦', currency: 'SAR', depth: 'core',
    tax: { name: 'VAT', rate: 0.15, return: 'VAT return to ZATCA, monthly or quarterly', idLabel: 'VAT number', idPattern: /^3\d{13}3$/, idHint: '15 digits, starts and ends with 3' },
    corporate: { name: 'Zakat / income tax', rule: 'Zakat at 2.5% for Saudi and GCC owners; 20% income tax on foreign shares' },
    payroll: { wageFile: 'WPS through Mudad', social: 'GOSI contributions', visas: 'Iqama and work permit tracking',
      eos: { name: 'End-of-service award', rule: 'Half a month of wage a year for the first 5 years, a full month after (Labour Law Art. 84)', minYears: 0, daysFirst5: 15, daysAfter5: 30, divisor: 30 } },
    einvoice: 'ZATCA e-invoicing (FATOORA), phase 2 integration', only: [] },
  { id: 'om', name: 'Oman', flag: '🇴🇲', currency: 'OMR', depth: 'core',
    tax: { name: 'VAT', rate: 0.05, return: 'VAT return to the Tax Authority, quarterly', idLabel: 'VATIN', idPattern: /^OM\d{10}$/, idHint: 'OM followed by 10 digits' },
    corporate: { name: 'Income tax', rule: '15% (3% for qualifying small businesses)' },
    payroll: { wageFile: 'WPS salary file', social: 'Social Protection Fund contributions', visas: 'Residence card and labour clearance tracking',
      eos: { name: 'End-of-service benefit', rule: 'One month of basic wage per year of service for non-Omani staff', minYears: 1, daysFirst5: 30, daysAfter5: 30, divisor: 30 } },
    einvoice: 'E-invoicing planned by the Tax Authority', only: [] },
  { id: 'qa', name: 'Qatar', flag: '🇶🇦', currency: 'QAR', depth: 'core',
    tax: { name: 'VAT', rate: 0, return: 'No VAT or sales tax in Qatar yet: invoices carry no tax line', idLabel: 'TIN', idPattern: /^5\d{9}$/, idHint: '10 digits from the GTA (Dhareeba), starts with 5' },
    corporate: { name: 'Corporate income tax', rule: '10% on profits attributable to non-Qatari, non-GCC owners; Qatari and GCC-owned shares exempt; annual return through Dhareeba' },
    payroll: { wageFile: 'WPS salary file (Ministry of Labour)', social: 'GRSIA pension for Qatari nationals', visas: 'Qatar ID (QID), work permit and residence tracking',
      eos: { name: 'End-of-service gratuity', rule: 'At least 3 weeks of basic wage per year of service, after 1 year (Labour Law 14 of 2004, Art. 54)', minYears: 1, daysFirst5: 21, daysAfter5: 21, divisor: 30 } },
    einvoice: 'No e-invoicing mandate yet (the GTA has announced plans)', only: [] },
  { id: 'in', name: 'India', flag: '🇮🇳', currency: 'INR', depth: 'core',
    tax: { name: 'GST', rate: 0.18, return: 'GSTR-1 and GSTR-3B, monthly', idLabel: 'GSTIN', idPattern: /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/, idHint: '15 characters, e.g. 27ABCDE1234F1Z5' },
    corporate: { name: 'Income tax', rule: '22% (25.17% with surcharge and cess) under section 115BAA' },
    payroll: { social: 'Provident Fund (12%) and ESI', eos: { name: 'Gratuity', rule: '15 days of last wage per year after 5 years (Payment of Gratuity Act; wage / 26)', minYears: 5, daysFirst5: 15, daysAfter5: 15, divisor: 26 } },
    einvoice: 'E-invoice IRN and e-way bills above the threshold', only: [] },
  { id: 'gb', name: 'United Kingdom', flag: '🇬🇧', currency: 'GBP', depth: 'core',
    tax: { name: 'VAT', rate: 0.2, return: 'VAT return through Making Tax Digital, quarterly', idLabel: 'VAT number', idPattern: /^GB\d{9}$/, idHint: 'GB followed by 9 digits' },
    corporate: { name: 'Corporation Tax', rule: '25% main rate, 19% small profits rate' },
    payroll: { wageFile: 'PAYE Real Time Information (FPS)', social: 'National Insurance and workplace pension auto-enrolment' },
    einvoice: 'No e-invoicing mandate yet', only: [] },
  { id: 'other', name: 'Other country', flag: '🌐', currency: 'USD', depth: 'core',
    tax: { name: 'Sales tax', rate: 0, return: 'Set up your local return in Reports', idLabel: 'Tax number', idPattern: /^.{3,}$/, idHint: 'As issued locally' },
    corporate: { name: 'Income tax', rule: 'Set up locally' },
    payroll: { social: 'Set up locally' },
    einvoice: 'Not set', only: [] },
]
export const countryOf = (c: CompanyProfile): CountryPack => COUNTRY_PACKS.find(p => p.id === (c.country ?? 'ae')) ?? COUNTRY_PACKS[0]
/** Screens that belong to another country's pack are switched off. */
export const countryHidesPage = (c: CompanyProfile, key: string) => {
  const mine = countryOf(c)
  if (mine.only.includes(key)) return false
  if (COUNTRY_PACKS.some(p => p.only.includes(key))) return true
  if (key === 'hr:gratuity') return !mine.payroll.eos
  return false
}
/** Makes formatting and new documents follow the company's country. */
let ACTIVE: CountryPack = COUNTRY_PACKS[0]
export const activePack = () => ACTIVE
export function applyCountry(c: CompanyProfile) {
  const p = countryOf(c)
  ACTIVE = p
  // the company's base currency (chosen when it was created) wins over the country's usual one
  setCurrencyCode(c.currency || p.currency)
  setVatRate(p.tax.rate)
}
export function setCountry(d: Data, id: CountryId) {
  const p = COUNTRY_PACKS.find(x => x.id === id) ?? COUNTRY_PACKS[0]
  d.company.country = p.id
  d.company.currency = p.currency
  d.company.vatRate = p.tax.rate
  applyCountry(d.company)
}
/** End-of-service under the country's rule, from whole service in decimal years. */
export function endOfService(basic: number, years: number, pack: CountryPack = ACTIVE) {
  const r = pack.payroll.eos
  if (!r || years < r.minYears) return { days: 0, amount: 0 }
  const days = Math.min(years, 5) * r.daysFirst5 + Math.max(0, years - 5) * r.daysAfter5
  const raw = days * basic / r.divisor
  return { days: Math.round(days * 100) / 100, amount: Math.round((r.capYears ? Math.min(raw, basic * 12 * r.capYears) : raw) * 100) / 100 }
}
