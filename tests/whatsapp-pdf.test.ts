// 13 Dec: the WhatsApp share sends the document's PDF together with the message, not only the text.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { draftForInvoice, sendWhatsApp } from '../src/lib/whatsapp'
import { imagesPdf, pageBreaks, paperFor } from '../src/lib/docPdf'
import { docHtml, printDocument, printedHtml } from '../src/lib/printDoc'

test('the PDF file is valid: header, one page per picture, cross-reference offsets point at each object, end marker', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])
  const pdf = imagesPdf([{ jpeg, w: 10, h: 20, drawW: 500, drawH: 700 }, { jpeg, w: 10, h: 5, drawW: 500, drawH: 100 }], 'INV-1 (copy)')
  const text = new TextDecoder('latin1').decode(pdf)
  assert.ok(text.startsWith('%PDF-1.4\n'))
  assert.ok(text.trimEnd().endsWith('%%EOF'))
  assert.match(text, /\/Type \/Pages \/Kids \[4 0 R 7 0 R\] \/Count 2/)
  assert.match(text, /\/Title \(INV-1 \\\(copy\\\)\)/)
  const start = Number(text.match(/startxref\n(\d+)/)![1])
  assert.ok(text.slice(start).startsWith('xref\n0 10\n'))
  const rows = text.slice(start).split('\n').slice(3, 12)
  rows.forEach((r, i) => assert.ok(text.slice(Number(r.slice(0, 10))).startsWith(`${i + 1} 0 obj`), `object ${i + 1} at its offset`))
  // the picture's length matches its bytes
  assert.match(text, /\/Filter \/DCTDecode \/Length 4 >>/)
})

test('pages end under a row, never through a line of text; a page with no break point is cut at the page height', () => {
  assert.deepEqual(pageBreaks([100, 400, 990, 1010, 1500, 2100], 2100, 1000), [990, 1500])
  assert.deepEqual(pageBreaks([], 2500, 1000), [1000, 2000])
  assert.deepEqual(pageBreaks([300], 800, 1000), [])
})

test('manual WhatsApp with the PDF: the message records the PDF and the history says so; without it, no attachment as before', () => {
  const d = seedData()
  d.whatsapp = { ...d.whatsapp!, mode: 'manual' }
  const inv = d.invoices.find(i => !i.opening && !i.posShiftId)!
  const draft = draftForInvoice(d, inv.id)
  const m = sendWhatsApp(d, { draft, to: '+971 50 123 4567', text: 'Hello', pdf: true }, 'u1')
  const file = `${inv.no} - ${d.customers.find(c => c.id === inv.customerId)!.name}.pdf`
  assert.equal(m.attachment, file)
  assert.equal(m.status, 'Opened in WhatsApp')
  assert.ok(m.events[0].note?.includes(file))
  assert.ok(d.audit.some(a => a.docNo === inv.no && /Sent on WhatsApp/.test(a.action) && a.detail?.includes(file)))
  const plain = sendWhatsApp(d, { draft, to: '+971 50 123 4567', text: 'Hello' }, 'u1')
  assert.equal(plain.attachment, undefined)
})

test('the PDF is made from the same page as Print: the invoice page carries its number, the customer and the totals', () => {
  const d = seedData()
  const inv = d.invoices.find(i => !i.opening && !i.posShiftId)!
  const html = docHtml(d, { kind: 'tax-invoice', no: inv.no, date: inv.date, customerId: inv.customerId, lines: [{ sku: d.items[0].sku, qty: 2, price: 10 }], meta: [] })
  assert.match(html, new RegExp(inv.no))
  assert.match(html, /Total including VAT/)
  // what the Print button prints, caught without printing (no print frame in the page)
  const spec = { kind: 'tax-invoice' as const, no: inv.no, date: inv.date, customerId: inv.customerId, lines: [{ sku: d.items[0].sku, qty: 2, price: 10 }], meta: [] }
  assert.equal(printedHtml(() => printDocument(d, spec)), docHtml(d, spec))
})

test('28 Dec: a report with more columns than an upright page holds goes on its side, and every column is on the page', () => {
  const up = paperFor(600); assert.equal(up.side, false); assert.equal(paperFor(up.w).side, false)
  const wide = paperFor(900); assert.ok(wide.side && wide.w >= 900 && wide.h < wide.w)
  assert.ok(paperFor(1600).w >= 1600)
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), pdf = new TextDecoder('latin1').decode(imagesPdf([{ jpeg, w: 1, h: 1, drawW: 10, drawH: 10, side: true }, { jpeg, w: 1, h: 1, drawW: 10, drawH: 10 }]))
  assert.match(pdf, /MediaBox \[0 0 841.89 595.28\]/); assert.match(pdf, /MediaBox \[0 0 595.28 841.89\]/)
})
