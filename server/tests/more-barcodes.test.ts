/* 30 Dec (client): one unit of an item can have more than one barcode; any of them finds that unit. */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

let app: FastifyInstance, teardown: () => Promise<void>, WH = '', SAL = ''
before(async () => { ({ app, teardown } = await setup()); [WH, SAL] = await Promise.all(['yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string] })
after(async () => teardown?.())
const call = async (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) => { const r = await app.inject({ method, url: `/api${url}`, headers: { cookie }, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.json() } }
const base = { name: 'Two-code soap', uom: 'PCS', stdCost: '3', salePrice: '5', barcode: '88001' }
const BOX = { uom: 'BOX', factor: '12', barcode: '88012', price: '55' }
const item = async (s: string) => (await call('GET', `/items/${s}`, WH)).body
const edit = async (patch: object) => { const now = await item('TC-1'); return call('PUT', '/items/TC-1', WH, { ...base, units: [BOX], ...patch, version: now.version }) }

test('a second barcode on the piece and the box: saved, read back and scanned as that unit', async () => {
  const r = await call('POST', '/items', WH, { sku: 'TC-1', ...base, units: [BOX], moreBarcodes: [{ uom: 'PCS', barcode: '88002' }, { uom: 'BOX', barcode: '88013' }] })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.deepEqual((await item('TC-1')).moreBarcodes, [{ uom: 'BOX', barcode: '88013' }, { uom: 'PCS', barcode: '88002' }])
  for (const [c, uom, factor] of [['88001', 'PCS', 1], ['88002', 'PCS', 1], ['88012', 'BOX', 12], ['88013', 'BOX', 12]] as const) for (const who of [WH, SAL]) {
    const b = (await call('GET', `/barcodes/${c}`, who)).body; assert.deepEqual([b.sku, b.uom, Number(b.factor)], ['TC-1', uom, factor])
  }
  assert.equal((await call('GET', '/items?q=88013', WH)).body.rows[0].sku, 'TC-1')
  const bulk = (await call('GET', '/items/bulk', WH)).body.rows; assert.equal(bulk.find((x: { sku: string }) => x.sku === 'TC-1').moreBarcodes.length, 2); assert.ok(!('moreBarcodes' in bulk.find((x: { sku: string }) => x.sku === 'LED-12')))
})
test('a save that does not send them keeps them', async () => {
  assert.equal((await edit({ name: 'Renamed' })).status, 200); assert.equal((await item('TC-1')).moreBarcodes.length, 2)
})
test('a barcode is never on two items or two units', async () => {
  const other = await call('POST', '/items', WH, { sku: 'TC-2', name: 'Other', uom: 'PCS', barcode: '88013' }); assert.equal(other.status, 409); assert.match(other.body.message, /88013 already belongs to TC-1/)
  const mine = await edit({ moreBarcodes: [{ uom: 'PCS', barcode: '100002' }] }); assert.equal(mine.status, 409); assert.match(mine.body.message, /belongs to LED-12/)
  const twice = await edit({ moreBarcodes: [{ uom: 'PCS', barcode: '88012' }] }); assert.equal(twice.status, 409); assert.match(twice.body.message, /used twice/)
  assert.equal((await edit({ moreBarcodes: [{ uom: 'CTN', barcode: '88144' }] })).status, 400)
  assert.equal((await item('TC-1')).moreBarcodes.length, 2, 'a refused save changes nothing')
})
test('a cleared barcode is followed by the next one, and a pack taken off frees its barcodes', async () => {
  assert.equal((await edit({ units: [{ ...BOX, barcode: null }] })).status, 200)
  let now = await item('TC-1'); assert.equal(now.units[0].barcode, '88013'); assert.deepEqual(now.moreBarcodes, [{ uom: 'PCS', barcode: '88002' }])
  assert.equal((await edit({ units: [], moreBarcodes: [] })).status, 200)
  now = await item('TC-1'); assert.deepEqual(now.moreBarcodes, [])
  for (const c of ['88002', '88012', '88013']) assert.equal((await call('GET', `/barcodes/${c}`, WH)).status, 404)
})
