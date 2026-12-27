/* UAT report of 26 Dec: report search, bank reconciliation wording, the account that holds the money, e-invoice check in Arabic. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AR, plainAttr, setLang, tAttr, tf } from '../src/lib/i18n'
import { findReports, reportWords } from '../src/lib/reportSearch'
import { hubDistinct, hubEntries } from '../src/reports/mis/catalog'
import { matchSaved } from '../src/reports/savedReportList'
import type { BuilderSpec } from '../src/reports/reportBuilder'
import { fundedAccount, recState } from '../src/lib/moneyfigures'
import { tIssue } from '../src/lib/einvWords'

const LIB = hubDistinct(hubEntries())
const find = (q: string) => findReports(LIB, q, e => ({ name: e.name, rest: `${e.what} ${e.keywords ?? ''}` })).map(e => e.name)
const inAr = <T>(f: () => T): T => { setLang('ar'); try { return f() } finally { setLang('en') } }

test('report search: the searches that found nothing now find the report people mean', () => {
  const want: [string, string][] = [['stock low', 'Item Shortage Report'], ['aging', 'Stock Ageing'], ['customer statement', 'Statement of Account'], ['stock report', 'Stock Balance'],
    ['supplier payments', 'Payables Due'], ['how much stock do we have', 'Stock Balance'], ['who owes me', 'Accounts Receivable'], ['P&L', 'Profit and loss'], ['vat return', 'UAE VAT 201'], ['trail balance', 'Financial Statements'], ['sales by customers', 'Customer-wise Sales']]
  for (const [q, name] of want) assert.ok(find(q).includes(name), `${q}: ${find(q).join(', ')}`)
})
test('report search: a phrase found before is still found, names first, and nonsense finds nothing', () => {
  for (const q of ['trial balance', 'overdue', 'margin', 'sales register', 'customer + item', 'invoice', 'credit']) {
    const was = LIB.filter(e => `${e.name} ${e.what} ${e.keywords ?? ''}`.toLowerCase().includes(q)).map(e => e.name), now = find(q)
    assert.deepEqual(was.filter(n => !now.includes(n)), [], q)
  }
  assert.equal(find('sales register')[0], 'Sales Register')
  assert.deepEqual(find('zzqq nothing'), [])
  assert.equal(find('').length, LIB.length)
  assert.ok(!find('who owes me').includes('Highest and lowest margin items'), 'owes is not found inside lowest')
  assert.deepEqual(reportWords('report'), ['report'], 'a search of filler words only keeps them')
})
test('saved reports are found with their words in any order', () => {
  const r = [{ name: 'Monthly sales Dubai' }, { name: 'Stock count' }] as BuilderSpec[]
  assert.deepEqual(matchSaved(r, [], 'dubai sales').reports.map(x => x.name), ['Monthly sales Dubai'])
  assert.equal(matchSaved(r, [], '').reports.length, 2)
})
test('bank reconciliation: only an account that agrees, has entries and is not below zero is plainly reconciled', () => {
  assert.equal(recState({ entries: 0, ticked: 0, statement: 0, difference: 0, book: 0 }), 'empty')
  assert.equal(recState({ entries: 0, ticked: 0, statement: 50, difference: 50, book: 0 }), 'off')
  assert.equal(recState({ entries: 1, ticked: 0, statement: 0, difference: 0, book: -40 }), 'todo')
  assert.equal(recState({ entries: 1, ticked: 1, statement: -40, difference: 0, book: -40 }), 'below')
  assert.equal(recState({ entries: 2, ticked: 1, statement: 600, difference: 0, book: 560 }), 'ok')
  assert.equal(recState({ entries: 2, ticked: 1, statement: 600, difference: 0.01, book: 560 }), 'off')
})
test('the account that holds enough money is named, never the same account or one with too little', () => {
  const acc = [{ code: '1110', name: 'Bank', bank: true }, { code: '1120', name: 'Second bank', bank: true }, { code: '1190', name: 'Petty cash', bank: true }, { code: '4000', name: 'Sales' }]
  const bal: Record<string, number> = { '1110': -40, '1120': 600, '1190': 90, '4000': 9000 }
  assert.equal(fundedAccount(acc, c => bal[c]!, '1110', 40)?.code, '1120')
  assert.equal(fundedAccount(acc, c => bal[c]!, '1110', 600.01), null)
  assert.equal(fundedAccount(acc, c => bal[c]!, '1120', 90)?.code, '1190')
})
test('the e-invoice check reads in Arabic with the customer\'s own values kept, and unchanged in English', () => {
  const s = 'The customer\'s TRN "123" is not 15 digits starting with 1.'
  assert.equal(tIssue(s), s)
  inAr(() => {
    assert.ok(plainAttr(tIssue(s)).includes('"123"')); assert.ok(!/digits/.test(tIssue(s)))
    assert.match(tIssue('BT-48 Buyer TRN'), /^BT-48 [\u0600-\u06FF]/)
    assert.ok(!/adds up/.test(tIssue('The VAT on the lines adds up to 4.00, but the VAT total is 5.00.')))
    assert.equal(tIssue('Something new'), 'Something new')
  })
})
test('tooltips and placeholders carry no direction marks, which some browsers draw as boxes', () => {
  assert.equal(tAttr('Go to Home'), 'Go to Home')
  inAr(() => { assert.equal(tAttr('Go to Home'), AR['Go to Home']); assert.match(tAttr('e.g. Al Quoz'), /Al Quoz$/); assert.ok(!/[\u2066-\u2069]/.test(plainAttr(tf('It holds {amt}.', { amt: '5.00' })))) })
})
