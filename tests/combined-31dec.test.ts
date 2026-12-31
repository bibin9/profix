import test from 'node:test'
import assert from 'node:assert/strict'
import { countLine } from '../src/reports/outTable'
import { countedRows } from '../src/components/tableCount'

// 31 Dec, the combined check: a report with one group read "3 records in 1 groups", and its total counted the headings
test('the count of a report says one group or several', () => {
  assert.equal(countLine('3 records'), '3 records')
  assert.equal(countLine('3 records', 1), '3 records in 1 group')
  assert.equal(countLine('3 records', 2), '3 records in 2 groups')
})
test('a total counts the records, not the headings and subtotals between them', () => {
  const r = (_id: string, _kind?: string) => ({ _id, _kind })
  assert.equal(countedRows([r('h', 'head'), r('1', 'row'), r('2', 'row'), r('3', 'row'), r('s', 'sub')]), 3)
  assert.equal(countedRows([r('a', 'leaf'), r('b', 'leaf'), r('s', 'sub')]), 2)
  assert.equal(countedRows([r('1'), r('2')]), 2)
  // a purchase register marks bills and returns in the same place: each is a record
  assert.equal(countedRows([r('1', 'bill'), r('2', 'return')]), 2)
})
