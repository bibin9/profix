import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import * as React from 'react'

// the test runner compiles JSX to React.createElement
;(globalThis as { React?: unknown }).React = React
const { MoreCell } = await import('../src/components/MoreCell')

/* 27 Dec (client): "height is more between rows". One row height for every table; a list in a cell stays on one line.
   The heights themselves are measured in the browser: e2e-server/zzzzzz-row-height.spec.ts. */
const read = (p: string) => readFileSync(p, 'utf8')
const html = (list: string[]) => renderToStaticMarkup(React.createElement(MoreCell, { list, testid: 'x' }))

test('a list in a cell shows its first entry in full and keeps the rest one click away', () => {
  assert.match(html([]), /—/)
  const one = html(['LED Panel 12W × 3 PCS'])
  assert.match(one, /LED Panel 12W × 3 PCS/); assert.doesNotMatch(one, /<button/)
  // a name with a comma in it is one entry, and every entry is in the page (search, tests, printouts)
  const three = html(['Distribution Board 12 Way, wired × 1 PCS', 'Cable × 2 ROLL', 'Switch × 5 PCS'])
  assert.match(three, /\+2 more/); assert.match(three, /aria-expanded="false"/)
  for (const x of ['12 Way, wired × 1 PCS', 'Cable × 2 ROLL', 'Switch × 5 PCS']) assert.ok(three.includes(x), x)
})

test('the row-height styles load before Classic, only for a mouse, and print every entry', () => {
  assert.match(read('src/App.tsx'), /import '\.\/row-height\.css'\nimport '\.\/classic\.css'/)
  const css = read('src/row-height.css').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.match(css, /@media \(min-width: 761px\) and \(pointer: fine\)/)
  assert.match(css, /@media print \{[^@]*\.more-rest \{ display: inline; \}/)
  assert.doesNotMatch(css, /ellipsis/)
})

test('the registers no longer squeeze a customer or supplier name onto several lines', () => {
  const s = read('src/pages/ServerRegisters.tsx')
  assert.doesNotMatch(s, /key: 'party'[^}]*wrap: true/)
  assert.match(s, /key: 'next'[^\n]*<MoreCell/); assert.match(s, /key: 'source'[^\n]*<MoreCell/)
})
