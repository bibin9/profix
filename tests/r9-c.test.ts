/* Round 9 (UAT retest, look and feel), helper C. Checked without a screen:
 * 1. phones up to 600px: a document panel's header is the title row and one subtitle line, the Document progress steps
 *    are one row of small steps that scrolls sideways, the footer's buttons share one row, and the long "Can't delete"
 *    note folds behind one short line; nothing of this applies to a computer;
 * 2. Page not found: the lower search box is the normal size and Home is a teal navigation button;
 * 3. Report library and report pages: figure tiles and chart cards are plain white with no coloured top edge, the title's
 *    accent bar is teal, and Recently opened and More filters are teal links (in dark mode too). */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setLang, t } from '../src/lib/i18n'

const read = (p: string) => readFileSync(p, 'utf8')
const noComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
/** The body of every @media block with this condition, joined. */
function media(css: string, cond: string): string {
  const src = noComments(css); let out = '', i = 0
  for (;;) {
    const at = src.indexOf(`@media ${cond}`, i)
    if (at < 0) return out
    let j = src.indexOf('{', at), depth = 0
    const start = j + 1
    for (; j < src.length; j++) { if (src[j] === '{') depth++; else if (src[j] === '}' && --depth === 0) break }
    out += src.slice(start, j) + '\n'; i = j + 1
  }
}
/** The stylesheet with its @media blocks taken out (what a computer sees without a width condition). */
function topLevel(css: string): string {
  const src = noComments(css); let out = '', i = 0
  for (;;) {
    const at = src.indexOf('@media', i)
    if (at < 0) return out + src.slice(i)
    out += src.slice(i, at)
    let j = src.indexOf('{', at), depth = 0
    for (; j < src.length; j++) { if (src[j] === '{') depth++; else if (src[j] === '}' && --depth === 0) break }
    i = j + 1
  }
}
/** The declarations of the last rule whose selector list holds exactly `sel`. */
function decl(css: string, sel: string): string {
  let last = ''
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const list: string[] = []; let depth = 0, cur = ''
    for (const c of m[1]) { if (c === '(') depth++; if (c === ')') depth--; if (c === ',' && !depth) { list.push(cur.trim()); cur = '' } else cur += c }
    list.push(cur.trim())
    if (list.includes(sel)) last = m[2].trim()
  }
  assert.ok(last, `no rule for ${sel}`)
  return last
}

const r9 = read('src/r9-look.css')
const phone = media(r9, '(max-width: 600px)')

/* ---------- 1. the document panel on a phone ---------- */
test('1: the round 9 sheet loads last, after design.css and r8-older.css', () => {
  const app = read('src/App.tsx')
  const at = (s: string) => app.indexOf(`import './${s}'`)
  assert.ok(at('r9-look.css') > at('r8-older.css') && at('r8-older.css') > at('design.css') && at('design.css') > 0)
})

test('1: every panel rule is inside the 600px phone block, so a computer sees no change', () => {
  assert.ok(phone.length > 200, 'the phone block is missing')
  const desk = topLevel(r9)
  for (const s of ['.drawer-head', '.drawer-sub', '.doc-steps', '.ds-dot', '.chain-hint', '.drawer-foot', '.foot-capped']) assert.ok(!desk.includes(s), `${s} is styled outside the phone block`)
  // the fold's short line exists on a computer only as a hidden button
  assert.match(decl(desk, '.del-blocked .del-why-btn.link.small'), /display: none/)
})

test('1: the header is the title row and one subtitle line', () => {
  const h2 = decl(phone, '.drawer-head h2')
  assert.match(h2, /flex-wrap: nowrap/); assert.match(h2, /white-space: nowrap/); assert.match(h2, /overflow-x: auto/); assert.match(h2, /-webkit-line-clamp: unset/)
  const sub = decl(phone, '.drawer-sub')
  assert.match(sub, /white-space: nowrap/); assert.match(sub, /text-overflow: ellipsis/); assert.match(sub, /-webkit-line-clamp: unset/)
  assert.match(decl(phone, '.drawer-sub:has(> .scope-line)'), /flex-wrap: nowrap/, 'the Working in line shares the one line with the explanation')
})

