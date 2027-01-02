/* WhatsApp from the full-screen document viewer (28 Dec): every document that opens there can go to WhatsApp as the same
   PDF. An invoice, a quotation and a customer's statement keep their own message and history; a quotation goes only while
   it may be sent; anything else starts with a short message naming the document. */
import type { Paper } from './customerPaper'
import { quoteExpired } from './engine'
import { viewFile, type PaperView } from './paperView'
import type { Data, ModuleId, PermAction, Quotation } from './types'
import { draftForDocument, draftForInvoice, draftForQuote, type WaDraft } from './whatsapp'

export interface PaperWa { draft: () => WaDraft; perm?: [ModuleId, PermAction]; /** the quotation this page shows, marked as sent once it goes */ quote?: Quotation }

/** A quotation may go to the customer: submitted or sent already, not expired, by someone allowed to send it. */
export const quoteMaySend = (q: Quotation, server: boolean) => !quoteExpired(q) && (server ? (q.status === 'Ready to send' || q.status === 'Sent') && !!q.actions?.includes('send') : q.status === 'Sent')

/** What the viewer's WhatsApp button sends for this page, or null when there is nothing to send from here. */
export function paperWhatsApp(d: Data, paper: Paper, view: PaperView, server: boolean): PaperWa | null {
  if (view.wa === null) return null
  // the same file name as Save PDF on the same page
  const attachment = `${viewFile(d, view, paper)}.pdf`
  if (view.wa) { const make = view.wa; return { draft: () => ({ ...make(d), attachment }), perm: ['finance', 'export'] } }
  if (paper.kind === 'tax-invoice') {
    const inv = d.invoices.find(i => i.no === paper.no)
    if (inv) return { draft: () => ({ ...draftForInvoice(d, inv.id), attachment }), perm: ['sales', 'view'] }
  }
  if (paper.kind === 'quotation') {
    const q = d.quotations.find(x => x.no === paper.no)
    if (q) return quoteMaySend(q, server) ? { quote: q, perm: ['sales', 'create'], draft: () => { const w = draftForQuote(d, q.id, 0); return { ...w, attachment, values: { ...w.values, amount: paper.summary?.value ?? w.values.amount } } } } : null
  }
  // a warehouse, a narration or an employee stands where the customer is on an office paper: nobody to greet there
  const p = paper.party, known = !!(p.code || p.phone || p.attn)
  return { draft: () => ({ ...draftForDocument(d, { label: paper.title[0], no: paper.no, file: view.file, customerId: view.customerId,
    date: paper.facts.find(f => f.label === 'Date')?.value, // an estimate's figure is before VAT, a payslip's is private to the page, an enquiry has list prices only
    amount: ['enquiry', 'proposal', 'payslip'].includes(paper.kind) ? undefined : paper.summary?.value.replace(/^[−-]/, ''),
    ...(known ? { party: { name: p.name, contact: p.attn, phone: p.phone } } : {}) }), attachment }) }
}
