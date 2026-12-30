/* The item picker's own rules in the browser demo (BRD v1.2, BR-22 to BR-25, BR-64): the same token search, ranking and
   filters as the server, rows pasted from Excel read and matched with reasons, and a new search about something else
   clearing the old filters. The server's search has its own tests (server/tests/item-search.test.ts). */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { matchRows, parsePaste, searchLocal, supplierPrices, unrelated, type PickQuery } from '../src/lib/itemSearch'
import type { Item } from '../src/lib/types'

const it = (sku: string, name: string, extra: Partial<Item> = {}): Item => ({ sku, name, barcode: '', uom: 'PCS', category: 'Stationery', group: 'Pen', cost: 1, price: 2, reorderLevel: 0, ...extra } as Item)
const items: Item[] = [
  it('FC-1423-BL', 'Ball Pen 0.7 Faber Castell 1423 Blue', { brand: 'Faber Castell', color: 'Blue', barcode: '777010' }),
  it('FC-1423-BK', 'Ball Pen 0.7 Faber Castell 1423 Black', { brand: 'Faber Castell', color: 'Black' }),
  it('PIL-07-BL', 'Pilot Ball Pen 0.7 Blue', { brand: 'Pilot', color: 'Blue', partNumber: 'BPS-GP-F' }),
  it('A4-80', 'A4 Copy Paper 80 GSM', { brand: 'Double A', group: 'Paper', oldCode: 'TALLY-A4', uoms: [{ uom: 'BOX', factor: 5, barcode: '880005' }] }),
  it('FAMILY', 'Ball Pen family', { brand: 'Faber Castell', hasVariants: true }),
  it('SVC', 'Pen engraving service', { kind: 'service', brand: 'Own' }),
]
const src = { items, nodes: [], stockOf: (s: string) => (s === 'A4-80' ? 40 : 3) }
const q = (p: Partial<PickQuery>): PickQuery => ({ q: '', ctx: 'sell', brands: [], cat: null, attrs: {}, limit: 25, offset: 0, ...p })
const skus = (p: Partial<PickQuery>) => searchLocal(src, q(p)).items.map(i => i.sku).sort()

test('any words in any order, codes without dashes, aliases and pack barcodes', () => {
  assert.deepEqual(skus({ q: 'ball pen' }), ['FC-1423-BK', 'FC-1423-BL', 'PIL-07-BL'])
  assert.deepEqual(skus({ q: '0.7 BLUE' }), ['FC-1423-BL', 'PIL-07-BL'])
  assert.deepEqual(skus({ q: 'faber castell 1423' }), ['FC-1423-BK', 'FC-1423-BL'])
  assert.deepEqual(skus({ q: 'fc1423bl' }), ['FC-1423-BL'])
  assert.deepEqual(skus({ q: 'bps-gp-f' }), ['PIL-07-BL'])
  assert.deepEqual(skus({ q: 'tally-a4' }), ['A4-80'])
  const box = searchLocal(src, q({ q: '880005' })).items[0]!
  assert.equal(box.sku, 'A4-80'); assert.equal(box.exact, true); assert.equal(box.scannedUom, 'BOX')
})

test('a product family is never offered, and a service only where the document takes it', () => {
  assert.ok(!skus({ q: 'pen' }).includes('FAMILY'))
  assert.ok(skus({ q: 'engraving' }).includes('SVC'))
  assert.deepEqual(skus({ q: 'engraving', ctx: 'stock' }), [])
})

