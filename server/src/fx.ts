/* Multi-currency: the books are kept in the company's base currency (AED). A document may be made in another currency;
   it stores that currency and the rate (base currency for 1 unit) of the day, and all its amounts in the base currency. */
import { z } from 'zod'
import { parseDec, r2, type Decimal } from './money.js'
import type { Tx } from './db.js'

export const FxIn = z.object({
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Choose a currency.'),
  rate: z.union([z.string(), z.number()]).transform((v, ctx) => {
    try { return parseDec(v, 'Exchange rate', { min: '0.000001', dp: 6 }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
  }),
}).optional().nullable()
export type FxVal = z.infer<typeof FxIn>

/** The company's base currency; a document "in" it has no foreign currency. */
export async function baseCurrency(tx: Tx, companyId: string): Promise<string> {
  return (await tx.query<{ base_currency: string }>('SELECT base_currency FROM company WHERE id=$1', [companyId])).rows[0]?.base_currency ?? 'AED'
}
/** [currency, rate] columns for a document: both null when it is in the base currency. */
export async function fxCols(tx: Tx, companyId: string, fx: FxVal): Promise<[string | null, string | null]> {
  if (!fx || fx.currency === await baseCurrency(tx, companyId)) return [null, null]
  return [fx.currency, fx.rate.toFixed(6)]
}
/** Set a saved document's currency (tables whose rows may be updated). */
export async function tagFx(tx: Tx, table: 'quotation' | 'sales_order' | 'sales_invoice' | 'purchase_order' | 'purchase_bill', companyId: string, id: string, cols: [string | null, string | null]) {
  if (!cols[0]) return
  await tx.query(`UPDATE ${table} SET currency=$3, fx_rate=$4 WHERE company_id=$1 AND id=$2`, [companyId, id, cols[0], cols[1]])
}
/** The currency and rate a document was made in, as the API returns it. */
export const fxOut = (currency: string | null, rate: string | null) => currency && rate ? { currency, rate: Number(rate) } : null

/**
 * Settling a foreign-currency document with money in that currency: the document clears at its own rate,
 * the bank moves at the day's rate, and the difference is a realised exchange gain (+) or loss (-) in the base currency.
 * Paying the whole foreign balance clears the document's base balance exactly (no fils left behind).
 */
export function foreignSettle(open: Decimal, docRate: Decimal, amount: Decimal, rate: Decimal, currency: string, docNo: string) {
  const foreignOpen = r2(open.div(docRate))
  if (amount.gt(foreignOpen.plus('0.01'))) return { error: `${docNo} has ${currency} ${foreignOpen.toFixed(2)} still open; you entered ${currency} ${amount.toFixed(2)}.` } as const
  const settle = amount.gte(foreignOpen.minus('0.01')) ? open : r2(amount.mul(docRate))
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
