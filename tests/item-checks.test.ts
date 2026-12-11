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

// second review, problem 20: an item filed under a category its name does not belong to
test('an item whose name matches another category is pointed at, with that category', async () => {
  const { itemChecks, itemAttention } = await import('../src/lib/itemChecks')
  const items = [
    { sku: 'P1', name: 'A4 Copy Paper 80gsm', category: 'Stationery', price: 20 },
    { sku: 'P2', name: 'A3 Copy Paper 80gsm', category: 'Stationery', price: 30 },
    { sku: 'L1', name: 'LED Panel 600', category: 'Lighting', price: 90 },
    { sku: 'L2', name: 'LED Bulb 12W', category: 'Lighting', price: 9 },
    { sku: 'DA4', name: 'A4 Paper Double', category: 'Lighting', price: 0 },
  ]
  assert.deepEqual(itemChecks(items).oddCategory, [{ sku: 'DA4', category: 'Lighting', looksLike: 'Stationery' }])
  const att = itemAttention(items[4], items)
  assert.equal(att.length, 2)
  assert.match(att[0], /No list price/)
  assert.match(att[1], /filed under Lighting.*Stationery/)
  assert.deepEqual(itemAttention(items[0], items), [])
})
