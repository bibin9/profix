/** Paging and search on the new screens (23 Dec request): one search for every list. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h } from 'react'
import { hasWords, nodeText, rowMatcher, searchWords } from '../src/lib/rowSearch'
import type { Col, Row } from '../src/components/DataTable'

const cols: Col[] = [
  { key: 'no', label: 'No.' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'party', label: 'Customer' }, { key: 'amount', label: 'Amount', type: 'aed' },
  { key: 'share', label: 'Share', type: 'pct' }, { key: 'state', label: 'Status', render: r => h('span', { className: 'badge' }, r.state === 'upcoming' ? 'Starts later' : 'Running') },
]
const row: Row = { _id: 'b7f0c1d2-1111-4222-8333-444455556666', customerId: 'cus-0099', ref: '0a1b2c3d-1111-4222-8333-444455557777', no: 'DN-0042', date: '2026-12-03', party: 'Al Majaz Electrical Works', amount: 1250.5, share: 0.25, state: 'upcoming' }
const finds = (q: string) => rowMatcher(cols, q)(row)

test('text anywhere in the name, several words in any order', () => {
  for (const q of ['majaz', 'works majaz', 'ELECTR', 'al majaz', '0042 works', '']) assert.equal(finds(q), true, q)
  assert.equal(finds('majaz trading'), false)
})
test('what is on the screen is found: amounts, dates, percentages and the words of a status', () => {
  for (const q of ['1,250.50', '1250.50', '1250.5', '03 dec', 'dec 2026', '2026-12-03', '25.0%', 'starts later', 'majaz 1,250']) assert.equal(finds(q), true, q)
})
test('internal ids are not searched', () => {
  for (const q of ['b7f0', '0099', '8333', '0a1b']) assert.equal(finds(q), false, q)
})
test('a button on the row is not part of the record; a link is', () => {
  assert.equal(nodeText(h('button', { onClick: () => undefined }, 'Approve')).trim(), '')
  assert.equal(nodeText(h('button', { className: 'link', onClick: () => undefined }, 'DN-0042')).trim(), 'DN-0042')
  assert.equal(hasWords('Stock Count B-12', searchWords('  count   b-12 ')), true)
})
