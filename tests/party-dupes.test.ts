import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findPartyDupes, phoneKey } from '../src/lib/partyDupes'
import type { Party } from '../src/lib/types'

const p = (id: string, x: Partial<Party>): Party => ({ id, code: id.toUpperCase(), name: id, contact: '', phone: '', email: '', city: 'Dubai', trn: '', creditDays: 30, ...x })
const list = [
  p('c-001', { name: 'Gulf Tide', trn: '100987654300003', phone: '+971 50 123 4567', email: 'Accounts@GulfTide.ae' }),
  p('c-002', { name: 'Old twin A', trn: '100777666500003' }),
  p('c-003', { name: 'Old twin B', trn: '100777666500003' }),
]

test('the same TRN on another record stops a new one, with spaces taken out', () => {
  assert.equal(findPartyDupes(list, { trn: '100 987 654 300 003', phone: '', email: '' }).trn?.id, 'c-001')
  assert.equal(findPartyDupes(list, { trn: '100111222300003', phone: '', email: '' }).trn, undefined)
  assert.equal(findPartyDupes(list, { trn: '', phone: '', email: '' }).trn, undefined)
})

test('a phone matches however it is written; an email ignores case and spaces', () => {
  assert.equal(phoneKey('050-1234567'), phoneKey('+971501234567'))
  assert.equal(findPartyDupes(list, { trn: '', phone: '050 123 4567', email: '' }).phone?.id, 'c-001')
  assert.equal(findPartyDupes(list, { trn: '', phone: '', email: '  accounts@gulftide.AE ' }).email?.id, 'c-001')
  assert.equal(phoneKey('123'), '', 'too short to compare')
  assert.equal(findPartyDupes(list, { trn: '', phone: '123', email: '' }).phone, undefined)
})

test('a record is never its own duplicate, and an unchanged TRN that was already shared does not block an edit', () => {
  const own = list[0]!
  assert.deepEqual(findPartyDupes(list, own, own), { trn: undefined, phone: undefined, email: undefined })
  const b = list[2]!
  assert.equal(findPartyDupes(list, b, b).trn, undefined)
  // changing it to one that is taken is caught
  assert.equal(findPartyDupes(list, { ...b, trn: '100987654300003' }, b).trn?.id, 'c-001')
})
