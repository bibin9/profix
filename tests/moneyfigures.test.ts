/* UAT review (11 Dec), money figures: one rule for each figure that showed differently on different screens. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { transferValue } from '../src/lib/moneyfigures'

test('1: a transfer shows what its journals posted, not today\'s average cost', () => {
  // server mode: the posted values come with the transfer
  assert.deepEqual(transferValue({ id: 't1', dispatch: { id: 'd', no: 'TRF-1', date: '2026-12-01', lines: [] }, value: { sent: 10, received: 3.33 } }, []), { sent: 10, received: 3.33 })
  // a draft has posted nothing
  assert.equal(transferValue({ id: 't2' }, []), null)
  // demo: from its own movements, each move rounded to the fils as it was posted
  const mv = [
    { docId: 't3', kind: 'TRANSFER_OUT' as const, qty: -3, unitCost: 3.3333 },
    { docId: 't3', kind: 'TRANSFER_IN' as const, qty: 1, unitCost: 3.3333 },
    { docId: 'other', kind: 'TRANSFER_OUT' as const, qty: -5, unitCost: 2 },
  ]
  assert.deepEqual(transferValue({ id: 't3', dispatch: { id: 'd', no: 'TRF-3', date: '2026-12-01', lines: [] } }, mv), { sent: 10, received: 3.33 })
})
