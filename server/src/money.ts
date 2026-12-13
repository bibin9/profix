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

export type CalcLineIn = { key: string; qty: Num; unitPrice: Num; lineDiscount?: Num; vatRate: Num }
export type CalcLineOut = { key: string; gross: Decimal; lineDiscount: Decimal; docDiscountShare: Decimal; taxable: Decimal; vat: Decimal; total: Decimal }

/**
 * UAE line VAT (from SuperFixERP lib/money.ts). Taxable = qty × unit price − line discount − share of the
 * document discount (spread by line amount; the last line takes the rounding remainder). VAT = taxable ×
 * rate, rounded per line. Document VAT = sum of line VAT. vatRate is a fraction (0.05).
 */
export function calcDocument(lines: CalcLineIn[], docDiscount: Num = 0, dp = 2) {
  // dp (MC-001): the currency's decimal places for a document worked out in a foreign currency (3 for KWD, 0 for JPY)
  const r2 = (v: Num) => D(v).toDecimalPlaces(dp, Decimal.ROUND_HALF_UP)
  const pre = lines.map(l => {
    const gross = r2(D(l.qty).mul(l.unitPrice))
    const ld = r2(l.lineDiscount ?? 0)
    if (ld.gt(gross)) throw new Error('Line discount cannot exceed the line amount')
    return { l, gross, ld, net: gross.minus(ld) }
  })
  const netTotal = pre.reduce((s, p) => s.plus(p.net), D(0))
  const dd = r2(docDiscount)
  if (dd.gt(netTotal)) throw new Error('Document discount cannot exceed the total')
  let allocated = D(0)
  let lastIdx = -1
  for (let i = pre.length - 1; i >= 0; i--) if (pre[i]!.net.gt(0)) { lastIdx = i; break }
  const out: CalcLineOut[] = pre.map((p, i) => {
    let share = D(0)
    if (dd.gt(0) && p.net.gt(0)) {
      share = i === lastIdx ? dd.minus(allocated) : r2(dd.mul(p.net).div(netTotal))
      allocated = allocated.plus(share)
    }
    const taxable = p.net.minus(share)
    const vat = r2(taxable.mul(p.l.vatRate))
    return { key: p.l.key, gross: p.gross, lineDiscount: p.ld, docDiscountShare: share, taxable, vat, total: taxable.plus(vat) }
  })
  const sum = (f: (x: CalcLineOut) => Decimal) => out.reduce((s, x) => s.plus(f(x)), D(0))
  const taxable = sum(x => x.taxable), vat = sum(x => x.vat)
  return { lines: out, gross: sum(x => x.gross), discount: sum(x => x.lineDiscount.plus(x.docDiscountShare)), taxable, vat, total: taxable.plus(vat) }
}

/** parseDec for a request: a wrong amount is the user's to fix (400 with the reason), not a server fault (full test, 9 Dec). */
export function parseDecIn(input: unknown, field: string, opts: { min?: Num; max?: Num; dp?: number } = {}): Decimal {
  try { return parseDec(input, field, opts) } catch (e) { throw Object.assign(new Error((e as Error).message + '.'), { statusCode: 400 }) }
}
