/* BR-104 stage 3 (20 Dec BRD; PROfix save concept): the screens that post to stock or the books save a draft first.
 * Save changes nothing in stock or the ledger. The maker and the Owner can edit and delete it. Submit posts it once,
 * through the document's own posting and all its checks, for the user who submits; a refused Submit leaves the draft as
 * it was, with the reason. Process Setup can switch the draft off per step, and then Save posts at once (as before). */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', WH = '', HR = ''
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const today = new Date().toISOString().slice(0, 10)

before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha', 'yousuf', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!; WH = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

const count = async (sql: string, args: unknown[] = []) => Number((await owner.query<{ n: string }>(sql, args)).rows[0]!.n)
const journals = () => count(`SELECT count(*) AS n FROM journal`)
const stockOf = (sku: string, wh: string) => count(`SELECT COALESCE(sum(qty_in - qty_out),0) AS n FROM stock_move WHERE sku=$1 AND wh=$2`, [sku, wh])
const jPayload = (amt: string) => ({ branchId: 'BR-DXB', date: today, narration: 'Office rent, draft test', lines: [{ account: '6100', debit: amt, credit: '0' }, { account: '1110', debit: '0', credit: amt }] })
const jSave = (cookie: string, amt = '250.00') => req('POST', '/api/posting-drafts', cookie, { docType: 'journal', path: '/journals', payload: jPayload(amt), form: { memo: 'Office rent, draft test' }, summary: { party: '', amount: amt, date: today, text: 'Office rent' } })

test('Save keeps a journal as a draft: nothing is posted; it is listed with a draft number and the maker', async () => {
  const before = await journals()
  const d = (await ok(jSave(FIN))).draft
  assert.match(d.draftNo, /^DRF-\d{4}-\d{5}$/)
  assert.equal(d.status, 'draft')
  assert.equal(d.branchId, 'BR-DXB')
  assert.deepEqual(d.actions, ['edit', 'submit', 'delete'])
  assert.equal(await journals(), before, 'a draft posts nothing to the ledger')
  const list = await ok(req('GET', '/api/posting-drafts?type=journal', FIN))
  assert.ok(list.drafts.some((x: R) => x.id === d.id && x.createdByName && x.amount === '250.00'))
  // HR cannot see Finance drafts; the Owner sees them and may edit or delete them too
  assert.equal((await req('GET', `/api/posting-drafts/${d.id}`, HR)).statusCode, 403)
  assert.ok(!(await ok(req('GET', '/api/posting-drafts', HR))).drafts.some((x: R) => x.id === d.id))
  assert.deepEqual((await ok(req('GET', `/api/posting-drafts/${d.id}`, OWN))).actions, ['edit', 'submit', 'delete'])
})

test('Submit posts the journal once; a second Submit is refused; a submitted draft cannot be edited or deleted', async () => {
  const d = (await ok(jSave(FIN, '120.00'))).draft
  const before = await journals()
  const [a, b] = await Promise.all([req('POST', `/api/posting-drafts/${d.id}/submit`, FIN, {}), req('POST', `/api/posting-drafts/${d.id}/submit`, OWN, {})])
  const codes = [a.statusCode, b.statusCode].sort()
  assert.deepEqual(codes, [200, 409], `${a.body} | ${b.body}`)
  assert.equal(await journals(), before + 1, 'posted exactly once')
  const done = (a.statusCode === 200 ? a : b).json() as R
  assert.equal(done.submitted, true)
  assert.match(done.docNo, /^JV-/)
  const again = await req('POST', `/api/posting-drafts/${d.id}/submit`, FIN, {})
  assert.equal(again.statusCode, 409); assert.match(again.body, /already submitted/)
  assert.equal((await req('DELETE', `/api/posting-drafts/${d.id}`, FIN)).statusCode, 409)
  const g = await ok(req('GET', `/api/posting-drafts/${d.id}`, FIN))
  assert.equal(g.status, 'submitted'); assert.equal(g.submittedDocNo, done.docNo); assert.deepEqual(g.actions, [])
  // it leaves the open drafts list
  assert.ok(!(await ok(req('GET', '/api/posting-drafts', FIN))).drafts.some((x: R) => x.id === d.id))
})

test('a Submit the posting refuses leaves the draft as it was, with the reason; fixed by Edit, then it posts', async () => {
  const bad = { ...jPayload('80.00'), lines: [{ account: '6100', debit: '80.00', credit: '0' }, { account: '1110', debit: '0', credit: '70.00' }] }
  const d = (await ok(req('POST', '/api/posting-drafts', FIN, { docType: 'journal', path: '/journals', payload: bad, summary: { amount: '80' } }))).draft
  const before = await journals()
  const r = await req('POST', `/api/posting-drafts/${d.id}/submit`, FIN, {})
  assert.equal(r.statusCode, 400, r.body); assert.match(r.body, /stays a draft/)
  assert.equal(await journals(), before)
  const g = await ok(req('GET', `/api/posting-drafts/${d.id}`, FIN))
  assert.equal(g.status, 'draft'); assert.ok(g.lastError)
  // only the maker or the Owner edits; an edit from an older version is refused
  assert.equal((await req('PUT', `/api/posting-drafts/${d.id}`, SAL, { docType: 'journal', path: '/journals', payload: jPayload('80.00'), version: g.version })).statusCode, 403)
  const e = await ok(req('PUT', `/api/posting-drafts/${d.id}`, FIN, { docType: 'journal', path: '/journals', payload: jPayload('80.00'), version: g.version }))
  assert.equal(e.version, g.version + 1); assert.equal(e.lastError, null)
  assert.equal((await req('PUT', `/api/posting-drafts/${d.id}`, OWN, { docType: 'journal', path: '/journals', payload: jPayload('81.00'), version: g.version })).statusCode, 409)
  await ok(req('POST', `/api/posting-drafts/${d.id}/submit`, FIN, {}))
  assert.equal(await journals(), before + 1)
})

