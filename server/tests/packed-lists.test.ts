import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { withCompany } from '../src/db.js'
import { fewAtOnce } from '../src/packed.js'
import { setup, login } from './helpers.js'

/* Performance report, 25 Dec: the ledger, stock moves and sales invoices are sent packed when the screens ask with pack=1.
   What the screens unpack must be, field for field, what the plain list says, for every role and branch. */
const { unpack } = await import(new URL('../../src/lib/unpack.ts', import.meta.url).href) as { unpack: (x: unknown) => Row[] }
type Row = Record<string, unknown>
let app: FastifyInstance, teardown: () => Promise<void>
const WHO = ['layla', 'arjun', 'yousuf', 'aisha', 'mariam'], cookies: Record<string, string> = {}
before(async () => {
  ({ app, teardown } = await setup())
  for (const w of WHO) cookies[w] = await login(app, `${w}@marwacoast.example`)
  // an invoice of two units and a delivery, so that lines, deliveries, units and moves are all there
  const r = await app.inject({ method: 'POST', url: '/api/sales-invoices', headers: { cookie: cookies.layla! }, payload: { customerId: 'c5', wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'LED-06', qty: 1 }, { sku: 'LED-12', qty: 2, unitPrice: '33.3333' }] } })
  assert.equal(r.statusCode, 200, r.body)
})
after(() => teardown())
const get = (url: string, who: string) => app.inject({ url: `/api${url}`, headers: { cookie: cookies[who]!, 'x-books-keep': '1' } })
const LISTS = ['/gl?postedSince=1970-01-01T00:00:00.000Z', '/stock-moves', '/report-data/sales'] as const
/** Sent in the plain list and read by no screen from it. */
const LEFT_OUT: Record<string, string[]> = { '/stock-moves': ['balanceAtWh', 'name', 'value', 'whName'], '/report-data/sales': ['fxTotal', 'wh'] }

for (const url of LISTS) test(`${url.split('?')[0]}: packed and plain say the same to every role`, async () => {
  let seen = 0
  for (const who of WHO) {
    const plain = await get(url, who), packed = await get(`${url}${url.includes('?') ? '&' : '?'}pack=1`, who)
    assert.equal(packed.statusCode, plain.statusCode, who)
    if (plain.statusCode !== 200) continue
    seen++
    assert.match(String(packed.headers['content-type']), /^application\/json/)
    // the screens keep both under the same rule: the tables they were made from. The plain list also names account and uom,
    // only because two of its fields are called so (changes.ts takes every table name in a query)
    const tables = (r: typeof plain) => String(r.headers['x-books-tables']).split(',').filter(t => t !== 'account' && t !== 'uom')
    assert.deepEqual(tables(packed), tables(plain), who)
    const a = plain.json(), b = packed.json(), rows = (a.rows ?? a) as Row[]
    if (who === 'layla') assert.ok(rows.length > 0)
    const left = LEFT_OUT[url] ?? []
    assert.deepEqual(unpack(b), rows.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => !left.includes(k)))), who)
    if ('total' in a) assert.equal(b.total, a.total)
    if ('asOf' in a) assert.ok(b.asOf)
    if (rows.length > 20) assert.ok(packed.body.length < plain.body.length * 0.75, `${who}: ${packed.body.length} of ${plain.body.length}`)
  }
  assert.ok(seen >= 2, 'more than one role reads it')
})

test('a role that may not see cost gets none, packed or not; the storekeeper gets Sharjah alone', async () => {
  const sales = unpack((await get('/stock-moves?pack=1', 'aisha')).json())
  assert.ok(sales.length > 0 && sales.every(m => m.unitCost === null))
  const own = unpack((await get('/stock-moves?pack=1', 'yousuf')).json())
  assert.ok(own.length > 0 && own.every(m => m.wh === 'WH-SHJ'))
})

test('dates narrow a packed list too, an empty one is an empty list, and any other value of pack is refused', async () => {
  const day = (await get('/report-data/sales', 'layla')).json()[0].date as string
  const some = unpack((await get(`/report-data/sales?pack=1&from=${day}&to=${day}`, 'layla')).json())
  assert.ok(some.length > 0 && some.every(i => i.date === day))
  assert.deepEqual(unpack((await get('/report-data/sales?pack=1&to=1999-01-01', 'layla')).json()), [])
  assert.equal((await get('/report-data/sales?pack=yes', 'layla')).statusCode, 400)
  assert.equal((await get('/gl?pack=yes', 'arjun')).statusCode, 400)
})

test('queries run without the compiling of PostgreSQL, which cost more than the queries', async () => {
  assert.equal((await withCompany(app.db, 'marwa', tx => tx.query('SHOW jit'))).rows[0].jit, 'off')
})

test('large lists wait for each other, in turn, and one that fails gives its place on', async () => {
  let now = 0, most = 0
  const order: number[] = []
  const done = await Promise.allSettled(Array.from({ length: 9 }, (_, i) => fewAtOnce(async () => {
    now++; most = Math.max(most, now); order.push(i)
    await new Promise(r => setTimeout(r, 5)); now--
    if (i === 1) throw new Error('no answer')
    return i
  })))
  assert.equal(most, 3)
  assert.deepEqual(order, [0, 1, 2, 3, 4, 5, 6, 7, 8])
  assert.equal(done.filter(d => d.status === 'rejected').length, 1)
  assert.equal(await fewAtOnce(async () => 'free again'), 'free again')
})
