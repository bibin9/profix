/* The single-sheet item template (2 Jan): every one of its columns is read, checked and mapped to the item, with its place in
   the category tree, attributes and product family. The saving through the server is in e2e-server/item-single-sheet.spec.ts. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { seedData } from '../src/lib/seed'
import { applyRows, checkRows, defaultOptions, exportRows, familyPlans, importDef, mapColumns, missingValues, templateHeader, toRecords, type ImportOptions } from '../src/lib/dataimport'
import { attrHead, kindIn, planFamilies, sharedSpec, taxIn, type FamilyHere } from '../src/lib/itemImport'
import { balance } from '../src/lib/engine'
import { strFromU8, unzipSync } from 'fflate'
import { today } from '../src/lib/util'
import type { CatAttr, CatNode, Data } from '../src/lib/types'

const node = (id: string, name: string, parent: CatNode | null, more: Partial<CatNode> = {}): CatNode => ({ id, name, parentId: parent?.id ?? null, listCode: parent?.parentId ? null : name, active: true, sort: 0, version: 1, path: parent ? `${parent.path} › ${name}` : name, depth: parent ? parent.depth + 1 : 1, items: 0, liveItems: 0, ...more })
const attr = (catId: string, name: string, more: Partial<CatAttr> = {}): CatAttr => ({ id: `a-${name}`, catId, name, unit: '', kind: 'text', options: [], required: false, filterable: true, sort: 0, active: true, version: 1, ...more })
const stat = node('n1', 'Stationery', null), pens = node('n2', 'Pens', stat), ball = node('n3', 'Ball Pen', pens), toys = node('n4', 'Toys', null), toyPens = node('n5', 'Pens', toys, { listCode: 'Pens (Toys)' })
/** The server edition's books: a category tree, and the lists beside it. */
const server = (attributes: CatAttr[] = []): { d: Data; o: ImportOptions } => {
  const d = seedData()
  d.catalogue = { nodes: [stat, pens, ball, toys, toyPens], attributes, canEdit: true }
  d.company.batchTracking = true
  return { d, o: { ...defaultOptions(d), date: today(), catalogue: true } }
}
/** The delivered workbook's rows; the app's own reader needs a browser (it runs in the browser test). */
const workbook = () => {
  const f = unzipSync(new Uint8Array(readFileSync('e2e-server/fixtures/item-single-sheet.xlsx'))), xml = (p: string) => strFromU8(f[p]!)
  const plain = (s: string) => [...s.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map(m => m[1]).join('').replace(/&amp;/g, '&')
  return [...xml('xl/worksheets/sheet1.xml').matchAll(/<row [^>]*?(?:\/>|>(.*?)<\/row>)/gs)].map(r => {
    const out: string[] = []
    for (const c of (r[1] ?? '').matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) { let n = 0; for (const ch of c[1]!) n = n * 26 + ch.charCodeAt(0) - 64; out[n - 1] = /t="inlineStr"/.test(c[2]!) ? plain(c[3] ?? '') : /<v>(.*?)<\/v>/s.exec(c[3] ?? '')?.[1] ?? '' }
    return [...out].map(x => x ?? '')
  })
}
const recs = (...rows: Record<string, string>[]) => rows.map((values, i) => ({ line: i + 2, values }))
const one = (d: Data, o: ImportOptions, r: Record<string, string>) => checkRows(d, 'items', recs({ sku: 'X-1', name: 'X', uom: 'PCS', cost: '1', price: '2', ...r }), o)[0]!
const bad = (d: Data, o: ImportOptions, r: Record<string, string>) => one(d, o, r).errors.join(' ')

test('every column of the delivered workbook is matched, and the app’s own template has them all', () => {
  const cm = mapColumns(importDef('items'), workbook())
  assert.equal(cm.headerRow, 6); assert.deepEqual(cm.unknown, []); assert.equal(Object.keys(cm.map).length, 50)
  assert.equal(templateHeader('items').length, 50)
  // an older file, without the new columns, still matches as before
  assert.deepEqual(Object.keys(mapColumns(importDef('items'), [templateHeader('items').slice(0, 27)]).map).length, 27)
})

test('what is not set up yet is listed parents first, and the attribute goes to the category of the item', () => {
  const { d } = server()
  const r = recs({ sku: 'A', category: 'Stationery', group: 'Paper', sub2: 'Copy', attr1Name: 'Tip size (mm)', attr1Value: '1' }, { sku: 'B', category: 'stationery', group: 'PENS', sub2: 'ball pen', attr1Name: 'Colour', attr1Value: 'Red' }, { sku: 'C', category: 'New', attr1Name: 'Colour', attr1Value: 'Red' }, { sku: 'D', category: 'New', group: 'Under', attr1Name: 'colour', attr1Value: 'Red' }, { sku: 'E' })
  const m = missingValues(d, 'items', r)
  assert.deepEqual(m.filter(x => x.list === 'node').map(x => 'path' in x && x.path.join('/')), ['New', 'Stationery/Paper', 'New/Under', 'Stationery/Paper/Copy'])
  // New gets Colour once: what is under it is asked for it too
  assert.deepEqual(m.filter(x => x.list === 'attribute').map(x => 'path' in x && `${x.path.join('/')}:${x.name}${'unit' in x ? `(${x.unit})` : ''}`), ['New:Colour()', 'Stationery/Paper/Copy:Tip size(mm)', 'Stationery/Pens/Ball Pen:Colour()'])
})

test('an item is filed by the whole path: the same sub category under two categories is two places', () => {
  const { d, o } = server()
  const rows = checkRows(d, 'items', recs({ sku: 'A-1', name: 'A', category: 'Toys', group: 'Pens' }, { sku: 'A-2', name: 'B', category: 'Stationery', group: 'Pens', sub2: 'Ball Pen' }), o)
  assert.deepEqual(rows.flatMap(r => r.errors), []); applyRows(d, 'items', rows, o, 'u1')
  const at = (s: string) => d.items.find(i => i.sku === s)!
  assert.deepEqual([at('A-1').catId, at('A-1').category, at('A-1').group], ['n5', 'Toys', 'Pens (Toys)']); assert.deepEqual([at('A-2').catId, at('A-2').group], ['n3', 'Pens'])
  // naming only the upper levels leaves it where it is; another category moves it
  applyRows(d, 'items', checkRows(d, 'items', recs({ sku: 'A-2', category: 'Stationery', price: '5' }), o), o, 'u1'); assert.equal(at('A-2').catId, 'n3')
  applyRows(d, 'items', checkRows(d, 'items', recs({ sku: 'A-2', category: 'Toys' }), o), o, 'u1'); assert.equal(at('A-2').catId, 'n4')
  assert.match(bad(d, o, { category: 'Stationery', sub2: 'Ball Pen' }), /needs the sub category/)
  assert.match(bad(d, o, { category: 'Stationery', group: 'Files' }), /Stationery › Files” is not in the item categories/)
  d.catalogue!.nodes = d.catalogue!.nodes.map(n => n.id === 'n4' ? { ...n, active: false } : n); assert.match(bad(d, o, { category: 'Toys' }), /Toys is inactive/)
})

test('attributes: units, numbers, lists, required ones and half-filled pairs', () => {
  const { d, o } = server([attr('n1', 'Tip size', { unit: 'mm', kind: 'number' }), attr('n1', 'Ink', { kind: 'list', options: ['Gel', 'Oil'] }), attr('n4', 'Age', { required: true })])
  const c = { category: 'Stationery' }
  const ok = one(d, o, { ...c, attr1Name: 'tip size (mm)', attr1Value: '0.7 mm', attr2Name: 'Ink', attr2Value: 'gel', attr3Name: 'Ink colour' }); assert.deepEqual(ok.errors, [])
  applyRows(d, 'items', [ok], o, 'u1'); assert.deepEqual(d.items.find(i => i.sku === 'X-1')!.spec, { 'Tip size': '0.7', Ink: 'Gel' })
  // a later file changes only what it fills in
  applyRows(d, 'items', checkRows(d, 'items', recs({ sku: 'X-1', attr1Name: 'Ink', attr1Value: 'Oil' }), o), o, 'u1'); assert.deepEqual(d.items.find(i => i.sku === 'X-1')!.spec, { 'Tip size': '0.7', Ink: 'Oil' })
  const y = (r: Record<string, string>) => bad(d, o, { sku: 'X-2', ...r })
  assert.match(y({ ...c, attr1Name: 'Tip size (cm)', attr1Value: '1' }), /kept in mm/); assert.match(y({ ...c, attr1Name: 'Tip size', attr1Value: 'fine' }), /must be a number \(in mm\)/)
  assert.match(y({ ...c, attr1Name: 'Ink', attr1Value: 'Water' }), /not one of Gel, Oil/); assert.match(y({ ...c, attr1Value: 'Red' }), /enter its name/); assert.match(y({ ...c, attr1Name: 'Ink', attr1Value: 'Gel', attr2Name: 'ink', attr2Value: 'Oil' }), /given twice/)
  assert.match(y({ ...c, attr1Name: 'Brand new', attr1Value: 'A' }), /is not set for Stationery/); assert.match(y({ category: 'Toys' }), /Toys needs Age/)
  assert.deepEqual(attrHead('Size (A4) (cm) *'), { name: 'Size (A4)', unit: 'cm' })
})

test('item type, VAT, default units, old code and expiry are mapped, and mistakes are named', () => {
  const { d, o } = server()
  const r = checkRows(d, 'items', recs({ sku: 'P-1', name: 'P', uom: 'PCS', cost: '1', price: '2', pack1Unit: 'BOX', pack1Holds: '10', pack3Unit: 'PLT', pack3Holds: '1000', buyUom: 'plt', sellUom: 'Box', vat: 'VAT 0%', partNumber: 'M-1', oldCode: 'O-1', bin: 'A-1', batchTracked: 'Yes', hasExpiry: 'Yes', shelfLifeDays: '30', description: 'Long words' },
    { sku: 'S-1', name: 'S', kind: 'Service', price: '50', vat: 'Exempt' }), o)
  assert.deepEqual(r.flatMap(x => x.errors), []); applyRows(d, 'items', r, o, 'u1')
  const p = d.items.find(i => i.sku === 'P-1')!, s = d.items.find(i => i.sku === 'S-1')!
  assert.deepEqual([p.uoms!.map(u => u.uom), p.buyUom, p.sellUom, p.taxCode, p.partNumber, p.oldCode, p.bin, p.hasExpiry, p.description], [['BOX', 'PLT'], 'PLT', 'BOX', 'ZR', 'M-1', 'O-1', 'A-1', true, 'Long words'])
  assert.deepEqual([s.kind, s.taxCode], ['service', 'EX'])
  for (const [v, m] of [[{ kind: 'Thing' }, /must be Stock item, Service/], [{ kind: 'Service', openingQty: '5' }, /for stock items only/], [{ kind: 'Non-stock item', batchTracked: 'Yes' }, /for stock items only/], [{ kind: 'Service', family: 'F' }, /Product family is for stock items only/], [{ vat: '12%' }, /must be VAT 5%/],
    [{ buyUom: 'CTN' }, /Buying unit CTN must be the stock unit/], [{ hasExpiry: 'Yes' }, /set Track batch to Yes/], [{ hasExpiry: 'maybe' }, /must be Yes or No/], [{ oldCode: 'o-1' }, /already used by P-1/], [{ bin: 'x'.repeat(31) }, /longer than 30/], [{ minPrice: '9' }, /cannot be above/]] as const) assert.match(bad(d, o, v), m)
  assert.deepEqual(['Stock item', 'Non-stock item', 'non stock', 'x'].map(kindIn), ['', 'nonstock', 'nonstock', undefined])
  assert.deepEqual(['5%', '0', 'zero rated', 'sr', 'Exempt'].map(x => taxIn(x)), ['SR', 'ZR', 'ZR', 'SR', 'EX']); assert.equal(taxIn('EXEMPT', [{ code: 'E9', name: 'Exempt' }]), 'E9')
})

test('product families: what the items differ by is worked out, and a clash or a gap is named on its row', () => {
  const row = (line: number, sku: string, spec: Record<string, string>, more = {}) => ({ family: 'Pen 1423', row: { line, sku, spec, cost: 1, price: 2, ...more } })
  const [p] = planFamilies([row(2, 'B', { Colour: 'Blue', Tip: '1' }), row(3, 'R', { Colour: 'Red', Tip: '1' })], [], ['PEN-1423'])
  assert.deepEqual([p!.sku, p!.vary, p!.errors.size, sharedSpec(p!.rows, p!.vary)], ['PEN-1423-2', ['Colour'], 0, { Tip: '1' }])
  const say = (...r: ReturnType<typeof row>[]) => [...planFamilies(r, [], [])[0]!.errors.values()].flat().join(' ')
  assert.match(say(row(2, 'B', { Colour: 'Blue' }), row(3, 'R', { Colour: 'blue' })), /B already has Colour blue/); assert.match(say(row(2, 'B', {})), /give each item of the family an attribute/)
  assert.match(say(row(2, 'B', { Colour: 'Blue' }), row(3, 'R', { Colour: 'Red' }), row(4, 'N', {})), /comes in different Colour/); assert.match(say(row(2, 'B', { Colour: 'Blue' }, { price: 0 })), /need both/)
  const here: FamilyHere = { sku: 'PEN', name: 'Pen 1423', attributes: [{ name: 'Colour', values: ['Blue'] }], variants: [{ sku: 'OLD', values: { Colour: 'Blue' } }] }
  const [j] = planFamilies([row(2, 'B', { Colour: 'Blue' }), row(3, 'R', { Colour: 'Red' })], [here], []); assert.equal(j!.sku, 'PEN'); assert.match(j!.errors.get(2)!.join(), /OLD already has/); assert.equal(j!.errors.has(3), false)
  // an item already in the family keeps its value there; one outside it is not moved in
  const { d, o } = server(); d.items.push({ ...d.items[0]!, sku: 'OLD', barcode: '', familySku: 'PEN' }); const f = { ...o, families: [here] }
  assert.match(checkRows(d, 'items', recs({ sku: 'OLD', attr1Name: 'Colour', attr1Value: 'Red' }), f)[0]!.errors.join(), /set by its product family/)
  assert.match(checkRows(d, 'items', recs({ sku: d.items[0]!.sku, family: 'Pen 1423' }), f)[0]!.notes.join(), /stays outside the product family/)
})

test('the delivered example comes in on the browser demo too, with its family, and half a metre can be opening stock', () => {
  const d = seedData(), o = { ...defaultOptions(d), date: today() }, sheet = workbook()
  const r = toRecords(sheet, mapColumns(importDef('items'), sheet)); r.find(x => x.values.sku === 'CBL-3X25')!.values.openingQty = '350.5'
  const rows = checkRows(d, 'items', r, o); assert.deepEqual(rows.flatMap(x => x.errors), []); assert.equal(familyPlans(d, rows, o).length, 1)
  applyRows(d, 'items', rows, o, 'u1')
  const t = d.items.find(i => i.hasVariants && i.name === 'Faber-Castell Ball Pen 1423')!, blue = d.items.find(i => i.sku === 'FC-1423-BLU')!
  assert.deepEqual(t.attributes!.map(a => [a.name, a.values.map(v => v.value)]), [['Colour', ['Blue', 'Red']]]); assert.deepEqual([blue.variantOf, blue.attrs], [t.sku, { Colour: 'Blue' }])
  assert.equal(balance(d, 'CBL-3X25', d.warehouses[0]!.id), 350.5)
  const row = exportRows(d, 'items').find(x => x[0] === 'FC-1423-BLU')!, head = templateHeader('items'); assert.equal(row.length, head.length)
  const cell = (h: string) => row[head.indexOf(h)]; assert.deepEqual(['Item type', 'Buying unit', 'Attribute 1 name', 'Attribute 1 value', 'Product family', 'VAT', 'Old system code'].map(cell), ['Stock item', 'CTN', 'Colour', 'Blue', 'Faber-Castell Ball Pen 1423', 'VAT 5%', 'PEN-0012'])
  // what is downloaded can be brought back as it is
  const again = checkRows(d, 'items', toRecords([head, ...exportRows(d, 'items')], mapColumns(importDef('items'), [head])), o); assert.deepEqual(again.flatMap(x => x.errors), [])
})
