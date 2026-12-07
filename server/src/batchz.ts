import { z } from 'zod'
import { parseDec } from './money.js'

/** Input shapes for batches on stock lines (receipts, adjustments, deliveries, returns, transfers). */
const qty = z.union([z.string(), z.number()]).transform((v, ctx) => {
  try {
    const d = parseDec(v, 'Batch quantity', { min: 0, dp: 4, max: '999999999999' })
    if (d.isZero()) throw new Error('Batch quantity must be more than zero')
    return d
  } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const batchNo = z.string().trim().toUpperCase().min(1).max(40)

/** Stock coming in: the batch's dates are needed the first time the batch number is used. */
export const BatchInZ = z.object({ batchNo, qty, mfgDate: date.nullish(), expiryDate: date.nullish() })
/** Stock going out: which batch and how much. Without batches, the earliest expiry goes first. */
export const BatchOutZ = z.object({ batchNo, qty })
