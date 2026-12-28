import test from 'node:test'
import assert from 'node:assert/strict'
import { byMouse, isRemoveKey, onTouch } from '../src/lib/gridKeys'
import { firstChange, LineHistory, undoKey } from '../src/lib/lineUndo'
import { LINE_KEYS } from '../src/components/GridKeys'
import { TALLY_KEYS } from '../src/components/TallyKeys'
import { AR } from '../src/lib/i18n'

const key = (k: string, m: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...m })

test('every key of the lines is explained in both languages', () => {
  for (const k of LINE_KEYS) assert.ok(AR[k.label], `no Arabic for "${k.label}"`)
  assert.ok(AR['Item for the new line'] && AR['Keys on a form, as well as the mouse'])
})

test('no key of the lines is already a shortcut of its own', () => {
  const taken = new Set(TALLY_KEYS.map(k => k.key.toLowerCase()))
  assert.deepEqual(LINE_KEYS.filter(k => taken.has(k.key.toLowerCase())).map(k => k.key), [])
  assert.equal(new Set(LINE_KEYS.map(k => k.key)).size, LINE_KEYS.length)
})

test('Ctrl+D (Cmd+D on a Mac) removes a line, and nothing close to it does', () => {
  assert.ok(isRemoveKey(key('d', { ctrlKey: true })) && isRemoveKey(key('D', { metaKey: true })))
  for (const k of [key('d'), key('d', { ctrlKey: true, shiftKey: true }), key('d', { ctrlKey: true, altKey: true }), key('e', { ctrlKey: true })]) assert.ok(!isRemoveKey(k))
})

test('without a screen nothing counts as touch or mouse', () => { assert.equal(onTouch(), false); assert.equal(byMouse(), false) })

test('undo and redo: typing in one box is one step, and a new change drops what could be redone', () => {
  const h = new LineHistory<number>()
  h.record([1], '0:qty'); h.record([12], '0:qty'); h.record([123], null) // typed 1, 12, 123; then a line added
  assert.deepEqual(h.undo([123, 5]), [123]); assert.deepEqual(h.undo([123]), [1]); assert.equal(h.undo([1]), undefined)
  assert.deepEqual(h.redo([1]), [123]); assert.deepEqual(h.redo([123]), [123, 5]); assert.equal(h.redo([123, 5]), undefined)
  h.undo([123, 5]); h.record([123], null); assert.equal(h.redo([9]), undefined)
  h.clear(); assert.equal(h.undo([9]), undefined)
  h.record([1], '0:qty'); h.close(); h.record([2], '0:qty'); assert.deepEqual(h.undo([3]), [2], 'the box was left in between: two steps')
})

test('the undo and redo keys, and the line they go to', () => {
  assert.equal(undoKey(key('z', { ctrlKey: true })), 'undo'); assert.equal(undoKey(key('Z', { metaKey: true, shiftKey: true })), 'redo'); assert.equal(undoKey(key('y', { ctrlKey: true })), 'redo')
  assert.equal(undoKey(key('z')), null); assert.equal(undoKey(key('z', { ctrlKey: true, altKey: true })), null)
  assert.equal(firstChange([{ a: 1 }, { a: 2 }], [{ a: 1 }, { a: 3 }]), 1); assert.equal(firstChange([1, 2], [1, 2]), 2)
})
