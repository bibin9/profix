import test from 'node:test'
import assert from 'node:assert/strict'
import { letterhead, logoTag, isLogo } from '../src/lib/letterhead'
import { paperHtml, paperSettings } from '../src/lib/customerPaper'
import { advanceView, billView, chequeView, debitNoteView, goodsReceiptView, journalView, materialRequestView, paymentVoucherView, payslipView, rfqView, stockEntryView } from '../src/lib/officePaper'
import { mainColour } from '../src/lib/logoColour'
import { reportHtml } from '../src/lib/share'
import { seedData } from '../src/lib/seed'
import type { PaperView } from '../src/lib/paperView'

/* 26 Dec ("we can add company logo in every documents"): the pages that had no heading of their own carry the logo. */
const LOGO = 'data:image/png;base64,iVBORw0KGgo='
const d = seedData(); d.company = { ...d.company, logo: LOGO, paper: undefined }
const page = (v: PaperView, data = d) => paperHtml(v.make(data), paperSettings(data.company.paper, data.company.brandColor))
const item = d.items[0]!, sup = d.suppliers[0]!, cust = d.customers[0]!, wh = d.warehouses[0]!
const line = { sku: item.sku, qty: 3 }

test('only a stored picture or an https address is put on a page', () => {
  assert.ok(isLogo(LOGO)); assert.ok(isLogo('https://x.example/logo.png'))
  for (const bad of [undefined, '', 'javascript:alert(1)', 'http://x.example/a.png', 'data:text/html;base64,AAAA']) { assert.ok(!isLogo(bad)); assert.equal(logoTag(bad), '') }
})

test('the heading of the other pages: logo, company and title; without a logo only the logo is missing', () => {
  for (const look of ['cards', 'band', 'letterhead', 'plain'] as const) {
    const c = { ...d.company, paper: { ...paperSettings(undefined, d.company.brandColor), look } }
    const h = letterhead(c, ['Pick list <1>', ''])
    assert.match(h, /class="lh-logo"/); assert.ok(h.includes(d.company.legalName)); assert.ok(h.includes('Pick list &lt;1&gt;'))
    const bare = letterhead({ ...c, logo: '' }, ['Pick list', '']); assert.ok(!bare.includes('<img')); assert.ok(bare.includes(d.company.legalName))
  }
})

