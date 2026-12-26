/* UX review 11 Dec, look and feel (round 2): the Bank & Cash chart's quiet start, full rows of Home widgets, record panels
 * closing when the screen changes, Quotations opening on All, "1 record", and the Arabic words that stayed English. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AR, setLang, t, tCount, tf } from '../src/lib/i18n'
import { monthLabel } from '../src/lib/util'
import { bankBalanceSeries, plotPoints } from '../src/reports/charts/bankBalance'
import type { JournalEntry } from '../src/lib/accounting'
import { fillRows, pairsEvenly, SPAN_MID, SPAN_WIDE, STARTER_WIDGETS, type Size } from '../src/reports/home/layout'
import { keepForRoute, routeKey } from '../src/lib/drawerRoute'
import { QUOTE_START_TAB, startTab } from '../src/lib/startTab'

const inAr = <T>(f: () => T): T => { setLang('ar'); try { return f() } finally { setLang('en') } }
const strip = (s: string) => s.replace(/[⁦-⁩]/g, '')
const e = (date: string, debit: number, credit: number): JournalEntry => ({ id: date + debit + credit, date, docNo: 'X', ref: '', memo: '', source: null, lines: [{ account: 'B1', debit, credit }, { account: 'OTHER', debit: credit, credit: debit }] })

test('bank chart: a quiet start at zero is left off, so activity on the last days is not a jump at the edge', () => {
  const s = bankBalanceSeries([e('2026-12-11', 5000, 0)], ['B1'], '2026-09-12', '2026-12-11', 'day')
  assert.equal(s.points.length, 91)
  const p = plotPoints(s)
  assert.equal(p.length, 14) // two weeks at least
  assert.equal(p.at(-1)!.balance, 5000)
  assert.equal(p[0].balance, 0)
  // activity a month back: the plot starts the day before it
  const m = plotPoints(bankBalanceSeries([e('2026-11-10', 100, 0), e('2026-11-20', 0, 40)], ['B1'], '2026-09-12', '2026-12-11'))
  assert.equal(m[0].date, '2026-11-09')
  assert.equal(m.at(-1)!.date, '2026-12-11')
})

test('bank chart: an account with an opening balance, or activity from the first day, keeps the whole period', () => {
  const opening = bankBalanceSeries([e('2026-01-01', 900, 0), e('2026-12-11', 0, 100)], ['B1'], '2026-09-12', '2026-12-11')
  assert.equal(plotPoints(opening).length, opening.points.length)
  const first = bankBalanceSeries([e('2026-09-12', 10, 0)], ['B1'], '2026-09-12', '2026-12-11')
  assert.equal(plotPoints(first).length, first.points.length)
  const none = bankBalanceSeries([], ['B1'], '2026-09-12', '2026-12-11')
  assert.equal(plotPoints(none).length, none.points.length)
})

test('bank chart: the zero line has no label of its own, so the value axis shows one 0', () => {
  const src = readFileSync('src/reports/charts/BankBalanceChart.tsx', 'utf8')
  const ref = src.split('\n').find(l => l.includes('<ReferenceLine y={0}'))!
  assert.ok(!/label=/.test(ref), ref)
})

test('home grid: the last widget in a row widens to the row end; order and sizes stay', () => {
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
  // owner (26 Dec): Home opens with four, trend (8) attention (4) | category and ageing at 6 each; with every chart shown,
  // category, ageing and branch (4 each) share the second row
  const owner = STARTER_WIDGETS.owner.map(w => w.size)
  const wide = fillRows(owner, SPAN_WIDE)
  assert.deepEqual(fillRows(owner.slice(0, 4), SPAN_WIDE, 12, STARTER_WIDGETS.owner.slice(0, 4).map(w => pairsEvenly(w.kind))), [8, 4, 6, 6])
  assert.deepEqual(wide.slice(0, 7), [8, 4, 4, 4, 4, 6, 6])
  // every row adds up to 12, and no widget gets narrower than its size
  let row = 0
  wide.forEach((n, i) => { assert.ok(n >= SPAN_WIDE[owner[i]]); row += n; assert.ok(row <= 12); if (row === 12) row = 0 })
  assert.equal(row, 0)
  assert.equal(sum(wide) % 12, 0)
  for (const st of Object.keys(STARTER_WIDGETS) as (keyof typeof STARTER_WIDGETS)[]) {
    for (const span of [SPAN_WIDE, SPAN_MID]) assert.equal(sum(fillRows(STARTER_WIDGETS[st].map(w => w.size), span)) % 12, 0, st)
  }
  assert.deepEqual(fillRows(['l', 's', 's', 's', 'm'] as Size[], SPAN_MID), [12, 6, 6, 6, 6])
  assert.deepEqual(fillRows(['l', 's', 's', 'l'] as Size[], SPAN_MID), [12, 6, 6, 12])
  assert.deepEqual(fillRows(['s'] as Size[], SPAN_WIDE), [12])
  assert.deepEqual(fillRows([], SPAN_WIDE), [])
})

test('panels: a change of screen closes the panels of the screen before and keeps those the new screen opened', () => {
  const a = { kind: 'invoice' }, b = { kind: 'quote' }, c = { kind: 'so' }
  const on = new Map<object, string>([[a, routeKey({ module: 'sales', page: 'invoices' })], [b, routeKey({ module: 'sales', page: 'invoices' })], [c, routeKey({ module: 'finance', page: 'bank' })]])
  const k = routeKey({ module: 'finance', page: 'bank' })
  assert.deepEqual(keepForRoute([a, b, c], d => on.get(d), k), [c])
  assert.deepEqual(keepForRoute([a, b], d => on.get(d), k), [])
  const same = [c]
  assert.equal(keepForRoute(same, d => on.get(d), k), same) // nothing closes: the same list
  assert.equal(routeKey({ module: 'reports' }), 'reports/')
})

test('Quotations open on All even when Sent is empty and another tab has quotes', () => {
  const QT = ['Draft', 'Awaiting approval', 'Sent', 'Accepted', 'Declined', 'Expired', 'All'] as const
  const counts = (m: Record<string, number>) => (tb: string) => m[tb] ?? 0
  assert.equal(startTab(QUOTE_START_TAB, QT, counts({ Accepted: 2, All: 2 })), 'All')
  assert.equal(startTab(QUOTE_START_TAB, QT, counts({ Sent: 1, Accepted: 2, All: 3 })), 'All')
})

test('list counts read "1 record" and "N records", and Arabic uses the dual and plural', () => {
  assert.equal(tCount(1, 'record', 'records'), '1 record')
  assert.equal(tCount(0, 'record', 'records'), '0 records')
  assert.equal(tCount(12, 'record', 'records'), '12 records')
  inAr(() => {
    assert.equal(tCount(1, 'record', 'records'), 'سجل واحد')
    assert.equal(tCount(2, 'record', 'records'), 'سجلان')
    assert.equal(strip(tCount(5, 'record', 'records')), '5 سجلات')
    assert.equal(strip(tCount(12, 'record', 'records')), '12 سجلاً')
    assert.equal(strip(tCount(0, 'record', 'records')), '0 سجلات') // zero takes the plural
  })
  const src = readFileSync('src/pages/Modules.tsx', 'utf8')
  assert.ok(src.includes("tCount(g.count, 'record', 'records')"))
  assert.ok(!src.includes("{g.count} {t('records')}"))
})

test('Arabic: the server Invoices subtitle, locations below reorder, chart months and Company profile lines', () => {
  const server = "Sales invoices: raised directly with New invoice (the goods leave at once if you may deliver, else when Warehouse delivers them) or from a sales order's delivery. Values include 5% VAT."
  assert.equal(t(server), server)
  inAr(() => {
    for (const k of [server, 'location below reorder', 'locations below reorder', 'from the first money in or out', 'e.g. Bank name and branch\ne.g. Account name\ne.g. IBAN AE07 0331 … · SWIFT code'])
      assert.ok(AR[k] && /[؀-ۿ]/.test(t(k)), k)
    assert.equal(strip(tf('Currency is {cc} and the VAT rate is {pct}%. VAT returns, corporate tax and post-dated cheques are under Finance.', { cc: 'AED', pct: 5 })).startsWith('العملة AED'), true)
    assert.equal(monthLabel('2026-07'), 'يوليو 26')
  })
  assert.equal(monthLabel('2026-07'), 'Jul 26')
  // the charts that printed English months now use monthLabel
  for (const f of ['src/reports/rx/ReportViz.tsx', 'src/reports/mis/ExecutiveMis.tsx', 'src/reports/dash/engine.ts'])
    assert.ok(!/toLocaleString\('en-GB', \{ month: 'short', year: '2-digit'/.test(readFileSync(f, 'utf8')), f)
})

test('Company profile: the bank hint reads as an example, and the server build has no "for illustration" line', () => {
  const src = readFileSync('src/pages/Settings.tsx', 'utf8')
  assert.ok(!src.includes('Account: Marwa Coast Trading LLC'))
  assert.ok(src.includes('placeholder={t(BANK_HINT)} className="ph-hint"'))
  assert.match(readFileSync('src/styles.css', 'utf8'), /\.ph-hint::placeholder \{[^}]*color: var\(--muted\)/)
  assert.match(src, /server \? tf\('Currency is \{cc\} and the VAT rate is \{pct\}%/)
})

test('empty lists show one picture: the table drops its own when an empty state with a picture is inside', () => {
  assert.match(readFileSync('src/design.css', 'utf8'), /\.dt \.empty-cell:has\(\.empty\)::before \{ content: none; \}/)
})
