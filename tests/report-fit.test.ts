/* 31 Dec: a report made to fit its page: one row a record, no empty columns, a wide one on its side. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { currencyOnce, emptyCols, fitPage, fitted, forPage, leadOf, NO_CHOICE, pickColumns, toggleColumn } from '../src/lib/reportFit'
import { paperHtml, rowCount } from '../src/reports/explorer/paper'
import { groupedBy } from '../src/lib/reportGroups'
import { reportCsv, type ShareReport } from '../src/lib/share'
import { heldOnAccount } from '../src/lib/deposits'
import type { CompanyProfile } from '../src/lib/types'

const company = { legalName: 'Marwa', trn: '100000000000003' } as unknown as CompanyProfile
const words = { printed: 'Printed 31 Dec 2026', none: 'No rows', rtl: false }
const rep = (header: string[], rows: string[][], short?: Record<number, string>): ShareReport => ({ title: 'Sales Register', subtitle: '', company: 'Marwa', tables: [{ caption: 'Sales Register', header, rows: rows.map(cells => ({ cells, ...(short ? { short } : {}) })) }] })
const small = rep(['No.', 'Customer', 'Currency', 'Net'], [['INV-1', 'Blue Dhow', '—', 'AED 10.00'], ['INV-2', 'Al Majaz', '', 'AED 20.00']])

test('a column with nothing in it is left out; the first column and a small table stay', () => {
  assert.deepEqual([...emptyCols(small.tables[0]!)], [2])
  assert.deepEqual(forPage(small).tables[0]!.header, ['No.', 'Customer', 'Net'])
  assert.deepEqual(forPage(small).tables[0]!.rows[0]!.cells, ['INV-1', 'Blue Dhow', 'AED 10.00'])
  const three = rep(['No.', 'Note', 'Net'], [['1', '', '2']])
  assert.deepEqual(forPage(three).tables[0]!.header, ['No.', 'Note', 'Net'])
  // a report with no rows keeps its headings
  assert.equal(forPage(rep(['A', 'B', 'C', 'D'], [])).tables[0]!.header.length, 4)
})
test('the Columns picker hides a column, brings an empty one back, and never hides the first', () => {
  const [no, customer, cur] = pickColumns(small)
  assert.ok(no!.first && no!.shown && cur!.empty && !cur!.shown)
  let c = toggleColumn(NO_CHOICE, customer!); c = toggleColumn(c, cur!)
  assert.deepEqual(forPage(small, c).tables[0]!.header, ['No.', 'Currency', 'Net'])
  c = toggleColumn(c, pickColumns(small, c)[1]!)
  assert.deepEqual(forPage(small, c).tables[0]!.header, ['No.', 'Customer', 'Currency', 'Net'])
})
test('many columns turn the page on its side, in smaller letters; a small report stays upright at full size', () => {
  assert.deepEqual(fitPage(small), { side: false, size: 11, wrap: [[false, false, false, false]] })
  const wide = fitPage(rep(Array.from({ length: 15 }, (_, i) => `Column ${i}`), [Array.from({ length: 15 }, () => 'INV-2026-00012')]))
  assert.ok(wide.side && wide.size < 11 && wide.size >= 7); assert.ok(!wide.wrap[0]!.some(Boolean))
})
test('a list of linked documents prints as the first and "+N more", and Excel and CSV keep them all', () => {
  const r = rep(['No.', 'Customer', 'Net', 'Next'], [['SO-1', 'Blue Dhow', 'AED 1.00', 'DN-1, DN-2, DN-3']], { 3: 'DN-1 +2 more' })
  const h = paperHtml(r, company, words)
  assert.match(h, /<td[^>]*title="DN-1, DN-2, DN-3"[^>]*>DN-1 \+2 more</); assert.ok(reportCsv(r).includes('DN-1, DN-2, DN-3'))
})
test('a crowded page writes the currency once over the column; a column in two currencies keeps it in each cell', () => {
  const r = currencyOnce(rep(['No.', 'Net', 'Foreign', 'Note'], [['1', 'AED 1,200.50', 'USD 5.00', 'AED desk'], ['2', '-AED 20.00', 'EUR 6.00', ''], ['3', '—', '', '']]))
  assert.deepEqual(r.tables[0]!.header, ['No.', 'Net AED', 'Foreign', 'Note'])
  assert.deepEqual(r.tables[0]!.rows.map(x => x.cells[1]), ['1,200.50', '-20.00', '—'])
  assert.equal(r.tables[0]!.rows[0]!.cells[2], 'USD 5.00')
  assert.deepEqual(fitted(small).r, small)
})
test('what a receipt or a payment left on account is found by its number, with what is free and where it went', () => {
  const uses = [{ id: 'u', kind: 'apply', docId: 'inv1', date: '2026-12-31', amount: 40, reason: '', auto: false }]
  const d = { customerAdvances: [{ id: 'a1', ref: 'Receipt RCT-1', amount: 100, applied: [{ amount: 40 }], refunds: [], uses }], supplierAdvances: [] } as never
  assert.equal(heldOnAccount(d, { kind: 'receipt', no: 'RCT-1' })!.id, 'a1')
  assert.deepEqual(heldOnAccount(d, { kind: 'receipt', no: 'RCT-1' })!.docIds, ['inv1'])
  assert.equal(heldOnAccount(d, { kind: 'receipt', no: 'RCT-2' }), undefined)
})

test('a list grouped by supplier: the name, its rows and a subtotal, with the total last', () => {
  const t0 = { caption: 'Payables Due', header: ['Bill', 'Supplier', 'Date', 'Bill amount', 'Outstanding'], rows: [
    { cells: ['B-1', 'Zed LLC', '01 Dec 2026', 'AED 1,000.00', 'AED 400.50'] }, { cells: ['B-2', 'Alpha LLC', '02 Dec 2026', 'AED 200.00', '(50.00)'] }, { cells: ['B-3', 'Zed LLC', '03 Dec 2026', 'AED 5.00', '—'] },
    { cells: ['Total', '', '', 'AED 1,205.00', 'AED 350.50'], bold: true }] }
  const g = groupedBy(t0, 'Supplier', n => `Subtotal ${n}`)
  assert.deepEqual(g.header, ['Bill', 'Date', 'Bill amount', 'Outstanding'])
  assert.deepEqual(g.rows.map(x => x.cells[0]), ['Alpha LLC', 'B-2', 'Subtotal Alpha LLC', 'Zed LLC', 'B-1', 'B-3', 'Subtotal Zed LLC', 'Total'])
  assert.deepEqual(g.rows[6]!.cells.slice(1), ['', 'AED 1,005.00', 'AED 400.50'])
  assert.equal(g.rows.at(-1)!.cells[2], 'AED 1,205.00')
  assert.deepEqual([leadOf(g.rows[6]!), leadOf(g.rows[1]!)], [2, 1])
  assert.equal(rowCount({ title: 'x', subtitle: '', company: '', tables: [g, { caption: 'Summary', aside: true, header: ['a', 'b'], rows: [{ cells: ['c', '1'] }] }] }), 3) // the bills
  assert.equal(groupedBy(t0, 'Vendor', n => n), t0) // the column is hidden: the plain list
})
