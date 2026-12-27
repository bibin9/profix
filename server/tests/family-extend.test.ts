import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* 27 Dec: attributes and values the category got later go on a product family that is already there, with new variants beside
   the ones made so far. The old variants keep their code, name, price and stock, and reports by family count them all. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', WH = '', SAL = '', FIN = '', CAT = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'yousuf', 'aisha', 'arjun'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; WH = c[1]!; SAL = c[2]!; FIN = c[3]!
})
after(async () => teardown?.())
type R = { statusCode: number; body: string; json: () => any }
const req = (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } }) as unknown as Promise<R>
const ok = async (r: Promise<R>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const fails = async (r: Promise<R>, code: number, text?: RegExp) => { const x = await r; assert.equal(x.statusCode, code, x.body); if (text) assert.match(x.json().message ?? x.body, text) }
const extend = (body: object, who = OWN, sku = 'FE-PEN') => req('POST', `/api/item-templates/${sku}/extend`, who, body)
const family = () => ok(req('GET', '/api/item-templates/FE-PEN', OWN))
const row = (values: Record<string, string>, sku: string) => ({ values, sku, name: `Pen ${Object.values(values).join(' ')}` })

test('a family made before its category got two more attributes', async () => {
  CAT = (await ok(req('POST', '/api/item-categories', OWN, { name: 'Extend pens' }))).id
  await ok(req('POST', `/api/item-categories/${CAT}/attributes`, OWN, { name: 'Colour', kind: 'list', options: ['Black', 'Blue', 'Red'] }))
  await ok(req('POST', '/api/item-templates', OWN, { sku: 'FE-PEN', name: 'Pen', uom: 'PCS', cost: '1', price: '2', catId: CAT, spec: {}, attributes: [{ name: 'Colour', values: [{ value: 'Black' }, { value: 'Blue' }] }],
    variants: [row({ Colour: 'Black' }, 'FE-PEN-BLAC'), row({ Colour: 'Blue' }, 'FE-PEN-BLUE')] }))
  await ok(req('POST', `/api/item-categories/${CAT}/attributes`, OWN, { name: 'Tip', kind: 'list', options: ['Fine', 'Broad'] }))
  await ok(req('POST', `/api/item-categories/${CAT}/attributes`, OWN, { name: 'Weight', unit: 'g', kind: 'number' }))
})

test('only those who create items may add to a family; nothing to add, and wrong values, are refused', async () => {
  const b = { attributes: [{ name: 'Colour', values: ['Red'] }], variants: [row({ Colour: 'Red' }, 'FE-PEN-RED')] }
  await fails(extend(b, SAL), 403); await fails(extend(b, FIN), 403)
  await fails(extend({}), 400, /Nothing to add/)
  await fails(extend({ attributes: [{ name: 'Tip', values: [] }] }), 400, /at least one value/)
  await fails(extend({ attributes: [{ name: 'Tip', values: ['Chisel'] }] }), 400, /not one of/)
  await fails(extend({ attributes: [{ name: 'Weight', values: ['heavy'] }] }), 400, /must be a number/)
  await fails(extend({ variants: [row({ Colour: 'Black' }, 'FE-PEN-X')] }), 400, /FE-PEN-BLAC already is this combination/)
  await fails(extend({ ...b, variants: [row({ Colour: 'Red' }, 'LED-12')] }), 400, /already exists/)
  await fails(extend({ existing: [{ sku: 'LED-12', values: { Colour: 'Red' } }], ...b }), 400, /not a variant/)
  await fails(extend({ existing: [{ sku: 'FE-PEN-BLAC', values: { Colour: 'Blue' } }] }), 400, /same combination/)
  await fails(extend(b, OWN, 'LED-12'), 404)
  const t = await family()
  assert.equal(t.attributes.length, 1); assert.equal(t.attributes[0].values.length, 2); assert.equal(t.variants.length, 2)
})

test('a new value of an attribute it has: the warehouse adds it, the old variants stay as they were', async () => {
  const before = await ok(req('GET', '/api/items/FE-PEN-BLAC', OWN))
  const r = await ok(extend({ attributes: [{ name: 'Colour', values: ['Red', 'black'] }], variants: [row({ Colour: 'red' }, 'FE-PEN-RED')] }, WH))
  assert.deepEqual(r.made, ['FE-PEN-RED']); assert.equal(r.missing, 0)
  assert.deepEqual(r.attributes[0].values.map((v: any) => v.value), ['Black', 'Blue', 'Red'])
  assert.deepEqual(await ok(req('GET', '/api/items/FE-PEN-BLAC', OWN)), before)
  const red = await ok(req('GET', '/api/items/FE-PEN-RED', OWN))
  assert.equal(red.catId, CAT); assert.deepEqual(red.spec, { Colour: 'Red' }); assert.equal(red.variantOf, 'FE-PEN')
})

test('two new attributes: the old variants take their values, new ones join the same family', async () => {
  const had = await ok(req('GET', '/api/items/FE-PEN-BLAC', OWN))
  const all = ['BLAC', 'BLUE', 'RED'].map(c => ({ sku: `FE-PEN-${c}`, values: { Tip: 'Fine', Weight: '8' } }))
  await fails(extend({ attributes: [{ name: 'Tip', values: ['Fine'] }], existing: [{ sku: 'FE-PEN-BLAC', values: { Tip: 'Broad' } }] }), 400, /choose one of Fine/)
  const r = await ok(extend({ attributes: [{ name: 'Tip', values: ['Fine', 'Broad'] }, { name: 'Weight', values: ['8', '12.5'] }], existing: all,
    variants: [row({ Colour: 'Black', Tip: 'Broad', Weight: '8' }, 'FE-PEN-BLAC-BROA-8'), row({ Colour: 'Red', Tip: 'Broad', Weight: '12.5' }, 'FE-PEN-RED-BROA-12')] }))
  assert.equal(r.variants.length, 5); assert.equal(r.missing, 12 - 5)
  const now = await ok(req('GET', '/api/items/FE-PEN-BLAC', OWN))
  assert.deepEqual(now.spec, { Colour: 'Black', Tip: 'Fine', Weight: '8' })
  for (const k of ['sku', 'name', 'salePrice', 'stdCost', 'barcode', 'active']) assert.deepEqual(now[k], had[k], k)
  await fails(extend({ variants: [row({ Colour: 'Black', Tip: 'Fine', Weight: '8' }, 'FE-PEN-DUP')] }), 400, /FE-PEN-BLAC already is/)
  // reports: one family, and each attribute on its own
  const items = (await ok(req('GET', '/api/item-templates', OWN))).rows.find((x: any) => x.sku === 'FE-PEN')
  assert.equal(items.variants, 5)
})

test('left without a value, an old variant can be given one later; the missing count and "make the missing" follow', async () => {
  await ok(extend({ attributes: [{ name: 'Cap', values: ['Click', 'Twist'] }] }))
  let t = await family()
  assert.equal(t.missing, 24); assert.equal(t.variants[0].values.Cap, undefined)
  await ok(extend({ existing: t.variants.map((v: any) => ({ sku: v.sku, values: { Cap: 'Click' } })) }))
  t = await family()
  assert.equal(t.missing, 24 - 5)
  // a value picked by mistake is put right the same way
  await ok(extend({ existing: [{ sku: 'FE-PEN-BLAC', values: { Cap: 'Twist' } }] })); assert.equal((await ok(req('GET', '/api/items/FE-PEN-BLAC', OWN))).spec.Cap, 'Twist')
  await ok(extend({ existing: [{ sku: 'FE-PEN-BLAC', values: { Cap: 'Click' } }] }))
  const m = await ok(req('POST', '/api/item-templates/FE-PEN/variants', OWN, {}))
  assert.equal(m.made.length, 19); assert.equal((await family()).missing, 0)
  await fails(req('POST', '/api/item-templates/FE-PEN/variants', OWN, {}), 409, /already exist/)
})

test('a value the items already carried becomes theirs, and a value that every new item needs is asked for', async () => {
  await ok(req('POST', '/api/item-templates', OWN, { sku: 'FE-CAR', name: 'Car', uom: 'PCS', cost: '10', price: '20', catId: CAT, spec: { Weight: '900' }, attributes: [{ name: 'Colour', values: [{ value: 'Black' }] }], variants: [row({ Colour: 'Black' }, 'FE-CAR-BLAC')] }))
  const r = await ok(extend({ attributes: [{ name: 'Weight', values: ['950'] }], variants: [row({ Colour: 'Black', Weight: '950' }, 'FE-CAR-950')] }, OWN, 'FE-CAR'))
  assert.equal(r.variants.find((v: any) => v.sku === 'FE-CAR-BLAC').values.Weight, '900')
  assert.deepEqual(r.attributes[1].values.map((v: any) => v.value), ['950', '900']); assert.deepEqual(r.spec, {})
  await ok(req('POST', `/api/item-categories/${CAT}/attributes`, OWN, { name: 'Maker', kind: 'text', required: true }))
  const red = { attributes: [{ name: 'Colour', values: ['Red'] }], variants: [row({ Colour: 'Red', Weight: '900' }, 'FE-CAR-RED')] }
  await fails(extend(red, OWN, 'FE-CAR'), 400, /needs Maker/)
  await ok(extend({ ...red, spec: { Maker: 'Toyota' } }, OWN, 'FE-CAR'))
  assert.equal((await ok(req('GET', '/api/items/FE-CAR-RED', OWN))).spec.Maker, 'Toyota')
})
