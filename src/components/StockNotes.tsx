import { fmtQty } from '../lib/util'
import { tf } from '../lib/i18n'

/* The stock figures are never shown below zero (25 Dec). What goes beyond the stock is said beside the 0, as its own quantity. */

/** Beside On hand: goods that went out on a delivery note before they were received (where the company allows it). */
export function AheadNote({ qty, testid }: { qty: number; testid?: string }) {
  return qty > 0 ? <div className="muted small" data-testid={testid}>{tf('{n} delivered before receipt', { n: fmtQty(qty) })}</div> : null
}
/** Beside Available: how much orders and deliveries need beyond what the warehouse holds. `net` is on hand less reserved. */
export function ShortNote({ net, testid }: { net: number; testid?: string }) {
  return net < 0 ? <div className="muted small" data-testid={testid}>{tf('short by {n}', { n: fmtQty(-net) })}</div> : null
}
