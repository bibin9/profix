import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { NOTE_KINDS } from '../src/routes/docnotes.js'
import { setup, login } from './helpers.js'

/* Client request, 28 Dec 2026: notes under every document and master, with who wrote each one and when. Whoever may open the
   document reads and adds them, posted or not; nothing else about the document changes; a note is never edited; its writer or
   an administrator removes it and the line says who did; a colleague named with @ is told when they may open the document. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
const C: Record<string, string> = {}, ID: Record<string, string> = {}
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const code = async (r: ReturnType<typeof req>) => (await r).statusCode
const today = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10), WH = 'WH-DXB-MAIN'
const note = (kind: string, id: string, who: string, body: string, tell: string[] = []) => ok(req('POST', `/doc-notes/${kind}/${id}`, who, { body, tell }))
const read = async (kind: string, id: string, who = 'layla') => (await ok(req('GET', `/doc-notes/${kind}/${id}`, who))).notes as R[]
const bell = async (who: string) => ((await ok(req('GET', '/notifications', who))).rows as R[]).filter(n => n.event === 'note.mention')
const post = async (docType: string, path: string, payload: R, form: R = {}) => {
  const d = (await ok(req('POST', '/posting-drafts', 'layla', { docType, path, payload, form, summary: { party: 'Test', text: 'x' } }))).draft
  return { draft: d, submit: () => ok(req('POST', `/posting-drafts/${d.id}/submit`, 'layla', {})) }
}
const so = async (wh = WH) => { const o = await ok(req('POST', '/sales-orders', 'layla', { customerId: 'c3', wh, date: today, lines: [{ sku: 'LED-12', qty: '3', unitPrice: '40' }] })); await ok(req('POST', `/sales-orders/${o.id}/confirm`, 'layla', {})); return o }
/** Money and stock as they are: a note changes neither. */
const books = async () => (await owner.query(`SELECT (SELECT md5(string_agg(l::text, '|' ORDER BY l::text)) FROM journal_line l) AS j, (SELECT md5(string_agg(m::text, '|' ORDER BY m::text)) FROM stock_move m) AS s`)).rows[0]

before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const u of ['layla', 'arjun', 'yousuf', 'aisha', 'mariam']) {
    C[u] = await login(app, `${u}@marwacoast.example`)
    ID[u] = (await owner.query<{ id: string }>('SELECT id FROM app_user WHERE email=$1', [`${u}@marwacoast.example`])).rows[0]!.id
  }
})
after(async () => teardown?.())

test('a note keeps who wrote it and when, newest first; two people write on one order and nothing else about it changes', async () => {
  const o = await so(), row = () => owner.query('SELECT * FROM sales_order WHERE id=$1', [o.id]).then(r => r.rows[0])
  const [r0, b0] = [await row(), await books()]
  assert.deepEqual(await read('sales_order', o.id), [])
  await note('sales_order', o.id, 'aisha', 'Customer asked for delivery before noon.')
  const n = (await note('sales_order', o.id, 'layla', '  Agreed.\nCall the driver first.  ')).notes as R[]
  assert.deepEqual(n.map(x => [x.by, x.body]), [['Layla Haddad', 'Agreed.\nCall the driver first.'], ['Aisha Karim', 'Customer asked for delivery before noon.']])
  assert.ok(n.every(x => Math.abs(Date.now() - Date.parse(x.at)) < 60_000))
  assert.deepEqual([await row(), await books()], [r0, b0])
  // nothing to say, or far too much, is refused
  assert.equal(await code(req('POST', `/doc-notes/sales_order/${o.id}`, 'layla', { body: '   ' })), 400)
  assert.equal(await code(req('POST', `/doc-notes/sales_order/${o.id}`, 'layla', { body: 'x'.repeat(2001) })), 400)
  // it is in the audit log
  assert.equal((await owner.query(`SELECT 1 FROM audit_log WHERE entity='document_note' AND action='note'`)).rowCount, 2)
})

