import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import pg from 'pg'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import type { Db } from '../src/db.js'

/*
 * Speed review 9 Dec. The lists the screens load at sign-in (?full=1) read their documents in batches, a few queries in
 * all instead of three or four per document; the ledger looks up source document numbers once; the ledger and stock
 * moves can be read by what is new since the last read. Each answer must be exactly what it was before.
 */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', SAL = '', WH = '', FIN = ''
let n = 0
const orig = pg.Client.prototype.query
before(async () => {
  ;(pg.Client.prototype as unknown as { query: (...a: unknown[]) => unknown }).query = function (this: pg.Client, ...a: unknown[]) { n++; return (orig as (...x: unknown[]) => unknown).apply(this, a) }
  ;({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'aisha', 'yousuf', 'arjun'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; SAL = c[1]!; WH = c[2]!; FIN = c[3]!
})
after(async () => { pg.Client.prototype.query = orig; await teardown?.() })
type Row = Record<string, any>
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const trips = async (url: string, cookie: string) => { const a = n; await ok(get(url, cookie)); return n - a }

/** Documents in every state: orders invoiced and delivered in parts, POs received in two goods receipts, transfers on the way. */
async function documents() {
  // stock to work with: a PO into Dubai Main, received in full
  const stock = await ok(send('/api/purchase-orders', { supplierId: 's1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 200, unitPrice: 20 }, { sku: 'SWT-1G', qty: 200, unitPrice: 5 }, { sku: 'LED-06', qty: 50, unitPrice: 9 }] }, OWN))
  await ok(send(`/api/purchase-orders/${stock.id}/confirm`, {}, OWN))
  await ok(send(`/api/purchase-orders/${stock.id}/receive`, { lines: [{ lineNo: 1, qty: 200 }, { lineNo: 2, qty: 200 }, { lineNo: 3, qty: 50 }] }, OWN))
  for (let k = 0; k < 4; k++) {
    const so = await ok(send('/api/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 3 }, { sku: 'SWT-1G', qty: 2 }] }, SAL))
    await ok(send(`/api/sales-orders/${so.id}/confirm`, {}, SAL))
    if (k > 0) await ok(send(`/api/sales-orders/${so.id}/invoice`, { lines: [{ lineNo: 1, qty: 1 }], deliver: true }, OWN))
    if (k > 1) await ok(send(`/api/sales-orders/${so.id}/invoice`, { deliver: true }, OWN)) // 9 Dec: the rest goes out, then is invoiced
    const po = await ok(send('/api/purchase-orders', { supplierId: 's1', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 10, unitPrice: 20 }, { sku: 'SWT-1G', qty: 6, unitPrice: 5 }] }, OWN))
    await ok(send(`/api/purchase-orders/${po.id}/confirm`, {}, OWN))
    if (k > 0) await ok(send(`/api/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 4 }] }, WH))
    if (k > 1) await ok(send(`/api/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 6 }, { lineNo: 2, qty: 6 }] }, WH))
    const t = await ok(send('/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 2 }, { sku: 'SWT-1G', qty: 1 }] }, OWN))
    if (k > 0) await ok(send(`/api/transfers/${t.id}/dispatch`, {}, OWN))
    await ok(send('/api/quotations', { customerId: 'c5', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 1 + k }, { sku: 'SWT-1G', qty: 2 }] }, SAL))
  }
}

test('lists with ?full=1 give each document exactly as its own page does, for every role', async () => {
  await documents()
  const kinds: [string, string, string[]][] = [['sales-orders', 'sales-orders', ['invoices']], ['purchase-orders', 'purchase-orders', []], ['transfers', 'transfers', []], ['quotations', 'quotations', []]]
  const seen = new Set<string>(), filled = new Set<string>()
  for (const who of [OWN, SAL, WH, FIN]) for (const [list, one, extra] of kinds) {
    const r = await get(`/api/${list}?full=1`, who)
    if (r.statusCode === 403) continue
    const rows = r.json() as Row[]
    seen.add(list); if (rows.length) filled.add(list)
    for (const row of rows) {
      const page = await ok(get(`/api/${one}/${row.id}`, who))
      for (const k of extra) delete page[k]
      // the list adds its own columns (names, totals) to the document; everything the document has must match
      for (const [k, v] of Object.entries(page)) assert.deepStrictEqual(row[k], v, `${list} ${row.docNo} ${k}`)
    }
  }
  assert.deepStrictEqual([...filled].sort(), kinds.map(k => k[0]).sort())
})

test('a full list costs the same few round trips however many documents it holds', async () => {
  for (const url of ['/api/sales-orders?full=1', '/api/purchase-orders?full=1', '/api/transfers?full=1', '/api/quotations?full=1']) {
    const a = await trips(url, OWN)
    await documents()
    const b = await trips(url, OWN)
    assert.equal(b, a, url)
    assert.ok(a <= 10, `${url}: ${a}`)
  }
})

test('the ledger reads the same as before, and by what is new: the count says when anything was missed', async () => {
  const full = await ok(get('/api/gl', FIN)) as Row[]
  // the source document numbers, as the per-journal lookup gave them
  const src = (await owner.query<{ id: string; no: string | null }>(`SELECT j.id, CASE j.source_type
      WHEN 'sales_invoice' THEN (SELECT doc_no FROM sales_invoice x WHERE x.company_id=j.company_id AND x.id=j.source_id)
      WHEN 'customer_receipt' THEN (SELECT doc_no FROM customer_receipt x WHERE x.company_id=j.company_id AND x.id=j.source_id)
      WHEN 'delivery_note' THEN (SELECT doc_no FROM delivery_note x WHERE x.company_id=j.company_id AND x.id=j.source_id)
      WHEN 'goods_receipt' THEN (SELECT doc_no FROM goods_receipt x WHERE x.company_id=j.company_id AND x.id=j.source_id)
      WHEN 'transfer_dispatch' THEN (SELECT doc_no FROM transfer x WHERE x.company_id=j.company_id AND x.id=j.source_id)
      WHEN 'adjustment' THEN (SELECT doc_no FROM stock_adjustment x WHERE x.company_id=j.company_id AND x.id=j.source_id)
      WHEN 'purchase_bill' THEN (SELECT doc_no FROM purchase_bill x WHERE x.company_id=j.company_id AND x.id=j.source_id)
      ELSE '?' END AS no FROM journal j WHERE j.company_id='marwa'`)).rows
  const byId = new Map(src.map(r => [r.id, r.no]))
  for (const j of full) if (byId.get(j.id) !== '?') assert.equal(j.sourceNo, byId.get(j.id), j.docNo)
  // newest first, as before
  for (let i = 1; i < full.length; i++) { const a = full[i - 1]!, b = full[i]!; assert.ok(a.date > b.date || (a.date === b.date && a.docNo > b.docNo)) }
  // everything since the start of time is the same list, with its count
  const all = await ok(get('/api/gl?postedSince=1970-01-01T00:00:00.000Z', FIN))
  assert.deepStrictEqual(all.rows, full)
  assert.equal(all.total, full.length)
  // what is new since then: one more invoice adds its journals and nothing else
  await ok(send('/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'LED-06', qty: 1 }] }, OWN))
  const fresh = await ok(get(`/api/gl?postedSince=${encodeURIComponent(all.asOf)}`, FIN))
  assert.ok(fresh.rows.length >= 2)
  assert.equal(fresh.total, full.length + fresh.rows.length)
  const after = await ok(get('/api/gl', FIN)) as Row[]
  const merged = [...full, ...fresh.rows].sort((a: Row, b: Row) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.docNo < b.docNo ? 1 : a.docNo > b.docNo ? -1 : 0))
  assert.deepStrictEqual(merged, after)
  // roles without the ledger are refused either way
  assert.equal((await get('/api/gl?postedSince=1970-01-01T00:00:00.000Z', SAL)).statusCode, 403)
  assert.equal((await get('/api/gl?postedSince=yesterday', FIN)).statusCode, 400)
})

test('stock moves by what is new: the same moves in the same order, with the count; the storekeeper sees only Sharjah', async () => {
  for (const who of [OWN, WH]) {
    const full = (await ok(get('/api/stock-moves', who))).rows as Row[]
    const last = Math.max(...full.map(m => Number(m.id)))
    const none = await ok(get(`/api/stock-moves?afterId=${last}`, who))
    assert.deepStrictEqual(none.rows, [])
    assert.equal(none.total, full.length)
    const t = await ok(send('/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 1 }] }, OWN))
    await ok(send(`/api/transfers/${t.id}/dispatch`, {}, OWN))
    await ok(send(`/api/transfers/${t.id}/receive`, { lines: [{ lineNo: 1, qty: 1 }] }, WH))
    const fresh = await ok(get(`/api/stock-moves?afterId=${last}`, who))
    const after = (await ok(get('/api/stock-moves', who))).rows as Row[]
    assert.equal(fresh.total, after.length)
    const merged = [...full, ...fresh.rows].sort((a: Row, b: Row) => (a.date < b.date ? -1 : a.date > b.date ? 1 : Number(a.id) - Number(b.id)))
    assert.deepStrictEqual(merged, after)
    if (who === WH) for (const m of after) assert.equal(m.wh, 'WH-SHJ')
  }
  assert.equal((await get('/api/stock-moves?afterId=abc', OWN)).statusCode, 400)
})
