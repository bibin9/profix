/* Review 11 Dec, item 7: the purchase order panel showed "Partly received" as the current step before anything had come in
 * (an open order, or one still waiting for approval). The step now follows what was actually received. */
import type { POStatus } from './types'

export type PoStepState = 'done' | 'current' | 'todo'
export interface PoSteps { approved: PoStepState; partly: PoStepState; fully: PoStepState; oneDelivery: boolean }

/** The stepper states on a purchase order panel, from its status and the units ordered and received. */
export function poSteps(po: { status: POStatus; cancelled?: boolean; lines: { qty: number; received: number }[] }, deliveries: number): PoSteps {
  const received = po.lines.reduce((s, l) => s + l.received, 0)
  const all = po.status === 'Received'
  const waiting = po.status === 'Awaiting approval'
  return {
    approved: waiting ? 'current' : 'done',
    // done only once some goods are in; nothing is current while the order waits for approval or is cancelled
    partly: received > 0 || all ? 'done' : 'todo',
    fully: all ? 'done' : waiting || po.cancelled ? 'todo' : 'current',
    // everything came in on one goods receipt: the order was never partly received
    oneDelivery: all && deliveries <= 1,
  }
}
