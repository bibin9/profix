import { test } from 'node:test'
import assert from 'node:assert/strict'
import { csvEscape } from '../src/lib/util'

test('security review S02: text that a spreadsheet would run as a formula is exported as text', () => {
  for (const s of ['=1+1', '+1+1', '-1+1', '@SUM(A1)', '\t=1', '\r=1', '  =HYPERLINK("x")', '+971 50 000 0000']) assert.ok(csvEscape(s).replace(/^"/, '').startsWith("'"), s)
  assert.equal(csvEscape('=1+1'), "'=1+1")
  assert.equal(csvEscape('=A1,B1'), `"'=A1,B1"`)
})

test('numbers, negative amounts and ordinary text are unchanged', () => {
  assert.equal(csvEscape(-12.5), '-12.5')
  assert.equal(csvEscape('-12.50'), '-12.50')
  assert.equal(csvEscape('+5'), '+5')
  assert.equal(csvEscape('Desert Rose Interiors'), 'Desert Rose Interiors')
  assert.equal(csvEscape('a, b'), '"a, b"')
  assert.equal(csvEscape(null), '')
})
