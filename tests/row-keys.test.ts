/* 28 Dec: a digit typed in the quantity box of Find items went to the search box, because the row took the key. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { keyIsForControl } from '../src/lib/rowKeys'

const el = (tagName: string, type?: string) => ({ tagName, type }) as unknown as EventTarget

test('a key typed in a box, a dropdown or on a button inside a row is not the row\'s', () => {
  for (const k of ['2', '.', '-', '+', 'Backspace', 'Enter', ' ']) assert.equal(keyIsForControl(el('INPUT', 'number'), k), true, k)
  for (const k of ['b', 'ArrowDown', 'Enter']) assert.equal(keyIsForControl(el('SELECT'), k), true, k)
  assert.equal(keyIsForControl(el('BUTTON'), 'Enter'), true)
  assert.equal(keyIsForControl(el('BUTTON'), ' '), true)
})

test('the row keeps its own keys: arrows from the quantity box, and every key on the row or its tick box', () => {
  assert.equal(keyIsForControl(el('INPUT', 'number'), 'ArrowDown'), false)
  assert.equal(keyIsForControl(el('INPUT', 'checkbox'), 'k'), false)
  assert.equal(keyIsForControl(el('BUTTON'), 'k'), false)
  for (const k of ['k', 'Enter', ' ', 'ArrowUp']) assert.equal(keyIsForControl(el('DIV'), k), false, k)
})

test('rows that open on Enter do so only for Enter on the row itself', () => {
  for (const f of ['src/components/DataTable.tsx', 'src/pages/Pipeline.tsx']) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
    assert.match(src, /e\.key === 'Enter' && e\.target === e\.currentTarget/, f)
  }
})
