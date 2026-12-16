/* Who may see stock cost (SME review 14 Dec, priority 1).
 *
 * The server keeps stock cost (average cost, the cost a delivery posted, stock value) from roles that may not see it:
 * finance viewers and those who may export inventory see it, everyone else gets null (server/src/access.ts,
 * seesStockCost). The screens used to turn that null into 0, so a Sales user saw every sale as 100% gross profit and
 * stock in transit as AED 0. A withheld cost is not a zero cost: the screens say "Restricted" instead, and never show a
 * figure worked out from it (gross profit, margin, markup, stock value).
 */
import type { Data, Perms } from './types'
import { permsCan } from './screens'

/** True when the signed-in user may not see stock cost on these books. */
export const costRestricted = (d: Pick<Data, 'costRestricted'>): boolean => d.costRestricted === true

/** The server's rule (server/src/access.ts seesStockCost): finance viewers and those who may export inventory. */
export const seesStockCostPerms = (perms: Partial<Record<string, readonly string[]>> | undefined): boolean =>
  !!perms && (permsCan(perms as Perms, 'finance', 'view') || permsCan(perms as Perms, 'inventory', 'export'))

/** The server's signal: it sent null where a cost would be. One withheld cost means the role cannot see cost. */
export function serverWithheldCost(items: { stdCost: unknown }[] | null | undefined, moves: { unitCost: unknown }[] | null | undefined): boolean {
  return (items ?? []).some(i => i.stdCost === null) || (moves ?? []).some(m => m.unitCost === null)
}

/** What a cost-derived figure says when the role may not see cost. */
export const RESTRICTED = 'Restricted'
export const RESTRICTED_NOTE = 'Cost, gross profit and stock value are not shown for your role.'

/** The unit cost a stock issue posted. A server movement keeps its posted cost, a posted zero included (free goods stay
    at zero). The browser demo's movements carry no posted cost (or 0 for "not set"), so they fall back to the books'
    own moving average. A withheld cost (null) is never read as a zero cost here: profitLines marks those lines
    restricted before any cost is used. */
export function postedUnitCost(m: { unitCost?: number | null; srvId?: number }, fallback: () => number): number {
  const posted = m.unitCost
  if (typeof posted === 'number' && (m.srvId != null || posted !== 0)) return posted
  return fallback()
}
