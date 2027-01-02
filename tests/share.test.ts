import { test } from 'node:test'
import assert from 'node:assert/strict'
import { strFromU8, unzipSync } from 'fflate'
import { fileStem, parseCell, reportCsv, reportHtml, reportXlsx, rowsReport, whatsAppLink, whatsAppText, type ShareReport } from '../src/lib/share'
import { isReportPage } from '../src/components/ReportShare'
import { LIBRARY } from '../src/reports/reportBuilder'
import { MODULES } from '../src/lib/store'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { BUSINESS_TYPES, bySegment, segmentMatrix } from '../src/lib/salesperf'
import { addDays, round2, today } from '../src/lib/util'

const R: ShareReport = { title: 'Sales by business type', subtitle: 'All branches · printed 05 Dec 2026', company: 'Marwa Coast Trading LLC', tables: [
  { caption: 'Sales by business type', header: ['Business type', 'Net sales', 'Share', 'Customers'], rows: [
    { cells: ['Contractor', 'AED 412,300.50', '31.2%', '5'] }, { cells: ['Hospitality', 'AED 210,000.00', '15.9%', '3'] }, { cells: ['Total (2 rows)', 'AED 622,300.50', '', '8'], bold: true }] },
  { caption: 'What each business type buys', header: ['', 'Lighting', 'Cables'], rows: [{ cells: ['Contractor', 'AED 300K', '—'] }] },
] }

test('cells: money and quantities become numbers, percentages, dates and names stay text', () => {
  assert.equal(parseCell('AED 1,234.50'), 1234.5)
  assert.equal(parseCell('-AED 20.00'), -20)
  assert.equal(parseCell('(350.00)'), -350)
  assert.equal(parseCell('12 PCS'), 12)
  assert.equal(parseCell('36.3%'), '36.3%')
  assert.equal(parseCell('05 Dec 2026'), '05 Dec 2026')
  assert.equal(parseCell('2026-11'), '2026-11')
  assert.equal(parseCell('INV-0104'), 'INV-0104')
  assert.equal(parseCell('—'), '')
  assert.equal(parseCell('100047240148270003'), '100047240148270003', 'a long TRN stays text')
})

test('Excel: one workbook with the title, every table, numbers as numbers and the totals in bold', () => {
  const files = unzipSync(reportXlsx(R))
  const xml = strFromU8(files['xl/worksheets/sheet1.xml'])
  assert.match(xml, /Marwa Coast Trading LLC · Sales by business type/)
  assert.match(xml, /<v>412300.5<\/v>/)
  assert.match(xml, /What each business type buys/)
  assert.match(xml, /s="1"[^>]*><is><t xml:space="preserve">Total \(2 rows\)/)
  assert.equal(fileStem('Sales Reports: Item Wise', '2026-12-05'), 'Sales-Reports-Item-Wise-2026-12-05')
})

test('WhatsApp: a short summary with the rows and the total, to a number or to anyone', () => {
  const t = whatsAppText(R)
  assert.match(t, /^\*Sales by business type\*/)
  assert.match(t, /• Business type: Contractor · Net sales: AED 412,300.50/)
  assert.match(t, /\*Total \(2 rows\)\*: Net sales AED 622,300.50/)
  assert.ok(t.endsWith('Sent from PROfixs'))
  assert.equal(whatsAppLink('hi there', '+971 50 555-0104'), 'https://wa.me/971505550104?text=hi%20there')
  assert.equal(whatsAppLink('x', '00971 50 1'), 'https://wa.me/971501?text=x')
  assert.ok(whatsAppLink('x').startsWith('https://wa.me/?text='))
})

