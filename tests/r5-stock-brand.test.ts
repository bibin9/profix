/* Round 5 (12 Dec): brand on the stock reports. Sales and gross profit already had brand-wise reports; stock had only
   category and stock group. Every stock report that filters by category now also filters by brand, the stock reports show
   and group by brand, and the Report Builder's stock and item lists carry a Brand field. Nothing that was there is removed. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { defaultFilters } from '../src/lib/store'
import { REPORTS, reportById, brandOf, NO_BRAND } from '../src/reports/defs'
import { sourceById } from '../src/reports/reportBuilder'
import type { Filters } from '../src/lib/types'
import * as React from 'react'

// the movement ledger builds its summary table as JSX, which this test runner compiles to React.createElement
Object.assign(globalThis, { React })

const data = seedData()
const idx = buildIndex(data)
const base = (extra: Partial<Filters> = {}): Filters => ({ ...defaultFilters(), branch: 'all', warehouse: 'all', ...extra })
const run = (id: string, f: Filters) => reportById(id)!.build({ idx, f, open: () => {} })
const skuBrand = new Map(data.items.map(i => [i.sku, brandOf(i)]))

test('a new report filter starts at all brands, and views saved before the brand filter still load', () => {
  assert.equal(defaultFilters().brand, 'all')
  const old = base(); delete old.brand
  const all = run('stock-valuation', base()).rows.length
  assert.ok(all > 0)
  assert.equal(run('stock-valuation', old).rows.length, all, 'no brand in a saved view means every brand')
})

test('every stock report that filters by category also filters by brand, and keeps every filter it had', () => {
  for (const r of REPORTS) if (r.filters.includes('category')) {
    assert.ok(r.filters.includes('brand'), `${r.id} offers a Brand filter`)
    for (const k of ['category', 'group', 'sku'] as const) assert.ok(r.filters.includes(k), `${r.id} still filters by ${k}`)
  }
})

test('the brand filter keeps only that brand on stock valuation, low stock, ageing and the movement ledger', () => {
  const brand = brandOf(data.items[0])
  for (const id of ['stock-valuation', 'low-stock', 'stock-aging', 'ledger']) {
    const all = run(id, base()).rows
    const one = run(id, base({ brand })).rows
    assert.ok(one.length <= all.length, id)
    for (const r of one) assert.equal(skuBrand.get(r.sku as string), brand, `${id} row ${r.sku} is ${brand}`)
    assert.equal(one.length, all.filter(r => skuBrand.get(r.sku as string) === brand).length, `${id} drops no row of that brand`)
  }
})

test('brand and category filters work together', () => {
  const it = data.items[0]
  const rows = run('stock-valuation', base({ brand: brandOf(it), category: it.category })).rows
  for (const r of rows) { assert.equal(r.category, it.category); assert.equal(r.brand, brandOf(it)) }
})

test('stock valuation shows a Brand column next to Category and can group by brand; the other stock reports keep it hidden', () => {
  const v = run('stock-valuation', base())
  const keys = v.cols.map(c => c.key)
  assert.equal(keys[keys.indexOf('category') + 1], 'brand')
  assert.ok(!v.cols.find(c => c.key === 'brand')!.defaultHidden)
  assert.ok(v.groupable.includes('brand') && v.groupable.includes('category'))
  for (const id of ['low-stock', 'stock-aging', 'sales-margin']) {
    const out = run(id, base({ from: '2020-01-01' }))
    assert.ok(out.cols.find(c => c.key === 'brand')?.defaultHidden, `${id} has a hidden Brand column`)
    assert.ok(out.groupable.includes('brand'), `${id} groups by brand`)
    assert.ok(out.cols.some(c => c.key === 'category'), `${id} keeps its Category column`)
  }
})

test('an item with no brand shows and filters as No brand', () => {
  assert.equal(brandOf({ ...data.items[0], brand: undefined }), NO_BRAND)
  assert.equal(brandOf({ ...data.items[0], brand: '  ' }), NO_BRAND)
  const d2 = seedData(); d2.items[0] = { ...d2.items[0], brand: undefined }
  const i2 = buildIndex(d2)
  const rows = reportById('stock-valuation')!.build({ idx: i2, f: base({ brand: NO_BRAND }), open: () => {} }).rows
  assert.ok(rows.length > 0 && rows.every(r => r.sku === d2.items[0].sku || !d2.items.find(i => i.sku === r.sku)?.brand))
})

test('the Report Builder stock balance, stock movements and items lists carry a Brand field, after all the fields they had', () => {
  for (const id of ['stock-balance', 'stock-ledger', 'items']) {
    const s = sourceById(id)!
    assert.ok(s.fields.some(f => f.key === 'brand'), `${id} has Brand`)
    for (const k of ['sku', 'category']) assert.ok(s.fields.some(f => f.key === k), `${id} keeps ${k}`)
    const rows = s.rows(idx)
    assert.ok(rows.length > 0)
    const r = rows.find(x => x.sku) as Record<string, unknown>
    assert.equal(r.brand, data.items.find(i => i.sku === r.sku)?.brand ?? '')
  }
})

test('the report screen has a Brand dropdown and a removable Brand chip', () => {
  const view = readFileSync('src/reports/ReportView.tsx', 'utf8')
  // round 11: the label, the option and the chip go through the Arabic translation
  assert.match(view, /def\.filters\.includes\('brand'\) && <label className="tf"><span>\{tr\('Brand'\)\}<\/span>/)
  assert.match(view, /<option value="all">\{tr\('All brands'\)\}<\/option>/)
  assert.match(view, /chips\.push\(\{ k: 'brand', label: `\$\{tr\('Brand'\)\}: \$\{f\.brand\}` \}\)/)
  const ar = readFileSync('src/lib/i18n-more.ts', 'utf8')
  assert.match(ar, /'All brands': '/)
  assert.match(ar, /'No brand': '/)
})
