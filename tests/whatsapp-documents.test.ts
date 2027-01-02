// 28 Dec: every document that opens in the viewer, and the ones that only print, can go to WhatsApp as the same PDF.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { clickToChat, draftForDocument, draftForPartyStatement, sendWhatsApp } from '../src/lib/whatsapp'
import { paperWhatsApp, quoteMaySend } from '../src/lib/paperWhatsApp'
import { docPaper, letterView, receiptPaper } from '../src/lib/printDoc'
import { purchaseOrderHtml } from '../src/lib/purchasePrint'
import { goodsReceiptView, journalView, payslipView } from '../src/lib/officePaper'
import { paperFor, type PaperView } from '../src/lib/paperView'

const D = () => seedData()
const from = (d: ReturnType<typeof D>, v: PaperView, server = false) => paperWhatsApp(d, v.make(d, paperFor(d.company, v)), v, server)

test('any other document goes from the own WhatsApp, also while the company number is connected, and is logged with its PDF', () => {
  const d = D(), so = d.salesOrders[0]
  assert.equal(d.whatsapp!.mode, 'cloud')
  const w = draftForDocument(d, { label: 'Sales order', no: so.no, docId: so.id, date: '05 Dec 2026', customerId: so.customerId })
  const file = `${so.no} - ${d.customers.find(c => c.id === so.customerId)!.name}.pdf`
  assert.equal(w.attachment, file)
  assert.match(w.text!, new RegExp(`^Dear .+, please find the sales order ${so.no} dated 05 Dec 2026\\. `))
  const m = sendWhatsApp(d, { draft: w, to: '+971 50 123 4567', text: w.text, pdf: true }, 'u1')
  assert.deepEqual([m.via, m.status, m.label, m.attachment], ['manual', 'Opened in WhatsApp', 'Sales order', file])
  assert.ok(d.audit.some(a => a.docNo === so.no && a.action === 'Sent on WhatsApp'))
})

test('a document may go to a chat chosen in WhatsApp; an invoice still needs a number, and a landline is refused', () => {
  const d = D(), w = draftForDocument(d, { label: 'Pick list', no: 'PL-1' })
  assert.equal(w.text, `Please find the pick list PL-1. ${d.company.name}`)
  const m = sendWhatsApp(d, { draft: w, to: '', text: w.text }, 'u1')
  assert.equal(m.to, '')
  assert.equal(clickToChat('', 'Hi there'), 'https://wa.me/?text=Hi%20there')
  assert.equal(clickToChat('0501234567', 'Hi'), 'https://wa.me/971501234567?text=Hi')
  assert.throws(() => sendWhatsApp(d, { draft: w, to: '04 123 4567', text: 'x' }, 'u1'), /landline/)
  assert.throws(() => sendWhatsApp(d, { draft: { kind: 'invoice', values: {} }, to: '', text: 'x' }, 'u1'), /number/)
})

test('a supplier statement says what we owe them; a customer keeps the statement template', () => {
  const d = D(), s = d.suppliers[0], c = d.customers[0]
  const w = draftForPartyStatement(d, 'supplier', s.id, '2026-01-01', '2026-12-28', 1234.5)
  assert.equal(w.kind, 'document')
  assert.match(w.text!, /Balance owed to you: AED 1,234\.50/)
  assert.equal(w.party!.name, s.name)
  assert.equal(w.attachment, `Statement-${s.code}-2026-12-28 - ${s.name.replace(/\.$/, '')}.pdf`)
  assert.equal(draftForPartyStatement(d, 'customer', c.id, '2026-01-01', '2026-12-28', 10).kind, 'statement')
})

test('the viewer: an invoice keeps its own message, a quotation goes only while it may be sent, a reminder letter is left to its page', () => {
  const d = D(), inv = d.invoices.find(i => !i.opening && !i.posShiftId)!, line = [{ sku: d.items[0].sku, qty: 1, price: 10 }]
  const doc = (kind: 'tax-invoice' | 'quotation' | 'delivery-note' | 'enquiry', no: string, customerId: string): PaperView => ({ file: no, customerId, make: x => docPaper(x, { kind, no, date: '2026-12-01', customerId, lines: line, meta: [] }) })
  assert.equal(from(d, doc('tax-invoice', inv.no, inv.customerId))!.draft().kind, 'invoice')
  const dn = from(d, doc('delivery-note', 'DN-9', inv.customerId))!.draft()
  assert.deepEqual([dn.kind, dn.label, dn.attachment], ['document', 'Delivery Note', `DN-9 - ${d.customers.find(c => c.id === inv.customerId)!.name}.pdf`])
  assert.doesNotMatch(from(d, doc('enquiry', 'ENQ-9', inv.customerId))!.draft().text!, /AED/)
  const q = d.quotations[0]
  q.validUntil = '2099-12-31'
  q.status = 'Draft'; assert.equal(from(d, doc('quotation', q.no, q.customerId)), null)
  q.status = 'Sent'; assert.equal(from(d, doc('quotation', q.no, q.customerId))!.draft().kind, 'quotation')
  // on the server the step must be the user's
  assert.equal(quoteMaySend({ ...q, status: 'Ready to send', actions: [] }, true), false)
  assert.equal(quoteMaySend({ ...q, status: 'Ready to send', actions: ['send'] }, true), true)
  assert.equal(quoteMaySend({ ...q, status: 'Sent', actions: ['send'], validUntil: '2020-01-01' }, true), false)
  assert.equal(from(d, letterView({ kind: 'reminder', title: ['Payment Reminder', ''], no: '1', date: '2026-12-01', customerId: inv.customerId, subject: 's', body: 'b', file: 'r' })), null)
})

test('office papers: a receipt names the customer and amount; a journal greets nobody; a payslip keeps the pay out of the message', () => {
  const d = D()
  const p = d.payments.find(x => x.kind === 'receipt')!
  const r = from(d, { file: p.no, customerId: p.partyId, make: x => receiptPaper(x, p.id) })!.draft()
  assert.match(r.text!, new RegExp(`payment receipt ${p.no} dated \\d\\d/\\d\\d/\\d{4} for AED `))
  const j = from(d, journalView(d.journals[0]))!.draft()
  assert.match(j.text!, /^Please find the journal voucher /)
  assert.equal(j.party, undefined)
  const g = d.grns?.[0]
  if (g) assert.match(from(d, goodsReceiptView(g))!.draft().text!, /goods receipt note/)
  const run = d.payrollRuns?.[0]
  if (run) assert.doesNotMatch(from(d, payslipView(run, run.lines[0], 'December 2026'))!.draft().text!, /AED/)
})

test('a purchase order goes as the page its Print button gives', () => {
  const d = D(), po = d.pos[0]
  assert.match(purchaseOrderHtml(d, po), new RegExp(po.no))
  const w = draftForDocument(d, { label: 'Purchase order', no: po.no, party: d.suppliers.find(s => s.id === po.supplierId) })
  assert.match(w.text!, new RegExp(`please find the purchase order ${po.no}`))
})