const rfq = { no: 'RFQ-1', date: '2026-12-26', dueDate: '2026-12-29', wh: wh.id, lines: [line] }
const ret = { id: 'r', no: 'PRET-1', debitNoteNo: 'DN-1', poId: '', supplierId: sup.id, date: '2026-12-26', reason: 'Broken', lines: [{ sku: item.sku, qty: 2, cost: 10.5 }], net: 21, vat: 1.05, total: 22.05 } as unknown as Parameters<typeof debitNoteView>[0]
const grn = { id: 'g', no: 'GRN-1', supplierId: sup.id, wh: wh.id, date: '2026-12-26', deliveryNote: 'SDN 7', lines: [{ sku: item.sku, qty: 3, cost: 987.65 }] } as unknown as Parameters<typeof goodsReceiptView>[0]
const bill = { id: 'b', no: 'BILL-1', supplierRef: 'S-9', supplierId: sup.id, date: '2026-12-26', dueDate: '2027-01-26', net: 100, vat: 5, total: 105, paid: 40, lines: [] } as unknown as Parameters<typeof billView>[0]
const billRows = [{ label: 'Freight', account: d.accounts[0]!.code, qty: 1, uom: '', price: 100, net: 100, vat: 5 }]
const pay = { id: 'p', no: 'PAY-1', kind: 'supplier', partyId: sup.id, date: '2026-12-26', amount: 150, bankAccount: '1110', ref: 'TT', allocations: [{ docId: 'none', amount: 100 }] } as unknown as Parameters<typeof paymentVoucherView>[0]
const jv = { id: 'j', no: 'JV-1', date: '2026-12-26', memo: 'Rent for December', lines: [{ account: d.accounts[0]!.code, debit: 10, credit: 0 }, { account: d.accounts[1]!.code, debit: 0, credit: 10 }] } as unknown as Parameters<typeof journalView>[0]
const ste = { id: 's', no: 'STE-1', purpose: 'Stock Count', wh: wh.id, date: '2026-12-26', by: d.users[0]!.id, reason: 'Year end', lines: [{ sku: item.sku, qty: -2, book: 10, counted: 8, cost: 987.65 }] } as unknown as Parameters<typeof stockEntryView>[0]
const pdc = { id: 'c', no: 'PDC-1', direction: 'in', partyId: cust.id, chequeNo: '001', bankName: 'Sample Bank', chequeDate: '2027-01-15', receivedOn: '2026-12-26', amount: 500, status: 'In hand', bankAccount: '1110', allocations: [], history: [] } as unknown as Parameters<typeof chequeView>[0]
const VIEWS: [string, PaperView, string[]][] = [
  ['rfq', rfqView(rfq), ['Request for Quotation', 'RFQ-1', 'Your unit price']], ['debit note', debitNoteView(ret), ['Debit Note', 'DN-1', 'PRET-1', '22.05', sup.name]],
  ['goods receipt', goodsReceiptView(grn), ['Goods Receipt Note', 'GRN-1', 'SDN 7', wh.name]], ['bill', billView(bill, billRows), ['Purchase Bill', 'S-9', '105.00', '65.00']],
  ['payment', paymentVoucherView(pay), ['Payment Voucher', 'PAY-1', '150.00', '50.00']], ['journal', journalView(jv), ['Journal Voucher', 'Rent for December', d.accounts[1]!.name]],
  ['stock entry', stockEntryView(ste), ['Stock Count Sheet', 'Year end', '-2']], ['material request', materialRequestView({ no: 'MR-1', date: '2026-12-26', neededBy: '2026-12-30', whName: wh.name, purpose: 'Site', by: 'Sami', status: 'Open', lines: [line] }), ['Material Request', 'MR-1', 'Sami']],
  ['cheque in', chequeView(pdc), ['Cheque Receipt', '001', 'Sample Bank', cust.name]], ['cheque out', chequeView({ ...pdc, direction: 'out', partyId: sup.id }), ['Cheque Payment Voucher', sup.name]],
  ['advance', advanceView('supplier', { no: 'ADV-1', date: '2026-12-26', partyId: sup.id, amount: 200, left: 200, bankAccount: '1110', uses: [] }), ['Advance Payment Voucher', '200.00']],
]
for (const [name, v, texts] of VIEWS) test(`${name}: the logo, the company and its own figures`, () => {
  const h = page(v)
  assert.equal(h.split('class="pp-logo"').length - 1, 1); assert.ok(h.includes(LOGO)); assert.ok(h.includes(d.company.legalName))
  for (const t of texts) assert.ok(h.includes(t.replace(/&/g, '&amp;')), `${name}: ${t}`)
  const none = page(v, { ...d, company: { ...d.company, logo: undefined } }); assert.ok(!none.includes('class="pp-logo"')); assert.ok(none.includes(d.company.legalName))
})

test('a storekeeper\'s page shows no cost, and the page sent to suppliers names none of them', () => {
  for (const v of [goodsReceiptView(grn), stockEntryView(ste)]) assert.ok(!page(v).includes('987.65'))
  for (const s of d.suppliers) assert.ok(!page(rfqView(rfq)).includes(s.name))
})

test('the closing message written for customers stays off suppliers\' and office pages', () => {
  const data = { ...d, company: { ...d.company, paper: { ...paperSettings(undefined, d.company.brandColor), message: 'Thank you for shopping' } } }
  for (const [, v] of VIEWS) assert.ok(!page(v, data).includes('Thank you for shopping'))
})

test('payslip: earnings, deductions and net pay under the logo', () => {
  const r = d.payrolls[0]; if (!r) return
  const h = page(payslipView(r, r.lines[0]!, 'November 2026')); assert.match(h, /class="pp-logo"/); assert.match(h, /Net pay/)
})

test('a report saved as a page or PDF carries the logo when there is one', () => {
  const r = { title: 'Sales', subtitle: '', company: 'X', tables: [] }
  assert.match(reportHtml({ ...r, logo: LOGO }), /class="lh-logo"/); assert.ok(!reportHtml(r).includes('<img'))
})

test('the main colour of a logo: the one that covers most, never white, grey, black or a colour too pale to read', () => {
  const px = (...c: [number, number, number, number, number][]) => c.flatMap(([n, ...rgba]) => Array.from({ length: n }, () => rgba).flat())
  assert.equal(mainColour(px([90, 255, 255, 255, 255], [50, 0, 0, 0, 0], [20, 0, 104, 56, 255], [5, 200, 30, 30, 255])), '#006838')
  assert.equal(mainColour(px([90, 255, 255, 255, 255], [40, 20, 20, 20, 255], [40, 128, 128, 128, 255])), undefined)
  assert.equal(mainColour(px([40, 255, 240, 90, 255])), undefined)
})
