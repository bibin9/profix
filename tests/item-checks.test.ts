import { test } from 'node:test'
import assert from 'node:assert/strict'
import { itemChecks } from '../src/lib/itemChecks'

// UX review 11 Dec, problem 14: a data check on items, pointing at what to fix without changing anything
test('list price 0 on stock items, category names written two ways, names in capitals', () => {
  const r = itemChecks([
    { sku: 'P1', name: 'A4 WHITE PAPAER', category: 'STATIONERY', price: 0 },
    { sku: 'P2', name: 'Pen blue', category: 'Stationery', price: 2 },
    { sku: 'L1', name: 'LED panel 12W', category: 'Lighting', price: 40 },
    { sku: 'S1', name: 'Installation', price: 0, kind: 'service' },
    { sku: 'X1', name: 'OLD STOCK ITEM', price: 0, inactive: true },
  ])
  assert.deepEqual(r.noPrice, ['P1'])
  assert.deepEqual(r.categoryClashes, [['STATIONERY', 'Stationery']])
  assert.deepEqual(r.shouting, ['P1'])
})
