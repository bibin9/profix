import { test } from 'node:test'
import assert from 'node:assert/strict'
import { serverSaleLines, serverPreview } from '../src/lib/server'

// the server's sum: net = round2(qty × unit price) − discount (AED), per line
const r2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100
const netOf = (ls: ReturnType<typeof serverSaleLines>) => r2(ls.reduce((t, l) => t + r2(Number(l.qty) * Number(l.unitPrice)) - Number(l.discount ?? 0), 0))

test('UAT F01: a 10% line discount is sent as its AED amount, so the saved invoice equals the preview (2 × 38 less 10% = 68.40)', () => {
  const ls = serverSaleLines([{ sku: 'LED-12', qty: 2, list: 38, disc: 10 }])
  assert.deepEqual(ls, [{ sku: 'LED-12', qty: '2', unitPrice: '38', discount: '7.6' }])
  assert.equal(netOf(ls), 68.40)
  assert.equal(r2(netOf(ls) * 1.05), 71.82)
})

test('line discounts and a document discount: the saved lines add up to the preview net to the fil', () => {
  const lines = [{ sku: 'A', qty: 3, list: 12.35, disc: 7.5 }, { sku: 'B', qty: 7, list: 4.99 }, { sku: 'C', qty: 1, list: 199, disc: 12 }]
  const afterLine = lines.reduce((t, l) => t + l.qty * l.list * (1 - (l.disc ?? 0) / 100), 0)
  const doc = 13.37
  const preview = r2(lines.reduce((t, l) => t + l.qty * l.list * (1 - (l.disc ?? 0) / 100) * ((afterLine - doc) / afterLine), 0))
  const ls = serverSaleLines(lines, doc)
  assert.equal(netOf(ls), preview)
  assert.ok(ls.every(l => Number(l.discount ?? 0) >= 0), 'no negative discount')
  assert.equal(ls[1]!.unitPrice, '4.99', 'the unit price stays the list price')
})

test('no discount: nothing extra is sent', () => {
  assert.deepEqual(serverSaleLines([{ sku: 'A', qty: 4, list: 22 }]), [{ sku: 'A', qty: '4', unitPrice: '22' }])
})

// the screen preview mirrors the server's own sum (the same hand-worked cases as server/tests/sales-discounts.test.ts)
test('preview = server: 2 × 38 less 10% → net 68.40, VAT 3.42', () => {
  assert.deepEqual(serverPreview([{ sku: 'A', qty: 2, list: 38, disc: 10 }]), { net: 68.40, vat: 3.42 })
})
test('preview = server at rounding boundaries: 3 × 3.335 less 12.5% → net 8.76, VAT 0.44', () => {
  assert.deepEqual(serverPreview([{ sku: 'A', qty: 3, list: 3.335, disc: 12.5 }]), { net: 8.76, vat: 0.44 })
})
test('preview = server with a document discount: fils left on the last line', () => {
  assert.deepEqual(serverPreview([{ sku: 'A', qty: 1, list: 33.33 }, { sku: 'B', qty: 1, list: 33.33 }, { sku: 'C', qty: 1, list: 33.34 }], 10), { net: 90, vat: 4.5 })
  assert.deepEqual(serverPreview([{ sku: 'A', qty: 4, list: 25, disc: 15 }, { sku: 'B', qty: 1, list: 15 }], 5), { net: 95, vat: 4.75 })
})
