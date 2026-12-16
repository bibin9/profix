import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { brandNeeded, itemRequired } from '../src/lib/itemChecks'
import { applyRows, checkRows, defaultOptions, importDef, mapColumns, templateHeader, toRecords } from '../src/lib/dataimport'
import { unitCode } from '../src/lib/einvoice'

// BRD v1.3 BR-84 to BR-88 (client list, 15 Dec): Brand required on a new stock item, Category optional, UQC on the item's units.
const base = { sku: 'X-1', name: 'Thing', uom: 'PCS', category: '', catalogue: true }

test('BR-84: on the catalogue form a new stock item needs Brand; Category is never required', () => {
  assert.deepEqual(itemRequired(base).map(x => x[0]), ['SKU / Part Number', 'Item name', 'Brand', 'Stock unit'])
  assert.deepEqual(itemRequired({ ...base, brand: 'Philips' }).filter(([, v]) => !v).map(x => x[0]), [])
  // no category asked for, stock item or not
  assert.ok(!itemRequired(base).some(([l]) => l === 'Category'))
  assert.ok(!itemRequired({ ...base, kind: 'service' }).some(([l]) => l === 'Category'))
})

test('BR-84: a service, a non-stock item and an item saved before the rule need no brand', () => {
  for (const kind of ['service', 'nonstock']) assert.ok(!itemRequired({ ...base, kind }).some(([l]) => l === 'Brand'), kind)
  assert.ok(!itemRequired({ ...base, brandOptional: true }).some(([l]) => l === 'Brand'))
  assert.equal(brandNeeded({}), true); assert.equal(brandNeeded({ kind: 'service' }), false); assert.equal(brandNeeded({ kind: 'nonstock' }), false); assert.equal(brandNeeded({ brandOptional: true }), false)
})

test('BR-84: the demo build form is unchanged (Stock category still required for a stock item, no Brand)', () => {
  assert.deepEqual(itemRequired({ ...base, catalogue: false }).map(x => x[0]), ['SKU', 'Item name', 'Stock unit', 'Stock category'])
})

test('BR-84: item import on the server refuses a new row with no brand; an existing item updates without one', () => {
  const d = seedData()
  const existing = d.items[0]!.sku
  const head = templateHeader('items')
  const at = (k: string) => head.findIndex(h => h.replace(/\s*\*$/, '') === importDef('items').cols.find(c => c.key === k)!.label)
  const row = (sku: string, name: string, brand: string) => { const r = head.map(() => ''); r[at('sku')] = sku; r[at('name')] = name; r[at('brand')] = brand; return r }
  const all = [head, row('NEW-NB', 'No brand', ''), row('NEW-B', 'With brand', 'Philips'), row(existing, '', '')]
  const recs = toRecords(all, mapColumns(importDef('items'), all))
  const o = { ...defaultOptions(d), catalogue: true }
  const got = checkRows(d, 'items', recs, o)
  assert.match(got[0]!.errors.join(' '), /Enter the brand/)
  assert.equal(got[1]!.errors.length, 0, got[1]!.errors.join(' '))
  assert.ok(!got[2]!.errors.some(e => /brand/i.test(e)), got[2]!.errors.join(' '))
  // the demo build (no catalogue) is unchanged
  assert.ok(!checkRows(d, 'items', recs, defaultOptions(d))[0]!.errors.some(e => /brand/i.test(e)))
  // Category optional: a new row with no category stays without one on the server edition (General on the demo)
  applyRows(d, 'items', got, o, 'u-owner')
  assert.equal(d.items.find(i => i.sku === 'NEW-B')!.category, '')
  const d2 = seedData(), o2 = defaultOptions(d2)
  applyRows(d2, 'items', checkRows(d2, 'items', recs, o2), o2, 'u-owner')
  assert.equal(d2.items.find(i => i.sku === 'NEW-B')!.category, 'General')
})

test('BR-88: the e-invoice uses the unit\'s UQC when one is set, else the standard code', () => {
  const d = seedData()
  assert.equal(unitCode('PCS', d), 'H87')
  const has = (d.units ?? []).some(u => u.code === 'PCS')
  d.units = has ? d.units!.map(u => u.code === 'PCS' ? { ...u, uqc: 'NOS' } : u) : [...(d.units ?? []), { code: 'PCS', name: 'Pieces', whole: true, uqc: 'NOS' }]
  assert.equal(unitCode('PCS', d), 'NOS')
  assert.equal(unitCode('PCS'), 'H87')
})
