import { tf } from './i18n'

/**
 * Round 8: the supplier panel read English on an Arabic screen (its rating line, the counts in its section titles and the
 * "Also a customer?" box). Whole sentences per side, so each can be said properly in Arabic.
 */
export function counterpartWords(otherType: 'customers' | 'suppliers') {
  return otherType === 'customers'
    ? { ask: 'Also a customer?', also: 'Also a customer', combined: 'Also a customer: combined balance', linked: 'Linked to the customer',
      same: 'There is a customer with the same name:',
      why: 'If {name} also buys from you, link a customer record. Both stay separate ledgers, as in Tally, but you see one balance and can set one off against the other.' }
    : { ask: 'Also a supplier?', also: 'Also a supplier', combined: 'Also a supplier: combined balance', linked: 'Linked to the supplier',
      same: 'There is a supplier with the same name:',
      why: 'If {name} also sells to you, link a supplier record. Both stay separate ledgers, as in Tally, but you see one balance and can set one off against the other.' }
}

/** A supplier's scorecard in one line: on time, filled, quality (when known) and price against standard cost. */
export function supplierRatingLine(c: { onTime: number; fill: number; quality: number | null; priceVar: number }): string {
  const pc = (x: number) => Math.round(x * 100)
  const parts = [tf('On time {n}%', { n: pc(c.onTime) }), tf('filled {n}%', { n: pc(c.fill) })]
  if (c.quality !== null) parts.push(tf('quality {n}%', { n: pc(c.quality) }))
  parts.push(tf('price {n}% against standard cost, over the last 12 months.', { n: `${c.priceVar > 0 ? '+' : ''}${pc(c.priceVar)}` }))
  return parts.join(' · ')
}