// client, 26 Dec: the steps were cut off at the screen's edge; they now all fit, in equal columns, with nothing shortened
test('1: Document progress is one row of small steps that all fit the screen', () => {
  const ol = decl(phone, '.drawer .doc-steps')
  assert.match(ol, /display: grid; grid-template-columns: repeat\(var\(--steps\), minmax\(0, 1fr\)\)/); assert.doesNotMatch(ol, /overflow-x: auto/)
  assert.match(decl(phone, '.drawer .doc-steps li:not(:last-child)::after'), /display: block/, 'the line between steps is there')
  assert.match(decl(phone, '.drawer .ds-dot'), /width: 20px; height: 20px/)
  assert.match(decl(phone, '.drawer .doc-steps .ds-text'), /white-space: normal/)
  assert.doesNotMatch(decl(phone, '.drawer .doc-steps .ds-text small'), /ellipsis|nowrap/)
  assert.match(decl(phone, '.drawer .chain-hint'), /font-size: \.8em/)
  // the stepper itself is the shared one every document uses
  assert.match(read('src/components/ui.tsx'), /<ol className="doc-steps" aria-label=\{t\('Document progress'\)\}/)
})

test('1: the footer buttons are smaller and share one row; the main step stays widest; touch targets stay 44px', () => {
  assert.match(decl(phone, '.drawer-foot .btn'), /font-size: 14px/)
  assert.doesNotMatch(decl(phone, '.drawer-foot .btn'), /min-height/, 'the 44px touch height is kept')
  assert.match(decl(phone, '.drawer-foot:has(.foot-capped) .drawer-actions.foot-capped'), /flex-wrap: nowrap/)
  assert.match(decl(phone, '.drawer-foot:has(.foot-capped) .drawer-actions.foot-capped > .btn-primary'), /flex: 1 1 auto/)
  // the secondary steps still go under the existing More (FootActions), unchanged
  assert.match(read('src/drawers/common.tsx'), /data-testid="foot-more">More<\/Btn>/)
  // the phone nav bar is not touched
  assert.ok(!r9.includes('.mob-bar'))
})

test("1: the long Can't delete note folds behind one short line that opens it", () => {
  const src = read('src/components/DeleteRecord.tsx')
  assert.match(src, /const \[why, setWhy\] = useState\(false\)/)
  assert.match(src, /className="link small del-why-btn" aria-expanded=\{why\} onClick=\{\(\) => setWhy\(w => !w\)\} data-testid="rec-delete-why-btn">\{tx\(why \? 'Hide' : noEdit \? "Can't edit or delete\. Why\?" : "Can't delete\. Why\?"\)\}/)
  // both forms of the note (a few linked records, or many) carry the fold
  assert.equal([...src.matchAll(/<span className=\{cx\('del-blocked', why && 'del-why-open'\)\} data-testid="rec-delete-blocked">\s*\{whyBtn\}/g)].length, 2)
  // the reason, its links and Show list are all still there
  for (const id of ['rec-delete-why', 'rec-delete-instead', 'rec-delete-list']) assert.match(src, new RegExp(`data-testid="${id}"`))
  assert.match(decl(phone, '.del-blocked .del-why-btn.link.small'), /display: inline-flex/)
  assert.match(decl(phone, '.del-blocked .del-why-btn.link.small'), /min-height: 44px/)
  assert.match(decl(phone, '.del-blocked:not(.del-why-open) > :not(.del-why-btn)'), /display: none/)
  assert.match(decl(phone, '.del-blocked.del-why-open > .small:not(.del-why-btn)'), /display: block/)
  setLang('ar')
  try { for (const k of ["Can't delete. Why?", 'Hide']) assert.notEqual(t(k), k, k) } finally { setLang('en') }
})

