import { test } from 'node:test'
import assert from 'node:assert/strict'
import { offerShowAll, startTab } from '../src/lib/startTab'

const counts = (m: Record<string, number>) => (t: string) => m[t] ?? 0
const ENQ = ['Open', 'Quoted', 'Lost', 'All'] as const

test('a list opens on its default tab when that tab has records', () => {
  assert.equal(startTab('Open', ENQ, counts({ Open: 2, Quoted: 1, All: 3 })), 'Open')
})

test('an empty default tab gives way to the first tab, in the order shown, that has records', () => {
  // UAT review 11 Dec: Enquiries opened on Open, 0 of 4
  assert.equal(startTab('Open', ENQ, counts({ Quoted: 3, Lost: 1, All: 4 })), 'Quoted')
  assert.equal(startTab('Open', ENQ, counts({ Lost: 1, All: 1 })), 'Lost')
  // Quotations: the default (Sent) sits in the middle; earlier tabs come first
  assert.equal(startTab('Sent', ['Draft', 'Awaiting approval', 'Sent', 'Accepted', 'All'], counts({ Accepted: 2, Draft: 1, All: 3 })), 'Draft')
  // only All has records (a status outside the named tabs)
  assert.equal(startTab('Open', ['Open', 'Paid', 'All'], counts({ All: 5 })), 'All')
})

test('every tab empty: the default tab stays, so the list shows its own empty state', () => {
  assert.equal(startTab('Open', ENQ, counts({})), 'Open')
})

test('a tab with nothing in it offers Show all; the All tab and a list without one do not (retest review 11 Dec)', () => {
  assert.equal(offerShowAll('Lost', ENQ, 0), true)
  assert.equal(offerShowAll('Lost', ENQ, 2), false)
  assert.equal(offerShowAll('All', ENQ, 0), false)
  assert.equal(offerShowAll('Open', ['Open', 'Closed'], 0), false)
})
