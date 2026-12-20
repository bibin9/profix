import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* Report Builder on the server (20 Dec, from the ServiceDesk screens the user shared): saved reports and folders. Anyone
   who may open reports keeps their own ("only me"); keeping one for everyone, or changing one everyone sees, needs the
   reports Create right (the Owner's). Nobody sees another person's private report or folder. */
let app: FastifyInstance, teardown: () => Promise<void>
const C: Record<string, string> = {}
const WHO = ['layla', 'yousuf', 'aisha', 'arjun', 'mariam']
before(async () => {
  ({ app, teardown } = await setup())
  for (const u of WHO) C[u] = await login(app, `${u}@marwacoast.example`)
})
after(async () => teardown?.())
type R = { statusCode: number; body: string; json: () => any }
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, who: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie: C[who]! } }) as unknown as Promise<R>
const ok = async (r: Promise<R>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const code = async (r: Promise<R>) => (await r).statusCode
const spec = (extra: object = {}) => JSON.stringify({ source: 'sales-invoices', columns: ['no', 'customer', 'total'], conds: [], groupBy: 'customer', chart: 'bar', total: 123456789012, ...extra })

test('the Owner keeps a report for everyone; every role that opens reports sees it', async () => {
  const r = await ok(req('POST', '/api/custom-reports', 'layla', { name: 'Sales by customer', source: 'sales-invoices', spec: spec(), visibility: 'global' }))
  for (const u of WHO) {
    const list = await ok(req('GET', '/api/custom-reports', u))
    const x = list.reports.find((y: { id: string }) => y.id === r.id)
    assert.ok(x, u); assert.equal(x.name, 'Sales by customer'); assert.equal(x.spec.groupBy, 'customer'); assert.equal(x.spec.total, 123456789012, 'the layout is kept as sent')
    assert.equal(list.canShare, u === 'layla')
  }
})

test('other roles keep reports for themselves only; nobody else sees them', async () => {
  for (const u of ['yousuf', 'aisha', 'arjun', 'mariam']) {
    assert.equal(await code(req('POST', '/api/custom-reports', u, { name: `Everyone's ${u}`, source: 'sales-invoices', spec: spec(), visibility: 'global' })), 403, u)
    const mine = await ok(req('POST', '/api/custom-reports', u, { name: `Mine ${u}`, source: 'items', spec: spec({ source: 'items' }), visibility: 'private' }))
    for (const v of WHO) {
      const seen = (await ok(req('GET', '/api/custom-reports', v))).reports.some((y: { id: string }) => y.id === mine.id)
      assert.equal(seen, v === u, `${v} seeing ${u}'s`)
    }
    assert.equal(await code(req('PUT', `/api/custom-reports/${mine.id}`, 'layla', { name: 'taken' })), 404, 'not even the Owner opens a private one')
  }
})

test('only the maker or a role that may share changes or removes one everyone sees', async () => {
  const g = await ok(req('POST', '/api/custom-reports', 'layla', { name: 'Stock check', source: 'stock-balance', spec: spec({ source: 'stock-balance' }) }))
  assert.equal(await code(req('PUT', `/api/custom-reports/${g.id}`, 'aisha', { name: 'Changed' })), 403)
  assert.equal(await code(req('DELETE', `/api/custom-reports/${g.id}`, 'aisha')), 403)
  const u = await ok(req('PUT', `/api/custom-reports/${g.id}`, 'layla', { name: 'Stock check v2', version: 1 }))
  assert.equal(u.version, 2)
  assert.equal(await code(req('PUT', `/api/custom-reports/${g.id}`, 'layla', { name: 'Old copy', version: 1 })), 409, 'a stale copy cannot overwrite')
  const own = await ok(req('POST', '/api/custom-reports', 'aisha', { name: 'Aisha own', source: 'quotations', spec: spec(), visibility: 'private' }))
  assert.equal(await code(req('PUT', `/api/custom-reports/${own.id}`, 'aisha', { visibility: 'global' })), 403, 'cannot share without the right')
  assert.equal((await ok(req('DELETE', `/api/custom-reports/${own.id}`, 'aisha'))).ok, true)
  assert.equal((await ok(req('DELETE', `/api/custom-reports/${g.id}`, 'layla'))).ok, true)
})

test('folders: shared ones by the Owner, private ones by anyone; removing a folder keeps its reports', async () => {
  const f = await ok(req('POST', '/api/report-folders', 'layla', { name: 'Month end', visibility: 'global' }))
  assert.equal(await code(req('POST', '/api/report-folders', 'arjun', { name: 'Shared', visibility: 'global' })), 403)
  const pf = await ok(req('POST', '/api/report-folders', 'arjun', { name: 'My checks', visibility: 'private' }))
  const r = await ok(req('POST', '/api/custom-reports', 'layla', { name: 'Filed', source: 'gl', spec: spec({ source: 'gl' }), folderId: f.id }))
  assert.equal(await code(req('POST', '/api/custom-reports', 'layla', { name: 'Wrong folder', source: 'gl', spec: spec(), folderId: pf.id })), 400, "another person's private folder")
  const a = await ok(req('GET', '/api/custom-reports', 'aisha'))
  assert.ok(a.folders.some((x: { id: string }) => x.id === f.id)); assert.ok(!a.folders.some((x: { id: string }) => x.id === pf.id))
  assert.equal(await code(req('PUT', `/api/report-folders/${f.id}`, 'aisha', { name: 'x' })), 403)
  assert.equal((await ok(req('PUT', `/api/report-folders/${f.id}`, 'layla', { name: 'Month-end pack' }))).name, 'Month-end pack')
  const gone = await ok(req('DELETE', `/api/report-folders/${f.id}`, 'layla'))
  assert.equal(gone.reportsMovedOut, 1)
  const after = (await ok(req('GET', '/api/custom-reports', 'layla'))).reports.find((x: { id: string }) => x.id === r.id)
  assert.equal(after.folderId, null, 'the report stays, with no folder')
})

test('bad input is refused; a role without reports cannot list them', async () => {
  for (const b of [{ name: '', source: 'gl', spec: spec() }, { name: 'x', source: 'GL; drop', spec: spec() }, { name: 'x', source: 'gl', spec: '[1,2]' }, { name: 'x', source: 'gl', spec: '{bad' }])
    assert.equal(await code(req('POST', '/api/custom-reports', 'layla', b)), 400, JSON.stringify(b).slice(0, 40))
  assert.equal(await code(req('POST', '/api/custom-reports', 'layla', { name: 'Big', source: 'gl', spec: JSON.stringify({ x: 'y'.repeat(140 * 1024) }) })), 400)
  assert.equal((await app.inject({ method: 'GET', url: '/api/custom-reports' })).statusCode, 401)
})

test('moving a report between folders, or renaming it, never changes who can open it', async () => {
  for (const u of ['layla', 'aisha']) {
    const f = await ok(req('POST', '/api/report-folders', u, { name: `Move test ${u}`, visibility: 'private' }))
    const r = await ok(req('POST', '/api/custom-reports', u, { name: `Private move ${u}`, source: 'sales-invoices', spec: spec(), visibility: 'private', folderId: f.id }))
    await ok(req('PUT', `/api/custom-reports/${r.id}`, u, { folderId: null }))
    await ok(req('PUT', `/api/custom-reports/${r.id}`, u, { name: `Private moved ${u}` }))
    const x = (await ok(req('GET', '/api/custom-reports', u))).reports.find((y: { id: string }) => y.id === r.id)
    assert.equal(x.visibility, 'private', u); assert.equal(x.folderId, null, u); assert.equal(x.name, `Private moved ${u}`)
    for (const v of WHO.filter(w => w !== u)) assert.ok(!(await ok(req('GET', '/api/custom-reports', v))).reports.some((y: { id: string }) => y.id === r.id), `${v} must not see ${u}'s`)
  }
})
