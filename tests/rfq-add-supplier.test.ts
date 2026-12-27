import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRFQ, recordOffer, addRfqSuppliers, cancelRFQ, compareRFQ } from '../src/lib/buying.ts'
import { seedData } from '../src/lib/seed.ts'

test('demo books: a supplier added to an open request keeps the others\' prices; a cancelled one takes none', () => {
  const d = seedData(), [a, b, c] = d.suppliers.map(s => s.id), sku = d.items[0]!.sku
  const r = createRFQ(d, { wh: d.warehouses[0]!.id, supplierIds: [a!, b!], lines: [{ sku, qty: 5 }] }, 'u2')
  recordOffer(d, r.id, { supplierId: a!, sku, price: 10, leadDays: 3 }, 'u2')
  addRfqSuppliers(d, r.id, [c!, a!], 'u2')
  assert.deepEqual(r.supplierIds, [a, b, c])
  assert.equal(compareRFQ(d, r).best, a)
  assert.throws(() => addRfqSuppliers(d, r.id, [c!], 'u2'))
  cancelRFQ(d, r.id, 'u2')
  assert.throws(() => addRfqSuppliers(d, r.id, [d.suppliers[3]!.id], 'u2'), /can no longer/)
})
