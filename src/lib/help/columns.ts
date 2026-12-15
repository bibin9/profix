/** Round 12 (UAT 15 Dec): what each column of the eight standard reports means, shown when you point at its heading or
 *  at the figure card of the same name (src/components/FieldHelp.tsx). Kept apart from the field registry, which holds
 *  the boxes people fill in. Keyed like it, by helpKey of the English heading. Arabic is in src/lib/i18n-r12.ts. */
import { helpKey } from './fields'

export const COLUMN_HELP: Record<string, string> = {
  'avg-cost': 'The moving average cost of one unit on the as-of date: what the stock in hand cost to buy, per unit.',
  'posting-ref': 'The reference of the accounting entry the movement was posted with.',
  'counterparty-route': 'Who the goods came from or went to: the supplier or customer, or the two warehouses of a transfer.',
  'in': 'Quantity that came into this warehouse with this movement.',
  'out': 'Quantity that left this warehouse with this movement.',
  'transfer': 'The stock transfer number. Click it to open the transfer and receive the goods.',
  'origin': 'The warehouse the goods were sent from.',
  'destination': 'The warehouse the goods are going to.',
  'dispatched': 'The date the goods left the sending warehouse.',
  'dispatched-qty': 'Quantity that left the sending warehouse on this transfer.',
  'received-qty': 'Quantity booked in at the receiving warehouse so far.',
  'outstanding': 'Quantity still to arrive: sent or ordered, less what has been received.',
  'value-in-transit': 'What the goods still on the road are worth, at moving average cost.',
  'reserved': 'Quantity held for confirmed sales orders that have not been delivered yet.',
  'on-order': 'Quantity still to come into this warehouse on open purchase orders, with the order numbers.',
  'shortfall': 'How far available stock is below the reorder level.',
  'stock-at-other-locations': 'Other warehouses that have this item free to transfer, with the quantity they can spare.',
  'suggested-qty': 'Quantity that brings available stock to twice the reorder level, rounded up to a carton of 10.',
  'ordered-qty': 'Quantity on the purchase order line.',
  'order-value': 'The value of the purchase order line at its unit cost, before VAT.',
  'outstanding-value': 'The value of the quantity still to arrive, at the purchase order unit cost, before VAT.',
  'due-date': 'The day the invoice should be paid: the invoice date plus the customer\'s credit days.',
  'invoice-total': 'The invoice amount including VAT.',
  'paid': 'How much of the invoice the customer has paid so far.',
  'days-overdue': 'Days since the due date on the as-of date. Zero or less means the invoice is not due yet.',
  'age-bucket': 'The age band of the invoice: Current, 1 to 30, 31 to 60, 61 to 90 or over 90 days past due.',
  'balance-due': 'What the customer still owes on the invoice, including VAT.',
  'age-band': 'How long this stock has been held, counted from the day it came in.',
  'oldest': 'Days since the oldest stock still on hand at this location came in.',
  'revenue': 'Sales value of the line, before VAT. Credit notes show as minus amounts.',
  'cogs': 'Cost of goods sold: what the items on the line cost you, at the cost the books used when they left the warehouse.',
  'gross-margin': 'Revenue less cost of goods sold, in money.',
  'margin-pct': 'Gross margin as a share of revenue. Lines not costed yet are left out.',
  'rows': 'How many rows the table shows with the filters you applied.',
  'overdue': 'The balance of invoices past their due date.',
}

/** What a report column means, by its English heading; null when it has no entry. */
export function columnHelp(label: string): { key: string; text: string } | null {
  const key = helpKey(label)
  const text = COLUMN_HELP[key]
  return text ? { key, text } : null
}
