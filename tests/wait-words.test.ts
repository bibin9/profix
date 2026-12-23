import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changeWords, waitWords } from '../src/lib/waitWords'

test('waiting times in plain words: minutes, hours, days, working days', () => {
  const w = (h: number, day = 24) => waitWords(h, day)
  assert.deepEqual([w(0), w(1 / 60), w(0.5), w(1), w(1.4), w(47), w(48), w(60)], ['no wait', '1 minute', '30 minutes', '1 hour', '1 hour', '47 hours', '2 days', '3 days'])
  assert.deepEqual([w(17, 9), w(18, 9), w(90, 9)], ['17 hours', '2 working days', '10 working days'])
})
test('faster or slower only when both sides have enough documents, and small changes are called the same', () => {
  const f = (count: number, usual: number) => ({ count, usual })
  assert.equal(changeWords(f(2, 5), f(9, 50), 24), null); assert.equal(changeWords(f(9, 5), f(0, 0), 24), null)
  assert.deepEqual(changeWords(f(3, 10), f(3, 34), 24), { way: 'faster', text: '24 hours faster than before' })
  assert.deepEqual(changeWords(f(3, 100), f(3, 28), 24), { way: 'slower', text: '3 days slower than before' })
  assert.equal(changeWords(f(3, 100), f(3, 95), 24)!.way, 'same')
})
