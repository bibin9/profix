import assert from 'node:assert/strict'
import { test } from 'node:test'
import { popPlace } from '../src/lib/calendar'

const pop = { width: 272, height: 300 }, win = { width: 1440, height: 900 }
test('the calendar opens under its date box when there is room, and above it in the bar at the bottom', () => {
  assert.deepEqual(popPlace({ left: 100, right: 250, top: 200, bottom: 236 }, pop, win), { left: 100, top: 242 })
  assert.deepEqual(popPlace({ left: 100, right: 250, top: 850, bottom: 886 }, pop, win), { left: 100, top: 544 })
})
test('it never passes an edge: at the right, in Arabic, and in a window too low for either side', () => {
  assert.equal(popPlace({ left: 1380, right: 1430, top: 200, bottom: 236 }, pop, win).left, 1160)
  assert.equal(popPlace({ left: 20, right: 170, top: 200, bottom: 236 }, pop, win, true).left, 8)
  assert.deepEqual(popPlace({ left: 20, right: 170, top: 200, bottom: 236 }, pop, { width: 1440, height: 400 }), { left: 20, top: 92 })
})
