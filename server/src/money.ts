import { Decimal } from 'decimal.js'

// Exact decimal arithmetic, rounding half up to 2 decimals for money (fils), 4 for unit costs.
// Adapted from SuperFixERP lib/money.ts.
Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP })
export { Decimal }
export type Num = Decimal.Value
export const D = (v: Num | null | undefined) => new Decimal(v ?? 0)
export const r2 = (v: Num) => D(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
export const r4 = (v: Num) => D(v).toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
export const m2 = (v: Num) => r2(v).toFixed(2)

/** A decimal given as text or a number, checked for range and decimal places. Never goes through floating point when given as text. */
export function parseDec(input: unknown, field: string, opts: { min?: Num; max?: Num; dp?: number } = {}): Decimal {
  const s = String(input ?? '').trim().replace(/,/g, '')
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`${field} must be a number`)
  const d = new Decimal(s)
  if (opts.dp !== undefined && d.decimalPlaces() > opts.dp) throw new Error(`${field} allows at most ${opts.dp} decimals`)
  if (opts.min !== undefined && d.lt(opts.min)) throw new Error(`${field} must be at least ${opts.min}`)
  if (opts.max !== undefined && d.gt(opts.max)) throw new Error(`${field} must be at most ${opts.max}`)
  return d
}
