import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* Item catalogue (BRD v1.2, BR-12 to BR-21): Brand optional for every item (owner's choice, 22 Dec), one SKU / Part Number with the
   maker's code and old code still found by search, the nested category tree built from today's stock categories and groups,
   rename / move / switch off / delete with integrity checks, per-category attributes with inheritance, and a product family
   made from the variants picked on the preview, each its own stock item. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', WH = '', SAL = '', FIN = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'yousuf', 'aisha', 'arjun'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; WH = c[1]!; SAL = c[2]!; FIN = c[3]!
})
after(async () => teardown?.())
type R = { statusCode: number; body: string; json: () => any }
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } }) as unknown as Promise<R>
const ok = async (r: Promise<R>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const fails = async (r: Promise<R>, code: number, text?: RegExp) => { const x = await r; assert.equal(x.statusCode, code, x.body); if (text) assert.match(x.json().message ?? x.body, text) }

test('today\'s stock categories and groups become the tree, and existing items are filed in it', async () => {
  const t = await ok(req('GET', '/api/item-categories', OWN))
  const light = t.nodes.find((n: any) => n.name === 'Lighting' && !n.parentId)
  assert.ok(light, 'Lighting is a first-level category')
  const indoor = t.nodes.find((n: any) => n.parentId === light.id && n.name === 'Indoor Lighting')
  assert.ok(indoor, 'Indoor Lighting sits under Lighting')
  assert.equal(indoor.path, 'Lighting › Indoor Lighting')
  const led = await ok(req('GET', '/api/items/LED-12', OWN))
  assert.equal(led.catId, indoor.id)
  assert.equal(led.category, 'Lighting'); assert.equal(led.group, 'Indoor Lighting')
  // sales and warehouse may read the tree (pickers), only inventory creators change it
  assert.equal(t.canEdit, true)
  assert.equal((await ok(req('GET', '/api/item-categories', SAL))).canEdit, false)
  assert.ok((await ok(req('GET', '/api/item-categories', WH))).nodes.length > 0, 'the warehouse reads it too')
  await fails(req('POST', '/api/item-categories', SAL, { name: 'Nope' }), 403)
})

let STAT = '', PEN = '', BALL = ''
test('nested categories of any depth; the first two levels fill the stock category and group', async () => {
  STAT = (await ok(req('POST', '/api/item-categories', OWN, { name: 'Stationery' }))).id
  PEN = (await ok(req('POST', '/api/item-categories', OWN, { name: 'Pen', parentId: STAT }))).id
  const b = await ok(req('POST', '/api/item-categories', OWN, { name: 'Ball Pen', parentId: PEN }))
  BALL = b.id
  assert.equal(b.path, 'Stationery › Pen › Ball Pen')
  await fails(req('POST', '/api/item-categories', OWN, { name: 'ball pen', parentId: PEN }), 409, /already there/)
  // the same name under another parent is fine
  await ok(req('POST', '/api/item-categories', OWN, { name: 'Pen', parentId: (await ok(req('POST', '/api/item-categories', OWN, { name: 'Gifts' }))).id }))
  const lists = await ok(req('GET', '/api/list-values', OWN))
  assert.ok(lists.some((v: any) => v.list === 'item_category' && v.code === 'Stationery'))
  assert.ok(lists.some((v: any) => v.list === 'item_group' && v.parent === 'Stationery'))
})

test('attributes per category, inherited by subcategories, checked on the item', async () => {
  await ok(req('POST', `/api/item-categories/${PEN}/attributes`, OWN, { name: 'Ink colour', kind: 'list', options: ['Black', 'Blue', 'Green', 'Red'], required: true }))
  await ok(req('POST', `/api/item-categories/${BALL}/attributes`, OWN, { name: 'Tip size', unit: 'mm', kind: 'number', required: true }))
  await ok(req('POST', `/api/item-categories/${BALL}/attributes`, OWN, { name: 'Model', kind: 'text' }))
  await fails(req('POST', `/api/item-categories/${BALL}/attributes`, OWN, { name: 'Packing', kind: 'list', options: [] }), 400, /List the values/)
  await fails(req('POST', `/api/item-categories/${BALL}/attributes`, OWN, { name: 'model' }), 409)
  const base = { name: 'Ball Pen 0.7 Faber Castell 1423 Black', uom: 'PCS', brand: 'Faber Castell', catId: BALL }
  await fails(req('POST', '/api/items', OWN, { ...base, sku: 'FC-1423-BK' }), 400, /needs Ink colour, Tip size/)
  await fails(req('POST', '/api/items', OWN, { ...base, sku: 'FC-1423-BK', spec: { 'Ink colour': 'Black', 'Tip size': 'fine' } }), 400, /must be a number/)
  await fails(req('POST', '/api/items', OWN, { ...base, sku: 'FC-1423-BK', spec: { 'Ink colour': 'Purple', 'Tip size': '0.7' } }), 400, /not one of/)
  const it = await ok(req('POST', '/api/items', OWN, { ...base, sku: 'FC-1423-BK', spec: { 'ink colour': 'black', 'Tip size': '0.7', Model: '1423' } }))
  assert.deepEqual(it.spec, { 'Ink colour': 'Black', 'Tip size': '0.7', Model: '1423' })
  assert.equal(it.catId, BALL); assert.equal(it.category, 'Stationery'); assert.equal(it.group, 'Pen')
  // search finds it by brand and by attribute value
  assert.ok((await ok(req('GET', '/api/items?q=faber', SAL))).rows.some((r: any) => r.sku === 'FC-1423-BK'))
  assert.ok((await ok(req('GET', '/api/items?q=1423', SAL))).rows.some((r: any) => r.sku === 'FC-1423-BK'))
  // a new required attribute does not stop an existing item from being edited
  await ok(req('POST', `/api/item-categories/${BALL}/attributes`, OWN, { name: 'Packing', kind: 'text', required: true }))
  const cur = await ok(req('GET', '/api/items/FC-1423-BK', OWN))
  await ok(req('PUT', '/api/items/FC-1423-BK', OWN, { name: cur.name, uom: 'PCS', salePrice: '5', version: cur.version, catId: BALL }))
})

test('Brand (22 Dec) and Category optional for every item; SKU / Part Number single code, maker\'s code and old code still searchable', async () => {
  const brandsBefore = await ok(req('GET', '/api/lists/brand', OWN))
  assert.equal((await ok(req('POST', '/api/items', OWN, { sku: 'NOBRAND-1', name: 'No brand', uom: 'PCS' }))).brand, '')
  // spaces only is no brand, and puts no blank value on the Brands list
  assert.equal((await ok(req('POST', '/api/items', OWN, { sku: 'NOBRAND-3', name: 'No brand', uom: 'PCS', brand: '  ' }))).brand, '')
  assert.deepEqual(await ok(req('GET', '/api/lists/brand', OWN)), brandsBefore)
  // a brand is added to it later
  const nb = await ok(req('GET', '/api/items/NOBRAND-1', OWN))
  assert.equal((await ok(req('PUT', '/api/items/NOBRAND-1', OWN, { name: nb.name, uom: 'PCS', brand: 'Philips', version: nb.version }))).brand, 'Philips')
  // a non-stock item and a service need no brand
  assert.equal((await ok(req('POST', '/api/items', OWN, { sku: 'NOBRAND-2', name: 'No brand', uom: 'PCS', kind: 'nonstock' }))).brand, '')
  await ok(req('POST', '/api/items', OWN, { sku: 'SVC-FIT', name: 'Fitting service', uom: 'PCS', kind: 'service' }))
  // a stock item with a brand and no category saves (Category is optional for every item)
  const nc = await ok(req('POST', '/api/items', OWN, { sku: 'NOCAT-1', name: 'No category', uom: 'PCS', brand: 'Philips' }))
  assert.equal(nc.brand, 'Philips')
  await ok(req('POST', '/api/items', OWN, { sku: 'PH-DL-10', name: 'Downlight 10W', uom: 'PCS', brand: 'Philips', partNumber: 'PH-929002', oldCode: 'TALLY-77' }))
  for (const q of ['929002', 'tally-77', 'PH-DL'])
    assert.deepEqual((await ok(req('GET', `/api/items?q=${q}`, SAL))).rows.map((r: any) => r.sku), ['PH-DL-10'], q)
  await fails(req('POST', '/api/items', OWN, { sku: 'PH-DL-10', name: 'Again', uom: 'PCS', brand: 'Philips' }), 409)
  // an existing item with no brand can still be edited (the rule is for new items)
  const led = await ok(req('GET', '/api/items/LED-12', OWN))
  await ok(req('PUT', '/api/items/LED-12', OWN, { name: led.name, uom: led.uom, category: led.category, group: led.group, salePrice: led.salePrice, stdCost: led.stdCost, units: led.units, version: led.version }))
})

test('hidden fields keep their values: a save that leaves out item type, cost centre and finish changes none of them', async () => {
  const it = await ok(req('POST', '/api/items', OWN, { sku: 'KEEP-1', name: 'Keep', uom: 'PCS', brand: 'Philips', itemType: 'Finished', costCentre: 'HO', finish: 'Matt', catId: STAT }))
  const upd = await ok(req('PUT', '/api/items/KEEP-1', OWN, { name: 'Keep 2', uom: 'PCS', version: it.version, catId: STAT }))
  assert.equal(upd.itemType, 'Finished'); assert.equal(upd.costCentre, 'HO'); assert.equal(upd.finish, 'Matt'); assert.equal(upd.brand, 'Philips')
})

test('rename, move (never under itself), switch off and delete with integrity checks', async () => {
  const t = await ok(req('GET', '/api/item-categories', OWN))
  const pen = t.nodes.find((n: any) => n.id === PEN)
  // a cycle is refused
  await fails(req('PUT', `/api/item-categories/${STAT}`, OWN, { name: 'Stationery', parentId: BALL, version: t.nodes.find((n: any) => n.id === STAT).version }), 409, /under itself/)
  // rename: the stock group shown on reports follows, the code stays
  await ok(req('PUT', `/api/item-categories/${PEN}`, OWN, { name: 'Pens', parentId: STAT, version: pen.version }))
  const it = await ok(req('GET', '/api/items/FC-1423-BK', OWN))
  assert.equal(it.group, 'Pen', 'the code stays')
  assert.ok((await ok(req('GET', '/api/list-values', OWN))).some((v: any) => v.list === 'item_group' && v.code === 'Pen' && v.name === 'Pens'))
  // a category with active items cannot be switched off or deleted
  const ball = (await ok(req('GET', '/api/item-categories', OWN))).nodes.find((n: any) => n.id === BALL)
  await fails(req('PUT', `/api/item-categories/${BALL}`, OWN, { name: 'Ball Pen', parentId: PEN, active: false, version: ball.version }), 409, /active item/)
  await fails(req('DELETE', `/api/item-categories/${BALL}`, OWN), 409, /used by 1 item/)
  await fails(req('DELETE', `/api/item-categories/${STAT}`, OWN), 409)
  // move Ball Pen to the top: its items' stock category and group follow
  await ok(req('PUT', `/api/item-categories/${BALL}`, OWN, { name: 'Ball Pen', parentId: null, version: ball.version }))
  const moved = await ok(req('GET', '/api/items/FC-1423-BK', OWN))
  assert.equal(moved.category, 'Ball Pen'); assert.equal(moved.group, '')
  // an unused category can be deleted; an empty one switched off, and then not picked for a new item
  const tmp = await ok(req('POST', '/api/item-categories', OWN, { name: 'Temp' }))
  await ok(req('PUT', `/api/item-categories/${tmp.id}`, OWN, { name: 'Temp', parentId: null, active: false, version: tmp.version }))
  await fails(req('POST', '/api/items', OWN, { sku: 'T-1', name: 'x', uom: 'PCS', brand: 'Philips', catId: tmp.id }), 400, /inactive/)
  await ok(req('DELETE', `/api/item-categories/${tmp.id}`, OWN))
  await fails(req('DELETE', `/api/item-categories/${BALL}`, SAL), 403)
})

test('delete (22 Dec): refused with anything under it, item (even switched off) or subcategory; an emptied one goes and does not come back', async () => {
  const mk = (name: string, parentId?: string) => ok(req('POST', '/api/item-categories', OWN, { name, parentId }))
  const top = await mk('Del Top'), mid = await mk('Del Mid', top.id), low = await mk('Del Low', mid.id)
  await ok(req('POST', `/api/item-categories/${low.id}/attributes`, OWN, { name: 'Size' }))
  const it = await ok(req('POST', '/api/items', OWN, { sku: 'DEL-1', name: 'x', uom: 'PCS', catId: low.id, spec: {} }))
  await fails(req('DELETE', `/api/item-categories/${top.id}`, OWN), 409, /has subcategories/)
  // the stock category on the reports' list is in use by that item too
  await fails(req('DELETE', '/api/records/list:item_category/Del%20Top', OWN), 409)
  // a switched-off item still counts
  await ok(req('PUT', '/api/items/DEL-1', OWN, { name: 'x', uom: 'PCS', active: false, version: it.version, catId: low.id }))
  assert.equal((await ok(req('GET', '/api/item-categories', OWN))).nodes.find((n: any) => n.id === low.id).items, 1)
  await fails(req('DELETE', `/api/item-categories/${low.id}`, OWN), 409, /used by 1 item/)
  await ok(req('DELETE', '/api/records/item/DEL-1', OWN))
  await fails(req('DELETE', `/api/item-categories/${low.id}`, SAL), 403)
  await fails(req('DELETE', `/api/item-categories/${mid.id}`, OWN), 409, /has subcategories/)
  for (const c of [low, mid, top]) assert.deepEqual(await ok(req('DELETE', `/api/item-categories/${c.id}`, OWN)), { deleted: c.id })
  assert.ok(!(await ok(req('GET', '/api/item-categories', OWN))).nodes.some((n: any) => n.name.startsWith('Del ')))
  assert.ok(!(await ok(req('GET', '/api/list-values', OWN))).some((v: any) => v.name.startsWith('Del ')), 'gone from the stock categories and groups too')
  await mk('Del Top') // the name is free again
})

test('a family from the preview: only the ticked variants, with their edited codes, each its own stock item', async () => {
  const fam = { sku: 'FC-BP-1423', name: 'Faber Castell Ball Pen 1423', uom: 'PCS', cost: '3', price: '5', brand: 'Faber Castell', catId: BALL, spec: { 'Tip size': '0.7', Model: '1423', Packing: '1x10' },
    attributes: [{ name: 'Ink colour', values: [{ value: 'Black' }, { value: 'Blue' }, { value: 'Green' }, { value: 'Red' }, { value: 'Purple' }] }] }
  const v = (c: string, sku: string, extra: object = {}) => ({ values: { 'Ink colour': c }, sku, name: `Ball Pen 0.7 Faber Castell 1423 ${c}`, ...extra })
  // a family may have no brand (22 Dec); its variants have none either
  await ok(req('POST', '/api/item-templates', OWN, { ...fam, sku: 'NB-FAM-1', name: 'No brand family', brand: undefined, variants: [v('Blue', 'NB-FAM-1-BL', { name: 'No brand family Blue' })] }))
  assert.equal((await ok(req('GET', '/api/items/NB-FAM-1-BL', OWN))).brand, '')
  await fails(req('POST', '/api/item-templates', OWN, { ...fam, variants: [v('Blue', 'FC-1423-BK')] }), 400, /already exists/)
  await fails(req('POST', '/api/item-templates', OWN, { ...fam, variants: [v('Blue', 'X1', { barcode: '777001' }), v('Green', 'X2', { barcode: '777001' })] }), 400, /used twice/)
  await fails(req('POST', '/api/item-templates', OWN, { ...fam, variants: [v('Blue', 'X1'), v('Blue', 'X2')] }), 400, /twice/)
  await fails(req('POST', '/api/item-templates', OWN, { ...fam, variants: [v('Orange', 'X1')] }), 400, /choose one of/)
  await fails(req('POST', '/api/item-templates', OWN, { ...fam, variants: [] }), 400)
  await fails(req('POST', '/api/item-templates', OWN, { ...fam, variants: [v('Blue', 'X1', { uom: 'NOPE' })] }), 400, /not in Units/)
  // Purple does not exist as a product: unticked, so not sent. Blue sells in packets at its own price.
  const r = await ok(req('POST', '/api/item-templates', OWN, { ...fam, variants: [v('Blue', 'FC-1423-BL', { barcode: '777010', price: '5.5' }), v('Green', 'FC-1423-GR'), v('Red', 'FC-1423-RD', { cost: '3.2' })] }))
  assert.deepEqual(r.made, ['FC-1423-BL', 'FC-1423-GR', 'FC-1423-RD'])
  assert.equal(r.variants.length, 3, 'no uncontrolled combinations')
  const bl = await ok(req('GET', '/api/items/FC-1423-BL', OWN))
  assert.equal(Number(bl.salePrice), 5.5); assert.equal(bl.brand, 'Faber Castell'); assert.equal(bl.catId, BALL); assert.equal(bl.variantOf, 'FC-BP-1423')
  assert.equal(bl.spec['Ink colour'], 'Blue'); assert.equal(bl.spec['Tip size'], '0.7')
  assert.equal(Number((await ok(req('GET', '/api/items/FC-1423-RD', OWN))).stdCost), 3.2)
  const famRow = await ok(req('GET', '/api/items/FC-BP-1423', OWN))
  assert.equal(famRow.active, false, 'the family is never stocked or sold'); assert.equal(famRow.hasVariants, true)
  assert.equal((await ok(req('GET', '/api/barcodes/777010', SAL))).sku, 'FC-1423-BL')
  // the old screen still makes every combination at once when no list is sent
  const old = await ok(req('POST', '/api/item-templates', OWN, { sku: 'OLD-T', name: 'Old way', cost: '1', price: '2', attributes: [{ name: 'Size', values: [{ value: 'S' }, { value: 'M' }] }] }))
  assert.equal(old.made.length, 2)
})

test('each variant keeps its own stock: receiving one leaves the others at zero', async () => {
  await ok(req('POST', '/api/items/FC-1423-BL/opening-stock', OWN, { qty: '10', unitCost: '3', stores: [{ wh: 'WH-DXB-MAIN', qty: '10' }] }))
  const t = await ok(req('GET', '/api/item-templates/FC-BP-1423', OWN))
  const stock = Object.fromEntries(t.variants.map((v: any) => [v.sku, Number(v.stock)]))
  assert.deepEqual(stock, { 'FC-1423-BL': 10, 'FC-1423-GR': 0, 'FC-1423-RD': 0 })
  assert.equal(t.total, 10)
  // finance reads but does not change the catalogue
  assert.equal((await ok(req('GET', '/api/item-categories', FIN))).canEdit, false)
})

test('a stock category and group added on the old lists screen also join the tree, and an item saved with them is filed there', async () => {
  await ok(req('POST', '/api/lists/item_category', OWN, { name: 'Solar' }))
  await ok(req('POST', '/api/lists/item_group', OWN, { name: 'Solar Panels', parent: 'Solar' }))
  const t = await ok(req('GET', '/api/item-categories', OWN))
  const solar = t.nodes.find((n: any) => n.name === 'Solar' && !n.parentId)
  const panels = t.nodes.find((n: any) => n.name === 'Solar Panels' && n.parentId === solar?.id)
  assert.ok(solar && panels, 'both in the tree')
  const it = await ok(req('POST', '/api/items', OWN, { sku: 'SOL-1', name: 'Panel', uom: 'PCS', brand: 'Jinko', category: 'Solar', group: 'Solar Panels' }))
  assert.equal(it.catId, panels.id)
})
