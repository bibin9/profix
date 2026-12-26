// Printed enquiry, quotation and sales order (UAT 8 Dec: each stage from enquiry to invoice with a print).
import { printDocument } from './printDoc'
import type { Data, Enquiry, Quotation, SalesOrder } from './types'
import { fmtDate } from './util'

/** The same A4 layout as the tax invoice. */
export function printEnquiry(d: Data, e: Enquiry) {
  printDocument(d, { kind: 'enquiry', no: e.no, date: e.date, customerId: e.customerId, lines: e.lines, meta: [['Received via', e.source], ['Request', e.subject], ['Owner', e.owner], ['Ship from', d.warehouses.find(w => w.id === e.wh)?.name ?? '']], note: 'Customer enquiry: prices are list prices for reference. A quotation follows.' })
}
export function printQuote(d: Data, q: Quotation) {
  const e = d.enquiries.find(x => x.id === q.enquiryId)
  printDocument(d, { kind: 'quotation', no: q.no, date: q.date, customerId: q.customerId, lines: q.lines, roundOff: q.roundOff, meta: [['Valid until', fmtDate(q.validUntil)], ...(e ? [['Your enquiry', e.no] as [string, string]] : []), ['Prepared by', q.owner]], note: `This quotation is valid until ${fmtDate(q.validUntil)}. Prices in AED, VAT shown separately.`, ...(q.fx ? { fx: q.fx } : {}) })
}
export function printSalesOrder(d: Data, so: SalesOrder) {
  const q = d.quotations.find(x => x.id === so.quoteId)
  printDocument(d, { kind: 'sales-order', no: so.no, date: so.date, customerId: so.customerId, lines: so.lines, roundOff: so.roundOff, meta: [...(so.customerRef ? [['Customer LPO no.', so.customerRef] as [string, string]] : []), ...(q ? [['Quotation', q.no] as [string, string]] : []), ['Ship from', d.warehouses.find(w => w.id === so.wh)?.name ?? ''], ['Status', so.status]], note: 'Order confirmation. The tax invoice is issued with or after delivery.', ...(so.fx ? { fx: so.fx } : {}) })
}

