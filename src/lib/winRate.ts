import type { Quotation } from './types'

/**
 * The win rate on the Quotations screen (UAT 22 Dec: it said 75% for 12 accepted and 3 declined).
 * Definition: accepted ÷ (accepted + declined). A quote the customer has not answered (draft, awaiting approval, ready to
 * send, sent or expired) is not decided, so it counts neither way.
 */
export function quoteWinRate(quotes: Pick<Quotation, 'status'>[]): { accepted: number; declined: number; decided: number; pct: number } {
  const accepted = quotes.filter(q => q.status === 'Accepted').length, declined = quotes.filter(q => q.status === 'Declined').length
  const decided = accepted + declined
  return { accepted, declined, decided, pct: decided ? Math.round((accepted / decided) * 100) : 0 }
}
