/* Round 10 follow-up (UAT retest as the Owner, 14 Dec), checked without a screen:
 * 1. the stock value's rounding line has its own card heading ("Check against the ledger"), with Arabic, and inner spacing;
 * 2. Insights' Below reorder tile reads "1 location", and a purchase order with one unit left reads "1 unit to come";
 * 3. Executive MIS and Home round each stock line to the fils, as the stock valuation report does, so the totals agree;
 * 4. Arabic: the Home sales card counts invoices with the noun's own forms ("15 فاتورة"), and a record chip takes its
 *    direction from its own text, so the document number is not cut off. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setLang, t, tf, tCount } from '../src/lib/i18n'

const read = (p: string) => readFileSync(p, 'utf8')
const noComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const inAr = <T>(f: () => T): T => { setLang('ar'); try { return f() } finally { setLang('en') } }
const strip = (s: string) => s.replace(/[⁦-⁩]/g, '')

test('1: the rounding line sits under its own heading, not "Opening and closing quantity"', () => {
  const defs = read('src/reports/defs.tsx')
  assert.match(defs, /extraTitle\?: string/)
  assert.match(defs, /extra: inventoryRounding\(idx, f, rows\), extraTitle: 'Check against the ledger'/)
  const view = read('src/reports/ReportView.tsx')
  assert.match(view, /<h3>\{tr\(out\.extraTitle \?\? 'Opening and closing quantity'\)\}<\/h3>/)
  assert.doesNotMatch(view, /<h3>Opening and closing quantity<\/h3>/)
  assert.equal(inAr(() => t('Check against the ledger')), 'المطابقة مع الدفتر')
  assert.equal(inAr(() => t('Opening and closing quantity')), 'الكمية الافتتاحية والختامية')
  assert.match(noComments(read('src/r10-look.css')), /\.extra-card \[data-testid="stock-rounding"\] \{ padding: 4px 16px 14px; margin: 0; \}/)
})

test('2a: Insights says "1 location" below reorder, and "2 locations"', () => {
  const src = read('src/reports/Insights.tsx')
  assert.match(src, /<small>\{tr\(m\.inv\.low === 1 \? 'location' : 'locations'\)\}<\/small>/)
  assert.doesNotMatch(src, /<small>locations<\/small>/)
  assert.equal(inAr(() => t('location')), 'موقع')
  assert.equal(inAr(() => t('locations')), 'مواقع')
})

test('2b: the purchase order stepper says "1 unit to come", in Arabic too; a part quantity keeps "units"', () => {
  const src = read('src/drawers/Docs.tsx')
  assert.match(src, /const unitsToCome = \(q: number\) => Number\.isInteger\(q\) \? tf\('\{n\} to come', \{ n: tCount\(q, 'unit', 'units'\) \}\) : tf\('\{n\} units to come', \{ n: fmtQty\(q\) \}\)/)
  assert.doesNotMatch(src, /tf\('\{n\} units to come', \{ n: fmtQty\(rl\.toCome\) \}\)/)
  assert.equal(tf('{n} to come', { n: tCount(1, 'unit', 'units') }), '1 unit to come')
  assert.equal(tf('{n} to come', { n: tCount(4, 'unit', 'units') }), '4 units to come')
  assert.equal(strip(inAr(() => tf('{n} to come', { n: tCount(1, 'unit', 'units') }))), 'وحدة واحدة قادمة')
})

test('3: MIS and Home round each stock line to the fils before adding, as stock valuation does', () => {
  assert.match(read('src/reports/mis/ExecutiveMis.tsx'), /const v = round2\(q \* avgCostAsOf\(idx, it\.sku, asOf\)\); value \+= v/)
  assert.match(read('src/reports/home/data.ts'), /const v = round2\(q \* avgCostAsOf\(s\.idx, it\.sku, s\.today\)\); total \+= v/)
  assert.match(read('src/reports/defs.tsx'), /value: round2\(qty \* avg\)/)
})

test('4a: the Home sales card counts invoices with the Arabic count forms', () => {
  const src = read('src/reports/Home.tsx')
  assert.match(src, /sub: `\$\{tCount\(c\.invoices, 'invoice', 'invoices'\)\} · /)
  assert.equal(tCount(15, 'invoice', 'invoices'), '15 invoices')
  assert.equal(tCount(1, 'invoice', 'invoices'), '1 invoice')
  assert.equal(strip(inAr(() => tCount(15, 'invoice', 'invoices'))), '15 فاتورة')
  assert.equal(strip(inAr(() => tCount(5, 'invoice', 'invoices'))), '5 فواتير')
})

test('4b: a Needs attention chip takes its direction from its own text, so Arabic keeps the document number', () => {
  assert.match(noComments(read('src/r10-look.css')), /\.hd \.att-links \.att-link \{ unicode-bidi: plaintext; \}/)
})
