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
