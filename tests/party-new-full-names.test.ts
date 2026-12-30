import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isLongName } from '../src/lib/util'
import { wrapName, mostLines, charsIn } from '../src/reports/charts/WrapTick'

/* 20 Dec (client): "+ New" for customers and suppliers on every document, and their names shown in full on every screen. */
const read = (p: string) => readFileSync(p, 'utf8')
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '')
const LONG = 'Al Mansoori Engineering and General Contracting Company LLC Jebel Ali Free Zone Branch'

test('a chart label keeps every word of a long name, only split onto lines', () => {
  for (const max of [8, 12, 19, 30, 200]) {
    const lines = wrapName(LONG, max)
    // every letter is kept, in order (a word longer than a line is broken across lines)
    assert.equal(lines.join('').replace(/ /g, ''), LONG.replace(/ /g, ''), `max ${max}`)
    if (max >= 12) assert.equal(lines.join(' '), LONG, `max ${max}: whole words`)
    assert.ok(lines.every(l => l.length <= Math.max(4, max)), `max ${max}: ${lines.join('|')}`)
    assert.ok(!lines.some(l => l.includes('…')))
  }
  // a single word longer than the line is broken, never dropped
  assert.equal(wrapName('Supercalifragilisticexpialidocious', 10).join(''), 'Supercalifragilisticexpialidocious')
  assert.deepEqual(wrapName('', 10), [''])
  assert.equal(mostLines(['Short', LONG], 150), wrapName(LONG, charsIn(150)).length)
  assert.equal(mostLines(['Dubai'], 150), 1)
})

test('no chart or Home list cuts a name with "…" any more', () => {
  for (const f of ['src/reports/home/HomeDash.tsx', 'src/reports/ReportView.tsx', 'src/reports/Builder.tsx', 'src/components/AskAnswer.tsx']) {
    const s = read(f)
    assert.doesNotMatch(s, /tickFormatter=\{\(v: string\) => (v|s)\.length > \d+/, f)
    assert.doesNotMatch(s, /tickFormatter=\{\(v: string\) => clip\(/, f)
  }
  assert.doesNotMatch(read('src/reports/home/HomeDash.tsx'), /clip\(i\.customer/)
})

test('"+ New customer / supplier" follows the company switch (BR-07) and the role; contacts and tasks keep it', () => {
  const ms = read('src/components/MasterSelect.tsx')
  assert.match(ms, /const pickOnly = !!k\.pickOnly && !!data\.company\.partyPickOnly/)
  assert.match(ms, /\(allowNew \|\| !pickOnly\) && canFn\(m, a\)/)
  const link = read('src/components/NewSupplierLink.tsx')
  assert.doesNotMatch(link, /PICK_ONLY = true/)
  assert.match(link, /data\.company\.partyPickOnly \|\| !can\('crm', 'create'\)/)
  const route = read('server/src/routes/company.ts')
  assert.match(route, /app\.put\('\/company\/party-new'[\s\S]{0,120}requirePerm\(p, 'settings', 'create'\)/)
  assert.match(read('src/pages/Settings.tsx'), /<PartyNewSetting \/>/)
})

test('the full-name styles load last and cover every place a name was cut', () => {
  assert.match(read('src/App.tsx'), /import '\.\/touch\.css'\nimport '\.\/full-names\.css'/)
  const css = noComments(read('src/full-names.css'))
  for (const sel of ['.rank-name', '.p360-top-name', '.dw-table .nm > span:first-child', '.dw-pick', '.hw-leg-name', '.rx-legend .nm', '.sa-row-t > span', '.att-link.att-link-full', '.rx-pie-legend .nm', '.drawer-sub:not(:has(> .scope-line))', '.party-title-name'])
    assert.ok(css.includes(sel), sel)
  assert.doesNotMatch(css, /text-overflow: ellipsis/)
})

test('30 Dec: long names wrap in lists, boxes and document details instead of being cut or pushing columns away', () => {
  const css = noComments(read('src/full-names.css'))
  for (const sel of ['.dt td.col-name', 'td.nm-cell', '.name-in-full', '.doc-facts > .df-long', 'select:is([data-rec-kind="customer"], [data-rec-kind="supplier"], [data-rec-kind="item"]'])
    assert.ok(css.includes(sel), sel)
  assert.ok(isLongName(LONG)); assert.ok(!isLongName('Gulf Spark LLC')); assert.ok(!isLongName('A'.repeat(60))); assert.ok(!isLongName(null))
  // no dropdown or chart that names an item, a customer or a supplier cuts the name to a number of letters
  for (const f of ['src/reports/dash/MyDashboards.tsx', 'src/reports/rx/ReportViz.tsx', 'src/reports/mis/charts.tsx', 'src/reports/charts/StockBranchChart.tsx', 'src/components/AskAnswer.tsx'])
    assert.doesNotMatch(read(f), /tickFormatter=\{\(?\w+(: string)?\)? => (short|clip)\(|clip: \d+|slice\(0, 18\)/, f)
})