/* ---------- 2. Page not found ---------- */
test('2: the lower search box is the normal size; Home is a teal navigation button, not the violet main action', () => {
  const nf = read('src/components/NotFound.tsx')
  assert.match(nf, /<button type="button" className="btn btn-nav" onClick=\{\(\) => navigate\(\{ module: 'reports' \}\)\} data-testid="not-found-home">/)
  assert.doesNotMatch(nf, /btn-primary/, 'no violet main button on the screen')
  const desk = topLevel(r9)
  const box = decl(desk, '.not-found .not-found-search .search')
  assert.match(box, /flex: 0 0 auto/, 'the column no longer stretches it to its 220px flex basis')
  assert.match(box, /height: 38px/, 'the top bar search height')
  const home = decl(desk, '.not-found .btn-nav')
  assert.match(home, /color: var\(--select-2\)/); assert.match(home, /border-color: var\(--select-line\)/); assert.match(home, /background: var\(--card\)/)
  assert.doesNotMatch(home, /--action|--primary/)
  // the top bar's own search keeps its size
  assert.match(read('src/styles.css'), /\.search \{ position: relative; flex: 1 1 220px;[^}]*height: 38px;/)
})

/* ---------- 3. Report library and report pages ---------- */
test('3: MIS and library figure tiles are plain white with no coloured top edge', () => {
  const css = topLevel(read('src/reports/mis/mis.css'))
  const m = decl(css, '.mis-metric')
  assert.match(m, /background: var\(--card\)/); assert.doesNotMatch(m, /--mis-panel/)
  assert.match(decl(css, '.mis-metric::before'), /content: none/)
  assert.ok(!/\.mis-metric::before \{[^}]*height: 3px/.test(css), 'no 3px coloured top edge left')
})

test('3: report figure tiles, summary tiles and chart panels are white with no coloured top edge', () => {
  const css = topLevel(read('src/reports/rx/rx.css'))
  const kpi = decl(css, '.rx .kpi:not(.kpi-rich)')
  assert.match(kpi, /background: var\(--card\)/); assert.match(kpi, /border-top: 1px solid var\(--line\)/)
  const rk = decl(css, '.rx-kpi:not(.rich)')
  assert.match(rk, /background: var\(--card\)/); assert.match(rk, /border-inline-start: 1px solid var\(--line\)/)
  for (const sel of ['.rx-panel-chart', '.rx-panel-ana', '.rx-panel-table']) {
    const d = decl(css, sel)
    assert.match(d, /background: var\(--card\)/, sel); assert.match(d, /border-color: var\(--line\)/, sel); assert.doesNotMatch(d, /inset 0 3px/, sel)
  }
  for (const sel of ['.rx .extra-card', '.rx .table-card']) assert.doesNotMatch(decl(css, sel), /inset 0 3px/, sel)
  // the one headline tile (design.css) and the filled tiles keep their fill
  assert.match(decl(css, '.rx-kpi.rich'), /linear-gradient/)
  assert.match(read('src/design.css'), /\.kpi:first-child:not\(\.kpi-rich\):not\(\.kpi-red\):not\(\.kpi-amber\) \{\s*--hl: var\(--teal\);/)
})

test('3: the report title accent bar is teal, and Recently opened and More filters are teal links (light and dark)', () => {
  assert.match(read('src/reports/mis/ReportHub.tsx'), /<ReportHead eyebrow="Reports" title="Report library" tone="teal"/)
  assert.match(read('src/reports/mis/Profitability.tsx'), /<ReportHead eyebrow="Profitability & Margins" title=\{view\.name\} tone="teal"/)
  for (const f of ['src/reports/mis/ReportHub.tsx', 'src/reports/mis/Profitability.tsx']) assert.doesNotMatch(read(f), /<ReportHead[^>]*tone="violet"/, f)
  const css = topLevel(read('src/reports/mis/mis.css'))
  for (const sel of ['.hub-aside li button', '.mis-more-btn']) {
    const d = decl(css, sel)
    assert.match(d, /color: var\(--select-2\)/, sel); assert.doesNotMatch(d, /--mis-primary/, sel)
  }
  // --select-2 follows the theme, also in dark mode; no dark-mode rule sets them back to violet
  assert.ok(!/html\.dark[^{]*(\.hub-aside|\.mis-more-btn)/.test(css))
  // the report builder button, the screen's one main action, keeps the primary colour
  assert.match(decl(css, '.mis-btn.primary'), /var\(--mis-primary\)/)
})
