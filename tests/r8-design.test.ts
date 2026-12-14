/* Round 8 design review: one solid headline tile per report; the chosen report in the side lists is teal; chart cards are
 * calm cards without a coloured top edge or tint; Home's Needs attention actions are quiet teal links; bars with no status
 * meaning are teal, not blue; the item panel's Edit item is a standard secondary button; the trend chart fills its card;
 * dark mode for the attention icon tiles and the search field. Every figure, button and route stays as it was. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { headlineId, oneHeadline } from '../src/lib/headline'

const read = (p: string) => readFileSync(p, 'utf8')
const noComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
/** The stylesheet without its print blocks: the screen look is what the review is about. */
function screenOnly(css: string): string {
  let out = '', i = 0
  for (;;) {
    const at = css.indexOf('@media print', i)
    if (at < 0) return out + css.slice(i)
    out += css.slice(i, at)
    let j = css.indexOf('{', at), depth = 0
    for (; j < css.length; j++) { if (css[j] === '{') depth++; else if (css[j] === '}' && --depth === 0) break }
    i = j + 1
  }
}
/** A selector list split at its top-level commas (not the commas inside :is() or :not()). */
function selectors(list: string): string[] {
  const out: string[] = []; let depth = 0, cur = ''
  for (const c of list) { if (c === '(') depth++; if (c === ')') depth--; if (c === ',' && !depth) { out.push(cur.trim()); cur = '' } else cur += c }
  return [...out, cur.trim()]
}
/** The declarations of every screen rule whose selector list holds exactly `sel`, last rule last. */
function decls(css: string, sel: string): string[] {
  const out: string[] = []
  for (const m of screenOnly(noComments(css)).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (selectors(m[1]).includes(sel)) out.push(m[2].trim())
  }
  return out
}
const lastDecl = (css: string, sel: string) => { const d = decls(css, sel); assert.ok(d.length, `no rule for ${sel}`); return d[d.length - 1] }

/* ---------- 1. one headline tile per report ---------- */
test('the headline is the preferred figure the report shows, otherwise its first figure', () => {
  assert.equal(headlineId(['revenue', 'cogs', 'margin', 'count']), 'revenue')
  assert.equal(headlineId(['m-net', 'm-cogs', 'm-gp'], ['m-gp']), 'm-gp')
  assert.equal(headlineId(['m-net', 'm-cogs'], ['m-gp']), 'm-net', 'a preferred figure the report does not show is skipped')
  assert.equal(headlineId([]), undefined)
})

test('exactly one tile is filled; every figure is kept in its order', () => {
  // Sales & Gross Margin: revenue, cost of goods sold, gross margin and the row count; two were filled before round 8
  const tiles = [{ id: 'revenue', rich: true, value: '1.2M' }, { id: 'cogs', rich: true, value: '0.8M' }, { id: 'margin', rich: false, value: '0.4M' }, { id: 'count', rich: false, value: '42' }]
  const out = oneHeadline(tiles)
  assert.deepEqual(out.map(t => t.id), ['revenue', 'cogs', 'margin', 'count'])
  assert.deepEqual(out.map(t => t.value), ['1.2M', '0.8M', '0.4M', '42'])
  assert.deepEqual(out.filter(t => t.rich).map(t => t.id), ['revenue'])
  assert.deepEqual(oneHeadline(tiles, ['margin']).filter(t => t.rich).map(t => t.id), ['margin'])
  assert.deepEqual(oneHeadline([]), [])
  assert.equal(tiles[0].rich && tiles[1].rich, true, 'the input list is not changed')
})

