/* Round 6: Arabic on the report pages (Profitability & Margins, Executive MIS, the report library and the Reports menu
 * descriptions) and on the purchase order panel; and the dark-mode chips that read pale on pale (the branch and
 * warehouse chip, the chosen look tile in the avatar menu, and Home's Needs attention record chips).
 * Each Arabic check also runs the English screen, which must read exactly as before. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AR, setLang, t, tf } from '../src/lib/i18n'
import { CATEGORIES, FAMILIES, MIS_VIEWS, hubEntries } from '../src/reports/mis/catalog'
import { SYSTEM_ROWS, STATUS_LABEL, sysLabel } from '../src/reports/mis/profit'

const inAr = <T>(f: () => T): T => { setLang('ar'); try { return f() } finally { setLang('en') } }
const strip = (s: string) => s.replace(/[⁦-⁩]/g, '')
const ARABIC = /[؀-ۿ]/

/** Arabic must exist, differ from the English and hold Arabic words (an acronym such as EBITDA or GMROI may stay). */
function assertArabic(list: Iterable<string | undefined>, where: string) {
  const missing: string[] = []
  for (const s of list) {
    if (!s) continue
    const ar = inAr(() => t(s))
    if (!(s in AR) || ar === s || !ARABIC.test(ar)) missing.push(s)
  }
  assert.deepEqual(missing, [], `${where}: no Arabic for ${missing.length} string(s)`)
}

test('every Profitability & Margins view has an Arabic name, description, family heading and setup note', () => {
  assertArabic(FAMILIES, 'report families A to I')
  assertArabic(MIS_VIEWS.map(v => v.name), 'view names')
  assertArabic(MIS_VIEWS.map(v => v.what), 'view descriptions')
  assertArabic(MIS_VIEWS.map(v => v.needs), 'view setup notes')
  assert.equal(inAr(() => t('A · Company financial performance')), 'A · الأداء المالي للشركة')
  assert.equal(t('A · Company financial performance'), 'A · Company financial performance')
})

test('every report in the library and its side list reads in Arabic', () => {
  const list = hubEntries()
  assert.ok(list.length > 100, 'the library lists its reports')
  assertArabic(list.map(e => e.name), 'library report names')
  assertArabic(list.map(e => e.what), 'library report descriptions')
  assertArabic(list.map(e => e.needs), 'library setup notes')
  assertArabic(CATEGORIES.flatMap(c => [c.label, c.blurb]), 'library tabs')
})

test('the Reports menu descriptions have Arabic', () => {
  const src = readFileSync('src/Shell.tsx', 'utf8')
  const start = src.indexOf('const PAGE_BLURB')
  const block = src.slice(start, src.indexOf('\n}', start))
  const blurbs = [...block.matchAll(/: '((?:[^'\\]|\\.)*)'/g)].map(m => m[1].replace(/\\'/g, "'"))
  assert.ok(blurbs.length > 30, 'found the menu descriptions')
  assertArabic(blurbs, 'Reports menu descriptions')
  for (const s of ['Every report in one place, by area, with search.', 'What changed and what needs you, in charts.']) assert.ok(blurbs.includes(s), `${s} is a menu description`)
})

test('the report page wording seen in the review reads in Arabic', () => {
  assertArabic([
    'Large sales at a thin margin sit bottom right; small, rich lines top left.',
    'Net sales', 'Lines below cost', 'Gross profit, this period', 'Gross profit, comparison period', 'Definitions', 'Term', 'Meaning',
    'Method: items matched by SKU in both periods; volume at the earlier average margin per unit; mix, price and cost on matched items; unmatched items, returns and services shown separately',
    'Profitability shows cost and margin, so it needs view access to Sales or Finance. Ask an Owner to change your role in Settings › Users & Roles.',
    'Margin not meaningful: sales are very small this period', 'Loading the report…', 'Filter',
    'category', 'brand', 'region', 'salesperson', 'channel', 'month', 'Division', 'Variant template', 'Customer slab',
    'Period and balance', 'Slow-moving stock', 'Open profit bridge', 'Gross profit by branch (invoice lines)',
  ], 'report page wording')
  assertArabic(Object.values(STATUS_LABEL), 'line cost status')
})

test('system row names read in Arabic; item, customer and warehouse names stay as entered', () => {
  for (const s of SYSTEM_ROWS) {
    assert.equal(sysLabel(s), s, 'English shows the row as before')
    assert.notEqual(inAr(() => sysLabel(s)), s, `${s} has Arabic`)
  }
  assert.equal(inAr(() => sysLabel('No salesman')), 'بدون مندوب مبيعات')
  assert.equal(inAr(() => sysLabel('Dubai › Walk-in customer')), 'دبي › عميل عابر')
  assert.equal(inAr(() => sysLabel('Customer 1')), 'Customer 1')
  assert.equal(inAr(() => sysLabel('Al Noor Trading › Services')), 'Al Noor Trading › الخدمات')
})