test('a stock entry draft moves no stock until Submit; the maker deletes another draft; others may not', async () => {
  const wh = 'WH-SHJ', sku = 'MCB-32'
  const before = await stockOf(sku, wh)
  const payload = { wh, reason: 'found', purpose: 'receipt', account: '5100', notes: 'Found in the yard', lines: [{ sku, qty: '7', unitCost: '4' }] }
  const d = (await ok(req('POST', '/api/posting-drafts', WH, { docType: 'stock_entry', path: '/adjustments', payload, summary: { text: '7 x MCB-32' } }))).draft
  assert.equal(d.branchId, 'BR-SHJ')
  assert.equal(await stockOf(sku, wh), before)
  await ok(req('POST', `/api/posting-drafts/${d.id}/submit`, WH, {}))
  assert.equal(await stockOf(sku, wh), before + 7)
  const d2 = (await ok(req('POST', '/api/posting-drafts', WH, { docType: 'stock_entry', path: '/adjustments', payload, summary: {} }))).draft
  // a sales user in another branch cannot open it; Finance (not maker, not Owner) cannot delete it
  assert.equal((await req('GET', `/api/posting-drafts/${d2.id}`, SAL)).statusCode, 403)
  assert.equal((await req('DELETE', `/api/posting-drafts/${d2.id}`, FIN)).statusCode, 403)
  const del = await ok(req('DELETE', `/api/posting-drafts/${d2.id}`, WH))
  assert.equal(del.draftNo, d2.draftNo)
  assert.equal((await req('GET', `/api/posting-drafts/${d2.id}`, WH)).statusCode, 404)
  assert.equal(await stockOf(sku, wh), before + 7)
})

test('the warehouse user cannot keep a draft for a branch they do not work in, nor a posting path of another type', async () => {
  const payload = { wh: 'WH-DXB-MAIN', reason: 'found', purpose: 'receipt', account: '5100', notes: 'x', lines: [{ sku: 'MCB-32', qty: '1', unitCost: '4' }] }
  assert.equal((await req('POST', '/api/posting-drafts', WH, { docType: 'stock_entry', path: '/adjustments', payload, summary: {} })).statusCode, 403)
  assert.equal((await req('POST', '/api/posting-drafts', FIN, { docType: 'journal', path: '/customer-receipts', payload: {}, summary: {} })).statusCode, 400)
  assert.equal((await req('POST', '/api/posting-drafts', FIN, { docType: 'nope', path: '/journals', payload: {}, summary: {} })).statusCode, 400)
  // HR has no Finance permission: no journal draft
  assert.equal((await req('POST', '/api/posting-drafts', HR, { docType: 'journal', path: '/journals', payload: jPayload('1.00'), summary: {} })).statusCode, 403)
})

test('a sales invoice draft: no invoice and no stock out until Submit; Submit runs the invoice\'s own checks for the submitter', async () => {
  const sku = 'LED-12', wh = 'WH-DXB-MAIN'
  const stock = await stockOf(sku, wh)
  const invs = await count(`SELECT count(*) AS n FROM sales_invoice`)
  const payload = { customerId: 'c1', wh, date: today, deliver: true, lines: [{ sku, qty: 2, unitPrice: '5' }], salesmanId: null }
  const d = (await ok(req('POST', '/api/posting-drafts', SAL, { docType: 'invoice', path: '/sales-invoices', payload, form: { customerId: 'c3' }, summary: { party: 'c3', amount: '10.50', date: today } }))).draft
  assert.equal(d.branchId, 'BR-DXB')
  assert.equal(await count(`SELECT count(*) AS n FROM sales_invoice`), invs)
  assert.equal(await stockOf(sku, wh), stock)
  // the Sharjah storekeeper does not see a Dubai sales draft
  assert.equal((await req('GET', `/api/posting-drafts/${d.id}`, WH)).statusCode, 403)
  // the Owner submits the salesperson's draft: posted with the Owner's rights (the invoice and its delivery together)
  const s = await ok(req('POST', `/api/posting-drafts/${d.id}/submit`, OWN, {}))
  assert.equal(s.view, 'invoice'); assert.ok(s.docId); assert.ok(s.docNo)
  assert.equal(await count(`SELECT count(*) AS n FROM sales_invoice`), invs + 1)
  assert.equal(await stockOf(sku, wh), stock - 2)
})