test('filters from what matched, in any order, each still listing its other values', () => {
  const r = searchLocal(src, q({ q: 'pen' }))
  assert.deepEqual(r.facets.find(f => f.key === 'brand')!.values.map(v => v.value).sort(), ['Faber Castell', 'Own', 'Pilot'])
  const a = searchLocal(src, q({ q: 'pen', brands: ['pilot'], attrs: { Colour: ['blue'] } }))
  const b = searchLocal(src, q({ q: 'pen', attrs: { Colour: ['Blue'] }, brands: ['Pilot'] }))
  assert.deepEqual(a.items.map(i => i.sku), ['PIL-07-BL']); assert.deepEqual(b.items.map(i => i.sku), ['PIL-07-BL'])
  assert.deepEqual(a.facets.find(f => f.key === 'brand')!.values.map(v => v.value).sort(), ['Faber Castell', 'Pilot'], 'the other brand with blue stays on offer')
  assert.equal(searchLocal(src, q({ q: 'pen', limit: 1, offset: 1 })).total, 4, 'the count is the whole match, on any page')
  assert.equal(searchLocal(src, q({ q: '777010' })).items[0]!.exact, true, 'an exact barcode ranks first')
})

test('a new search about something else clears the old filters; refining the same search keeps them', () => {
  assert.equal(unrelated('ball pen', 'paper'), true)
  assert.equal(unrelated('ball pen', 'ball pen blue'), false)
  assert.equal(unrelated('pen', 'pens'), false)
  assert.equal(unrelated('', 'paper'), false)
})

test('rows pasted from Excel: tabs or commas, a heading row left out, then matched with reasons', async () => {
  const rows = parsePaste('Code\tQty\tUnit\nFC-1423-BL\t10\n880005\t2\nA4-80\t1\tCTN\nnothing here\t4\nball pen\t1\nFAMILY\t1\n')
  assert.deepEqual(rows[0], { code: 'FC-1423-BL', qty: 10, uom: undefined })
  assert.equal(rows.length, 6)
  assert.deepEqual(parsePaste('A4-80, 3, BOX'), [{ code: 'A4-80', qty: 3, uom: 'BOX' }])
  const m = await matchRows(false, src, 'sell', rows)
  assert.deepEqual(m.map(r => [r.status, r.sku ?? null, r.uom, r.qty]), [
    ['matched', 'FC-1423-BL', null, 10], ['matched', 'A4-80', 'BOX', 2], ['badUnit', 'A4-80', 'CTN', 1],
    ['notFound', null, null, 4], ['several', null, null, 1], ['notAllowed', 'FAMILY', null, 1]])
})

test('every document with a line editor gets Find items, and no document screen was rewritten for it', () => {
  const common = readFileSync('src/drawers/common.tsx', 'utf8')
  assert.match(common, /data-testid="line-find-items"/)
  assert.match(common, /<ItemPicker ctx=\{side\}/)
  // the Add item list stays; since 17 Dec it also takes a typed or scanned barcode or SKU, and the scan box is gone
  assert.doesNotMatch(common, /data-testid="scan-input"/)
  assert.match(common, /testid="line-add-item"/)
  assert.match(common, /data-type-opens=""/)
  assert.match(common, /keys: \[i\.sku, \.\.\.barcodesOf\(i\)/)
})

test('the demo lists who each item was bought from: last price, lowest and times, cancelled orders left out', async () => {
  const local = { suppliers: [{ id: 's1', name: 'Alpha' }, { id: 's2', name: 'Beta' }], pos: [
    { no: 'PO-1', date: '2026-11-01', supplierId: 's1', lines: [{ sku: 'A', qty: 5, cost: 10 }] },
    { no: 'PO-2', date: '2026-12-01', supplierId: 's1', lines: [{ sku: 'A', qty: 5, cost: 12, netUnit: 11 }] },
    { no: 'PO-3', date: '2026-12-05', supplierId: 's2', lines: [{ sku: 'A', qty: 1, cost: 9 }] },
    { no: 'PO-4', date: '2026-12-09', supplierId: 's2', cancelled: true as const, lines: [{ sku: 'A', qty: 1, cost: 1 }] },
  ] }
  const r = await supplierPrices(false, local, ['A', 'B'])
  assert.deepEqual(r.A!.map(x => [x.supplierName, Number(x.lastPrice), Number(x.lowestPrice), x.times, x.lastDocNo]), [['Beta', 9, 9, 1, 'PO-3'], ['Alpha', 11, 10, 2, 'PO-2']])
  assert.equal(r.B, undefined)
})
