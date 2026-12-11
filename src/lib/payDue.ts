/* Sums used by the bill form and the payment forms (UAT 11 Dec, one screen per task): kept apart from the screens so
   they can be tested on their own. Money is in the base currency, rounded to fils. */
import { round2 } from './util'

/** A bill's net from its lines as changed on the bill form: each line's quantity times price, plus the lines added
 *  that were not on the order (quantity times unit price). */
export function billLinesNet(lines: { qty: number; price: number }[], extra: { qty: number; amount?: number }[] = []): number {
  return round2(lines.reduce((t, l) => t + (l.qty || 0) * (l.price || 0), 0) + extra.reduce((t, l) => t + (l.qty || 0) * (l.amount ?? 0), 0))
}

/** One line of a purchase bill as its panel lists it. */
export interface BillLineRow { key: string; sku?: string; account?: string; label: string; note?: string; qty: number; price: number; net: number; vat: number }
/** The demo's bill lines, worked out as the bill was: each goods receipt it covers at the order's price, or the one
 *  expense line. The server keeps the lines on the bill itself. */
export function demoBillLines(b: { receiptIds: string[]; expenseAccount?: string; memo: string; net: number; vat: number }, po?: { lines: { sku: string; cost: number }[]; receipts: { id: string; lines: { sku: string; qty: number }[] }[] }, vatRate = 0.05): BillLineRow[] {
  if (po && b.receiptIds.length) {
    const qty = new Map<string, number>()
    for (const r of po.receipts.filter(x => b.receiptIds.includes(x.id))) for (const l of r.lines) qty.set(l.sku, (qty.get(l.sku) ?? 0) + l.qty)
    const rows = [...qty].map(([sku, q]) => { const price = po.lines.find(x => x.sku === sku)?.cost ?? 0, net = round2(q * price); return { key: sku, sku, label: sku, qty: q, price, net, vat: b.vat ? round2(net * vatRate) : 0 } })
    if (rows.length) return rows
  }
  return [{ key: 'expense', account: b.expenseAccount, label: b.expenseAccount ?? '', note: b.memo, qty: 1, price: b.net, net: b.net, vat: b.vat }]
}
