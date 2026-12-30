/* Phone usability pass (27 Dec 2026): the company and branch pickers in the phone's top bar, CRM home's shortcuts, page
   headers with several buttons, module-home shortcuts with a long count, and the Back row on a 360 px phone. The layout
   itself is checked in the browser at 390 and 360 px (e2e-server/zzzzzz-phone-27dec.spec.ts); here the source is checked
   to keep every rule on a phone, so a computer and a tablet look exactly as before. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const css = read('src/phone-27dec.css').replace(/\/\*[\s\S]*?\*\//g, '')

/** the top-level blocks of a stylesheet: [prelude, body] */
function blocks(src: string): [string, string][] {
  const out: [string, string][] = []
  let depth = 0, start = 0, head = ''
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '{') { if (depth === 0) { head = src.slice(start, i).trim(); start = i + 1 } depth++ }
    else if (src[i] === '}') { depth--; if (depth === 0) { out.push([head, src.slice(start, i)]); start = i + 1 } }
  }
  return out
}

test('the phone styles load last, after Classic', () => {
  assert.match(read('src/App.tsx'), /import '\.\/classic\.css'\n\/\/ [^\n]*\nimport '\.\/phone-27dec\.css'\n/)
})

test('every rule is inside a phone-width media query and under .mobile-layout, so a computer and a tablet are untouched', () => {
  const top = blocks(css)
  assert.ok(top.length >= 3)
  for (const [head, body] of top) {
    const m = head.match(/^@media \(max-width: (\d+)px\)$/)
    assert.ok(m, `not a phone-width block: ${head}`)
    assert.ok(Number(m[1]) <= 760, `wider than a phone: ${head}`)
    const rules = blocks(body)
    assert.ok(rules.length > 0)
    for (const [sel] of rules) for (const one of sel.split(',')) assert.match(one.trim(), /^\.mobile-layout /, `not phone-only: ${one}`)
  }
})

test('top bar: the pickers take the row on Home, and two pickers get their own row beside no search', () => {
  assert.ok(css.includes('.mobile-layout .topbar:not(:has(> .search)) > .ctx { flex: 1 1 100%; }'))
  assert.ok(css.includes('.mobile-layout .topbar:has(> .ctx > .ctx-sel + .ctx-sel) > .ctx { flex: 1 1 100%; }'))
  assert.ok(css.includes('.mobile-layout .topbar:has(> .ctx > .ctx-sel + .ctx-sel) > .search { flex: 1 1 100%; }'))
})

test('CRM home: the shortcuts are two even columns, not a row that runs off the edge', () => {
  assert.match(css, /\.mobile-layout \.ws-crm \.ws-shorts \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);[^}]*overflow: visible;/)
})

test('page headers with three or more buttons: the main button first, every row filled', () => {
  assert.match(css, /\.page-actions:has\(> \.btn ~ \.btn ~ \.btn\):not\(:has\(> :not\(\.btn\)\)\) > \.btn-primary \{ order: -1; \}/)
  assert.match(css, /\.page-actions:has\(> \.btn ~ \.btn ~ \.btn\):not\(:has\(> :not\(\.btn\)\)\) > \.btn \{ flex: 1 1 auto;/)
})

test('module homes: a long count moves under its name, the arrow keeps to the end', () => {
  assert.ok(css.includes('.mobile-layout .ws-short { flex-wrap: wrap; row-gap: 4px; }'))
  assert.ok(css.includes('.mobile-layout .ws-short > svg:last-child { margin-inline-start: auto; }'))
})
