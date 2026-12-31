import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import type { Db } from '../src/db.js'

/* 27 Dec (client): per piece, a carton never costs more than a box, nor a box more than a piece; the same is fine. Held
   wherever a price is set: a new item, an edit, a customer's or a group's price, new variant prices. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', WH = '', SAL = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; WH = c[1]!; SAL = c[2]!
})
after(async () => teardown?.())
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const req = (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url: `/api${url}`, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const no = async (r: ReturnType<typeof req>, why: RegExp) => { const x = await r; assert.equal(x.statusCode, 400, x.body); assert.match(x.json().message, why) }
const units = (box: string | null, ctn: string | null) => [{ uom: 'BOX', factor: '12', price: box }, { uom: 'CTN', factor: '144', price: ctn }]
const soap = (sku: string, price: string, u: object[]) => ({ sku, name: `Soap ${sku}`, uom: 'PCS', brand: 'Generic', salePrice: price, stdCost: '3', units: u })
const today = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)

test('a new item: a dearer pack is refused with the most it can cost; the same per piece is saved', async () => {
  await no(req('POST', '/items', WH, soap('PP1', '5', units('65', '600'))), /BOX price AED 65\.00 is dearer per piece than PCS\..*AED 60\.00 at most/)
  await no(req('POST', '/items', OWN, soap('PP1', '5', units('55', '700'))), /12 BOX cost AED 660\.00/)
  await no(req('POST', '/items', OWN, soap('PP1', '5', units('55', null))), /CTN price AED 720\.00 \(left blank/)
  await no(req('POST', '/items', OWN, soap('PP1', '5', units('5', '600'))), /must be more than the PCS price/)
  await ok(req('POST', '/items', WH, soap('PP1', '5', units('60', '720')))); await ok(req('POST', '/items', WH, soap('PP2', '5', units(null, null))))
})
test('an edit: a lower piece price or a dearer box is refused; prices already out of step do not hold up other changes', async () => {
  const read = () => ok(req('GET', '/items/PP1', WH))
  const save = async (x: object) => { const i = await read(); return req('PUT', '/items/PP1', WH, { ...soap('PP1', '5', units('60', '720')), version: i.version, ...x }) }
  await no(save({ salePrice: '4' }), /AED 48\.00 at most/); await no(save({ units: units('61', '720') }), /AED 60\.00 at most/)
  await ok(save({ units: units('55', '600') }))
  await owner.query(`UPDATE item_unit SET price=70 WHERE sku='PP1' AND uom='BOX'`)
  await ok(save({ units: units('70', '600'), name: 'Soap renamed' })); assert.equal((await read()).name, 'Soap renamed')
  await no(save({ units: units('69', '600') }), /at most/); await ok(save({ units: units('55', '600') }))
})
test('customer prices: each unit against the customer\'s other units on the same dates', async () => {
  const at = (x: object) => req('POST', '/customer-prices', SAL, { customerId: 'c1', sku: 'PP1', validFrom: today, ...x })
  await ok(at({ price: '4.50' })); await no(at({ uom: 'BOX', price: '56' }), /AED 54\.00 at most/)
  const box = await ok(at({ uom: 'BOX', price: '54' })); await no(req('PUT', `/customer-prices/${box.id}`, SAL, { price: '55', version: box.version }), /at most/)
  await ok(req('POST', '/customer-prices', SAL, { customerId: 'c2', sku: 'PP1', uom: 'BOX', price: '56', validFrom: today })) // another customer's price is their own
})
test('new prices for a whole variant family are held to it', async () => {
  await ok(req('POST', '/item-templates', WH, { sku: 'PPT', name: 'Soap family', cost: '3', price: '5', attributes: [{ name: 'Scent', values: [{ value: 'Rose', code: 'R' }] }] }))
  await owner.query(`INSERT INTO item_unit (company_id, sku, uom, factor, price) SELECT company_id, sku, 'BOX', 12, 55 FROM item WHERE sku='PPT-R'`)
  await no(req('POST', '/item-templates/PPT/reprice', WH, { price: '4' }), /PPT-R: BOX price.*AED 48\.00 at most/)
  assert.equal(Number((await ok(req('GET', '/items/PPT-R', WH))).salePrice), 5); await ok(req('POST', '/item-templates/PPT/reprice', WH, { price: '6' }))
})
test('a pack the wrong way round (31 Dec): one PCS never holds 1,000 CTN, on a new item, an edit or the units list; one saved earlier holds up nothing else', async () => {
  const cup = (x: object = {}) => ({ ...soap('CUP1', '120', [{ uom: 'PCS', factor: '1000', price: null }]), uom: 'CTN', ...x })
  await no(req('POST', '/items', WH, cup()), /wrong way round: it says one PCS holds 1000 CTN/)
  await ok(req('POST', '/items', WH, cup({ units: [] })))
  const save = async (x: object) => req('PUT', '/items/CUP1', WH, { ...cup(), version: (await ok(req('GET', '/items/CUP1', WH))).version, ...x })
  await no(save({}), /wrong way round/)
  await owner.query(`INSERT INTO item_unit (company_id, sku, uom, factor) SELECT company_id, sku, 'PCS', 1000 FROM item WHERE sku='CUP1'`)
  await ok(save({ name: 'Cup renamed' })); await no(save({ units: [{ uom: 'PCS', factor: '500', price: null }] }), /wrong way round/)
  await ok(save({ units: [] }))
})
test('the chart of accounts says which accounts the company added (31 Dec)', async () => {
  const list = async () => (await ok(req('GET', '/accounts', OWN))) as unknown as { code: string; name: string; own: boolean }[]
  const was = await list(), group = (await owner.query(`SELECT group_id FROM account WHERE code='${was.find(a => !a.own)!.code}' AND group_id IS NOT NULL LIMIT 1`)).rows[0]
  assert.ok(was.some(a => !a.own))
  await owner.query(`INSERT INTO account (company_id, code, name, type, group_id) SELECT company_id, '9977', 'Sudheesh', type, $1 FROM account WHERE code=$2 LIMIT 1`, [group?.group_id ?? null, was[0]!.code])
  assert.deepEqual((await list()).filter(a => a.own && !was.some(w => w.code === a.code)).map(a => a.name), ['Sudheesh'])
})
