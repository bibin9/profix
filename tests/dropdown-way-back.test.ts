// 1 Jan: every dropdown can go back to "All …", to its blank line or to the choice it started with (components/SelectSearch).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isBlankLine, wayBack } from '../src/lib/selectKeys'

const rows = (...v: string[]) => v.map(value => ({ value, label: value, disabled: false, pinned: value === '__new__' }))

test('a list with All or a blank line first goes back to it', () => {
  assert.equal(wayBack(rows('all', 'dxb', 'shj'), 'shj', 'dxb')?.value, 'all')
  assert.equal(wayBack(rows('', '__new__', 'c1', 'c2'), 'c2', 'c1')?.value, '')
})
test('a list without one goes back to what it started on', () => {
  assert.equal(wayBack(rows('30', '60', '90'), '30', '90')?.value, '90')
  assert.equal(wayBack(rows('30', '60', '90'), '30'), undefined)
})
test('the default a screen names comes first', () => {
  assert.equal(wayBack(rows('', 'a', 'b'), 'a', '', 'b')?.value, 'b')
  assert.equal(wayBack(rows('x', 'y', 'z'), 'y', 'y', 'gone'), undefined, 'a default that is not in the list is passed over')
})
test('nothing is offered when it is there already, on a list of two, or on a line that cannot be picked', () => {
  assert.equal(wayBack(rows('all', 'dxb', 'shj'), 'all'), undefined)
  assert.equal(wayBack(rows('y', 'n'), 'n', 'y'), undefined)
  const r = rows('*', 'a', 'b', 'c'); r[0]!.disabled = true
  assert.equal(wayBack(r, 'a', '*'), undefined)
})
test('a line that says nothing is cleared, a named one is gone back to', () => {
  for (const label of ['', 'Choose…', '—']) assert.ok(isBlankLine({ value: '', label }))
  for (const label of ['All customers', 'Not set']) assert.ok(!isBlankLine({ value: '', label }))
})
test('no dropdown drops its blank line once something is picked', () => {
  const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(d, e.name)) : e.name.endsWith('.tsx') ? [join(d, e.name)] : [])
  // {!value && <option value="">…}: the line goes as soon as a value is picked, so the choice cannot be taken back
  const gone = files('src').flatMap(f => [...readFileSync(f, 'utf8').matchAll(/value=\{([\w.]+)\}(?:(?!<\/?(?:select|MasterSelect|WrapSelect)\b)[\s\S])*?\{!([\w.]+) && <option value=""/g)].filter(m => m[1] === m[2]).map(m => `${f}: ${m[1]}`))
  assert.deepEqual(gone, [])
})
