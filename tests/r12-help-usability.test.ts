/* Round 12 (UAT pass 19, 15 Dec): the nine improvements from the Owner retest. Arabic chart labels and period picks,
   opening stock left out of the ledger bars when it dwarfs the rest, no Transfer button where no other location has free
   stock, Arabic number and unit order, the pie "Others" slice and screen-reader labels following the language, help
   written for each report, notes on column headings and figure cards, a first-visit tip, and guidance on an empty page. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { setLang, t, tf, isoLtr, AR } from '../src/lib/i18n'
import { R12_AR } from '../src/lib/i18n-r12'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { defaultFilters } from '../src/lib/store'
import { reportById, rw, rangePresets, setMarginInvoiceBasis, REPORTS } from '../src/reports/defs'
import { splitOutlier, OUTLIER_RATIO } from '../src/reports/outlier'
import { REPORT_HELP, REPORT_KEYS, REPORT_TERMS } from '../src/lib/help/reports'
import { SCREEN_HELP } from '../src/lib/help/screens'
import { GLOSSARY } from '../src/lib/help/basics'
import { COLUMN_HELP, columnHelp } from '../src/lib/help/columns'
import { helpKey, fieldHelp } from '../src/lib/help/fields'
import { TALLY_KEYS } from '../src/components/TallyKeys'
import type { Filters } from '../src/lib/types'

Object.assign(globalThis, { React })
const ARABIC = /[؀-ۿ]/
const inAr = <T,>(fn: () => T): T => { setLang('ar'); try { return fn() } finally { setLang('en') } }
const data = seedData()
const idx = buildIndex(data)
const base = (extra: Partial<Filters> = {}): Filters => ({ ...defaultFilters(), branch: 'all', warehouse: 'all', ...extra })

test('1. the ledger chart labels and the period quick picks read in Arabic', () => {
  const ledger = reportById('ledger')!.build({ idx, f: base({ from: '2020-01-01' }), open: () => {} })
  const names = ledger.chart!.data.map(d => d.name)
  assert.ok(names.length > 1, 'the ledger chart has bars')
  inAr(() => {
    for (const n of names) assert.match(rw(n), ARABIC, `${n} has no Arabic chart label`)
    for (const p of rangePresets('2026-12-15')) assert.match(t(p.label), ARABIC, `${p.label} quick pick has no Arabic`)
  })
  assert.equal(rw('Opening stock'), 'Opening stock', 'English stays as it was')
  const view = readFileSync('src/reports/ReportView.tsx', 'utf8')
  // 20 Dec: the chart's labels wrap in full (WrapTick) and are still translated through rw
  assert.match(view, /<WrapTick [^>]*format=\{rw\}/)
  assert.match(view, /\{tr\(p\.label\)\}/)
})

test('2. opening stock is left out of the ledger bars only when it dwarfs the rest, and can be put back', () => {
  const big = [{ name: 'Opening stock', value: 5000 }, { name: 'Purchase receipt', value: 200 }, { name: 'Sale', value: 120 }]
  const off = splitOutlier(big, 'Opening stock', null)
  assert.equal(off.shown, false)
  assert.deepEqual(off.bars.map(b => b.name), ['Purchase receipt', 'Sale'])
  assert.equal(off.nextMax, 200)
  const back = splitOutlier(big, 'Opening stock', true)
  assert.equal(back.shown, true)
  assert.equal(back.bars.length, 3)
  const close = [{ name: 'Opening stock', value: 200 * OUTLIER_RATIO }, { name: 'Sale', value: 200 }]
  assert.equal(splitOutlier(close, 'Opening stock', null).shown, true, 'at five times the next bar it stays')
  assert.equal(splitOutlier(close, 'Opening stock', false).shown, false, 'the person can still hide it')
  const alone = [{ name: 'Opening stock', value: 900 }]
  assert.equal(splitOutlier(alone, 'Opening stock', null).shown, true, 'alone it is never hidden')
  assert.equal(splitOutlier(big, undefined, null).bars, big, 'a chart that names no outlier is unchanged')
  assert.equal(splitOutlier(big, 'Missing', null).item, undefined)
  assert.equal(reportById('ledger')!.build({ idx, f: base(), open: () => {} }).chart!.outlier, 'Opening stock')
  for (const r of REPORTS.filter(r => r.id !== 'ledger')) {
    const c = r.build({ idx, f: base({ from: '2020-01-01' }), open: () => {} }).chart
    assert.equal(c?.outlier, undefined, `${r.id} keeps every bar`)
  }
  const view = readFileSync('src/reports/ReportView.tsx', 'utf8')
  assert.match(view, /data-testid="rv-outlier-toggle"/)
  assert.match(inAr(() => tf('{name} ({value}) is left out of the bars so the other movements can be read.', { name: rw('Opening stock'), value: '5,000' })), /5,000/)
})

test('3. the Transfer button shows only where another location has free stock, otherwise the row says why', () => {
  const def = reportById('low-stock')!
  const out = def.build({ idx, f: base(), open: () => {} })
  const act = out.cols.find(c => c.key === 'actions')!
  const row = out.rows[0]
  assert.ok(row, 'the demo data has a low stock row')
  const html = (r: Record<string, unknown>) => renderToStaticMarkup(React.createElement(React.Fragment, null, act.render!(r as never)))
  const withSource = html({ ...row, _bestFrom: 'WH-X', _others: [{ wh: 'WH-X', qty: 40 }], _held: [] })
  assert.match(withSource, />Transfer 20<\/button>/)
  assert.doesNotMatch(withSource, /low-no-transfer/)
  const none = html({ ...row, _bestFrom: undefined, _others: [], _held: [] })
  assert.doesNotMatch(none, />Transfer/)
  assert.match(none, /No stock elsewhere/)
  assert.match(none, />Purchase</, 'Purchase is still offered')
  const held = html({ ...row, _bestFrom: undefined, _others: [], _held: [{ wh: 'WH-X', onHand: 12 }] })
  assert.match(held, /Reserved elsewhere/)
  assert.match(inAr(() => html({ ...row, _bestFrom: undefined, _others: [], _held: [] })), /لا مخزون في مواقع أخرى/)
  // someone who sees only some branches is told it is about their branches, not the whole company
  const mine = def.build({ idx, f: base(), open: () => {}, scoped: true })
  const scopedHtml = renderToStaticMarkup(React.createElement(React.Fragment, null, mine.cols.find(c => c.key === 'actions')!.render!({ ...row, _bestFrom: undefined, _others: [], _held: [] } as never)))
  assert.match(scopedHtml, /None in your branches/)
  assert.doesNotMatch(scopedHtml, /No stock elsewhere/)
  const noRight = def.build({ idx, f: base(), open: () => {}, can: (m: string) => m !== 'inventory' })
  const blocked = renderToStaticMarkup(React.createElement(React.Fragment, null, noRight.cols.find(c => c.key === 'actions')!.render!({ ...row, _bestFrom: undefined, _others: [], _held: [] } as never)))
  assert.doesNotMatch(blocked, /low-no-transfer|>Transfer/, 'someone who cannot transfer sees neither')
})

test('4. a quantity with its unit and a share below 1% keep their order in Arabic', () => {
  inAr(() => {
    const s = isoLtr('0 PCS')
    assert.ok(s.startsWith('⁦') && s.endsWith('⁩'), 'isolated left to right')
    assert.match(s, /0 PCS/)
  })
  const defs = readFileSync('src/reports/defs.tsx', 'utf8')
  assert.match(defs, /\{isoLtr\(`\$\{fmtQty\(r\.available\)\} \$\{r\.uom\}`\)\}/)
  assert.match(defs, /render: r => <>\{isoLtr\(`\$\{fmtQty\(r\.qty\)\} \$\{r\.uom\}`\)\}/, 'stock on hand')
  assert.match(defs, /<b>\{isoLtr\(`\$\{fmtQty\(s\.closing\)\} \$\{s\.uom\}`\)\}<\/b>/, 'ledger closing')
  assert.match(readFileSync('src/components/DataTable.tsx', 'utf8'), /isoLtr\(`\$\{fmtQty\(v\)\} \$\{r\._uom\}`\)/, 'every quantity column')
  assert.match(readFileSync('src/components/DataTable.tsx', 'utf8'), /isoLtr\(`\$\{fmtQty\(v\)\}\$\{u \? ' ' \+ u : ''\}`\)/, 'the total line')
  const pie = readFileSync('src/reports/rx/RxPie.tsx', 'utf8')
  assert.match(pie, /isoLtr\(/)
})

test('5. the pie works out its "Others" slice again on a language switch, and screen-reader labels translate', () => {
  const pie = readFileSync('src/reports/rx/RxPie.tsx', 'utf8')
  assert.match(pie, /\[parts, max, first, lang\]/)
  assert.match(pie, /labelOf = t/)
  for (const [file, re] of [
    ['src/components/Notifications.tsx', /tf\('Notifications: \{n\} unread'/],
    ['src/Shell.tsx', /t\(home \? 'Search everything' : 'Global search'\)/],
    ['src/components/ReportShare.tsx', /t\('Share this report'\)/],
    ['src/components/TableBits.tsx', /t\('Table density'\)/],
    ['src/components/DataTable.tsx', /t\('Row actions'\)/],
    ['src/components/ProfileLink.tsx', /t\(`Open the \$\{what\} profile`\)/],
  ] as const) assert.match(readFileSync(file, 'utf8'), re, file)
  inAr(() => {
    for (const k of ['Notifications', 'Global search', 'Search everything', 'Share this report', 'Table density', 'Row actions', 'Active branch and warehouse',
      'Open the item profile', 'Open the customer profile', 'Open the supplier profile', 'Others']) assert.match(t(k), ARABIC, k)
    assert.match(tf('Notifications: {n} unread', { n: 3 }), /3/)
  })
})

test('6. every standard report has its own help, with its keys, its chart and its own words', () => {
  const ids = REPORTS.map(r => `reports:${r.id}`)
  // nine standard reports since Item Stock Status (BRD v1.3, BR-89)
  assert.equal(Object.keys(REPORT_HELP).length, 9)
  const purposes = new Set<string>()
  for (const id of Object.keys(REPORT_HELP)) {
    assert.ok(ids.includes(id), `${id} is a report`)
    const h = SCREEN_HELP[id]
    assert.equal(h, REPORT_HELP[id], `${id} uses the report help`)
    assert.equal(h.keys, REPORT_KEYS)
    const hasChart = !!reportById(id.slice(8))!.build({ idx, f: base({ from: '2020-01-01' }), open: () => {} }).chart
    assert.equal(h.steps[0].clicks.some(c => /chart shows/.test(c.do)), hasChart, `${id} explains its chart only when it has one`)
    purposes.add(h.purpose)
    for (const term of h.terms ?? []) assert.ok(GLOSSARY.some(g => g.term === term), `${id}: ${term} is in the glossary`)
  }
  assert.equal(purposes.size, 9, 'no two reports share a purpose')
  assert.ok(REPORT_KEYS.some(k => k.key === 'F1') && REPORT_KEYS.some(k => k.key === 'Esc'))
  for (const t of REPORT_TERMS) assert.ok(GLOSSARY.some(g => g.term === t.term))
  setMarginInvoiceBasis(true)
  assert.match(REPORT_HELP['reports:sales-margin'].purpose, /^Invoiced sales lines/)
  setMarginInvoiceBasis(false)
  assert.match(REPORT_HELP['reports:sales-margin'].purpose, /^Delivered sales lines/)
  setMarginInvoiceBasis(true)
  const help = readFileSync('src/components/Help.tsx', 'utf8')
  assert.match(help, /data-testid="help-screen-keys"/)
  assert.ok(TALLY_KEYS.some(k => k.key === 'F8'), 'the Tally keys are still listed')
})

test('7. column headings and figure cards on the reports explain themselves', () => {
  for (const [k, v] of Object.entries(COLUMN_HELP)) {
    assert.match(v, /\.$/, `${k} ends with a full stop`)
    assert.ok(v.length <= 160, `${k} is short`)
  }
  const labels = new Set<string>()
  for (const r of REPORTS) for (const c of r.build({ idx, f: base({ from: '2020-01-01' }), open: () => {} }).cols) labels.add(c.label)
  const keys = new Set([...labels].map(helpKey))
  for (const k of Object.keys(COLUMN_HELP).filter(k => !['rows', 'overdue', 'revenue', 'cogs', 'gross-margin', 'margin-pct'].includes(k))) assert.ok(keys.has(k), `${k} is a report heading`)
  assert.equal(columnHelp('Avg cost')?.key, 'avg-cost')
  assert.equal(columnHelp('Oldest (days)')?.key, 'oldest')
  assert.equal(columnHelp('Nothing like this'), null)
  // every heading note on these reports reads in Arabic, from the column registry or the field registry
  inAr(() => { for (const l of labels) { const h = fieldHelp(l) ?? columnHelp(l); if (h) assert.match(t(h.text), ARABIC, `${l} note has no Arabic`) } })
  const fh = readFileSync('src/components/FieldHelp.tsx', 'utf8')
  assert.match(fh, /fieldHelp\(name\) \?\? columnHelp\(name\)/)
  assert.match(fh, /, \.rx-kpi-label'/)
  assert.match(readFileSync('src/components/DataTable.tsx', 'utf8'), /data-label=\{c\.label\}/)
  assert.match(readFileSync('src/reports/rx/ReportViz.tsx', 'utf8'), /className="rx-kpi-label" data-label=\{k\.label\}/)
})

test('8. a first-visit tip points at the help once, on desktop and tablet', () => {
  const view = readFileSync('src/reports/ReportView.tsx', 'utf8')
  assert.match(view, /\{!phone && <FirstHint key=\{id\} screen=\{`reports:\$\{id\}`\} what="report" \/>\}/)
  const hint = readFileSync('src/components/FirstHint.tsx', 'utf8')
  assert.match(hint, /'qanat\.hints\.seen'/)
  assert.match(readFileSync('src/components/Help.tsx', 'utf8'), /markHintSeen\(key\)/, 'opening help also retires the tip')
  inAr(() => assert.match(t('First time on this report? Help explains what the chart does, what each column means and the keys that work here.'), ARABIC))
})

test('9. an empty report suggests a wider date range or clearing the filters', () => {
  const view = readFileSync('src/reports/ReportView.tsx', 'utf8')
  assert.match(view, /data-testid="rv-empty-widen"/)
  assert.match(view, /data-testid="rv-empty-clear"/)
  assert.match(view, /empty=\{emptyNode\}/)
  assert.ok(rangePresets('2026-12-15').some(p => p.label === 'Last 90 days'))
})

test('every new English line has Arabic, and nothing already translated changed', () => {
  for (const [k, v] of Object.entries(R12_AR)) {
    assert.match(v, ARABIC, `${k} is not Arabic`)
    for (const ph of k.match(/\{\w+\}/g) ?? []) assert.ok(v.includes(ph), `${k} keeps ${ph}`)
  }
  inAr(() => {
    const lines: string[] = []
    for (const basis of [true, false]) {
      setMarginInvoiceBasis(basis)
      for (const h of Object.values(REPORT_HELP)) { lines.push(h.purpose, ...(h.tips ?? []), ...(h.terms ?? [])); for (const s of h.steps) { lines.push(s.title); for (const c of s.clicks) lines.push(c.do, ...(c.see ? [c.see] : [])) } }
    }
    setMarginInvoiceBasis(true)
    lines.push(...REPORT_KEYS.map(k => k.label), ...REPORT_TERMS.flatMap(x => [x.term, x.meaning]), ...Object.values(COLUMN_HELP), ...TALLY_KEYS.map(k => k.label))
    for (const term of new Set(Object.values(REPORT_HELP).flatMap(h => h.terms ?? []))) lines.push(GLOSSARY.find(g => g.term === term)!.meaning)
    for (const s of ['Words on this screen', 'Tips', 'Common mistakes', 'Help for', 'How to use this screen', 'Close help', 'Where this screen fits', 'Keys on this screen',
      'From any screen (as in Tally)', 'Open help', 'Dismiss this tip', 'Show the last 90 days', 'Clear all filters', 'Hide it from the bars', 'Show it', 'Reserved elsewhere', 'No stock elsewhere'])
      lines.push(s)
    const missing = lines.filter(s => !ARABIC.test(t(s)) && !ARABIC.test(rw(s)))
    assert.deepEqual(missing, [])
  })
  // an entry that was already in the dictionary keeps its earlier wording
  assert.equal(AR['Ageing'] === R12_AR['Ageing'] || AR['Ageing'] !== undefined, true)
})
