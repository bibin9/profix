import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* Per-person settings (20 Dec, from the ServiceDesk screens the user shared): display choices, list columns and their
   order, saved report views and dashboards follow each person's login. Every role may keep its own; nobody reads or
   changes anyone else's; a setting holding figures (a dashboard's totals) is not mistaken for a document. */
let app: FastifyInstance, teardown: () => Promise<void>
const C: Record<string, string> = {}
const WHO = ['layla', 'yousuf', 'aisha', 'arjun', 'mariam']
before(async () => {
  ({ app, teardown } = await setup())
  for (const u of WHO) C[u] = await login(app, `${u}@marwacoast.example`)
})
after(async () => teardown?.())
type R = { statusCode: number; body: string; json: () => any }
const req = (method: 'GET' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } }) as unknown as Promise<R>
const put = (who: string, key: string, value: unknown) => req('PUT', `/api/me/settings/${key}`, C[who]!, { json: JSON.stringify(value) })
const get = async (who: string) => { const r = await req('GET', '/api/me/settings', C[who]!); assert.equal(r.statusCode, 200, r.body); return r.json() }

test('every role keeps its own display, columns, views and dashboards, and reads them back', async () => {
  for (const [i, u] of WHO.entries()) {
    for (const [k, v] of [['display', { dark: i % 2 === 0, textSize: 'large', navLayout: 'sidebar' }], ['listcols.quotations', ['no', 'customer', 'status']], ['views', [{ id: `v${i}`, name: `Mine ${u}` }]], ['dashboards', { boards: [{ id: 'b', widgets: [{ total: 12.5, amount: 99999999999 }] }] }]] as const) {
      const r = await put(u, k, v); assert.equal(r.statusCode, 200, `${u} ${k}: ${r.body}`)
    }
    const s = await get(u)
    assert.equal(s.display.dark, i % 2 === 0); assert.deepEqual(s['listcols.quotations'], ['no', 'customer', 'status']); assert.equal(s.views[0].name, `Mine ${u}`)
    assert.equal(s.dashboards.boards[0].widgets[0].amount, 99999999999, 'figures inside a setting are kept as they are')
  }
})

test('nobody sees or changes another person\'s settings', async () => {
  await put('layla', 'listcols.items', ['sku', 'name'])
  for (const u of WHO.filter(x => x !== 'layla')) { const s = await get(u); assert.equal(s['listcols.items'], undefined, u); assert.equal(s.views[0].name, `Mine ${u}`) }
  await put('aisha', 'listcols.items', ['sku'])
  assert.deepEqual((await get('layla'))['listcols.items'], ['sku', 'name'])
})

test('null takes a setting away; a bad name, bad JSON or a huge value is refused; signed-out callers are refused', async () => {
  assert.equal((await put('arjun', 'views', null)).statusCode, 200)
  assert.equal((await get('arjun')).views, undefined)
  for (const bad of ['Display', 'a/b', '..', 'x'.repeat(40), 'listcols.<script>']) { const r = await put('arjun', encodeURIComponent(bad), 1); assert.ok(r.statusCode === 400 || r.statusCode === 404, `${bad}: ${r.statusCode}`) }
  assert.equal(Object.keys(await get('arjun')).some(k => !/^[a-z]/.test(k)), false, 'nothing odd was kept')
  assert.equal((await req('PUT', '/api/me/settings/display', C.arjun!, { json: '{bad' })).statusCode, 400)
  assert.equal((await put('arjun', 'display', 'x'.repeat(300 * 1024))).statusCode, 400)
  assert.equal((await app.inject({ method: 'GET', url: '/api/me/settings' })).statusCode, 401)
})
