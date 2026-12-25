/* Round 4 (12 Dec): the customer and supplier panel after the eighth pass. Status words and order amounts in Transactions
   match Open documents, a payment made on the document's day reads in words, months carry their full year, the Suppliers
   list shows what is owed, and the panel's words have Arabic. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { invoiceStatus } from '../src/lib/selling'
import { billStatus } from '../src/lib/accounting'
import { monthYear, monthTick, monthLabel } from '../src/lib/util'
import { AR, setLang, tf, t } from '../src/lib/i18n'

// the Transactions list and Print moved to ProfileParts, shared with the item page (one page per record, 25 Dec)
const profile = readFileSync('src/drawers/Profile.tsx', 'utf8') + readFileSync('src/drawers/ProfileParts.tsx', 'utf8')
const p360 = readFileSync('src/drawers/Party360.tsx', 'utf8')
const chart = readFileSync('src/drawers/Party360Chart.tsx', 'utf8')
const modules = readFileSync('src/pages/Modules.tsx', 'utf8')
const start = readFileSync('src/drawers/PartyStart.tsx', 'utf8')
const css = readFileSync('src/styles.css', 'utf8')

test('C1 and S3: Transactions uses the same status as Open documents, so a part-paid invoice or bill reads Partly paid', () => {
  assert.match(profile, /status: invoiceStatus\(i\)/)
  assert.match(profile, /status: billStatus\(b, today\(\)\)/)
  assert.doesNotMatch(profile, /'Overdue' : 'Unpaid'/)
  const inv = { total: 105, paid: 6.8, credits: 0, dueDate: '2027-01-10' } as Parameters<typeof invoiceStatus>[0]
  assert.equal(invoiceStatus(inv, '2026-12-12'), 'Partly paid')
  assert.equal(billStatus({ total: 52.5, paid: 10, credits: 0, dueDate: '2027-01-10' }, '2026-12-12'), 'Partly paid')
  assert.equal(billStatus({ total: 52.5, paid: 10, credits: 0, dueDate: '2026-12-01' }, '2026-12-12'), 'Partly paid, overdue')
})

test('S2: order and quotation amounts in Transactions include VAT, as Open documents shows them', () => {
  // the sums themselves are in doc-totals.test.ts: the document's own total, with its discounts and tax codes
  assert.match(profile, /kind: 'Purchase order', no: o\.no, amount: purchaseOrderTotal\(o\)/)
  assert.match(profile, /kind: 'Sales order', no: o\.no, amount: salesOrderTotal\(o\)/)
  assert.match(profile, /kind: 'Quotation', no: q\.no, amount: quotationTotal\(q\)/)
  for (const f of ['purchaseOrderTotal(po)', 'salesOrderTotal(so)', 'quotationTotal(q)']) assert.ok(p360.includes(`amount: ${f}`), f)
})

test('C2: a party that pays on the day of the document is described in words, not as 0 days', () => {
  assert.match(p360, /pay\.days === 0 \? tx\(isCust \? 'Usually pays on the day of the invoice' : 'We usually pay on the day of the bill'\)/)
})

test('C4: a month on the 360 view carries its full year; chart ticks show the year on the first tick and on January', () => {
  setLang('en')
  assert.equal(monthLabel('2026-12'), 'Dec 26')
  assert.equal(monthYear('2026-12'), 'Dec 2026')
  assert.equal(monthTick('2026-12'), 'Dec')
  assert.equal(monthTick('2026-12', true), 'Dec ’26')
  assert.equal(monthTick('2027-01'), 'Jan ’27')
  assert.match(p360, /onFilter\(monthYear\(m\)/)
  assert.match(chart, /dataKey="tick"/)
})

test('C3: the Transactions filter is styled like the other filters, in light and dark', () => {
  assert.match(profile, /<select className="profile-filter"/)
  assert.match(css, /select\.profile-filter \{[^}]*border: 1px solid var\(--field-line\)/)
  assert.match(css, /html\.dark select\.profile-filter/)
})

test('S4: the Suppliers list has a Balance column with a total, from what is owed on each bill', () => {
  assert.match(modules, /billsOf\.get\(p\.id\) \?\? \[\]\)\.reduce\(\(s, b\) => s \+ billBalance\(b\), 0\)/)
  const sup = modules.slice(modules.indexOf("...cfCols(idx.data, 'supplier')") - 200, modules.indexOf("...cfCols(idx.data, 'supplier')"))
  assert.match(sup, /\{ key: 'balance', label: 'Balance', type: 'aed' as const, total: true \}/)
})

test('Arabic: the panel figures, Transactions heading, filter, row types, stage chips and New buttons are translated', () => {
  assert.match(profile, /<span>\{tx\(k\)\}<\/span><b className=\{cx\(tone\)\}>\{tx\(v\)\}<\/b>/)
  assert.match(profile, /\$\{tx\('Transactions'\)\}/)
  assert.match(profile, /<option key=\{k\} value=\{k\}>\{tx\(k\)\}<\/option>/)
  assert.match(profile, /<td>\{tx\(r\.kind\)\}<\/td>/)
  assert.match(modules, /<span>\{tStatus\(s\)\}<\/span>/)
  assert.match(modules, /\{type === 'customers' \? 'New customer' : 'New supplier'\}<\/Btn>/)
  assert.match(start, /tf\(cust \? 'Start a document for \{name\}/)
  for (const k of ['Balance due', 'Overdue', 'Sales this year', 'Credit limit', 'No limit', 'Payable', 'Purchases this year', 'Open purchase orders', 'POs to receive', 'Transactions',
    'No transactions yet.', 'Invoice', 'Receipt', 'Sales order', 'Quotation', 'Bill', 'Payment', 'Purchase order', 'Lead', 'Qualified', 'Customer', 'New customer', 'New supplier',
    'Usually pays on the day of the invoice', 'We usually pay on the day of the bill', 'Credited', 'Credit due', 'Standard selling',
    'Start a document for {name}: it opens with the customer filled in.', 'Start a document for {name}: it opens with the supplier filled in.'])
    assert.ok(AR[k], `no Arabic for "${k}"`)
  setLang('ar')
  assert.ok(tf('Start a document for {name}: it opens with the customer filled in.', { name: 'QA' }).includes('QA'))
  assert.notEqual(t('No limit'), 'No limit')
  setLang('en')
  assert.equal(t('No limit'), 'No limit')
})
