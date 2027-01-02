/* 27 Dec: a carton, a box and a piece each have their own barcode. Scanning different packs of one item keeps them apart
   on the line at their own prices, margins count the stock unit once, and the items file brings the packs in. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addToLine, basketMore, compound, findByCode, mixPrice, mixQty, packPriceProblem } from '../src/lib/units'
import { settleBarcodes } from '../src/lib/barcodes'
import { packPriceProblem as serverSays } from '../server/src/packPrices'
import { itemAttention, itemChecks } from '../src/lib/itemChecks'
import { lineMargin, orderMargin } from '../src/components/LineMargin'
import { applyRows, checkRows, defaultOptions, exportRows, importDef, mapColumns, templateHeader, toRecords } from '../src/lib/dataimport'
import { basket } from '../src/lib/pos'
import { seedData } from '../src/lib/seed'
import { today } from '../src/lib/util'
import type { Item } from '../src/lib/types'

const soap = { sku: 'SOAP', name: 'Hand soap', barcode: 'PC-001a', uom: 'PCS', price: 5, cost: 3, uoms: [{ uom: 'BOX', factor: 12, barcode: 'BX-012', price: 55 }, { uom: 'CTN', factor: 144, barcode: 'CT-144', price: 600 }] } as Item
const own = (u: string) => Math.round(({ PCS: 5, BOX: 55 / 12, CTN: 600 / 144 } as Record<string, number>)[u]! * 10000) / 10000
const total = (l: { qty: number; amount?: number }) => Math.round(l.qty * l.amount! * 100) / 100
const ctn = { sku: 'SOAP', qty: 144, uom: 'CTN', amount: own('CTN') }

test('a carton then a box: 1 CTN 1 BOX, each at its own price', () => {
  const l = addToLine(ctn, soap, 'BOX', 1, own)
  assert.equal(l.qty, 156); assert.equal((l as { mix?: boolean }).mix, true); assert.equal(compound(soap, l.qty), '1 CTN 1 BOX'); assert.equal(total(l), 655)
  const p = addToLine(l, soap, 'PCS', 1, own); assert.equal(compound(soap, p.qty), '1 CTN 1 BOX 1 PCS'); assert.ok(Math.abs(total(p) - 660) <= 0.01)
  const box = addToLine({ sku: 'SOAP', qty: 12, uom: 'BOX', amount: own('BOX') }, soap, 'CTN', 1, own); assert.equal(total(box), 655, 'either order')
})
test('the same pack again is only counted up', () => {
  assert.deepEqual(addToLine(ctn, soap, 'CTN', 1, own), { ...ctn, qty: 288 })
})
test('a price typed by hand stays for what was on the line; no pack prices or a purchase: the price does not move', () => {
  assert.equal(total(addToLine({ ...ctn, amount: 4 }, soap, 'BOX', 1, own)), Math.round((576 + 55) * 100) / 100)
  const plain = { ...soap, uoms: soap.uoms!.map(({ price: _p, ...u }) => u) } as Item
  assert.equal(addToLine({ ...ctn, amount: 4.5 }, plain, 'BOX', 1, () => 5).amount, 4.5)
  assert.equal(addToLine({ ...ctn, amount: 3 }, soap, 'BOX', 1).amount, 3)
})
test('a typed mixed quantity is priced again only at the packs own prices', () => {
  const l = addToLine(ctn, soap, 'BOX', 1, own)
  assert.equal(mixQty(l, soap, 288, own).amount, own('CTN')); assert.equal(mixQty({ ...l, amount: 4 }, soap, 288, own).amount, 4)
  assert.equal(mixPrice(soap, 5, own), 5)
})
test('barcodes match whatever their letters case', () => {
  assert.deepEqual(['PC-001A', 'pc-001a', 'bx-012', 'CT-144'].map(c => findByCode([soap], c)?.uom), ['PCS', 'PCS', 'BOX', 'CTN'])
})
test('margin of a carton line: the cost is counted once per piece', () => {
  const m = lineMargin({ sku: 'SOAP', qty: 144, net: 600 }, { SOAP: 3 })
  assert.equal(m.cost, 432); assert.equal(m.pct!.toFixed(1), '28.0'); assert.equal(orderMargin([{ sku: 'SOAP', qty: 144, net: 600 }], { SOAP: 3 }).pct!.toFixed(1), '28.0')
})
test('the till charges a scanned carton its own price; a piece price is still rounded to the fils after a discount', () => {
  assert.equal(basket([{ sku: 'SOAP', qty: 144, price: 4.1667 }]).net, 600); assert.equal(basket([{ sku: 'SOAP', qty: 156, price: 4.1987 }]).net, 655)
  assert.equal(basket([{ sku: 'SOAP', qty: 10, price: 5.55, discPct: 5 }]).net, 52.7)
})
test('the Find items basket keeps another pack beside the first', () => {
  const b = { sku: 'SOAP', name: '', uom: 'CTN', qty: 1, stockUom: 'PCS', units: [], available: null, kind: 'stock' }
  assert.deepEqual(basketMore(basketMore(basketMore(b, 'BOX', 1), 'BOX', 1), 'CTN', 1), { ...b, qty: 2, also: [{ sku: 'SOAP', uom: 'BOX', qty: 2 }] })
})
test('items file: packs with barcodes come in, blanks and unnamed packs stay, mistakes are named', () => {
  const d = seedData(), o = { ...defaultOptions(d), date: today() }
  const run = (...rows: Record<string, string>[]) => {
    const cols = importDef('items').cols, sheet = [templateHeader('items'), ...rows.map(r => cols.map(c => r[c.key] ?? ''))]
    return checkRows(d, 'items', toRecords(sheet, mapColumns(importDef('items'), sheet)), o)
  }
  const good = run({ sku: 'SOAP-1', name: 'Soap', uom: 'PCS', cost: '3', price: '5', barcode: '880001', pack1Unit: 'BOX', pack1Holds: '12', pack1Barcode: '880012', pack1Price: '60', pack2Unit: 'ctn', pack2Holds: '144', pack2Barcode: '880144' })
  assert.deepEqual(good[0]!.errors, []); applyRows(d, 'items', good, o, 'u1')
  const it = () => d.items.find(i => i.sku === 'SOAP-1')!
  assert.deepEqual(it().uoms, [{ uom: 'BOX', factor: 12, barcode: '880012', price: 60 }, { uom: 'CTN', factor: 144, barcode: '880144' }])
  applyRows(d, 'items', run({ sku: 'SOAP-1', pack1Unit: 'CTN', pack1Price: '600' }), o, 'u1')
  assert.deepEqual(it().uoms!.find(u => u.uom === 'CTN'), { uom: 'CTN', factor: 144, barcode: '880144', price: 600 }); assert.equal(it().uoms!.length, 2)
  const back = exportRows(d, 'items').find(r => r[0] === 'SOAP-1')!; assert.equal(back.length, importDef('items').cols.length); assert.deepEqual(back.slice(19, 27), ['BOX', '12', '880012', '60', 'CTN', '144', '880144', '600'])
  const bad = (r: Record<string, string>) => run({ name: 'X', ...r })[0]!.errors.join(' ')
  assert.match(bad({ sku: 'B1', pack1Unit: 'BOX', pack1Holds: '6', pack1Barcode: '880144' }), /already used by another item/)
  assert.match(bad({ sku: 'B2', barcode: '880012' }), /already used by another item/)
  assert.match(bad({ sku: 'B3', pack1Barcode: '990001' }), /enter its unit/); assert.match(bad({ sku: 'B4', pack1Unit: 'BOX' }), /enter how many PCS one BOX holds/)
  assert.match(bad({ sku: 'B5', barcode: '990002', pack1Unit: 'BOX', pack1Holds: '6', pack1Barcode: '990002' }), /appears twice/)
  assert.match(bad({ sku: 'B6', pack1Unit: 'BOX', pack1Holds: '6', pack2Unit: 'CTN', pack2Holds: '6' }), /same number/); assert.match(bad({ sku: 'B7', pack1Unit: 'BOX', pack1Holds: '1' }), /more than 1/)
})

test('pack prices: the smaller the unit the dearer per piece, the same is fine; screen and server say the same', () => {
  const say = (price: number, ...packs: [string, number, number?][]) => {
    const uoms = packs.map(([uom, factor, p]) => ({ uom, factor, ...(p == null ? {} : { price: p }) }))
    const screen = packPriceProblem('PCS', price, uoms), server = serverSays([{ uom: 'PCS', factor: 1, price }, ...uoms])
    assert.equal(!!screen, !!server, `${screen?.text} / ${server}`); return screen && { at: screen.at, text: screen.text, server: server! }
  }
  assert.equal(say(5, ['BOX', 12, 55], ['CTN', 144, 600]), null)
  assert.equal(say(5, ['CTN', 144, 720], ['BOX', 12, 60]), null) // the same per piece, in any order
  assert.equal(say(5, ['BOX', 12], ['CTN', 144]), null); assert.equal(say(4.58, ['BOX', 12, 55]), null) // 4.58 is 55 / 12 to the fils
  const dear = say(5, ['BOX', 12, 65])!; assert.equal(dear.at, 'BOX'); assert.match(dear.text, /BOX price AED 65\.00 is dearer per piece than PCS\. 12 PCS cost AED 60\.00.*AED 60\.00 at most/); assert.match(dear.server, /AED 60\.00 at most/)
  const ctn = say(5, ['BOX', 12, 55], ['CTN', 144, 700])!; assert.equal(ctn.at, 'CTN'); assert.match(ctn.text, /12 BOX cost AED 660\.00/)
  const blank = say(5, ['BOX', 12, 55], ['CTN', 144])!; assert.match(blank.text, /CTN has no price of its own, so it sells at AED 720\.00/); assert.match(blank.server, /left blank, so 144 times the piece price/)
  assert.match(say(5, ['BOX', 12, 5])!.text, /must be more than the PCS price of AED 5\.00/); assert.match(say(5, ['BOX', 12, 55], ['CTN', 144, 50])!.text, /more than the BOX price/)
  assert.equal(say(0, ['BOX', 12, 55]), null); assert.ok(say(0, ['BOX', 12, 55], ['CTN', 144, 700])); assert.equal(say(5), null)
})
test('pack prices: the items file refuses them, and items already out of step are listed to check', () => {
  const d = seedData(), o = { ...defaultOptions(d), date: today() }
  const run = (r: Record<string, string>) => checkRows(d, 'items', toRecords([templateHeader('items'), importDef('items').cols.map(c => r[c.key] ?? '')], mapColumns(importDef('items'), [templateHeader('items')])), o)
  const box = { pack1Unit: 'BOX', pack1Holds: '12' }
  assert.match(run({ sku: 'S1', name: 'S', uom: 'PCS', price: '5', ...box, pack1Price: '65' })[0]!.errors.join(), /BOX price .*65\.00 is dearer per piece/)
  const ok = run({ sku: 'S1', name: 'S', uom: 'PCS', price: '5', ...box, pack1Price: '55' }); assert.deepEqual(ok[0]!.errors, []); applyRows(d, 'items', ok, o, 'u1')
  assert.match(run({ sku: 'S1', price: '4' })[0]!.errors.join(), /48\.00 at most/) // only the list price in the row
  const it = d.items.find(i => i.sku === 'S1')!; assert.deepEqual(itemChecks([...d.items]).packPrices, [])
  it.price = 4; assert.deepEqual(itemChecks([...d.items]).packPrices, ['S1']); assert.match(itemAttention(it, [...d.items]).join(), /dearer per piece/)
  assert.deepEqual(run({ sku: 'S1', brand: 'Other' })[0]!.errors, []) // nothing about its prices in the row
})

/* 30 Dec: more than one barcode for one unit */
const two = { ...soap, moreBarcodes: [{ uom: 'BOX', barcode: 'BX-new' }, { uom: 'PCS', barcode: 'PC-new' }] } as Item
test('any barcode of a unit finds that unit', () => {
  for (const [c, u] of [['BX-012', 'BOX'], ['bx-NEW', 'BOX'], ['PC-new', 'PCS'], ['CT-144', 'CTN']]) assert.equal(findByCode([two], c!)?.uom, u, c)
  assert.equal(findByCode([two], 'BX-none'), undefined)
})
test('a cleared barcode is replaced by the next one of its unit; a pack taken off takes its barcodes with it', () => {
  const a = structuredClone(two); a.uoms![0]!.barcode = ''; settleBarcodes(a)
  assert.equal(a.uoms![0]!.barcode, 'BX-new'); assert.deepEqual(a.moreBarcodes, [{ uom: 'PCS', barcode: 'PC-new' }])
  const b = structuredClone(two); b.uoms = [b.uoms![1]!]; settleBarcodes(b); assert.deepEqual(b.moreBarcodes, [{ uom: 'PCS', barcode: 'PC-new' }])
})
test('the items file takes several barcodes in one cell, keeps the others for a single one, and gives them back', () => {
  const d = seedData(), o = defaultOptions(d), run = (row: Record<string, string>) => { const recs = [{ line: 2, values: row }]; const c = checkRows(d, 'items', recs, o); if (!c[0]!.errors.length) applyRows(d, 'items', c, o, 'u1'); return c[0]! }
  assert.deepEqual(run({ sku: 'TWO-1', name: 'Two codes', uom: 'PCS', price: '5', barcode: '77001, 77002', pack1Unit: 'BOX', pack1Holds: '12', pack1Barcode: '77011,77012,77013', pack1Price: '55' }).errors, [])
  const it = () => d.items.find(i => i.sku === 'TWO-1')!
  assert.equal(it().barcode, '77001'); assert.equal(it().uoms![0]!.barcode, '77011')
  assert.deepEqual(it().moreBarcodes, [{ uom: 'PCS', barcode: '77002' }, { uom: 'BOX', barcode: '77012' }, { uom: 'BOX', barcode: '77013' }])
  const row = exportRows(d, 'items').find(r => r[0] === 'TWO-1')!; assert.equal(row[2], '77001, 77002'); assert.ok(row.includes('77011, 77012, 77013'))
  assert.deepEqual(run({ sku: 'TWO-1', barcode: '77001', price: '5' }).errors, []); assert.equal(it().moreBarcodes!.length, 3)
  assert.match(run({ sku: 'TWO-2', name: 'Copy', barcode: '77013' }).errors.join(), /already used by another item/)
  assert.match(run({ sku: 'TWO-3', name: 'Bad', barcode: '77031, 7!' }).errors.join(), /4 to 40 letters/)
})
