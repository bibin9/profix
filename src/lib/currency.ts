/* Currencies and exchange rates. Rates are AED per one unit of the foreign currency, kept by date (like ERPNext's
   Currency Exchange records). Documents in a foreign currency keep the rate of their own date. */
import type { Data, Party } from './types'

export const CURRENCIES: { code: string; name: string; pegged?: boolean }[] = [
  { code: 'USD', name: 'US Dollar', pegged: true }, { code: 'EUR', name: 'Euro' }, { code: 'GBP', name: 'Pound Sterling' }, { code: 'CNY', name: 'Chinese Yuan' },
  { code: 'INR', name: 'Indian Rupee' }, { code: 'SAR', name: 'Saudi Riyal', pegged: true }, { code: 'OMR', name: 'Omani Rial', pegged: true },
  { code: 'QAR', name: 'Qatari Riyal', pegged: true },
]
/** AED per unit on a date: the latest rate on or before it, else the earliest known. */
/** Currencies fixed to the US dollar: their AED rate when no rate has been set yet. */
const PEGGED: Record<string, number> = { USD: 3.6725, SAR: 0.979333, QAR: 1.008929, OMR: 9.551365 }
export function rateOn(d: Data, currency: string, date: string): number {
  if (!currency || currency === 'AED') return 1
  const list = (d.fxRates ?? []).filter(r => r.currency === currency).sort((a, b) => a.date.localeCompare(b.date))
  if (!list.length) return PEGGED[currency] ?? 0
  let r = list[0].rate
  for (const x of list) { if (x.date <= date) r = x.rate; else break }
  return r
}
/** The currency tag a new document gets from its party, or nothing for AED parties. */
export function fxTag(d: Data, party: Party | undefined, date: string): { fx?: { currency: string; rate: number } } {
  const c = party?.currency
  if (!c || c === 'AED') return {}
  const rate = rateOn(d, c, date)
  return rate ? { fx: { currency: c, rate } } : {}
}
export const fxAmount = (aed: number, fx?: { rate: number }) => (fx ? Math.round((aed / fx.rate) * 100) / 100 : aed)
export const fmtFx = (amount: number, currency: string) => `${currency} ${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
/** Every foreign currency a document or party may use: the built-in ones, then any added to the Currencies master on the server. */
export function currencyOptions(d: Data): { code: string; name: string }[] {
  const out = CURRENCIES.map(c => ({ code: c.code, name: c.name }))
  for (const v of d.lists?.values ?? []) if (v.list === 'currency' && v.active && v.code !== 'AED' && !out.some(c => c.code === v.code)) out.push({ code: v.code, name: v.name })
  return out
}