test('Process Setup: with the journal draft switched off, Save posts at once, as before', async () => {
  const setupR = await ok(req('GET', '/api/process/setup', OWN))
  assert.ok((setupR.catalog.flows as R[]).some(f => f.id === 'books' && f.label === 'Accounts and stock entries'))
  await ok(req('PUT', '/api/process/templates/pt-books/draft', OWN, { definition: { rules: { draft: { journal: false } } } }))
  await ok(req('POST', '/api/process/templates/pt-books/publish', OWN, { note: 'journals post at once' }))
  try {
    const before = await journals()
    const r = await ok(jSave(FIN, '33.00'))
    assert.equal(r.posted, true); assert.match(r.result.docNo, /^JV-/)
    assert.equal(await journals(), before + 1)
    assert.ok(!(await ok(req('GET', '/api/posting-drafts?type=journal', FIN))).drafts.some((x: R) => x.amount === '33.00'))
    // refused at once: the error comes back and nothing is kept
    const bad = await req('POST', '/api/posting-drafts', FIN, { docType: 'journal', path: '/journals', payload: { ...jPayload('5.00'), lines: [{ account: '6100', debit: '5', credit: '0' }] }, summary: {} })
    assert.equal(bad.statusCode, 400, bad.body)
  } finally {
    await ok(req('PUT', '/api/process/templates/pt-books/draft', OWN, { definition: {} }))
    await ok(req('POST', '/api/process/templates/pt-books/publish', OWN, { note: 'back to drafts' }))
  }
  const d = await ok(jSave(FIN, '34.00'))
  assert.equal(d.draft.status, 'draft')
})

test('a file attached to a draft moves to the posted document on Submit', async () => {
  const d = (await ok(jSave(FIN, '44.00'))).draft
  const pdf = Buffer.from('%PDF-1.4 test file').toString('base64')
  await ok(req('POST', '/api/attachments', FIN, { docType: 'posting_draft', docId: d.id, fileName: 'rent.pdf', content: pdf }))
  assert.equal((await ok(req('GET', `/api/attachments?docType=posting_draft&docId=${d.id}`, FIN))).length, 1)
  const s = await ok(req('POST', `/api/posting-drafts/${d.id}/submit`, FIN, {}))
  const src = s.result.sourceId as string
  assert.equal((await ok(req('GET', `/api/attachments?docType=journal&docId=${src}`, FIN))).length, 1)
})

test('a draft left for over 30 days shows in Smart alerts: to its maker, and to the Owner; not to others', async () => {
  const d = (await ok(jSave(FIN, '55.00'))).draft
  await owner.query(`UPDATE posting_draft SET created_at = now() - interval '40 days' WHERE id=$1`, [d.id])
  const mine = await ok(req('GET', '/api/smart-alerts?rule=oldDrafts', FIN))
  const a = mine.alerts.find((x: R) => x.id === 'oldDrafts')
  assert.ok(a, JSON.stringify(mine))
  assert.ok(a.rows.some((r: R) => r.open?.kind === 'draft' && r.open.id === d.id))
  assert.ok((await ok(req('GET', '/api/smart-alerts?rule=oldDrafts', OWN))).alerts.find((x: R) => x.id === 'oldDrafts')?.rows.some((r: R) => r.open?.id === d.id))
  const sal = (await ok(req('GET', '/api/smart-alerts?rule=oldDrafts', SAL))).alerts.find((x: R) => x.id === 'oldDrafts')
  assert.ok(!sal || !sal.rows.some((r: R) => r.open?.id === d.id))
  // the list shows its age
  assert.ok((await ok(req('GET', '/api/posting-drafts', FIN))).drafts.find((x: R) => x.id === d.id).ageDays >= 40)
})

test('a browser asking for gzip still gets the posted invoice back on Submit (its number and the document itself)', async () => {
  const d = (await ok(app.inject({ method: 'POST', url: '/api/posting-drafts', headers: { cookie: OWN, 'accept-encoding': 'gzip, deflate, br' }, payload: { docType: 'invoice', path: '/sales-invoices',
    payload: { customerId: 'c1', wh: 'WH-DXB-MAIN', date: new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10), lines: [{ sku: 'LED-12', qty: 1, unitPrice: '40' }, { sku: 'MCB-32', qty: 1, unitPrice: '12' }] },
    form: {}, summary: { party: 'c1', amount: null, date: null, text: '' } } }))).draft
  const r = await app.inject({ method: 'POST', url: `/api/posting-drafts/${d.id}/submit`, headers: { cookie: OWN, 'accept-encoding': 'gzip' }, payload: {} })
  assert.equal(r.statusCode, 200, r.headers['content-encoding'] ? '(compressed)' : r.payload)
  const body = JSON.parse(r.headers['content-encoding'] === 'gzip' ? (await import('node:zlib')).gunzipSync(r.rawPayload).toString() : r.payload) as R
  assert.ok(body.docNo?.startsWith('INV-'), JSON.stringify(body).slice(0, 300))
  assert.equal(body.result.docNo, body.docNo)
})
