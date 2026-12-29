import { z } from 'zod'
import type { Tx } from './db.js'
import { checkListValue } from './lists.js'

/**
 * 29 Dec (client: "cost centre selection common / line wise selection"): one cost centre for the whole document, and one on a
 * line where it differs. Left out it is not touched; empty or null means none was chosen, so the entries take the item's, the
 * project's, the customer's or supplier's, then the salesman's.
 */
export const CostCentreIn = z.string().trim().max(40).nullish()
type Line = { sku?: string; costCentre?: string | null }
type Doc = { costCentre?: string | null; lines?: Line[] }

/** Check the cost centres a document names and write them as the master spells them. `before` is the document being changed:
 *  a cost centre it already has stays even when it was switched off since, and one left out of the change is kept. */
export async function checkCostCentres(tx: Tx, companyId: string, b: Doc, before?: Doc | null) {
  if (before) {
    if (b.costCentre === undefined) b.costCentre = before.costCentre ?? null
    for (const l of b.lines ?? []) if (l.costCentre === undefined) l.costCentre = before.lines?.find(x => x.sku === l.sku)?.costCentre ?? null
  }
  const had = new Set([before?.costCentre, ...(before?.lines ?? []).map(l => l.costCentre)].filter(Boolean))
  const codes = new Map<string, string>()
  for (const v of new Set([b.costCentre, ...(b.lines ?? []).map(l => l.costCentre)])) if (v && !codes.has(v)) codes.set(v, (await checkListValue(tx, companyId, 'cost_centre', v, had.has(v) ? v : undefined)).code)
  const of = (v: string | null | undefined) => v ? codes.get(v)! : null
  b.costCentre = of(b.costCentre)
  // a line that names the document's own cost centre follows the document
  for (const l of b.lines ?? []) l.costCentre = of(l.costCentre) === b.costCentre ? null : of(l.costCentre)
}
