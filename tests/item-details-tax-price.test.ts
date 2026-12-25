import { test } from 'node:test'
import assert from 'node:assert/strict'
import { priceRate, withTax, withoutTax } from '../src/lib/priceTax'
import { itemFactsOf } from '../src/lib/itemFacts'
import { factsPrint } from '../src/lib/printDoc'
import type { Item } from '../src/lib/types'
import type { TaxCodeRow } from '../src/lib/taxCodes'

const it = { sku: 'LED-24', name: 'LED Panel 24W', brand: 'Philips', partNumber: 'LED-24', description: 'Cool white, 600 x 600' } as Item

test('10.00 with 5% tax is 9.5238 without it (shown 9.52, not 9.50), and comes back as 10.00', () => {
  assert.equal(withoutTax(10, 0.05), 9.5238)
  assert.equal(withoutTax(10, 0.05).toFixed(2), '9.52')
  assert.equal(withTax(9.5238, 0.05), 10)
  assert.equal(withTax(10, 0.05), 10.5)
})
test('every price typed with tax, to the fils, comes back the same', () => {
  for (let f = 1; f <= 200000; f += 7) { const p = f / 100; assert.equal(withTax(withoutTax(p, 0.05), 0.05), p) }
})
test('zero rated and reverse charge: the price is the same either way', () => {
  const codes = [{ code: 'SR', kind: 'standard', rate: '5' }, { code: 'ZR', kind: 'zero', rate: '0' }, { code: 'RC', kind: 'reverse', rate: '5' }] as unknown as TaxCodeRow[]
  assert.equal(priceRate(codes, 'RC'), 0)
  assert.equal(priceRate(null, 'RC'), 0)
  assert.equal(priceRate(codes, 'ZR'), 0)
  assert.equal(priceRate(codes, 'SR'), 0.05)
  assert.equal(withoutTax(10, 0), 10)
})
test('the description is the item master’s until the line has its own; the name repeated is none', () => {
  assert.equal(itemFactsOf(it).description, 'Cool white, 600 x 600')
  assert.equal(itemFactsOf(it, '').description, 'Cool white, 600 x 600')
  assert.equal(itemFactsOf(it, 'Warm white for the lobby').description, 'Warm white for the lobby')
  assert.equal(itemFactsOf(it, 'LED panel 24w').description, 'Cool white, 600 x 600')
  assert.equal(itemFactsOf(it).brand, 'Philips')
})
test('printed lines carry the brand and the line’s own description', () => {
  assert.match(factsPrint(it, 'Warm white for the lobby'), /Philips/)
  assert.match(factsPrint(it, 'Warm white for the lobby'), /Warm white for the lobby/)
  assert.doesNotMatch(factsPrint(it, 'Warm white for the lobby'), /Cool white/)
  assert.match(factsPrint(it), /Cool white/)
})
