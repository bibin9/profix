import { retLeft } from './books'
import { advLeft } from './terms'
import type { Data, Payment } from './types'
import { round2 } from './util'

/** Client list 23 Dec (DA-01 to DA-06): one line of what a customer deposit or supplier advance was used for. A line that
 *  takes an allocation back has the opposite amount, so the lines always add up to what is in use. */
export interface DepositUse { id: string; kind: 'apply' | 'refund' | 'release'; docId: string; date: string; amount: number; reason: string; auto: boolean
  /** a later line took this allocation back */
  releasedBy?: string }

interface Raw { id: string; kind: 'apply' | 'refund' | 'release'; docId: string | null; date: string; amount: string; reason: string; auto?: boolean; reverses?: string | null }
export const mapUses = (uses: Raw[]): DepositUse[] => uses.map(u => {
  const by = uses.find(x => x.reverses === u.id)
  return { id: u.id, kind: u.kind, docId: u.docId ?? '', date: u.date, amount: Number(u.amount), reason: u.reason, auto: !!u.auto, ...(by ? { releasedBy: by.id } : {}) }
})
/** Unallocated, Partly allocated, Allocated, or Refunded when all of it went back. */
export function depositStatus(amount: number, used: number, refunded = 0): 'Unallocated' | 'Partly allocated' | 'Allocated' | 'Refunded' {
  const gone = round2(used + refunded)
  return gone < 0.005 ? 'Unallocated' : gone < amount - 0.004 ? 'Partly allocated' : refunded >= amount - 0.004 ? 'Refunded' : 'Allocated'
}

/** What a receipt or payment left on account (31 Dec): its own line on Customer or Supplier Advances, what is still free on
 *  it, and the invoices or bills it was set against since. Nothing for money recorded before those lines were kept. */
export function heldOnAccount(d: Pick<Data, 'customerAdvances' | 'supplierAdvances'>, p: Pick<Payment, 'kind' | 'no'>): { id: string; free: number; docIds: string[] } | undefined {
  const docs = (uses?: DepositUse[]) => [...new Set((uses ?? []).filter(u => u.kind === 'apply' && !u.releasedBy).map(u => u.docId))]
  if (p.kind === 'receipt') { const a = (d.customerAdvances ?? []).find(x => x.ref === `Receipt ${p.no}`); return a && { id: a.id, free: retLeft(a), docIds: docs(a.uses) } }
  if (p.kind === 'supplier') { const a = (d.supplierAdvances ?? []).find(x => x.ref === `Payment ${p.no}`); return a && { id: a.id, free: advLeft(a), docIds: docs(a.uses) } }
  return undefined
}
