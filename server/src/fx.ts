/* Multi-currency: the books are kept in the company's base currency (chosen when the company is created; AED by default). A document may be made in another currency;
   it stores that currency and the rate (base currency for 1 unit) of the day, and all its amounts in the base currency. */
import { z } from 'zod'
import { D, Decimal, parseDec, r2 } from './money.js'
import { ambient, type Tx } from './db.js'
import { conflict } from './access.js'

export const FxIn = z.object({
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Choose a currency.'),
  /** MC-03: "currency" when the line prices and discounts are given in the document's currency (the server converts
   *  each line to the base currency and keeps the document's own-currency total exactly); "base" (default, as before)
   *  when they are already in the base currency. */
  pricesIn: z.enum(['base', 'currency']).default('base'),
  rate: z.union([z.string(), z.number()]).transform((v, ctx) => {
    try { return parseDec(v, 'Exchange rate', { min: '0.000001', dp: 6 }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
  }),
}).optional().nullable()
export type FxVal = z.infer<typeof FxIn>

/** The company's base currency; a document "in" it has no foreign currency. */
export async function baseCurrency(tx: Tx, companyId: string): Promise<string> {
  return (await tx.query<{ base_currency: string }>('SELECT base_currency FROM company WHERE id=$1', [companyId])).rows[0]?.base_currency ?? 'AED'
}
const NAMES: Record<string, string> = { AED: 'UAE Dirham', USD: 'US Dollar', EUR: 'Euro', GBP: 'Pound Sterling', SAR: 'Saudi Riyal', OMR: 'Omani Rial',
  QAR: 'Qatari Riyal', KWD: 'Kuwaiti Dinar', BHD: 'Bahraini Dinar', INR: 'Indian Rupee', CNY: 'Chinese Yuan', JPY: 'Japanese Yen', PKR: 'Pakistani Rupee',
  EGP: 'Egyptian Pound', TRY: 'Turkish Lira', CHF: 'Swiss Franc', AUD: 'Australian Dollar', CAD: 'Canadian Dollar', SGD: 'Singapore Dollar', ZAR: 'South African Rand' }
/** A currency's name for the Currencies list (its code when unknown). */
export const currencyName = (code: string) => NAMES[code] ?? code
/** Base currencies offered when a company is created. */
export const BASE_CURRENCIES = Object.keys(NAMES)

/**
 * Money moving through a bank account in its own currency: a bank kept in a foreign currency takes only receipts and
 * payments in that currency (the bank converts anything else before it reaches the account). `currency` is the
 * money's currency, null for the base currency. A bank in the base currency takes any currency (converted at the rate).
 */
export async function checkBankCurrency(tx: Tx, companyId: string, account: string, currency: string | null) {
  const r = (await tx.query<{ currency: string; bank_name: string; base: string }>(
    `SELECT b.currency, b.bank_name, c.base_currency AS base FROM bank_account b JOIN company c ON c.id=b.company_id WHERE b.company_id=$1 AND b.account=$2`, [companyId, account])).rows[0]
  if (!r || r.currency === r.base) return
  if ((currency ?? r.base) !== r.currency)
    throw conflict(`${r.bank_name} is kept in ${r.currency}, so it only takes ${r.currency}. Use a ${currency && currency !== r.base ? `${currency} or ${r.base}` : r.base} bank account for this ${currency ?? r.base} amount.`)
}

/** [currency, rate] columns for a document: both null when it is in the base currency. */
export async function fxCols(tx: Tx, companyId: string, fx: FxVal): Promise<[string | null, string | null]> {
  if (!fx || fx.currency === await baseCurrency(tx, companyId)) return [null, null]
  return [fx.currency, fx.rate.toFixed(6)]
}
/** Set a saved document's currency (tables whose rows may be updated). `fxTotal`: its own-currency total when it was
 *  priced in that currency, and `fxRoundOff` the round-off in it; left out, the database works it out as base total / rate. */
export async function tagFx(tx: Tx, table: 'quotation' | 'sales_order' | 'sales_invoice' | 'purchase_order' | 'purchase_bill', companyId: string, id: string, cols: [string | null, string | null], fxTotal?: Decimal | null, fxRoundOff?: Decimal | null) {
  if (!cols[0]) return
  await tx.query(`UPDATE ${table} SET currency=$3, fx_rate=$4, fx_total=COALESCE($5::numeric, fx_total), fx_round_off=$6 WHERE company_id=$1 AND id=$2`, [companyId, id, cols[0], cols[1], fxTotal ? fxTotal.toFixed(4) : null, fxRoundOff ? fxRoundOff.toFixed(4) : null])
}
/** The rate to price a document in its own currency: the one given, when the document is in a foreign currency and its prices are in it. */
export function pricingRate(fx: FxVal, cols: [string | null, string | null]): Decimal | undefined {
  return fx && fx.pricesIn === 'currency' && cols[0] && cols[1] ? D(cols[1]) : undefined
}
/** The currency and rate a document was made in, as the API returns it. */
export const fxOut = (currency: string | null, rate: string | null) => currency && rate ? { currency, rate: Number(rate) } : null

/**
 * Settling a foreign-currency document with money in that currency: the document clears at its own rate,
 * the bank moves at the day's rate, and the difference is a realised exchange gain (+) or loss (-) in the base currency.
 * Paying the whole foreign balance clears the document's base balance exactly (no fils left behind).
 */
export function foreignSettle(open: Decimal, docRate: Decimal, amount: Decimal, rate: Decimal, currency: string, docNo: string, own?: { total: Decimal; fxTotal: Decimal | null }) {
  const foreignOpen = foreignOpenOf(open, docRate, own)
  if (amount.gt(foreignOpen.plus('0.01'))) return { error: `${docNo} has ${currency} ${foreignOpen.toFixed(2)} still open; you entered ${currency} ${amount.toFixed(2)}.` } as const
  // a part clears at the document's own rate; the whole foreign balance clears the base balance exactly
  const settle = amount.gte(foreignOpen.minus('0.01')) ? open : Decimal.min(open, r2(amount.mul(docRate)))
  const cash = rate.eq(docRate) ? settle : r2(amount.mul(rate))
  return { settle, cash, diff: cash.minus(settle), foreignOpen } as const
}
export const ForeignSettleIn = {
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), bankAccount: z.string().min(1), reference: z.string().max(60).default(''),
  amount: z.union([z.string(), z.number()]).transform((v, ctx) => {
    try { return parseDec(v, 'Amount', { min: '0.01', dp: 2 }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
  }),
  rate: z.union([z.string(), z.number()]).transform((v, ctx) => {
    try { return parseDec(v, 'Exchange rate', { min: '0.000001', dp: 6 }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
  }),
}

/**
 * What is still open on a foreign document in its own currency. With its own-currency total kept (MC-03) it is that total
 * in the same proportion as the base amount still open, so a document raised at EUR 1,000.00 shows EUR 1,000.00 open
 * whatever the rate; older documents fall back to base open / rate.
 */
export function foreignOpenOf(open: Decimal, docRate: Decimal, own?: { total: Decimal; fxTotal: Decimal | null }) {
  if (own?.fxTotal && own.total.gt(0)) return open.gte(own.total) ? r2(own.fxTotal) : r2(own.fxTotal.mul(open).div(own.total))
  return r2(open.div(docRate))
}

/** Symbol and decimal places (ISO 4217 minor units) of the currencies a company starts with. */
export const CURRENCY_FORMAT: Record<string, { symbol: string; decimals: number }> = {
  AED: { symbol: 'د.إ', decimals: 2 }, USD: { symbol: '$', decimals: 2 }, EUR: { symbol: '€', decimals: 2 }, GBP: { symbol: '£', decimals: 2 },
  SAR: { symbol: '﷼', decimals: 2 }, OMR: { symbol: 'ر.ع.', decimals: 3 }, QAR: { symbol: 'ر.ق', decimals: 2 }, KWD: { symbol: 'د.ك', decimals: 3 },
  BHD: { symbol: '.د.ب', decimals: 3 }, INR: { symbol: '₹', decimals: 2 }, CNY: { symbol: '¥', decimals: 2 }, JPY: { symbol: '¥', decimals: 0 },
  PKR: { symbol: '₨', decimals: 2 }, EGP: { symbol: 'E£', decimals: 2 }, TRY: { symbol: '₺', decimals: 2 }, CHF: { symbol: 'CHF', decimals: 2 },
  AUD: { symbol: 'A$', decimals: 2 }, CAD: { symbol: 'C$', decimals: 2 }, SGD: { symbol: 'S$', decimals: 2 }, ZAR: { symbol: 'R', decimals: 2 },
}
/** Keep a currency's symbol and decimals in the master (on seeding, or a currency added from a dropdown). */
export async function ensureCurrencyDetail(tx: Tx, companyId: string, code: string, given: { symbol?: string; decimals?: number } = {}) {
  const f = CURRENCY_FORMAT[code] ?? { symbol: '', decimals: 2 }
  await tx.query('INSERT INTO currency_detail (company_id, code, symbol, decimals) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [companyId, code, given.symbol || f.symbol, given.decimals ?? f.decimals])
}
/** How many decimals a currency's amounts carry (2 when not set). */
export async function currencyDecimals(tx: Tx, companyId: string, code: string): Promise<number> {
  return (await tx.query<{ decimals: number }>('SELECT decimals FROM currency_detail WHERE company_id=$1 AND code=$2', [companyId, code])).rows[0]?.decimals ?? CURRENCY_FORMAT[code]?.decimals ?? 2
}
/** The rate for a currency on a date: the latest set on or before it (null when none, or the base currency: 1). */
export async function rateOn(tx: Tx, companyId: string, currency: string, date: string): Promise<{ rate: Decimal; date: string } | null> {
  if (currency === await baseCurrency(tx, companyId)) return { rate: D(1), date }
  const r = (await tx.query<{ rate: string; d: string }>(`SELECT rate, to_char(rate_date,'YYYY-MM-DD') AS d FROM fx_rate WHERE company_id=$1 AND currency=$2 AND rate_date <= $3 ORDER BY rate_date DESC LIMIT 1`, [companyId, currency, date])).rows[0]
  return r ? { rate: D(r.rate), date: r.d } : null
}

/**
 * MC-03: a new document for a customer or supplier who deals in a foreign currency is in that currency unless the
 * document says otherwise (a currency given, the base currency included, wins). The rate is the latest set on or
 * before the document date; with none set the user is asked for it.
 */
export async function withPartyCurrency(tx: Tx, companyId: string, fx: FxVal | undefined, partyCurrency: string | null | undefined, date: string, knownBase?: string): Promise<FxVal> {
  if (fx || !partyCurrency || partyCurrency === knownBase) return fx ?? null
  const base = knownBase ?? await baseCurrency(tx, companyId)
  if (partyCurrency === base) return null
  const r = await rateOn(tx, companyId, partyCurrency, date)
  if (!r) throw conflict(`This customer or supplier deals in ${partyCurrency}, and no ${partyCurrency} rate is set on or before ${date}. Enter the exchange rate on the document, or set it under Currencies.`)
  return { currency: partyCurrency, rate: r.rate, pricesIn: 'base' }
}

/** The most currencies a customer or supplier may have on their list, the billing currency included (26 Dec). */
export const MAX_ALLOWED = 3
/**
 * 25 Dec: a customer may have a list of allowed currencies, and from 26 Dec a supplier too; an empty list allows any, and
 * the billing currency always counts as allowed. Checked where a document is made or its currency changed. `kept`: the
 * currency of the document it comes from or already has (null for the base currency), so one made before the list was set
 * still goes on.
 */
export async function requireAllowedCurrency(tx: Tx, companyId: string, partyId: string, currency: string | null, kept?: string | null) {
  if (kept !== undefined && kept === currency) return
  const amended = ambient.getStore()?.kept
  if (amended && amended.partyId === partyId && amended.currency === currency) return
  const r = await allowedOf(tx, companyId, partyId)
  const code = currency ?? r?.base
  if (!r || !r.allowed.length || r.allowed.includes(code!)) return
  throw conflict(`${r.name} is not ${r.kind === 'supplier' ? 'bought from' : 'sold to'} in ${code}. Allowed currencies: ${r.allowed.join(', ')}. Choose one of them, or change the list on the ${r.kind}.`)
}
/** A party's allowed currencies, the billing currency first (empty = any), with the company's base currency. */
export async function allowedOf(tx: Tx, companyId: string, partyId: string) {
  const r = (await tx.query<{ name: string; kind: 'customer' | 'supplier'; billing: string; allowed: string[]; base: string }>(
    `SELECT p.name, p.kind, p.currency AS billing, p.allowed_currencies AS allowed, c.base_currency AS base FROM party p JOIN company c ON c.id=p.company_id WHERE p.company_id=$1 AND p.id=$2`, [companyId, partyId])).rows[0]
  return r && { ...r, allowed: r.allowed.length ? [...new Set([r.billing, ...r.allowed])] : [] }
}
