import type { DrawerSpec } from './store'
import type { Data } from './types'
import { SERVER } from './server'

/** The panel that opens this document, where the user's screens have it. Purchase requests and supplier quotes open on their own list. */
export function opens(d: Data, x: { type: string; id: string }): DrawerSpec | null {
  const has = (rows: { id: string }[] | undefined) => !!rows?.some(r => r.id === x.id)
  switch (x.type) {
    case 'enquiry': return has(d.enquiries) ? { kind: 'enquiry', id: x.id } : null
    case 'quotation': return has(d.quotations) ? { kind: 'quote', id: x.id } : null
    case 'sales_order': return has(d.salesOrders) ? { kind: 'so', id: x.id } : null
    case 'sales_invoice': return has(d.invoices) ? { kind: 'invoice', id: x.id } : null
    case 'credit_note': return has(d.salesReturns) ? { kind: 'srn', id: x.id } : null
    case 'purchase_order': return has(d.pos) ? { kind: 'po', id: x.id } : null
    case 'goods_receipt': return has(d.grns) ? { kind: 'grn', id: x.id } : null
    case 'purchase_bill': return has(d.bills) ? { kind: 'bill', id: x.id } : null
    case 'purchase_return': return has(d.purchaseReturns) ? { kind: 'prn', id: x.id } : null
    case 'customer_receipt': case 'supplier_payment': return has(d.payments) ? { kind: 'payment', id: x.id } : null
    case 'return_request': return SERVER ? { kind: 'retreq', id: x.id } : null
    case 'draft': return { kind: 'posting-draft', id: x.id }
    default: return null
  }
}

/** The same for a document in a list of what waits, which also opens purchase requests, supplier quotes, delivery notes and transfers in place. */
export function opensWaiting(d: Data, x: { type: string; id: string }): DrawerSpec | null {
  const has = (rows: { id: string }[] | undefined) => !!rows?.some(r => r.id === x.id)
  switch (x.type) {
    case 'material_request': return SERVER || has(d.materialRequests) ? { kind: 'mr', id: x.id } : null
    case 'delivery_note': return SERVER ? { kind: 'dn', id: x.id } : null
    case 'rfq': return has(d.rfqs) ? { kind: 'rfq', id: x.id } : null
    case 'expense_claim': return has(d.claims) ? { kind: 'claim', id: x.id } : null
    case 'crm_lead': return has(d.leads) ? { kind: 'lead', id: x.id } : null
    case 'crm_ticket': return has(d.tickets) ? { kind: 'ticket', id: x.id } : null
    case 'deal': return has(d.deals) ? { kind: 'deal', id: x.id } : null
    case 'transfer': return has(d.transfers) ? { kind: 'transfer', id: x.id } : null
    default: return opens(d, x)
  }
}
