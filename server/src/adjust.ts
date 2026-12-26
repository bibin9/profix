/* The two amounts a user may put on a whole document, each posted to its own ledger account (client, 26 Dec):
   a discount on the total, and a round-off that is typed freely, up or down. */
import { z } from 'zod'
import { D, Decimal, parseDec, r2 } from './money.js'
import type { Tx } from './db.js'
import type { PostLine } from './ledger.js'
import { badRequest } from './access.js'

/** A round-off as typed: added to the total, or taken off it with a minus sign. No fixed limit: the total may only not go below nil. */
export const RoundOffIn = z.union([z.string(), z.number()]).transform((v, ctx) => {
  try { return parseDec(v === '' ? 0 : v, 'Round-off', { min: '-999999999999', max: '999999999999', dp: 3 }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
}).optional()

/** The total after a round-off; refused when it would go below nil. */
export function withRoundOff(total: Decimal, roundOff: Decimal): Decimal {
  const t = total.plus(roundOff)
  if (t.isNeg()) throw badRequest('The round-off takes off more than the total.')
  return t
}

export type AdjustLedgers = { salesDiscount: Pick<PostLine, 'purpose' | 'account'>; purchaseDiscount: Pick<PostLine, 'purpose' | 'account'>; roundOff: Pick<PostLine, 'purpose' | 'account'> }
/** Where the discount and the round-off are posted: the accounts the company chose, else the standard ones. */
export async function adjustLedgers(tx: Tx, companyId: string): Promise<AdjustLedgers> {
  const r = (await tx.query<{ s: string | null; p: string | null; o: string | null }>(
    `SELECT (SELECT code FROM account a WHERE a.company_id=c.id AND a.code=c.sales_discount_account AND a.active) AS s,
            (SELECT code FROM account a WHERE a.company_id=c.id AND a.code=c.purchase_discount_account AND a.active) AS p,
            (SELECT code FROM account a WHERE a.company_id=c.id AND a.code=c.round_off_account AND a.active) AS o FROM company c WHERE c.id=$1`, [companyId])).rows[0]
  return { salesDiscount: r?.s ? { account: r.s } : { purpose: 'discount_allowed' }, purchaseDiscount: r?.p ? { account: r.p } : { purpose: 'discount_received' },
    roundOff: r?.o ? { account: r.o } : { purpose: 'rounding' } }
}

/** The round-off's journal line. `gain`: it adds to what we earn (more owed to us, or less owed by us) when positive. */
export function roundOffLine(l: AdjustLedgers, gain: Decimal): PostLine {
  return gain.gte(0) ? { ...l.roundOff, credit: gain, narration: 'Round-off' } : { ...l.roundOff, debit: gain.neg(), narration: 'Round-off' }
}

/** Spread a discount on the whole document over amounts (each line before it), the last line with an amount taking the fils left. */
export function spreadDiscount(amounts: Decimal[], discount: Decimal): Decimal[] {
  const total = amounts.reduce((t, a) => t.plus(a), D(0))
  if (discount.gt(total)) throw badRequest('Document discount cannot exceed the total')
  let last = -1
  amounts.forEach((a, i) => { if (a.gt(0)) last = i })
  let left = discount
  return amounts.map((a, i) => {
    const s = i === last ? left : a.gt(0) && total.gt(0) ? r2(discount.mul(a).div(total)) : D(0)
    left = left.minus(s)
    return s
  })
}
