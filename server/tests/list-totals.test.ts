import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

/* Performance test 24 Dec: a list holds the newest documents and says how many there are. The number is what this person may see:
   by role and by branch, the same documents as the list itself. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const C: Record<string, string> = {}
const get = (url: string, who: string) => app.inject({ url: `/api${url}`, headers: { cookie: C[who]! } })
before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const u of ['layla', 'aisha', 'yousuf', 'arjun', 'mariam']) C[u] = await login(app, `${u}@marwacoast.example`)
})
after(() => teardown())
const LISTS: Record<string, string> = { salesOrders: '/sales-orders', quotations: '/quotations', purchaseOrders: '/purchase-orders', goodsReceipts: '/goods-receipts', transfers: '/transfers' }

test('the total is what this person may see: the same as their own list, and nothing for a list their role cannot open', async () => {
  for (const [i, wh] of (['WH-DXB-MAIN', 'WH-SHJ', 'WH-SHJ'] as const).entries())
    assert.equal((await app.inject({ method: 'POST', url: '/api/sales-orders', headers: { cookie: C.layla! }, payload: { customerId: 'c1', wh, lines: [{ sku: 'MCB-32', qty: String(i + 1), unitPrice: '60' }] } })).statusCode, 200)
  let checked = 0
  for (const who of Object.keys(C)) {
    const t = await get('/books/totals', who); assert.equal(t.statusCode, 200, t.body)
    const totals = t.json() as Row
    for (const [k, url] of Object.entries(LISTS)) {
      const r = await get(`${url}?limit=500`, who)
      if (r.statusCode === 403) { assert.ok(!totals[k], `${who} may not open ${k}`); continue }
      const j = r.json() as Row, n = Array.isArray(j) ? j.length : j.total ?? j.rows.length
      assert.equal(totals[k] ?? 0, n, `${who} ${k}`); checked++
    }
  }
  assert.ok(checked >= 10, String(checked))
})

test('more than the list holds: the true number', async () => {
  const cols = (await owner.query(`SELECT quote_ident(column_name) AS c FROM information_schema.columns WHERE table_name='sales_order' AND table_schema='public' AND is_generated='NEVER' AND column_name NOT IN ('id','doc_no')`)).rows.map(r => r.c).join(', ')
  const was = (await get('/books/totals', 'layla')).json().salesOrders
  await owner.query(`INSERT INTO sales_order (id, doc_no, ${cols}) SELECT 'n-'||g, 'SO-N-'||g, ${cols} FROM (SELECT * FROM sales_order WHERE company_id='marwa' LIMIT 1) s, generate_series(1,700) g`)
  assert.equal((await get('/books/totals', 'layla')).json().salesOrders, was + 700)
})

test('an older document is read by its id: whole, with its next steps, and only for who may open it', async () => {
  // the newest 500 are all whole (before, the last 200 of them came without lines)
  const list = (await get('/sales-orders?full=1', 'layla')).json() as Row[]
  assert.equal(list.length, 500)
  const [old] = (await owner.query(`SELECT o.id, o.doc_no, w.branch_id FROM sales_order o JOIN warehouse w ON w.company_id=o.company_id AND w.id=o.wh JOIN sales_line l ON l.company_id=o.company_id AND l.doc_id=o.id WHERE w.id='WH-DXB-MAIN' LIMIT 1`)).rows
  const [sh] = (await owner.query(`SELECT o.id FROM sales_order o JOIN sales_line l ON l.company_id=o.company_id AND l.doc_id=o.id WHERE o.wh='WH-SHJ' LIMIT 1`)).rows
  const one = (await get(`/sales-orders?full=1&ids=${old.id}`, 'layla')).json() as Row[]
  assert.deepEqual(one.map(x => x.docNo), [old.doc_no]); assert.ok(one[0]!.lines.length); assert.ok(one[0]!.actions.includes('confirm'))
  assert.equal((await get(`/sales-orders?full=1&ids=${old.id},${sh.id}`, 'layla')).json().length, 2)
  assert.equal((await get(`/sales-orders?full=1&ids=${old.id}`, 'yousuf')).statusCode === 200 ? (await get(`/sales-orders?full=1&ids=${old.id}`, 'yousuf')).json().length : 0, 0, 'another branch')
  for (const url of ['/quotations?full=1&', '/purchase-orders?full=1&', '/transfers?full=1&', '/goods-receipts?', '/adjustments?', '/credit-notes?']) {
    assert.deepEqual((await get(`${url}ids=none`, 'layla')).json(), [], url)
    assert.equal((await get(`${url}ids=`, 'layla')).statusCode, 400, url)
  }
})