test('only the writer or an administrator removes a note; the line stays and says who removed it', async () => {
  const o = await so()
  await note('sales_order', o.id, 'aisha', 'Written on the wrong order.')
  await note('sales_order', o.id, 'layla', 'From the owner.')
  assert.deepEqual((await read('sales_order', o.id, 'aisha')).map(x => x.canRemove), [false, true])
  assert.deepEqual((await read('sales_order', o.id, 'layla')).map(x => x.canRemove), [true, true])
  const [byOwner, byAisha] = await read('sales_order', o.id)
  assert.equal(await code(req('POST', `/doc-notes/sales_order/${o.id}/${byOwner!.id}/remove`, 'aisha', {})), 403)
  const left = (await ok(req('POST', `/doc-notes/sales_order/${o.id}/${byAisha!.id}/remove`, 'aisha', {}))).notes as R[]
  assert.deepEqual([left[1]!.body, left[1]!.removedBy, left[1]!.canRemove], [null, 'Aisha Karim', false])
  assert.equal(await code(req('POST', `/doc-notes/sales_order/${o.id}/${byAisha!.id}/remove`, 'aisha', {})), 400)
  // through another document it is not found
  const p = await so()
  assert.equal(await code(req('POST', `/doc-notes/sales_order/${p.id}/${byOwner!.id}/remove`, 'layla', {})), 404)
  // the counts of a list leave removed notes out
  assert.deepEqual((await ok(req('GET', `/doc-notes/sales_order?ids=${o.id},${p.id}`, 'layla'))).counts, { [o.id]: 1 })
})

test('who may not open the document neither reads nor writes its notes: by role and by branch', async () => {
  const dxb = await so(), shj = await so('WH-SHJ')
  for (const [id, who, want] of [[dxb.id, 'aisha', 200], [dxb.id, 'arjun', 200], [dxb.id, 'yousuf', 404], [dxb.id, 'mariam', 403], [shj.id, 'aisha', 404], [shj.id, 'yousuf', 200], [shj.id, 'mariam', 403]] as [string, string, number][]) {
    assert.equal(await code(req('GET', `/doc-notes/sales_order/${id}`, who)), want, `read ${who}`)
    assert.equal(await code(req('POST', `/doc-notes/sales_order/${id}`, who, { body: 'Hello' })), want, `write ${who}`)
  }
  assert.deepEqual((await ok(req('GET', `/doc-notes/sales_order?ids=${shj.id},${dxb.id}`, 'aisha'))).counts, { [dxb.id]: 2 })
  // the masters follow the role: the warehouse writes on an item, HR on neither
  assert.equal(await code(req('POST', '/doc-notes/item/LED-12', 'yousuf', { body: 'Boxes are damaged on the top shelf.' })), 200)
  assert.equal(await code(req('POST', '/doc-notes/customer/c3', 'mariam', { body: 'x' })), 403)
  assert.equal(await code(req('POST', '/doc-notes/customer/c3', 'aisha', { body: 'Prefers WhatsApp.' })), 200)
  assert.equal(await code(req('GET', '/doc-notes/supplier/c3', 'layla')), 404)
  assert.equal(await code(app.inject({ method: 'GET', url: '/api/doc-notes/item/LED-12' })), 401)
})

test('every kind of document and master takes notes, and one that does not exist is not found', async () => {
  for (const k of NOTE_KINDS) assert.equal(await code(req('GET', `/doc-notes/${k}/nope`, 'layla')), 404, k)
  assert.equal(await code(req('GET', '/doc-notes/deal/nope', 'layla')), 400)
  for (const k of ['sales_invoice', 'sales_order', 'quotation', 'purchase_order', 'delivery_note', 'landed_cost', 'expense_claim', 'fixed_asset', 'customer_advance', 'supplier_advance', 'customer', 'supplier', 'item', 'letter_of_credit', 'contra', 'pdc', 'commission_policy', 'commission_sheet', 'commission_settlement']) assert.ok((NOTE_KINDS as string[]).includes(k), k)
})