test('templated report notes translate and keep their values', () => {
  assert.equal(tf('Lines below {n}% margin', { n: 15 }), 'Lines below 15% margin')
  assert.equal(strip(inAr(() => tf('Lines below {n}% margin', { n: 15 }))), 'بنود بهامش أقل من 15%')
  const en = 'No budget is set for {year}. Enter budgets per account in Finance › Budget vs Actual, then this view compares them with the ledger.'
  assert.equal(tf(en, { year: 2026 }), en.replace('{year}', '2026'))
  const ar = strip(inAr(() => tf(en, { year: 2026 })))
  assert.ok(ar.includes('2026') && ARABIC.test(ar), ar)
})

test('the new purchase order panel reads in Arabic: Open, Reset, the base currency hint and the scope line', () => {
  assertArabic(['Open', 'Reset', 'Keep editing', 'Clear the form', 'All branches', 'All warehouses', 'Working in',
    'Reset clears everything entered on this form and starts it again. Nothing has been saved.',
    'Books are kept in {cur}', 'Rate on {date}; change it if your bank gave another'], 'purchase order panel')
  assert.equal(tf('Books are kept in {cur}', { cur: 'AED' }), 'Books are kept in AED')
  assert.equal(strip(inAr(() => tf('Books are kept in {cur}', { cur: 'AED' }))), 'الدفاتر تُمسك بعملة AED')
  assert.match(readFileSync('src/drawers/Fx.tsx', 'utf8'), /tf\('Books are kept in \{cur\}'/)
  assert.match(readFileSync('src/drawers/Docs.tsx', 'utf8'), /<b>\{tx\(s\.branch\)\}<\/b> · \{tx\(s\.warehouse\)\}/)
  assert.match(readFileSync('src/components/MasterSelect.tsx', 'utf8'), /\{tr\('Open'\)\}/)
})

/* ---- dark mode ---- */

const hex = (h: string): [number, number, number] => {
  const s = h.replace('#', '')
  return [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16) / 255) as [number, number, number]
}
const lum = (h: string) => {
  const [r, g, b] = hex(h).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const noComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

/** The declarations of the rule whose selector is exactly `sel`. */
function rule(css: string, sel: string): Record<string, string> | null {
  for (const m of noComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].trim() !== sel) continue
    return Object.fromEntries(m[2].split(';').map(d => d.split(':')).filter(p => p.length >= 2).map(([k, ...v]) => [k.trim(), v.join(':').trim()]))
  }
  return null
}

const styles = readFileSync('src/styles.css', 'utf8')
const home = readFileSync('src/reports/home/home.css', 'utf8')
const DARK = [
  { what: 'the branch and warehouse chip', css: styles, sel: ':where(html.dark:not([data-theme="midnight"])) .scope' },
  { what: 'the chosen look tile', css: styles, sel: ':where(html.dark:not([data-theme="midnight"])) .popover.menu .look-pick button.look-opt.on' },
  { what: 'the Needs attention record chips', css: home, sel: 'html.dark:not([data-theme="midnight"]) .hd .att-links .att-link' },
]

test('dark mode gives the scope chip, the chosen look tile and the Needs attention chips readable text (WCAG AA 4.5:1)', () => {
  for (const d of DARK) {
    const r = rule(d.css, d.sel)
    assert.ok(r, `a dark-mode rule for ${d.what}`)
    assert.match(r.background, /^#[0-9a-f]{6}$/i, `${d.what} has a solid fill`)
    assert.match(r.color, /^#[0-9a-f]{6}$/i, `${d.what} has a text colour`)
    const c = contrast(r.color, r.background)
    assert.ok(c >= 4.5, `${d.what}: contrast ${c.toFixed(2)} is below 4.5:1`)
  }
})

test('light mode keeps its chips as they were', () => {
  assert.deepEqual(rule(styles, '.scope')?.background, 'var(--teal-soft)')
  assert.deepEqual(rule(styles, '.scope')?.color, 'var(--teal-2)')
  assert.deepEqual(rule(styles, '.popover.menu .look-pick button.look-opt.on')?.background, 'var(--teal-soft)')
  assert.deepEqual(rule(home, ':is(html, html.dark) .hd .att-link')?.background, 'var(--select-soft)')
  // Home's greeting band keeps its own white chip in both modes: the dark rule above is wrapped in :where() so it is no stronger
  assert.deepEqual(rule(home, '.hd .hd-head .scope')?.color, '#fff')
})

test('the contrast helper agrees with known WCAG values', () => {
  assert.equal(contrast('#000000', '#ffffff').toFixed(1), '21.0')
  assert.ok(contrast('#777777', '#ffffff') < 4.5)
})
