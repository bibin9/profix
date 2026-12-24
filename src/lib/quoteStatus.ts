import type { Quotation } from './types'

/**
 * Client list 23 Dec (QT-01, QT-07): a saved quotation is Pending Approval, Approved, Rejected or Expired. Where it stands
 * with the customer (ready to send, sent, accepted, declined) is its stage, shown beside it as before.
 * - Pending Approval: an approval rule in Workflow Studio holds it, sent for approval or not yet
 * - Rejected: the approver rejected it, or the customer declined it
 * - Expired: the expiry date passed before it was accepted or declined (those keep their own status)
 * - Revised: a newer version of it was made (CRM stage 1)
 * - Draft: only while the company keeps the draft step for quotations
 */
export type QuoteApproval = 'Draft' | 'Pending Approval' | 'Approved' | 'Rejected' | 'Expired' | 'Revised'
export const QUOTE_APPROVALS: readonly QuoteApproval[] = ['Pending Approval', 'Approved', 'Rejected', 'Expired']

export function quoteApproval(q: Pick<Quotation, 'status' | 'proc'>, expired: boolean): QuoteApproval {
  if (q.status === 'Revised') return 'Revised'
  if (q.status === 'Accepted') return 'Approved'
  if (q.status === 'Declined') return 'Rejected'
  if (expired) return 'Expired'
  if (q.status === 'Draft') return 'Draft'
  const a = q.proc?.approval.status
  if (a === 'rejected') return 'Rejected'
  if (q.status === 'Awaiting approval' || (a && a !== 'approved')) return 'Pending Approval'
  return 'Approved'
}

/** The days between two dates (a quotation keeps its expiry as days from its own date). */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5)
/** Why an expiry date cannot be saved, or nothing: it is 1 to 365 days after the quotation date. */
export function expiryProblem(date: string, expiry: string): string {
  if (!expiry || Number.isNaN(Date.parse(expiry))) return 'Choose the expiry date.'
  const n = daysBetween(date, expiry)
  return n < 1 ? 'The expiry date must be after the quotation date.' : n > 365 ? 'The expiry date can be at most 365 days after the quotation date.' : ''
}
