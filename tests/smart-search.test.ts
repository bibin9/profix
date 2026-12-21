/* Smart search (21 Dec): a dropdown with nothing matching as typed offers the rows one typing slip away. Exact matches
 * are never mixed with guesses, and numbers and codes are never guessed at. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allNear, hayOf, typoDistance, wordNear } from '../src/lib/searchWords'

test('a slip is one swapped, missing, extra or wrong letter; longer words allow two', () => {
  assert.equal(typoDistance('cabel', 'cable', 1), 1)
  assert.equal(typoDistance('phillips', 'philips', 2), 1)
  assert.equal(typoDistance('lihgting', 'lighting', 2), 1)
  assert.ok(typoDistance('panel', 'toner', 1) > 1)
})

test('close matches: every word found or one slip away, and at least one needed the slip', () => {
  const h = hayOf('LED-12 · Philips LED Panel 12W Cool White Lighting')
  assert.equal(wordNear(h, 'phillips'), true)
  assert.equal(wordNear(h, 'pannel'), true)
  assert.equal(wordNear(h, 'whte'), true)
  assert.equal(wordNear(h, 'led-13'), false, 'a code is never guessed')
  assert.equal(wordNear(h, 'pen'), false, 'three letters or fewer are never guessed')
  assert.equal(allNear(h, ['phillips', 'panel']), true)
  assert.equal(allNear(h, ['philips', 'panel']), false, 'an exact match is not a close match')
  assert.equal(allNear(h, ['phillips', 'toner']), false, 'every word must be close')
  assert.equal(allNear(h, []), false)
})
