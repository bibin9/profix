/* Where an item is filed and its attribute values, as the item view, item panel, quick view and search box show them
   (17 Dec): the full category path at any depth, and the values its category asks for, in order and with their units. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { itemAttrRows, itemCatPath } from '../src/lib/catalogue'
import type { CatAttr, CatNode, Data, Item } from '../src/lib/types'

const node = (id: string, name: string, parentId: string | null, path: string): CatNode => ({ id, name, parentId, listCode: null, active: true, sort: 0, version: 1, path, depth: path.split(' › ').length, items: 0, liveItems: 0 })
const attr = (id: string, catId: string, name: string, unit = '', sort = 0): CatAttr => ({ id, catId, name, unit, kind: 'list', options: [], required: true, filterable: true, sort, active: true, version: 1 })
const d = { catalogue: { canEdit: true,
  nodes: [node('p', 'Paper', null, 'Paper'), node('c', 'Copy Paper', 'p', 'Paper › Copy Paper'), node('x', 'Photocopy paper', 'c', 'Paper › Copy Paper › Photocopy paper')],
  attributes: [attr('a1', 'c', 'Weight', 'gsm', 0), attr('a2', 'x', 'Size', '', 1)] } } as unknown as Data
const it = (extra: Partial<Item>): Item => ({ sku: 'S', name: 'N', barcode: '', uom: 'REAM', category: 'Paper', group: 'Copy Paper', cost: 1, price: 2, reorderLevel: 0, ...extra } as Item)

test('the full path at the third level, not only the stock category and group', () => {
  assert.equal(itemCatPath(d, it({ catId: 'x' })), 'Paper › Copy Paper › Photocopy paper')
})
test('an item outside the tree keeps showing its stock category and group', () => {
  assert.equal(itemCatPath(d, it({})), 'Paper › Copy Paper')
  assert.equal(itemCatPath(d, it({ category: 'Lighting', group: '' })), 'Lighting')
})
test('attribute values: inherited ones first in their order, with units; empty ones left out; others after', () => {
  assert.deepEqual(itemAttrRows(d, it({ catId: 'x', spec: { size: 'A3', Weight: '80', Finish: 'Matt' } })), [['Weight', '80 gsm'], ['Size', 'A3'], ['Finish', 'Matt']])
  assert.deepEqual(itemAttrRows(d, it({ catId: 'x', spec: { Weight: '' } })), [])
  assert.deepEqual(itemAttrRows(d, it({})), [])
})

// 17 Dec: the item panel showed a Sales user average cost AED 0.00 and margin 100% where the item profile said Restricted
test('the item panel says Restricted for average cost, margin and value at cost when the role may not see cost', async () => {
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../src/drawers/Docs.tsx', import.meta.url), 'utf8')
  const drawer = src.slice(src.indexOf('export function ItemDrawer'), src.indexOf('<AsideBlock title="Stocked at"') > 0 ? src.indexOf('<AsideBlock title="Stocked at"') : undefined)
  assert.match(drawer, /const noCost = costRestricted\(idx\.data\)/)
  for (const id of ['item-avg-restricted', 'item-margin-restricted', 'item-value-restricted']) assert.ok(drawer.includes(id), id)
})
