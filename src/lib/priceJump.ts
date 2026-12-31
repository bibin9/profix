/*
 * UAT 31 Dec: a purchase order took AED 120,000.00 for an item last bought at AED 1,625.00, and nothing said so. A price at least
 * three times the last one, or a third of it or less, is pointed out: usually a slip of the finger, or a carton's price on a piece.
 * It never stops a save.
 */
export const JUMP = 3
/** How many times over (up) or under (down) the last price a price is; null when it is near enough, or there is nothing to compare. */
export function priceJump(price: number | undefined, last: number | undefined): { up: boolean; times: number } | null {
  if (!(price! > 0) || !(last! > 0)) return null
  const r = price! / last!, up = r >= 1, times = up ? r : 1 / r
  return times < JUMP - 0.0001 ? null : { up, times: times >= 10 ? Math.round(times) : Math.round(times * 10) / 10 }
}
/** The same for a change in percent, as the last rates list shows it. */
export const jumpOfChange = (pct: number | null | undefined) => pct != null && !!priceJump(100 + pct, 100)
/** Said under the lines. {last} is the last price, the item's average cost, or its selling price. */
export const jumpText = (up: boolean, from: 'last' | 'cost' | 'price') => ({
  last: up ? '{sku}: {price} is {n} times the last price, {last}.' : '{sku}: {price} is {n} times less than the last price, {last}.',
  cost: up ? '{sku}: {price} is {n} times the average cost, {last}.' : '{sku}: {price} is {n} times less than the average cost, {last}.',
  price: up ? '{sku}: {price} is {n} times the selling price, {last}.' : '{sku}: {price} is {n} times less than the selling price, {last}.',
})[from]
