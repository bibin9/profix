/* Report Explorer (30 Dec): folders of the library's own reports, and the paper they are previewed and exported on. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { strFromU8, unzipSync } from 'fflate'
import { explorerFolders, FOLDERS, isPlainReport } from '../src/reports/explorer/folders'
import { hubDistinct, hubEntries } from '../src/reports/mis/catalog'
import { isWide, paperHtml, paperXlsx, rowCount } from '../src/reports/explorer/paper'
import { fileStem } from '../src/lib/share'
import { findReports } from '../src/lib/reportSearch'
import type { CompanyProfile } from '../src/lib/types'

const folders = explorerFolders(() => true), all = folders.flatMap(f => f.reports)
const company = { legalName: 'Marwa & Co <Trading>', trn: '100000000000003' } as unknown as CompanyProfile
const words = { printed: 'Printed 30 Dec 2026', none: 'No rows', rtl: false }
const row = (...cells: string[]) => ({ cells })
const sheet = { title: 'Sales <b>', subtitle: 'December', company: 'Marwa', tables: [{ caption: 'Sales', header: ['No.', 'Net'], rows: [row('INV-1', 'AED 1,200.50'), row('INV-2 & "x"', 'AED 10.00'), { cells: ['Total (2 rows)', 'AED 1,210.50'], bold: true }] }] }

test('every report is in one folder, once, and each folder has reports', () => {
  assert.equal(new Set(all.map(r => r.id)).size, all.length)
  for (const f of FOLDERS) if (f.id !== 'saved') assert.ok(folders.find(x => x.id === f.id)?.reports.length, `${f.label} is empty`)
})
test('no new report: each one is the library’s own, and every plain report of the library is here', () => {
  const lib = hubDistinct(hubEntries())
  assert.deepEqual(all.map(r => r.id).sort(), lib.filter(isPlainReport).map(e => e.id).sort())
})
test('dashboards and screens for typing figures are left out', () => {
  for (const r of all) assert.doesNotMatch(r.name, /dashboard|command cent/i)
  for (const n of ['Sales Performance', 'Corporate Tax', 'What-if']) assert.ok(!all.some(r => r.name === n), n)
})
test('a report the role may not open is not listed, and an empty folder goes with its reports', () => {
  assert.deepEqual(explorerFolders(() => false), [])
})
test('reports are found by the names people use', () => {
  const find = (q: string) => findReports(all, q, r => ({ name: r.name, rest: `${r.what} ${r.words} ${r.section}` })).map(r => r.name)
  for (const [q, name] of [['ageing report 30 60 90', 'Accounts Receivable'], ['balance sheet', 'Financial Statements'], ['trial balance', 'Financial Statements'], ['pending delivery', 'Pending Deliveries'], ['item-wise gross profit', 'Item (SKU) gross profit'], ['bank reconciliation', 'Bank Reconciliation Statement']] as const)
    assert.ok(find(q).includes(name), `${q}: ${find(q).slice(0, 5).join(', ')}`)
})
test('the paper: text is escaped, totals are not counted as rows, and a wide report turns the page', () => {
  const h = paperHtml(sheet, company, words)
  assert.ok(h.includes('Sales &lt;b&gt;') && !h.includes('Sales <b>') && !h.includes('<Trading>'))
  assert.equal(rowCount(sheet), 2)
  assert.equal(isWide(sheet), false)
  assert.equal(isWide({ ...sheet, tables: [{ caption: '', header: Array(9).fill('x'), rows: [] }] }), true)
})
test('Excel: a workbook with numbers as numbers', () => {
  const s = strFromU8(unzipSync(paperXlsx(sheet, company))['xl/worksheets/sheet1.xml']!)
  assert.ok(s.includes('<v>1200.5</v>')); assert.ok(s.includes('INV-2 &amp; '))
})
test('a report with an Arabic title still has a name for its file', () => {
  assert.equal(fileStem('الفواتير المتأخرة', '2026-12-30'), 'report-2026-12-30')
  assert.equal(fileStem('Overdue Invoices', '2026-12-30'), 'Overdue-Invoices-2026-12-30')
})