test('notes on a draft go with it to the invoice, and stay with it when the invoice is edited', async () => {
  const o = await so(), path = `/sales-orders/${o.id}/invoice`
  const { draft, submit } = await post('invoice', path, { date: today, deliver: true }, { from: 'so', fromId: o.id, mode: 'both' })
  await note('posting_draft', draft.id, 'aisha', 'LPO number is on its way.')
  // the warehouse user of another branch and HR do not see a sales draft
  assert.equal(await code(req('GET', `/doc-notes/posting_draft/${draft.id}`, 'yousuf')), 404)
  assert.equal(await code(req('GET', `/doc-notes/posting_draft/${draft.id}`, 'mariam')), 403)
  const i = await submit()
  assert.deepEqual((await read('sales_invoice', i.docId)).map(x => [x.by, x.body]), [['Aisha Karim', 'LPO number is on its way.']])
  const b0 = await books()
  await note('sales_invoice', i.docId, 'arjun', 'Paid by cheque next week.')
  await note('delivery_note', i.result.delivery.id, 'aisha', 'Left with the guard.')
  assert.deepEqual(await books(), b0)
  const f = (await ok(req('GET', `/posted-amend/sales_invoice/${i.docId}`, 'layla')))
  const e = await ok(req('GET', `/posted-amend/sales_invoice/${i.docId}/read`, 'layla'))
  assert.equal(f.available, true, JSON.stringify(f.problems))
  const again = await ok(req('POST', `/posted-amend/sales_invoice/${i.docId}`, 'layla', { docType: 'invoice', path, payload: { date: today, deliver: true, lines: [{ lineNo: 1, qty: '2' }] }, form: e.form ?? {}, reason: 'Entered wrong', summary: { party: 'Test', text: 'x' } }))
  assert.notEqual(again.docId, i.docId)
  assert.deepEqual((await read('sales_invoice', again.docId)).map(x => x.body), ['Paid by cheque next week.', 'LPO number is on its way.'])
  assert.notEqual(again.result.delivery.id, i.result.delivery.id)
  assert.deepEqual((await read('delivery_note', again.result.delivery.id)).map(x => x.body), ['Left with the guard.'])
})

test('a journal shows the notes of its draft, whichever of its names it is opened by', async () => {
  const { draft, submit } = await post('journal', '/journals', { branchId: 'BR-DXB', date: today, narration: 'Office rent', lines: [{ account: '6100', debit: '250.00', credit: '0' }, { account: '1110', debit: '0', credit: '250.00' }] })
  await note('posting_draft', draft.id, 'arjun', 'December rent.')
  const j = await submit()
  for (const id of [j.docId, j.result.sourceId].filter(Boolean)) assert.deepEqual((await read('journal', id, 'arjun')).map(x => x.body), ['December rent.'])
  assert.equal(await code(req('GET', `/doc-notes/journal/${j.docId}`, 'aisha')), 403)
})

test('a colleague named with @ is told in the bell; one who may not open the document is not, and the writer hears it', async () => {
  const o = await so()
  const r = await note('sales_order', o.id, 'layla', '@Aisha Karim and @Yousuf Rahman please check. Mariam Saeed knows.', [ID.aisha!, ID.yousuf!, ID.mariam!, ID.layla!])
  assert.deepEqual(r.notTold, ['Yousuf Rahman'])
  assert.deepEqual(r.notes[0].told, ['Aisha Karim'])
  const [a] = await bell('aisha')
  assert.deepEqual([a!.docType, a!.docId, a!.docNo], ['sales_order', o.id, o.docNo])
  assert.match(a!.title, /^Layla Haddad named you in a note on sales order /)
  assert.equal((await bell('yousuf')).length + (await bell('mariam')).length + (await bell('layla')).length, 0)
})

test('the notes of a merged customer move to the one kept; an item made again under its old SKU starts without notes', async () => {
  const [keep, gone] = [await ok(req('POST', '/customers', 'layla', { name: 'Kept Trading LLC', phone: '0501112201', city: 'Dubai' })), await ok(req('POST', '/customers', 'layla', { name: 'Gone Trading LLC', phone: '0501112202', city: 'Dubai' }))]
  await note('customer', gone.id, 'aisha', 'Pays on the 5th.')
  await ok(req('POST', `/customers/${keep.id}/merge`, 'layla', { from: gone.id, take: [] }))
  assert.deepEqual((await read('customer', keep.id)).map(x => x.body), ['Pays on the 5th.'])
  const item = { brand: 'Generic', sku: 'NOTE-1', name: 'Fitting charge', uom: 'PCS', kind: 'service', salePrice: '50' }
  await ok(req('POST', '/items', 'layla', item))
  await note('item', 'NOTE-1', 'layla', 'Not for export.')
  await ok(req('DELETE', '/records/item/NOTE-1', 'layla'))
  await ok(req('POST', '/items', 'layla', item))
  assert.deepEqual(await read('item', 'NOTE-1'), [])
})
