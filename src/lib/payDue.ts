/* Sums used by the bill form and the payment forms (UAT 11 Dec, one screen per task): kept apart from the screens so
   they can be tested on their own. Money is in the base currency, rounded to fils. */
import { round2 } from './util'

/** A bill's net from its lines as changed on the bill form: each line's quantity times price, plus the lines added
 *  that were not on the order (quantity times unit price). */
export function billLinesNet(lines: { qty: number; price: number }[], extra: { qty: number; amount?: number }[] = []): number {
  return round2(lines.reduce((t, l) => t + (l.qty || 0) * (l.price || 0), 0) + extra.reduce((t, l) => t + (l.qty || 0) * (l.amount ?? 0), 0))
}
