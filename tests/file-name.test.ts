// 2 Jan: an exported document's file name says who it is for, in the order the company chose.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { docFile, namingOf, STANDARD_NAMING, type FileNaming } from '../src/lib/fileName'
import { seedData } from '../src/lib/seed'
import { docPaper, ledgerPaper, demoStatement } from '../src/lib/printDoc'
import { journalView, payslipView, stockEntryView, rfqView, goodsReceiptView, paymentVoucherView } from '../src/lib/officePaper'
import { paperFor, viewFile, type PaperView } from '../src/lib/paperView'
import { draftForDocument, draftForInvoice, draftForStatement } from '../src/lib/whatsapp'
import { paperWhatsApp } from '../src/lib/paperWhatsApp'

const inv = { no: 'INV-0042', party: 'M/s Al Noor Fit-Out LLC', type: 'Tax invoice', date: '2026-12-28' }
const co = (parts: FileNaming['parts'], sep: FileNaming['sep'] = ' - ') => ({ name: 'Marwa Coast', fileNaming: { parts, sep } })

test('unset, the name is the number and the party; M/s is not part of it', () => {
  assert.equal(docFile({}, inv), 'INV-0042 - Al Noor Fit-Out LLC')
  assert.equal(docFile({}, { no: 'JV-7' }), 'JV-7')
})
test('the company chooses the parts, their order and what stands between them', () => {
  assert.equal(docFile(co(['party', 'type', 'no', 'date']), inv), 'Al Noor Fit-Out LLC - Tax Invoice - INV-0042 - 2026-12-28')
  assert.equal(docFile(co(['date', 'no', 'company'], '_'), inv), '2026-12-28_INV-0042_Marwa_Coast')
  for (const date of ['28/12/2026', '28 Dec 2026']) assert.equal(docFile(co(['no', 'date'], ' '), { ...inv, date }), 'INV-0042 2026-12-28')
  assert.equal(docFile(co(['no']), inv), 'INV-0042')
})
test('a kept choice that is broken still gives a name with the number', () => {
  assert.deepEqual(namingOf({}), STANDARD_NAMING)
  assert.deepEqual(namingOf({ fileNaming: { parts: ['party', 'party', 'x' as 'no'], sep: '/' as '-' } }), { parts: ['no', 'party'], sep: ' - ' })
})
test('names no computer refuses: odd letters, Arabic, and very long names keep the number and fit an email', () => {
  assert.equal(docFile({}, { no: 'SI/26:1', party: 'A/B "Trading" <x>?.' }), 'SI-26-1 - A-B Trading x')
  assert.equal(docFile({}, { no: 'INV-1', party: 'شركة النور للتجارة' }), 'INV-1 - شركة النور للتجارة')
  for (const parts of [['company', 'type', 'party', 'date', 'no'], ['no', 'party', 'type', 'date', 'company']] as FileNaming['parts'][]) {
    const long = docFile({ ...co(parts), name: 'Company '.repeat(20) }, { ...inv, party: 'Very Long Trading Name '.repeat(10), type: 'Stock transfer dispatch note of goods' })
    assert.ok(long.length + 5 <= 120, `${long.length}`); assert.match(long, /INV-0042/); assert.doesNotMatch(long, / -  - |[. -]$/)
  }
})
test('every paper: Save PDF and WhatsApp give the same file; papers with no customer or supplier carry only the number', () => {
  const d = seedData(), name = (v: PaperView) => viewFile(d, v, v.make(d, paperFor(d.company, v)))
  const i = d.invoices.find(x => !x.opening && !x.posShiftId)!, c = d.customers.find(x => x.id === i.customerId)!
  const v: PaperView = { file: i.no, customerId: c.id, make: x => docPaper(x, { kind: 'tax-invoice', no: i.no, date: i.date, customerId: c.id, lines: [{ sku: d.items[0].sku, qty: 1, price: 10 }], meta: [] }) }
  assert.equal(name(v), `${i.no} - ${c.name}`)
  const all = () => [`${name(v)}.pdf`, paperWhatsApp(d, v.make(d, paperFor(d.company, v)), v, false)!.draft().attachment, draftForInvoice(d, i.id).attachment]
  assert.equal(new Set(all()).size, 1)
  d.company.fileNaming = { parts: ['date', 'type', 'party', 'no'], sep: ' - ' }
  assert.equal(new Set(all()).size, 1); assert.equal(all()[0], `${i.date} - Tax Invoice - ${c.name} - ${i.no}.pdf`)
  delete d.company.fileNaming
  assert.equal(name(journalView(d.journals[0])), d.journals[0].no)
  if (d.stockEntries?.[0]) assert.equal(name(stockEntryView(d.stockEntries[0])), d.stockEntries[0].no)
  assert.equal(name(rfqView({ no: 'RFQ-1', date: '2026-12-01', dueDate: '2026-12-05', wh: d.warehouses[0].id, lines: [] })), 'RFQ-1')
  const s = d.suppliers[0], p = d.payments.find(x => x.kind === 'supplier')!
  assert.equal(name(goodsReceiptView({ no: 'GRN-1', date: '2026-12-01', supplierId: s.id, wh: d.warehouses[0].id, lines: [] } as never)), `GRN-1 - ${s.name.replace(/\.$/, '')}`)
  assert.equal(name(paymentVoucherView(p)), `${p.no} - ${d.suppliers.find(x => x.id === p.partyId)!.name.replace(/\.$/, '')}`)
  const r = (d.payrollRuns ?? [])[0]
  if (r) assert.ok(name(payslipView(r, r.lines[0], 'Dec')).endsWith(d.employees.find(e => e.id === r.lines[0].empId)!.name))
  const st: PaperView = { file: `Statement-${c.code}-2026-12-28`, make: (x, o) => ledgerPaper(x, demoStatement(x, 'customer', c.id, '2026-01-01', '2026-12-28'), o.ageing) }
  assert.equal(`${name(st)}.pdf`, draftForStatement(d, c.id, '2026-01-01', '2026-12-28', 1).attachment)
  assert.equal(draftForDocument(d, { label: 'Sales order', no: 'SO-1', customerId: c.id }).attachment, `SO-1 - ${c.name}.pdf`)
})
