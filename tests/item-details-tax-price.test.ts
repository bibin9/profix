import { test } from 'node:test'
import assert from 'node:assert/strict'
import { priceRate, withTax, withoutTax } from '../src/lib/priceTax'
import { itemFactsOf } from '../src/lib/itemFacts'
import { docHtml, factsPrint } from '../src/lib/printDoc'
import { seedData } from '../src/lib/seed'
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

test('a customer document prints the line’s own description, and the item master’s when the line has none', () => {
  const d = seedData(), x = d.items.find(i => i.description && i.description !== i.name) ?? Object.assign(d.items[0], { description: 'From the item master' })
  const page = (desc?: string) => docHtml(d, { kind: 'quotation', no: 'QT-1', date: '2026-12-25', customerId: d.customers[0].id, meta: [], lines: [{ sku: x.sku, qty: 2, price: 9.5238, desc }] })
  assert.ok(page('Warm white for the lobby').includes('Warm white for the lobby'))
  assert.ok(!page('Warm white for the lobby').includes('From the item master'))
  assert.ok(page().includes(x.description!.split(/[&<>\n]/)[0]))
  for (const kind of ['delivery-note', 'tax-invoice', 'sales-order', 'credit-note'] as const) assert.ok(docHtml(d, { kind, no: 'X-1', date: '2026-12-25', customerId: d.customers[0].id, meta: [], lines: [{ sku: x.sku, qty: 1, price: 1, desc: 'Lobby only' }] }).includes('Lobby only'), kind)
})