test('the standard reports, Sales Reports and the report builder fill one tile, not two', () => {
  for (const f of ['src/reports/ReportView.tsx', 'src/reports/rx/ReportViz.tsx']) {
    const src = read(f)
    assert.match(src, /oneHeadline\(/, `${f} picks one headline`)
    assert.doesNotMatch(src, /rich: i < 2/, `${f} no longer fills the first two tiles`)
  }
})

test('every Profitability and Executive MIS figure strip has one filled tile: gross profit on the gross-profit views', () => {
  const strips = (src: string) => [...src.matchAll(/<div className="mis-metrics"[\s\S]*?\n\s*<\/div>/g)].map(m => m[0])
  const filled = (block: string) => [...block.matchAll(/<Metric\b[^\n]*?\srich\s*\/?>/g)].map(m => (m[0].match(/testid="([^"]+)"/) ?? [])[1])
  const all = [...strips(read('src/reports/mis/Profitability.tsx')), ...strips(read('src/reports/mis/ExecutiveMis.tsx'))]
  assert.ok(all.length >= 3)
  for (const b of all) assert.ok(filled(b).length <= 1, `at most one filled tile in:\n${b.slice(0, 200)}`)
  const strip = (id: string) => { const b = all.find(x => x.includes(`testid="${id}"`)); assert.ok(b, id); return b! }
  assert.deepEqual(filled(strip('m-gp')), ['m-gp'], 'Item gross profit and the other gross-profit views lead with gross profit')
  assert.deepEqual(filled(strip('m-rev')), ['m-rev'], 'the profit and loss leads with revenue')
  assert.deepEqual(filled(strip('exec-net-sales')), ['exec-net-sales'], 'Executive MIS leads with net sales')
  // the quiet tiles keep their figures
  for (const id of ['m-net', 'm-cogs', 'm-margin', 'm-markup', 'm-uncosted']) assert.match(strip('m-gp'), new RegExp(`testid="${id}"`))
  for (const id of ['exec-cogs', 'exec-gp', 'exec-gm', 'exec-opex', 'exec-op', 'exec-net']) assert.match(strip('exec-net-sales'), new RegExp(`testid="${id}"`))
})

test('the report dashboards (Company Insights, the role dashboards, Dashboard) fill one tile per row of figures', () => {
  for (const f of ['src/reports/Insights.tsx', 'src/reports/RoleDash.tsx', 'src/reports/Overview.tsx']) {
    const rows = [...read(f).matchAll(/<div className=\{?[^>]*\bkpis\b[\s\S]*?\n\s*<\/div>/g)].map(m => m[0])
    assert.ok(rows.length, `${f} has a row of figures`)
    for (const r of rows) assert.ok([...r.matchAll(/<Kpi rich=/g)].length <= 1, `${f}: at most one filled tile in\n${r.slice(0, 160)}`)
  }
  assert.match(read('src/reports/Insights.tsx'), /<Kpi rich="blue" testid="ins-sales"/, 'Insights keeps sales as its headline')
  assert.match(read('src/reports/Insights.tsx'), /<Kpi testid="ins-margin"/)
})

/* ---------- 2. the chosen report is teal ---------- */
test('the chosen report and the chosen library area are the teal selection colour, not violet or navy', () => {
  const css = read('src/reports/mis/mis.css')
  const view = lastDecl(css, ".mis-views button[aria-current='page']")
  assert.match(view, /var\(--select-soft\)/); assert.match(view, /var\(--select-2\)/); assert.doesNotMatch(view, /--mis-primary/)
  assert.match(lastDecl(css, "[dir='rtl'] .mis-views button[aria-current='page']"), /inset -3px 0 0 var\(--select\)/, 'the marker sits on the start side in Arabic')
  const cat = lastDecl(css, ".hub-cat[aria-selected='true']")
  assert.match(cat, /var\(--select-soft\)/); assert.doesNotMatch(cat, /--mis-nav/)
  assert.match(lastDecl(css, "[dir='rtl'] .hub-cat[aria-selected='true']"), /inset -3px/)
})

/* ---------- 3. calm chart cards ---------- */
test('report chart cards are the standard card: no lavender tint and no coloured top edge', () => {
  const css = read('src/reports/rx/rx.css')
  for (const sel of ['.rx .chart-card', '.rx-panel-chart', '.rx .mis-chart']) {
    const d = lastDecl(css, sel)
    assert.match(d, /background: var\(--card\)/, `${sel} on the card surface`)
    assert.match(d, /border-color: var\(--line\)/, `${sel} with the card line`)
    assert.doesNotMatch(d, /inset 0 3px|--rx-chart|--rx-a-cost/, `${sel} has no tint or violet edge`)
  }
})

test('Home widgets drop the coloured top edge; a widget the user themed keeps it', () => {
  const css = read('src/reports/home/home.css')
  assert.match(lastDecl(css, '.hd .hw:not(.hw-themed)::before'), /display: none/)
  // the white card itself is the shared one, in light and dark mode
  assert.match(lastDecl(css, ':is(html, html.dark) .hd .hw'), /background: var\(--card\)/)
})

/* ---------- 4. Needs attention actions ---------- */
test('the Needs attention actions are quiet teal links and still open the same thing', () => {
  const css = read('src/reports/home/home.css')
  const d = lastDecl(css, ':is(html, html.dark) .hd .att-act')
  assert.match(d, /background: transparent/); assert.match(d, /color: var\(--select-2\)/); assert.match(d, /border: 0/); assert.match(d, /text-decoration: underline/)
  assert.doesNotMatch(d, /--action/)
  // the last rule wins over the dark-mode one above it (same weight, later in the file)
  assert.ok(css.lastIndexOf(':is(html, html.dark) .hd .att-act {') > css.indexOf('html.dark .hd .att-act'), 'the link style comes after the older dark button style')
  assert.match(read('src/reports/home/HomeDash.tsx'), /<button type="button" className="att-act" onClick=\{a\.act\.run\}>/)
})

/* ---------- 5. bars with no status meaning ---------- */
test('stock by branch: fine stock is teal, below reorder level stays red', () => {
  const src = read('src/reports/charts/StockBranchChart.tsx')
  assert.doesNotMatch(src, /FC\.blue/)
  assert.match(src, /fill=\{d\.lowItems \? FC\.low : FC\.teal\}/)
  assert.match(src, /dataKey="ok"[^\n]*fill=\{FC\.teal\}/)
  assert.match(src, /dataKey="bad"[^\n]*fill=\{FC\.low\}/)
})

test('the 360 Money bar: not yet due is teal; the overdue steps keep amber and red', () => {
  const css = read('src/styles.css')
  const b0 = lastDecl(css, '.p360-seg.b0')
  assert.match(b0, /var\(--teal\)/); assert.doesNotMatch(b0, /--blue/)
  assert.match(lastDecl(css, '.p360-chip.b0 i'), /var\(--teal\)/)
  assert.match(lastDecl(css, '.p360-seg.b2'), /var\(--amber\)/)
  assert.match(lastDecl(css, '.p360-seg.b4'), /var\(--red\)/)
})

/* ---------- 6. Edit item ---------- */
test('the item panel Edit item is the standard secondary button and opens the item form', () => {
  const src = read('src/drawers/Docs.tsx')
  const line = src.split('\n').find(l => l.includes('>Edit item</Btn>'))
  assert.ok(line, 'the Edit item button is there')
  assert.doesNotMatch(line!, /variant="ghost"/)
  assert.match(line!, /openDrawer\(\{ kind: 'item-edit', sku \}\)/)
  // the default button has the border and padding of the other secondary buttons
  const btn = decls(read('src/styles.css'), '.btn').find(d => /padding/.test(d)) ?? ''
  assert.match(btn, /border: 1px solid var\(--line-strong\)/); assert.match(btn, /padding: 7px 13px/)
})

/* ---------- 7. the trend chart fills its card ---------- */
test('the Home sales trend chart grows with its card instead of leaving an empty band', () => {
  const home = read('src/reports/home/HomeDash.tsx')
  const trend = home.slice(home.indexOf('function TrendW'), home.indexOf('function', home.indexOf('function TrendW') + 10))
  assert.match(trend, /className="hw-chart hw-chart-fill"/)
  const css = read('src/reports/home/home.css')
  assert.match(lastDecl(css, '.hd .hw-body:has(> .hw-chart-fill)'), /display: flex; flex-direction: column/)
  assert.match(lastDecl(css, '.hd .hw-body > .hw-chart-fill'), /flex: 1 1 auto/)
})

/* ---------- 8. dark mode ---------- */
test('dark mode: the attention icon tiles take a dark tint and the search field has no lighter inner box', () => {
  const home = read('src/reports/home/home.css')
  const ic = lastDecl(home, 'html.dark .hd .att-icon')
  assert.match(ic, /color-mix\(in srgb, var\(--att\) 24%, var\(--card\)\)/)
  const css = read('src/styles.css')
  assert.match(lastDecl(css, 'html.dark .search input'), /background: none/)
  // it outweighs the general dark input rule
  assert.match(lastDecl(css, 'html.dark input'), /background: var\(--surface-2\)/)
})
