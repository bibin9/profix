/* Client question, 18 Dec: an item made with brand Deli, category Pen › Ball Pen, colour Blue and point 0.7, searched
   "deli blue pen .7". Find items (F2) found it already; the Add item list on document lines only searched the code, name
   and barcode. Now both find an item by brand, category, attributes, part number and description, and both forgive the
   usual ways of typing: no spaces ("ballpen"), a plural ("pens"), a unit after a number ("0.7mm"). Nothing found before
   is lost. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { allFound, hayOf, wordForms, wordFound } from '../src/lib/searchWords'
import { itemFindText } from '../src/lib/itemFind'
import { itemOptions } from '../src/lib/lazyList'
import { searchLocal, type PickQuery } from '../src/lib/itemSearch'
import { wordForms as serverForms } from '../server/src/itemSearch'
import type { CatNode, Item } from '../src/lib/types'

const node = (id: string, name: string, parentId: string | null, path: string): CatNode => ({ id, name, parentId, path, listCode: null, active: true, sort: 0, version: 1, depth: path.split(' › ').length - 1, items: 0, liveItems: 0 })
const nodes = [node('c1', 'Pen', null, 'Pen'), node('c2', 'Ball Pen', 'c1', 'Pen › Ball Pen'), node('c3', 'Paper', null, 'Paper')]
const mk = (sku: string, name: string, extra: Partial<Item> = {}): Item => ({ sku, name, barcode: '', uom: 'PCS', category: '', group: '', cost: 1, price: 2, reorderLevel: 0, ...extra } as Item)
const deli = mk('DL-001', 'Gel writer', { brand: 'Deli', catId: 'c2', spec: { Colour: 'Blue', Point: '0.7' }, partNumber: 'S-01', description: 'Smooth ink, quick dry' })
const paper = mk('A4-80', 'A4 Copy Paper 80 GSM', { brand: 'Double A', catId: 'c3' })
const pilot = mk('PIL-07-BL', 'Pilot Ball Pen 0.7 Blue', { brand: 'Pilot', color: 'Blue' })
const items = [deli, paper, pilot]

/** what the Add item list searches for one item: its label, keys and the new find words, as SelectSearch reads them */
const listHay = (it: Item) => hayOf(`${it.sku} · ${it.name} ${it.sku} ${itemFindText(it, nodes)}`)
const listFinds = (q: string) => items.filter(it => allFound(listHay(it), q.toLowerCase().split(/\s+/).filter(Boolean))).map(i => i.sku)

test('the Add item list finds the Deli pen by brand, colour, category and point, in any order', () => {
  assert.deepEqual(listFinds('deli blue pen .7'), ['DL-001'])
  assert.deepEqual(listFinds('.7 pen blue deli'), ['DL-001'])
  assert.deepEqual(listFinds('DELI 0.7'), ['DL-001'])
  assert.deepEqual(listFinds('deli s-01'), ['DL-001'], 'part number')
  assert.deepEqual(listFinds('quick dry'), ['DL-001'], 'description')
})
test('before this change the Add item list did not find it (code, name and barcode only)', () => {
  const before = (it: Item) => `${it.sku} · ${it.name} ${it.sku}`.toLowerCase()
  assert.equal(['deli', 'blue', 'pen', '.7'].every(w => before(deli).includes(w)), false)
})
test('the usual ways of typing: no spaces, plurals, a unit after the number', () => {
  assert.deepEqual(listFinds('deli ballpen'), ['DL-001'], '"ballpen" finds the category Ball Pen')
  assert.deepEqual(listFinds('deli pens'), ['DL-001'], 'plural')
  assert.deepEqual(listFinds('deli 0.7mm'), ['DL-001'], 'unit after the number')
  assert.deepEqual(listFinds('blue pens 0.7mm'), ['DL-001', 'PIL-07-BL'])
  assert.deepEqual(listFinds('papers 80gsm'), ['A4-80'])
  assert.deepEqual(listFinds('a4copy'), ['A4-80'])
})
test('nothing found before is lost, and unrelated words still find nothing', () => {
  assert.deepEqual(listFinds('pilot'), ['PIL-07-BL'])
  assert.deepEqual(listFinds('a4-80'), ['A4-80'])
  assert.deepEqual(listFinds('deli red'), [])
  assert.deepEqual(listFinds('stapler'), [])
  assert.deepEqual(listFinds('deli 0.5mm'), [])
})
test('word forms', () => {
  assert.deepEqual(wordForms('pens'), ['pens', 'pen'])
  assert.deepEqual(wordForms('boxes'), ['boxes', 'box', 'boxe'])
  assert.deepEqual(wordForms('batteries'), ['batteries', 'battery', 'batterie'])
  assert.deepEqual(wordForms('glass'), ['glass'])
  assert.deepEqual(wordForms('0.7mm'), ['0.7mm', '0.7'])
  assert.deepEqual(wordForms('80gsm'), ['80gsm', '80'])
  assert.deepEqual(wordForms('.7'), ['.7'])
  assert.equal(wordFound(hayOf('Ball Pen 2007'), '.7'), false, 'a lone digit is looked for only as typed')
  assert.equal(wordFound(hayOf('DL0716-05R Gel writer red 0.5'), '0.7mm'), false, 'a decimal is not found inside a code (DL0716)')
  assert.equal(wordFound(hayOf('DL0716-07B Gel writer blue 0.7'), '0.7mm'), true)
  for (const w of ['pens', 'boxes', 'batteries', 'glass', '0.7mm', '80gsm', '.7', 'a4']) assert.deepEqual(serverForms(w), wordForms(w), `server and screens agree on ${w}`)
})
test('every item dropdown made by itemOptions carries the find words, not shown', () => {
  const o = itemOptions(items, 'dot', nodes)
  assert.equal(o[0]!.label, 'DL-001 · Gel writer')
  assert.match(o[0]!.find!, /Deli/); assert.match(o[0]!.find!, /Pen › Ball Pen/); assert.match(o[0]!.find!, /0\.7/)
})
test('Find items (F2) in the browser demo: the same forgiving words, and what it found before', () => {
  const q = (s: string): PickQuery => ({ q: s, ctx: 'sell', brands: [], cat: null, attrs: {}, limit: 25, offset: 0 })
  const find = (s: string) => searchLocal({ items, nodes }, q(s)).items.map(i => i.sku)
  assert.deepEqual(find('deli blue pen .7'), ['DL-001'])
  assert.deepEqual(find('deli ballpen 0.7mm'), ['DL-001'])
  assert.deepEqual(find('blue pens'), ['DL-001', 'PIL-07-BL'])
  assert.deepEqual(find('pilot'), ['PIL-07-BL'])
})
test('the server search widens the same way (one OR per typed word)', () => {
  const src = readFileSync(new URL('../server/src/itemSearch.ts', import.meta.url), 'utf8')
  assert.match(src, /for \(const f of wordForms\(w\)\.slice\(1\)\)/)
  assert.match(src, /regexp_replace\(i\.search_doc, '\[\^\[:alnum:\]\]', '', 'g'\) LIKE/)
})
test('View details on an item card opens the item in a new tab; document lines link to the item in a new tab', () => {
  const rp = readFileSync(new URL('../src/components/RecordPreview.tsx', import.meta.url), 'utf8')
  assert.match(rp, /itemTab \? <a [^>]*target="_blank"/)
  const pl = readFileSync(new URL('../src/components/ProfileLink.tsx', import.meta.url), 'utf8')
  assert.match(pl, /export function ItemLink/)
  assert.match(pl, /target="_blank" rel="noopener" data-rec=\{`item:\$\{sku\}`\}/)
})
