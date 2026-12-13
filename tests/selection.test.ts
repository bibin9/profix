/* Multi-select and bulk actions (BRD v1.2: BR-62, BR-65, BR-66): the selection scope rules and draft line removal. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actingOn, outcomeLine, pageState, prune, removeLines, restoreLines, setMany, toggle, togglePage } from '../src/lib/selection'
import { AR } from '../src/lib/i18n'
import { SELECTION_AR } from '../src/lib/i18n-selection'

test('the header box reads none, some or all of the page shown, and ticks or clears only that page', () => {
  const page = ['a', 'b', 'c']
  assert.equal(pageState(new Set(), page), 'none')
  assert.equal(pageState(new Set(['b']), page), 'some')
  assert.equal(pageState(new Set(page), page), 'all')
  assert.equal(pageState(new Set(['a']), []), 'none', 'an empty page is never "all"')
  // ticking the page keeps rows ticked on other pages
  const s = togglePage(new Set(['z']), page)
  assert.deepEqual([...s].sort(), ['a', 'b', 'c', 'z'])
  // a wholly ticked page is cleared, other pages untouched
  assert.deepEqual([...togglePage(s, page)], ['z'])
  // a partly ticked page becomes wholly ticked (not cleared)
  assert.deepEqual([...togglePage(new Set(['a']), page)].sort(), ['a', 'b', 'c'])
})

test('toggle and setMany change only the rows named', () => {
  assert.deepEqual([...toggle(new Set(['a']), 'b')].sort(), ['a', 'b'])
  assert.deepEqual([...toggle(new Set(['a', 'b']), 'a')], ['b'])
  assert.deepEqual([...setMany(new Set(['a', 'b']), ['b', 'c'], false)], ['a'])
})

test('a bulk action acts only on ticked rows the filters show; hidden ticked rows are counted and left alone', () => {
  const rows = [{ _id: 'a' }, { _id: 'b' }, { _id: 'c' }]
  const r = actingOn(new Set(['a', 'c', 'gone-from-view']), rows)
  assert.deepEqual(r.rows.map(x => x._id), ['a', 'c'])
  assert.equal(r.hidden, 1)
  assert.equal(actingOn(new Set(), rows).rows.length, 0, 'an empty selection acts on nothing')
})

test('ids that no longer exist drop out; an unchanged selection is the same set', () => {
  const s = new Set(['a', 'b'])
  assert.equal(prune(s, () => true), s)
  assert.deepEqual([...prune(s, id => id === 'a')], ['a'])
})

test('removing ticked draft lines keeps the others in order, and Undo puts each back in its place', () => {
  const lines = [{ sku: 'A', qty: 1 }, { sku: 'B', qty: 2 }, { sku: 'C', qty: 3 }, { sku: 'D', qty: 4 }]
  // noncontiguous rows
  const { kept, removed } = removeLines(lines, l => l.sku === 'B' || l.sku === 'D')
  assert.deepEqual(kept.map(l => l.sku), ['A', 'C'])
  assert.deepEqual(removed.map(r => r.at), [1, 3])
  assert.deepEqual(restoreLines(kept, removed, l => l.sku), lines)
  // a line added back meanwhile is not doubled: the one on the document stays
  const meanwhile = [...kept, { sku: 'B', qty: 9 }]
  assert.deepEqual(restoreLines(meanwhile, removed, l => l.sku).map(l => `${l.sku}${l.qty}`), ['A1', 'C3', 'B9', 'D4'])
  // select all: nothing kept, everything back on undo
  const all = removeLines(lines, () => true)
  assert.equal(all.kept.length, 0)
  assert.deepEqual(restoreLines(all.kept, all.removed, l => l.sku), lines)
})

test('the outcome of a bulk action names what worked and what was refused', () => {
  assert.equal(outcomeLine([{ id: '1', ok: true }, { id: '2', ok: true }], 'deleted'), '2 records deleted.')
  assert.equal(outcomeLine([{ id: '1', ok: true }, { id: '2', ok: false, error: 'x' }], 'deleted'), '1 record deleted; 1 refused.')
  assert.equal(outcomeLine([{ id: '2', ok: false, error: 'x' }], 'deleted'), 'Nothing was deleted: 1 record was refused.')
})

test('every new selection label has Arabic', () => {
  for (const k of Object.keys(SELECTION_AR)) assert.ok(AR[k], `Arabic for "${k}"`)
})
