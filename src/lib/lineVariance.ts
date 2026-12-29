import type { Data } from './types'
import { round2 } from './util'

/**
 * How an order differs from the document it was made from (UAT 28 Dec: a quoted price of 190 became 200 and a service line was
 * added on the order, and nothing said so). Lines are compared by item: two lines of one item are taken together.
 */
export interface VarLine { sku: string; qty: number; /** the unit price, after every discount */ price: number; /** the line's share of the discount on the whole document, inside the price */ docShare?: number }
export interface Variance { sku: string; kind: 'price' | 'qty' | 'added' | 'left_out' | /** the discount on the whole document; sku is empty */ 'discount'; from: number; to: number }

const together = (lines: VarLine[]) => {
  // the discount on the whole document is spread over the lines, so its share moves with every quantity: prices are compared before it
  const m = new Map<string, { qty: number; value: number }>()
  for (const l of lines) if (l.sku && l.qty > 0) { const x = m.get(l.sku) ?? { qty: 0, value: 0 }; m.set(l.sku, { qty: x.qty + l.qty, value: x.value + l.qty * l.price + (l.docShare ?? 0) }) }
  return m
}
/** A line with only what the customer kept of it, its share of the document's discount too. */
const kept = (l: { qty: number; price: number; docShare?: number }, qty: number) => ({ price: l.price, qty, ...(l.docShare && l.qty ? { docShare: l.docShare * qty / l.qty } : {}) })
/** The quotations an order was made from (one, or several put on one order), without what the customer declined on accepting. */
export function quotedLines(d: Pick<Data, 'quotations'>, so: { id: string; quoteId?: string }): { nos: string[]; ids: string[]; lines: VarLine[] } {
  const from = d.quotations.filter(q => q.soId === so.id || q.id === so.quoteId)
  return { nos: from.map(q => q.no), ids: from.map(q => q.id), lines: from.flatMap(q => q.lines.map((l, i) => ({ sku: l.sku, ...kept(l, l.qty - (q.declines?.find(x => x.lineNo === (l.lineNo ?? i + 1))?.qty ?? 0)) }))) }
}
/** How an invoice differs from its order: a price or an item. What is left for a later invoice is no difference, so the discount on the whole document is compared only when everything is on this one. */
export function invoiceVariance(order: VarLine[], invoice: VarLine[]): Variance[] {
  const all = lineVariance(order, invoice), part = all.some(v => v.kind === 'qty' || v.kind === 'left_out')
  return all.filter(v => v.kind === 'price' || v.kind === 'added' || (v.kind === 'discount' && !part))
}
/** The value of the lines, before VAT. */
export const linesNet = (lines: VarLine[]) => round2(lines.reduce((s, l) => s + l.qty * l.price, 0))

export function lineVariance(from: VarLine[], to: VarLine[]): Variance[] {
  const a = together(from), b = together(to), out: Variance[] = []
  for (const [sku, y] of b) {
    const x = a.get(sku)
    if (!x) { out.push({ sku, kind: 'added', from: 0, to: y.qty }); continue }
    const was = x.value / x.qty, now = y.value / y.qty
    // half a fils: prices are kept to four decimals, and a pack price divided into pieces is not a change
    if (Math.abs(was - now) >= 0.005) out.push({ sku, kind: 'price', from: round2(was), to: round2(now) })
    if (Math.abs(x.qty - y.qty) > 0.0001) out.push({ sku, kind: 'qty', from: x.qty, to: y.qty })
  }
  for (const [sku, x] of a) if (!b.has(sku)) out.push({ sku, kind: 'left_out', from: x.qty, to: 0 })
  const off = (lines: VarLine[]) => round2(lines.reduce((s, l) => s + (l.docShare ?? 0), 0)), was = off(from), now = off(to)
  if (Math.abs(was - now) >= 0.005) out.push({ sku: '', kind: 'discount', from: was, to: now })
  return out
}
