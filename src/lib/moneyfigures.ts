/* The money figures the UAT review (11 Dec) found shown differently on different screens: one rule for each, here,
   so every screen that shows the figure uses the same one. Pure functions, unit-tested in tests/moneyfigures.test.ts. */
import type { Movement, Transfer } from './types'
import { round2 } from './util'

/**
 * A transfer's value as its journals posted it: what left the sender at dispatch, and what the receipts have brought in so
 * far. Server mode reads the posted values; the demo works them out from its own movements. A draft has posted nothing (null).
 */
export function transferValue(t: Pick<Transfer, 'id' | 'dispatch' | 'value'>, movements: Pick<Movement, 'docId' | 'kind' | 'qty' | 'unitCost'>[]): { sent: number; received: number } | null {
  if (t.value) return t.value
  if (!t.dispatch) return null
  const sum = (kind: Movement['kind']) => round2(movements.filter(m => m.docId === t.id && m.kind === kind).reduce((s, m) => s + round2(Math.abs(m.qty) * (m.unitCost ?? 0)), 0))
  return { sent: sum('TRANSFER_OUT'), received: sum('TRANSFER_IN') }
}
