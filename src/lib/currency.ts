/* Currencies and exchange rates. Rates are AED per one unit of the foreign currency, kept by date (like ERPNext's
   Currency Exchange records). Documents in a foreign currency keep the rate of their own date. */
import type { Data, Party } from './types'
import { currencyCode } from './util'

export const CURRENCIES: { code: string; name: string; pegged?: boolean }[] = [
  { code: 'USD', name: 'US Dollar', pegged: true }, { code: 'EUR', name: 'Euro' }, { code: 'GBP', name: 'Pound Sterling' }, { code: 'CNY', name: 'Chinese Yuan' },
  { code: 'INR', name: 'Indian Rupee' }, { code: 'SAR', name: 'Saudi Riyal', pegged: true }, { code: 'OMR', name: 'Omani Rial', pegged: true },
  { code: 'QAR', name: 'Qatari Riyal', pegged: true },
]
/** AED per unit on a date: the latest rate on or before it, else the earliest known. */
/** Currencies fixed to the US dollar: their AED rate when no rate has been set yet. */
const PEGGED: Record<string, number> = { USD: 3.6725, SAR: 0.979333, QAR: 1.008929, OMR: 9.551365 }
export function rateOn(d: Data, currency: string, date: string): number {
  if (!currency || currency === currencyCode()) return 1
  const list = (d.fxRates ?? []).filter(r => r.currency === currency).sort((a, b) => a.date.localeCompare(b.date))
  if (!list.length) return PEGGED[currency] ?? 0
  let r = list[0].rate
  for (const x of list) { if (x.date <= date) r = x.rate; else break }
  return r
}
/** The currency tag a new document gets from its party, or nothing for AED parties. */
export function fxTag(d: Data, party: Party | undefined, date: string): { fx?: { currency: string; rate: number } } {
  const c = party?.currency
  if (!c || c === currencyCode()) return {}
  const rate = rateOn(d, c, date)
  return rate ? { fx: { currency: c, rate } } : {}
}
export const fxAmount = (aed: number, fx?: { rate: number }) => (fx ? Math.round((aed / fx.rate) * 100) / 100 : aed)
/** Decimal places of a currency (ISO 4217): 3 for the dinars and the rial, 0 for the yen, else 2 (MC-02). */
const DP: Record<string, number> = { KWD: 3, BHD: 3, OMR: 3, JOD: 3, TND: 3, LYD: 3, IQD: 3, JPY: 0, KRW: 0, VND: 0, CLP: 0, ISK: 0, UGX: 0 }
export const currencyDp = (currency: string) => DP[currency] ?? 2
export const fmtFx = (amount: number, currency: string) => { const dp = currencyDp(currency); return `${currency} ${amount.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })}` }
/** Lines typed in a foreign currency, as the books take them: each at the rate, a fils or two of rounding on the largest line of
 *  the short side (the server's and the demo's own rule when the journal is posted). */
export function inBooks(lines: { debit: number; credit: number }[], rate: number) {
  const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
  const out = lines.map(l => ({ debit: r2(l.debit * rate), credit: r2(l.credit * rate) }))
  const typedGap = r2(lines.reduce((s, l) => s + l.debit - l.credit, 0)), gap = r2(out.reduce((s, l) => s + l.debit - l.credit, 0))
  if (gap && !typedGap) { const side = gap > 0 ? 'credit' : 'debit'; const big = [...out].filter(l => l[side] > 0).sort((a, b) => b[side] - a[side])[0]; if (big) big[side] = r2(big[side] + Math.abs(gap)) }
  return out
}
/** How a rate reads, base per one unit of the currency: "1 EUR = 4.05 AED" (MC-04). */
export const rateDirection = (currency: string, rate: number | string) => `1 ${currency} = ${Number(rate)} ${currencyCode()}`
/** Currencies a company's books may be kept in, chosen when the company is created. */
export const BASE_CURRENCIES: { code: string; name: string }[] = [
  { code: 'AED', name: 'UAE Dirham' }, { code: 'USD', name: 'US Dollar' }, { code: 'EUR', name: 'Euro' }, { code: 'GBP', name: 'Pound Sterling' },
  { code: 'SAR', name: 'Saudi Riyal' }, { code: 'OMR', name: 'Omani Rial' }, { code: 'QAR', name: 'Qatari Riyal' }, { code: 'KWD', name: 'Kuwaiti Dinar' },
  { code: 'BHD', name: 'Bahraini Dinar' }, { code: 'INR', name: 'Indian Rupee' }, { code: 'PKR', name: 'Pakistani Rupee' }, { code: 'EGP', name: 'Egyptian Pound' },
  { code: 'CNY', name: 'Chinese Yuan' }, { code: 'JPY', name: 'Japanese Yen' }, { code: 'TRY', name: 'Turkish Lira' }, { code: 'CHF', name: 'Swiss Franc' },
  { code: 'AUD', name: 'Australian Dollar' }, { code: 'CAD', name: 'Canadian Dollar' }, { code: 'SGD', name: 'Singapore Dollar' }, { code: 'ZAR', name: 'South African Rand' },
]
/** Every foreign currency a document or party may use: the built-in ones, then any added to the Currencies master on the server. */
export function currencyOptions(d: Data): { code: string; name: string }[] {
  const out = CURRENCIES.map(c => ({ code: c.code, name: c.name }))
  for (const v of d.lists?.values ?? []) if (v.list === 'currency' && v.active && v.code !== currencyCode() && !out.some(c => c.code === v.code)) out.push({ code: v.code, name: v.name })
  return out
}
/** The most currencies a customer or supplier may have on their list, the billing currency included (the server's rule too). */
export const MAX_ALLOWED = 3
/** The list after the billing currency changes: the new one takes the old one's place when the list is full, so it never passes the limit. */
export function allowedAfterBilling(p: Pick<Party, 'currency' | 'allowedCurrencies'>, next?: string): string[] | undefined {
  if (!p.allowedCurrencies?.length) return p.allowedCurrencies
  const list = allowedCurrencies(p)!, to = next || currencyCode()
  return [...new Set([to, ...(list.length >= MAX_ALLOWED && !list.includes(to) ? list.slice(1) : list)])]
}
/** The currencies a customer may be sold in, or a supplier bought from in, billing currency first and the only one when no list
 *  is kept; undefined while nobody is chosen. */
export function allowedCurrencies(p?: Pick<Party, 'currency' | 'allowedCurrencies'>): string[] | undefined {
  return p && [...new Set([p.currency || currencyCode(), ...(p.allowedCurrencies ?? [])])]
}
/** These currencies with their names, for a dropdown that lists the home currency on its own. */
export function currencyChoices(d: Data, codes: string[]): { code: string; name: string }[] {
  const all = currencyOptions(d)
  return [...new Set(codes)].filter(c => c !== currencyCode()).map(c => all.find(x => x.code === c) ?? { code: c, name: d.lists?.values.find(v => v.list === 'currency' && v.code === c)?.name ?? c })
}
