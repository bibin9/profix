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

/**
 * Round 2 (11 Dec, item 1): the line under the purchase order's Receipt step, from the units ordered and received, so its words
 * always match its counts. It read "Partly received · … · Fully received: 2 of 6 units" (a step called fully received over a part
 * count), "Partly received · In one delivery" for an order that came in whole, and "Fully received" on an order closed short.
 *   none:   nothing in yet ("Not received yet · 20 units to come")
 *   part:   some in ("2 of 6 units received" and "4 units to come")
 *   all:    every unit in ("All 6 units received")
 *   closed: closed with fewer in than ordered ("2 of 6 units received · order closed, nothing more to come")
 * A cancelled order has no line.
 */
export interface PoReceiptLine { kind: 'none' | 'part' | 'all' | 'closed'; done: number; all: number; toCome: number }
export function poReceiptLine(po: { status: POStatus; cancelled?: boolean; lines: { qty: number; received: number }[] }): PoReceiptLine | undefined {
  if (po.cancelled) return undefined
  const all = po.lines.reduce((s, l) => s + l.qty, 0)
  const done = po.lines.reduce((s, l) => s + Math.max(0, l.received), 0)
  const toCome = po.lines.reduce((s, l) => s + Math.max(0, l.qty - l.received), 0)
  if (toCome <= 0.0001) return { kind: 'all', done, all, toCome: 0 }
  if (po.status === 'Received') return { kind: 'closed', done, all, toCome: 0 }
  return { kind: done > 0.0001 ? 'part' : 'none', done, all, toCome }
}

/**
 * Round 3: the purchase order panel's one next step, so the stepper and the footer's primary button always name the same step
 * (as invoiceNextStep does for invoices). A partly received order showed Bill as the next step while the primary button was
 * Receive goods. While units are still to come in and the order can take them, the next step is to receive them; once
 * everything is in (or the order is closed) and some received units are not billed yet, it is the bill.
 */
export type PoNextStep = 'receive' | 'bill'
/** Workflow Studio 2A (billFirst): where the bill comes before the goods, goods already billed come in first, then the next bill. */
export function poNextStep(f: { canReceive: boolean; toCome: number; unbilled: number; billFirst?: { onTheWay: number } }): PoNextStep | undefined {
  if (f.billFirst && f.billFirst.onTheWay < 0.0001 && f.unbilled > 0.0001) return 'bill'
  if (f.canReceive && f.toCome > 0.0001) return 'receive'
  if (f.unbilled > 0.0001) return 'bill'
  return undefined
}

/**
 * BRD v1.3, BR-95: the status a purchase order shows on every screen (list, tabs, panel, linked documents, reports, print).
 * The stored status is unchanged; the words follow what has happened to the order:
 *   approved, nothing received yet:            Pending Receipt
 *   some received, more to come:              Partially Received
 *   everything received (or closed short), some received goods not billed yet: Pending Billing
 *   everything received and billed:            Closed (Billed)
 *   saved, not submitted yet (server):         Draft
 * Waiting for approval and Cancelled are as before.
 */
export type PoShownStatus = 'Draft' | 'Awaiting approval' | 'Pending Receipt' | 'Partially Received' | 'Pending Billing' | 'Closed (Billed)' | 'Cancelled'
/** The filter tabs on the purchase order list, in the order an order moves through them. */
export const PO_STATUS_TABS: PoShownStatus[] = ['Pending Receipt', 'Partially Received', 'Pending Billing', 'Closed (Billed)']
export function poShownStatus(po: { status: POStatus; cancelled?: boolean; draft?: boolean }, unbilled: boolean): PoShownStatus {
  if (po.cancelled) return 'Cancelled'
  if (po.draft) return 'Draft'
  if (po.status === 'Open') return 'Pending Receipt'
  if (po.status === 'Received') return unbilled ? 'Pending Billing' : 'Closed (Billed)'
  return po.status
}
