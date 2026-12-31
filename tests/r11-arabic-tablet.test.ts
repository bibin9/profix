/* Round 11 (UAT retest after PR 46, 15 Dec): the Arabic receivables page still showed "Filters (1)", "As of", "9 rows" and
   the "Current" age badge in English, and at tablet width (768px) the table's money total sat off screen to the right. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setLang, t, tCount, tf } from '../src/lib/i18n'

test('the report toolbar, chips and age buckets read in Arabic', () => {
  setLang('ar')
  try {
    for (const k of ['Filters', 'Hide filters', 'As of', 'Current', '1–30 days', '31–60 days', '61–90 days', 'Over 90 days',
      'Clear all', 'Quick range…', 'All groups', 'All SKUs', 'No grouping', 'Click a bar to filter the table', 'Branch', 'Warehouse']) {
      assert.notEqual(t(k), k, `${k} has no Arabic`)
      assert.match(t(k), /[؀-ۿ]/, `${k} is not Arabic`)
    }
    assert.match(tCount(9, 'row', 'rows'), /صفوف/)
  } finally { setLang('en') }
  assert.equal(tCount(9, 'row', 'rows'), '9 rows')
  assert.equal(t('Filters'), 'Filters')
})

test('the report screen sends its toolbar words, chips and row count through the translation', () => {
  const view = readFileSync('src/reports/ReportView.tsx', 'utf8')
  assert.match(readFileSync('src/components/ReportFilters.tsx', 'utf8'), /tf\('Filters \(\{n\}\)', \{ n: b\.n \}\) : t\('Filters'\)/)
  assert.match(view, /label: `\$\{tr\('As of'\)\} \$\{fmtDate\(f\.asOf\)\}`/)
  assert.match(view, /<span className="chips-count">\{tCount\(rows\.length, 'row', 'rows'\)\}<\/span>/)
  assert.doesNotMatch(view, /<span>As of<\/span>|>Clear all<|>No grouping<|Click a bar to filter the table<\/span>/)
  const defs = readFileSync('src/reports/defs.tsx', 'utf8')
  assert.match(defs, /\{tAria\(r\.bucket\)\}<\/span>/)
})

test('a table wider than its box keeps its totals in view in a line under it', () => {
  const dt = readFileSync('src/components/DataTable.tsx', 'utf8')
  assert.match(dt, /setWide\(el\.scrollWidth > el\.clientWidth \+ 1\)/)
  assert.match(dt, /\{wide && !printing && hasTotals && sorted\.length > 0 && !groups && \(/)
  assert.match(dt, /data-testid="dt-total-bar"/)
  const css = readFileSync('src/styles.css', 'utf8')
  assert.match(css, /@media print \{ \.dt-total-bar \{ display: none; \} \}/)
})

test('report charts: titles, the donut legend and the method line read in Arabic', () => {
  setLang('ar')
  for (const k of ['Outstanding by age', 'Stock value by age', 'Value by category', 'Gross margin by category', 'Method.', '0–30 days']) assert.notEqual(t(k), k, k)
  setLang('en')
  const rv = readFileSync('src/reports/ReportView.tsx', 'utf8')
  assert.match(rv, /<h3>\{tr\(chart\.title\)\}<\/h3>/)
  assert.match(rv, /<b>\{tr\('Method\.'\)\}<\/b>/)
  const pie = readFileSync('src/reports/rx/RxPie.tsx', 'utf8')
  // round 12: the legend names go through labelOf, which is t unless a report passes its own words (rw)
  assert.match(pie, /<span className="nm">\{labelOf\(s\.name\)\}<\/span>/)
  assert.match(pie, /labelOf = t/)
})

test('every report Method line reads in Arabic, in both the demo and the server wording', () => {
  const src = readFileSync('src/reports/defs.tsx', 'utf8')
  const methods = [...src.matchAll(/method: '((?:[^'\\]|\\.)+)'/g)].map(m => m[1])
  assert.ok(methods.length >= 8)
  setLang('ar')
  try {
    for (const m of methods) {
      assert.notEqual(t(m), m, m)
      const server = m.replace(/ \(demo scope\)/g, '').replace(/ \(illustrative\)/g, '')
      assert.notEqual(t(server), server, server)
    }
  } finally { setLang('en') }
})

test('report subtitles and the stock ledger summary read in Arabic; English stays as it was', () => {
  const src = readFileSync('src/reports/defs.tsx', 'utf8')
  const descs = [...src.matchAll(/description: '((?:[^'\\]|\\.)+)'/g)].map(m => m[1])
  assert.ok(descs.length >= 8)
  setLang('ar')
  try { for (const d of descs) assert.notEqual(t(d), d, d) } finally { setLang('en') }
  assert.match(src, /\{ar \? 'الوارد' : 'Receipts'\}/)
  assert.match(src, /tf\('Showing 6 of \{n\} SKU–warehouse balances\. Filter by SKU to focus the summary\.', \{ n: rows\.length \}\)/)
  assert.equal(tf('Showing 6 of {n} SKU–warehouse balances. Filter by SKU to focus the summary.', { n: 9 }), 'Showing 6 of 9 SKU–warehouse balances. Filter by SKU to focus the summary.')
})

test('stock movement kinds and report statuses read in Arabic in the table only; the row keeps the English word', async () => {
  const { R11_REPORT_WORDS_AR } = await import('../src/lib/i18n-r11')
  assert.equal(R11_REPORT_WORDS_AR.Open, 'مفتوح')
  const src = readFileSync('src/reports/defs.tsx', 'utf8')
  const kinds = /const KIND_LABEL: Record<string, string> = \{([^}]+)\}/.exec(src)![1]
  for (const m of kinds.matchAll(/'([^']+)'/g)) assert.ok(R11_REPORT_WORDS_AR[m[1]], m[1])
  assert.match(src, /\{ key: 'type', label: 'Movement', render: r => rw\(r\.type\) \}/)
  assert.equal((src.match(/\{rw\(r\.status\)\}/g) ?? []).length, 2)
})

test('report empty messages, the low-stock buttons and words, and the age bands read in Arabic; English is unchanged', async () => {
  const { R11_REPORT_WORDS_AR } = await import('../src/lib/i18n-r11')
  const src = readFileSync('src/reports/defs.tsx', 'utf8')
  const empties = [...src.matchAll(/empty: (?:invoiceBasis \? )?'([^']+)'(?: : '([^']+)')?/g)].flatMap(m => [m[1], m[2]]).filter(Boolean)
  assert.ok(empties.length >= 9)
  setLang('ar')
  try { for (const e of empties) assert.notEqual(t(e), e, e) } finally { setLang('en') }
  for (const w of ['None', 'None available', 'more', 'Transfer', 'Purchase', 'Get quotes', 'Not costed yet']) assert.ok(R11_REPORT_WORDS_AR[w], w)
  assert.match(src, />\{rw\('Transfer'\)\} \{r\.suggested\}<\/button>/)
  assert.match(src, /render: r => rw\(r\.band\) \}/)
})
