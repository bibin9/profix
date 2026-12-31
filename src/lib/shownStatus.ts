import type { Data } from './types'
import { billStatus } from './accounting'
import { grnBilling } from './grnBilling'
import { invoiceStatus } from './selling'
import { poStatusOf } from './docFacts'
import { soProgress } from './soProgress'
import { quoteApproval } from './quoteStatus'
import { quoteExpired } from './engine'
import { today } from './util'
import { tf } from './i18n'

/**
 * One status for a document wherever it is listed (UAT 28 Dec: an order read Pending Approval or Pending Delivery on its own
 * screen and Confirmed in the Sales Register). The status is worked out as the document's own list and panel do it, from the
 * records loaded; undefined when the document is not among them, so the caller shows the server's word for it.
 * The records are looked up by id once per type, so a register of thousands of rows stays quick.
 */
export type StatusDoc = 'enquiry' | 'quote' | 'so' | 'invoice' | 'mr' | 'rfq' | 'po' | 'grn' | 'bill' | 'transfer'

export function statusReader(d: Data): (type: string, id: string) => string | undefined {
  const lazy = <T,>(make: () => T) => { let v: T | undefined; return () => (v ??= make()) }
  const byId = <T extends { id: string }>(l: T[] | undefined) => lazy(() => new Map((l ?? []).map(x => [x.id, x])))
  const quotes = byId(d.quotations), orders = byId(d.salesOrders), invoices = byId(d.invoices), bills = byId(d.bills), pos = byId(d.pos)
  const mrs = byId(d.materialRequests), rfqs = byId(d.rfqs), enquiries = byId(d.enquiries), transfers = byId(d.transfers), grns = lazy(() => grnBilling(d.grns ?? [], d.pos))
  return (type, id) => {
    switch (type as StatusDoc) {
      case 'quote': { const q = quotes().get(id); return q && quoteApproval(q, quoteExpired(q)) }
      case 'so': { const o = orders().get(id); return o && (soProgress(o, o.serverFlow)?.status ?? o.status) }
      case 'invoice': { const i = invoices().get(id); return i && invoiceStatus(i) }
      case 'bill': { const b = bills().get(id); return b && (b.hold ? 'On hold' : billStatus(b, today())) }
      case 'po': { const p = pos().get(id); return p && poStatusOf(d, p) }
      case 'mr': return mrs().get(id)?.status
      case 'rfq': return rfqs().get(id)?.status
      case 'enquiry': return enquiries().get(id)?.status
      case 'grn': return grns().get(id)
      case 'transfer': return transfers().get(id)?.status
      default: return undefined
    }
  }
}

/** UAT 31 Dec: the Open purchase orders and Open sales orders cards read 0 while the lists still showed orders waiting to be billed.
 *  Everything on these has come in or gone out, so they are not "open"; the card says how many wait for their bill or invoice. */
export const posToBill = (d: Data, whs: ReadonlySet<string>) => d.pos.filter(p => whs.has(p.wh) && poStatusOf(d, p) === 'Pending Billing').length
export const sosToBill = (d: Data, whs: ReadonlySet<string>) => d.salesOrders.filter(o => whs.has(o.wh) && ['Pending Billing', 'Partially Billed'].includes(soProgress(o, o.serverFlow)?.status ?? '')).length
/** Added to the line under the card's figure; nothing when none wait. */
export const pendingBilling = (n: number) => n ? ` · ${tf('{n} pending billing', { n })}` : ''