test('every report screen gets the share buttons, ordinary screens do not', () => {
  for (const a of LIBRARY) for (const r of a.reports) if ('page' in r.target) assert.ok(isReportPage(r.target.page[0], r.target.page[1]), r.name)
  for (const p of MODULES.find(m => m.id === 'reports')!.pages.filter(p => !['help', 'assist', 'approvals', 'library', 'home', 'report-hub', 'report-explorer'].includes(p.id))) assert.ok(isReportPage('reports', p.id), p.id)
  assert.ok(!isReportPage('sales', 'orders')); assert.ok(!isReportPage('crm', 'customers')); assert.ok(!isReportPage('reports', 'help')); assert.ok(!isReportPage('reports', 'home'))
  // UX review 11 Dec, problem 6: no Export or WhatsApp on the Report Library until a report is open
  assert.ok(!isReportPage('reports', 'report-hub'))
  // the Report Explorer has its own Preview and Export, once a report is open in it
  assert.ok(!isReportPage('reports', 'report-explorer'))
})

test('business types: every customer who buys has one, and the report says which type buys the most', () => {
  const d = seedData(), idx = buildIndex(d)
  for (const c of d.customers.filter(c => !c.internal && d.invoices.some(i => i.customerId === c.id))) assert.ok(c.category, c.name)
  const seeded = new Set(d.customers.filter(c => !c.internal).map(c => c.category))
  for (const b of seeded) assert.ok((BUSINESS_TYPES as readonly string[]).includes(b!) || b === 'Group company', `${b} is in the standard list`)
  const from = addDays(today(), -89), rows = bySegment(idx, from, today(), 'category')
  assert.ok(rows.length >= 6, 'at least six business types buying')
  assert.ok(rows.every((r, i) => i === 0 || rows[i - 1].net >= r.net), 'largest first')
  const items = segmentMatrix(idx, from, today(), 'category', 'item', 'all', 6)
  assert.equal(items.cols.length, 6); assert.equal(items.cols.at(-1), 'All other')
  for (const r of items.rows) assert.equal(round2(Object.values(r.cells).reduce((a, b) => a + b, 0)), r.total, r.key)
})

test('one Export menu: CSV keeps numbers as numbers, every table, and formulas stay text', () => {
  const csv = reportCsv(R)
  assert.ok(csv.startsWith('\uFEFF'))
  const lines = csv.slice(1).split('\r\n')
  assert.equal(lines[0], 'Business type,Net sales,Share,Customers')
  assert.equal(lines[1], 'Contractor,412300.5,31.2%,5')
  assert.ok(lines.includes('What each business type buys'))
  const bad = reportCsv(rowsReport('x', '', 'c', [['Name'], ['=HYPERLINK("http://bad")']]))
  assert.ok(bad.includes(`"'=HYPERLINK(""http://bad"")"`))
})

test('one Export menu: HTML is one page with every table, escaped, numbers right-aligned, no script', () => {
  const html = reportHtml({ ...R, title: 'Sales <b>& more' })
  assert.ok(html.startsWith('<!DOCTYPE html>'))
  assert.ok(html.includes('<title>Sales &lt;b&gt;&amp; more</title>'))
  assert.ok(html.includes('<td class="n">AED 412,300.50</td>'))
  assert.ok(html.includes('<h2>What each business type buys</h2>'))
  assert.ok(html.includes('<tr class="b">'))
  assert.ok(!/<script/i.test(html))
})

test('one Export menu: rows given by a screen become one table, totals bold', () => {
  const r = rowsReport('RFQ-1 comparison', 'Deliver to Dubai', 'Co', [['Item', 'Qty', 'Al Noor'], ['SKU-1', 5, 12.5], ['Total', '', 62.5]])
  assert.deepEqual(r.tables[0].header, ['Item', 'Qty', 'Al Noor'])
  assert.deepEqual(r.tables[0].rows.map(x => x.bold), [false, true])
  assert.equal(r.tables[0].rows[0].cells[2], '12.5')
})

test('28 Dec: a quantity with its cartons under it stays a number in the files, and the page says the cartons', () => {
  const r: ShareReport = { title: 'Batches', subtitle: '', company: 'Test', tables: [{ caption: 'Batches', header: ['Batch', 'Left'], rows: [{ cells: ['A1', '324'], packs: { 1: '2 CTN 3 BOX' } }] }] }
  assert.match(reportCsv(r), /A1,324$/)
  assert.match(reportHtml(r), /<td class="n">324<div class="pk">2 CTN 3 BOX<\/div><\/td>/)
})
