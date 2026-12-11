import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyColumns, shownColumns } from '../src/lib/columns'

// UX review 11 Dec, problem 13: empty columns start hidden, behind a Columns chooser
const cols = [{ key: 'sku' }, { key: 'name' }, { key: 'hsCode' }, { key: 'minPrice', type: 'aed' }, { key: 'qty', type: 'qty' }, { key: 'barcode', defaultHidden: true }, { key: 'paid', type: 'aed', total: true }]
const rows = [{ _id: '1', sku: 'A', name: 'Lamp', hsCode: '', minPrice: 0, qty: 0, barcode: '1', paid: 0 }, { _id: '2', sku: 'B', name: 'Cable', minPrice: 0, qty: 0, paid: 0 }]

test('a drawn column with nothing in the row (flags) is not judged empty', () => {
  assert.equal(emptyColumns([{ key: 'flags', render: () => null }], rows).size, 0)
})
test('a money total of 0 (Paid) still shows', () => {
  assert.equal(emptyColumns(cols, rows.map(r => ({ ...r, paid: 0 }))).has('paid'), false)
})
test('a column blank in every row is empty; a money column of zeros is empty; a quantity of 0 is a value', () => {
  assert.deepEqual([...emptyColumns(cols, rows)], ['hsCode', 'minPrice'])
  assert.equal(emptyColumns(cols, []).size, 0)
})
test('by default the empty and hidden-by-default columns are left out; the user\'s choice wins; the first column stays', () => {
  const empty = emptyColumns(cols, rows)
  assert.deepEqual(shownColumns(cols, empty, null), ['sku', 'name', 'qty', 'paid'])
  assert.deepEqual(shownColumns(cols, empty, ['hsCode', 'qty']), ['sku', 'hsCode', 'qty'])
})

// review 11 Dec, batch 6: a few filled rows do not bring a mostly blank column back for everyone
test('a sparse column blank in 80% or more of the rows starts hidden; below that it shows; unmarked columns are not judged', async () => {
  const { sparseColumns } = await import('../src/lib/columns')
  const many = Array.from({ length: 10 }, (_, i) => ({ _id: String(i), sku: `S${i}`, hsCode: i < 2 ? '8539' : '', origin: i < 3 ? 'CN' : '', minPrice: i < 1 ? 5 : 0, name: i < 1 ? 'x' : '' }))
  const c = [{ key: 'sku' }, { key: 'hsCode', sparse: true }, { key: 'origin', sparse: true }, { key: 'minPrice', type: 'aed', sparse: true }, { key: 'name' }]
  assert.deepEqual([...sparseColumns(c, many)].sort(), ['hsCode', 'minPrice'])
  assert.equal(sparseColumns(c, []).size, 0)
  // shown by default: hidden sparse ones left out, the user's choice still wins
  const hide = new Set([...emptyColumns(c, many), ...sparseColumns(c, many)])
  assert.deepEqual(shownColumns(c, hide, null), ['sku', 'origin', 'name'])
  assert.deepEqual(shownColumns(c, hide, ['hsCode']), ['sku', 'hsCode'])
})
