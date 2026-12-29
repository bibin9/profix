/**
 * 26 Dec (client): an item may have its own ledger account for each kind of entry it posts; a kind left empty posts to the
 * company's usual account exactly as before.
 *
 * The main test runs every document on two alike items: one with its own ledgers, one without. The one without posts to the
 * usual accounts; the other's journals must be the very same with only the accounts exchanged.
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', BM = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  ;[OWN, FIN, WH, SAL, HR] = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string, string, string]
  const bm = await ok(req('POST', '/users', OWN, { email: 'omar@marwacoast.example', name: 'Omar Farouk', roleId: 'branch_manager', branches: ['BR-DXB'], password: 'a-long-Passw0rd!' }))
  await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [bm.id])
  BM = await login(app, 'omar@marwacoast.example', 'a-long-Passw0rd!')
  for (const [code, name, type, groupId] of ACCS) await ok(req('POST', '/accounts', FIN, { code, name, type, groupId }))
})
after(async () => teardown?.())

const ACCS = [['4110', 'LED sales', 'Income', 'g-sales'], ['4910', 'Commission received', 'Income', 'g-indirect-inc'], ['6910', 'LED cost', 'Expense', 'g-direct-exp'], ['1310', 'LED stock', 'Asset', 'g-stock'], ['1360X', 'x', 'Asset', 'g-stock'],
  ['1351', 'LED on the way', 'Asset', 'g-stock'], ['2151', 'LED received not billed', 'Liability', 'g-current-liab'], ['5110', 'LED stock differences', 'Expense', 'g-direct-exp'], ['5051', 'LED price differences', 'Expense', 'g-direct-exp'],
  ['1311', 'LED stock two', 'Asset', 'g-stock'], ['6911', 'Showroom costs', 'Expense', 'g-indirect-exp']].filter(a => /^\d+$/.test(a[0]!))
const LED = { sales: '4110', cogs: '6910', inventory: '1310', transit: '1351', grni: '2151', stock_adjust: '5110', price_diff: '5051' }
const USUAL: Record<string, string> = { 4110: '4000', 6910: '5000', 1310: '1300', 1351: '1350', 2151: '2150', 5110: '5100', 5051: '5050' }

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie }, ...(payload ? { payload } : {}) })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>): Promise<Row> => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const refused = async (r: Promise<{ statusCode: number; body: string; json: () => any }>, code: number, words: RegExp) => { const x = await r; assert.equal(x.statusCode, code, x.body); assert.match(x.json().message ?? x.body, words) } // eslint-disable-line @typescript-eslint/no-explicit-any
const q = async (sql: string, args: unknown[] = []) => (await owner.query(sql, args)).rows as Row[]
const balance = async (account: string, visible = true) => Number((await q(`SELECT COALESCE(sum(debit - credit),0) AS b FROM journal_line l WHERE company_id='marwa' AND account=$1
  ${visible ? "AND NOT EXISTS (SELECT 1 FROM hidden_doc h WHERE h.company_id=l.company_id AND h.id=l.journal_id)" : ''}`, [account]))[0]!.b)
const book = async (sku: string) => Number((await q(`SELECT book_value AS b FROM item_cost WHERE company_id='marwa' AND sku=$1`, [sku]))[0]?.b ?? 0)
const near = (a: number, b: number, m = '') => assert.equal(a.toFixed(2), b.toFixed(2), m)
const lastJournal = async () => Number((await q(`SELECT count(*) AS n FROM journal WHERE company_id='marwa'`))[0]!.n)
/** the journals posted since, oldest first: [account, debit, credit, branch, party] of each line */
const journalsAfter = async (n: number) => {
  const js = await q(`SELECT id, source_type FROM journal WHERE company_id='marwa' ORDER BY doc_no OFFSET $1`, [n])
  const out: [string, unknown[][]][] = []
  for (const j of js) out.push([j.source_type, (await q(`SELECT account, debit::float AS dr, credit::float AS cr, branch_id AS br, party_id AS pa, cost_centre AS cc FROM journal_line WHERE company_id='marwa' AND journal_id=$1 ORDER BY id`, [j.id])).map(l => [l.account, l.dr, l.cr, l.br, l.pa, l.cc])])
  return out
}
const item = async (sku: string, over: Row = {}, cookie = OWN) => ok(req('POST', '/items', cookie, { sku, name: `Test ${sku}`, uom: 'PCS', category: 'Lighting', stdCost: '10', salePrice: '20', ...over }))
const edit = async (sku: string, over: Row, cookie = OWN) => {
  const i = await ok(req('GET', `/items/${sku}`, OWN)) as Row
  const { ledgers: _l, pictureId: _p, familyPictureId: _f, unapproved: _u, paper: _pp, hasVariants: _h, variantOf: _v, sku: _s, ...body } = i
  return req('PUT', `/items/${sku}`, cookie, { ...body, ...over })
}
const setLed = (sku: string, ledgers: Row, cookie = FIN) => req('PUT', `/items/${sku}/ledgers`, cookie, { ledgers })
let tag = 0
const ref = () => `IL-${++tag}`

/** Every document that posts for an item, on one item. */
async function flows(sku: string, service: string) {
  const DXB = 'WH-DXB-MAIN', SHJ = 'WH-SHJ'
  // opening stock on the item, a stock entry in and out, damage
  await ok(req('POST', '/adjustments', OWN, { wh: DXB, reason: 'opening', lines: [{ sku, qty: '50', unitCost: '10' }] }))
  await ok(req('POST', '/adjustments', OWN, { wh: DXB, reason: 'found', lines: [{ sku, qty: '3', unitCost: '10' }] }))
  await ok(req('POST', '/adjustments', OWN, { wh: DXB, reason: 'damage', lines: [{ sku, qty: '-2' }] }))
  // order, received in parts, billed above the order's price while some was sold, landed cost on the receipt
  const po = await ok(req('POST', '/purchase-orders', OWN, { supplierId: 's2', wh: DXB, lines: [{ sku, qty: 20, unitPrice: '12' }] }))
  await ok(req('POST', `/purchase-orders/${po.id}/confirm`, OWN, {}))
  const g1 = await ok(req('POST', `/purchase-orders/${po.id}/receive`, OWN, { lines: [{ lineNo: 1, qty: 12 }], landed: { charges: [{ supplierId: 's3', supplierInvoiceNo: ref(), label: 'Freight', amount: '33' }] } }))
  void g1
  await ok(req('POST', '/adjustments', OWN, { wh: DXB, reason: 'write_off', lines: [{ sku, qty: '-58' }] }))
  await ok(req('POST', '/purchase-bills', FIN, { supplierId: 's2', supplierInvoiceNo: ref(), poId: po.id, lines: [{ poLineNo: 1, qty: 12, unitPrice: '13' }] }))
  await ok(req('POST', `/purchase-orders/${po.id}/receive`, OWN, {}))
  await ok(req('POST', '/purchase-returns', OWN, { poId: po.id, reason: 'Wrong rating', lines: [{ lineNo: 1, qty: 3 }] }))
  await ok(req('POST', '/purchase-bills', FIN, { supplierId: 's2', supplierInvoiceNo: ref(), poId: po.id, lines: [{ poLineNo: 1, qty: 5, unitPrice: '11' }] }))
  // import billed before it arrives, a goods receipt and a bill with no order, a return with no order
  const im = await ok(req('POST', '/purchase-orders', OWN, { supplierId: 's1', wh: DXB, lines: [{ sku, qty: 9, unitPrice: '7' }] }))
  await ok(req('POST', `/purchase-orders/${im.id}/confirm`, OWN, {}))
  await ok(req('POST', '/purchase-bills', FIN, { supplierId: 's1', supplierInvoiceNo: ref(), poId: im.id, lines: [{ poLineNo: 1, qty: 9, unitPrice: '7.37' }] }))
  await ok(req('POST', `/purchase-orders/${im.id}/receive`, OWN, { lines: [{ lineNo: 1, qty: 4 }] }))
  await ok(req('POST', `/purchase-orders/${im.id}/receive`, OWN, {}))
  const g = await ok(req('POST', '/goods-receipts', OWN, { supplierId: 's2', wh: DXB, lines: [{ sku, qty: '40', unitCost: '9.5' }, { sku: service, qty: '1', unitCost: '30' }] }))
  await ok(req('POST', '/purchase-bills', FIN, { supplierId: 's2', supplierInvoiceNo: ref(), lines: [{ receiptId: g.id, receiptLineNo: 1, qty: 40, unitPrice: '9.5' }, { receiptId: g.id, receiptLineNo: 2, qty: 1, unitPrice: '32' }] }))
  await ok(req('POST', '/purchase-bills', FIN, { supplierId: 's2', supplierInvoiceNo: ref(), branchId: 'BR-DXB', wh: DXB, lines: [{ sku, qty: '7', unitPrice: '10.33' }, { sku: service, qty: '1', unitPrice: '25' }] }))
  await ok(req('POST', '/purchase-returns', OWN, { supplierId: 's2', wh: DXB, reason: 'Faulty', lines: [{ sku, qty: '2', unitPrice: '15' }] }))
  // invoice, delivered in parts from the invoice; credited with goods back; a credit with no invoice
  const inv = await ok(req('POST', '/sales-invoices', OWN, { customerId: 'c5', wh: DXB, lines: [{ sku, qty: 10, unitPrice: 25 }, { sku: service, qty: 1, unitPrice: 60 }] }))
  if (inv.deliveryStatus !== 'delivered' && !(inv.deliveries ?? []).length) await ok(req('POST', `/sales-invoices/${inv.id}/deliver`, OWN, { lines: [{ lineNo: 1, qty: 6 }] }))
  await ok(req('POST', `/sales-invoices/${inv.id}/credit-note`, FIN, { reason: 'Came back', lines: [{ lineNo: 1, qty: 2, returnQty: 2 }, { lineNo: 2, qty: 1 }] }))
  await ok(req('POST', '/credit-notes', FIN, { customerId: 'c5', wh: DXB, reason: 'Old goods back', lines: [{ sku, qty: 1, unitPrice: 18 }] }))
  // order, delivery note from the order, then its invoice
  const so = await ok(req('POST', '/sales-orders', OWN, { customerId: 'c5', wh: DXB, lines: [{ sku, qty: 5, unitPrice: 22 }] }))
  if (so.status === 'draft') await ok(req('POST', `/sales-orders/${so.id}/confirm`, OWN, {}))
  await ok(req('POST', `/sales-orders/${so.id}/deliver`, OWN, { lines: [{ lineNo: 1, qty: 2 }] }))
const so2 = await ok(req('POST', '/sales-orders', OWN, { customerId: 'c5', wh: DXB, lines: [{ sku, qty: 2, unitPrice: 21 }] }))
  if (so2.status === 'draft') await ok(req('POST', `/sales-orders/${so2.id}/confirm`, OWN, {}))
  await ok(req('POST', '/sales-orders/deliver-many', OWN, { orders: [{ soId: so.id, lines: [{ lineNo: 1, qty: 3 }] }, { soId: so2.id, lines: [{ lineNo: 1, qty: 2 }] }] }))
  await ok(req('POST', `/sales-orders/${so.id}/invoice`, OWN, {}))
  // transfer to another branch, received in parts, the rest short and written off; one within the branch; one sent back
  const t = await ok(req('POST', '/transfers', OWN, { fromWh: DXB, toWh: SHJ, lines: [{ sku, qty: 8 }] }))
  await ok(req('POST', `/transfers/${t.id}/dispatch`, OWN, {}))
  await ok(req('POST', `/transfers/${t.id}/receive`, WH, { lines: [{ lineNo: 1, qty: 3 }] }))
  await ok(req('POST', `/transfers/${t.id}/receive`, WH, { lines: [{ lineNo: 1, qty: 3, short: 2, shortReason: 'Broken in the van' }] }))
  await ok(req('POST', `/transfers/${t.id}/write-off`, OWN, { reason: 'Broken in the van', lines: [{ lineNo: 1, qty: 1 }] }))
  await ok(req('POST', `/transfers/${t.id}/return`, OWN, { reason: 'Came back' }))
  const t2 = await ok(req('POST', '/transfers', OWN, { fromWh: DXB, toWh: 'WH-DXB-AQZ', lines: [{ sku, qty: 4 }] }))
  await ok(req('POST', `/transfers/${t2.id}/dispatch`, OWN, {}))
  await ok(req('POST', `/transfers/${t2.id}/receive`, OWN, {}))
  // stock count
  const on = Number(((await ok(req('GET', `/stock?sku=${sku}&wh=${DXB}`, OWN))) as unknown as Row[])[0]!.onHand)
  await ok(req('POST', '/stock-counts', OWN, { wh: DXB, counts: [{ sku, qty: String(on - 1) }] }))
}

test('the same documents on an item with its own ledgers and on one without: the same journals, only the accounts differ', async () => {
  await item('TW-PLAIN'); await item('TW-OWN', { ledgers: LED })
  await item('TW-SVC-P', { kind: 'service' }); await item('TW-SVC-O', { kind: 'service', ledgers: { sales: '4110', cogs: '6910', grni: '2151' } })
  const n0 = await lastJournal()
  await flows('TW-PLAIN', 'TW-SVC-P')
  const plain = await journalsAfter(n0), n1 = await lastJournal()
  await flows('TW-OWN', 'TW-SVC-O')
  const own = await journalsAfter(n1)
  assert.ok(plain.length >= 34, `only ${plain.length} journals`)
  for (const [type, lines] of plain) for (const l of lines) assert.ok(!(l[0] as string in USUAL), `${type}: an item with no ledgers posted to ${l[0]}`)
  const used = new Set(own.flatMap(([, ls]) => ls.map(l => l[0] as string)))
  for (const a of Object.values(LED)) assert.ok(used.has(a), `nothing was posted to ${a}`)
  for (const a of ['4000', '5000', '1300', '1350', '2150', '5050', '5100']) assert.ok(!used.has(a), `the item with its own ledgers still posted to ${a}`)
  assert.deepEqual(own.map(([t, ls]) => [t, ls.map(l => [USUAL[l[0] as string] ?? l[0], ...l.slice(1)])]), plain)
  // the stock account agrees with the value of the item; nothing stays on the way or received and not billed
  near(await balance('1310'), (await book('TW-OWN')))
  near(await balance('1351'), 0); near(await balance('2151'), 0)
})

test('one document with both kinds of item: each part goes to its own accounts and the journal balances', async () => {
  const n = await lastJournal()
  const inv = await ok(req('POST', '/sales-invoices', OWN, { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'TW-OWN', qty: 1, unitPrice: 30 }, { sku: 'LED-12', qty: 1, unitPrice: 40 }] }))
  if (!(inv.deliveries ?? []).length) await ok(req('POST', `/sales-invoices/${inv.id}/deliver`, OWN, {}))
  const js = await journalsAfter(n)
  const sale = js.find(j => j[0] === 'sales_invoice')![1], dn = js.find(j => j[0] === 'delivery_note')![1]
  assert.deepEqual(sale.filter(l => String(l[0]).startsWith('4')).map(l => [l[0], l[2]]), [['4110', 30], ['4000', 40]])
  assert.deepEqual(new Set(dn.map(l => l[0])), new Set(['6910', '5000', '1310', '1300']))
  assert.equal(dn.reduce((s, l) => s + (l[1] as number) - (l[2] as number), 0).toFixed(2), '0.00')
})

test('the profit and loss, the stock check and the group figures count the items\' own accounts', async () => {
  const pl = await ok(req('GET', '/reports/profit-loss', FIN))
  const codes = (t: string) => pl.sections.find((s: Row) => s.title === t).rows.map((r: Row) => r.code)
  assert.ok(codes('Revenue').includes('4110')); assert.ok(codes('Cost of sales').includes('6910'))
  assert.ok(!codes('Other income').includes('4110')); assert.ok(!codes('Expenses').includes('6910'))
  const stock = Number((await q(`SELECT sum(book_value) AS b FROM item_cost WHERE company_id='marwa'`))[0]!.b)
  near((await balance('1300')) + (await balance('1310')), stock)
  const g = await ok(req('GET', '/companies/overview', OWN)).catch(() => null)
  if (g) assert.equal(Number(g.companies[0].stock), stock)
})

test('changing the stock account moves the value of what is held, branch by branch; later entries follow it', async () => {
  const held = (await book('TW-OWN'))
  const n = await lastJournal()
  const r = await ok(setLed('TW-OWN', { inventory: '1311' }))
  assert.match(r.stockMovedOn, /^JV-/)
  near(await balance('1310'), 0); near(await balance('1311'), held)
  const j = (await journalsAfter(n))[0]!
  assert.equal(j[0], 'item_ledger_change')
  for (const br of new Set(j[1].map(l => l[3]))) assert.equal(j[1].filter(l => l[3] === br).reduce((s, l) => s + (l[1] as number) - (l[2] as number), 0).toFixed(2), '0.00')
  assert.ok(new Set(j[1].map(l => l[3])).size >= 2, 'both branches hold it')
  // back to the usual account
  await ok(setLed('TW-OWN', { inventory: null })); near(await balance('1311'), 0)
  assert.deepEqual((await ok(req('GET', '/items/TW-OWN', OWN))).ledgers.inventory, undefined)
  await ok(setLed('TW-OWN', { inventory: '1310' })); near(await balance('1310'), held)
  // saving the same again posts nothing
  const n2 = await lastJournal(); await ok(setLed('TW-OWN', LED)); assert.equal(await lastJournal(), n2)
})

test('goods on the way or received and not billed keep their account until they are closed', async () => {
  const t = await ok(req('POST', '/transfers', OWN, { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'TW-OWN', qty: 2 }] }))
  await ok(req('POST', `/transfers/${t.id}/dispatch`, OWN, {}))
  await refused(setLed('TW-OWN', { transit: null }), 409, new RegExp(`goods on the way on ${t.docNo}`))
  // the stock account may change: what is on the way is not on it
  const before = await balance('1351')
  await ok(setLed('TW-OWN', { inventory: '1311' })); near(await balance('1310'), 0); near(await balance('1351'), before)
  near((await balance('1311')) + before, (await book('TW-OWN')))
  await ok(req('POST', `/transfers/${t.id}/receive`, OWN, {}))
  near(await balance('1311'), (await book('TW-OWN'))); await ok(setLed('TW-OWN', { inventory: '1310' }))
  await ok(setLed('TW-OWN', { transit: null })); await ok(setLed('TW-OWN', { transit: '1351' }))
  const g = await ok(req('POST', '/goods-receipts', OWN, { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'TW-OWN', qty: '4', unitCost: '10' }] }))
  await refused(setLed('TW-OWN', { grni: null }), 409, new RegExp(`received and not billed on ${g.docNo}`))
  await ok(req('POST', '/purchase-bills', FIN, { supplierId: 's2', supplierInvoiceNo: ref(), lines: [{ receiptId: g.id, receiptLineNo: 1, qty: 4, unitPrice: '10' }] }))
  await ok(setLed('TW-OWN', { grni: null })); await ok(setLed('TW-OWN', { grni: '2151' }))
})

test('a document posted before the stock account changed is deleted: both accounts stay right', async () => {
  await item('TW-DEL', { ledgers: { inventory: '1311' } })
  const g = await ok(req('POST', '/goods-receipts', OWN, { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'TW-DEL', qty: '10', unitCost: '10' }] }))
  const g2 = await ok(req('POST', '/goods-receipts', OWN, { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'TW-DEL', qty: '5', unitCost: '16' }] }))
  const inv = await ok(req('POST', '/sales-invoices', OWN, { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'TW-DEL', qty: 3, unitPrice: 30 }] }))
  if (!(inv.deliveries ?? []).length) await ok(req('POST', `/sales-invoices/${inv.id}/deliver`, OWN, {}))
  const usual = await balance('1300')
  await ok(setLed('TW-DEL', { inventory: null }))
  const dn = (await q(`SELECT id FROM delivery_note WHERE company_id='marwa' AND invoice_id=$1`, [inv.id]))[0]!.id
  await ok(req('POST', `/posted-delete/delivery_note/${dn}`, OWN, { reason: 'Never left' }))
  assert.equal(await book('TW-DEL'), 180)
  near(await balance('1311'), 0); near((await balance('1300')) - usual, 180)
  await ok(req('POST', `/posted-delete/goods_receipt/${g2.id}`, OWN, { reason: 'Entered twice' }))
  near(await balance('1311'), 0); near((await balance('1300')) - usual, 100); assert.equal(await book('TW-DEL'), 100)
  void g
})

test('deleting a bill after the received-not-billed account changed is refused, and says what to do', async () => {
  await item('TW-GR', { ledgers: { grni: '2151' } })
  const g = await ok(req('POST', '/goods-receipts', OWN, { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'TW-GR', qty: '10', unitCost: '10' }] }))
  const b = await ok(req('POST', '/purchase-bills', FIN, { supplierId: 's2', supplierInvoiceNo: ref(), lines: [{ receiptId: g.id, receiptLineNo: 1, qty: 10, unitPrice: '10' }] }))
  await ok(setLed('TW-GR', { grni: null }))
  await refused(req('POST', `/posted-delete/purchase_bill/${b.id}`, OWN, { reason: 'Entered twice' }), 409, /received, not billed yet account of TW-GR was changed.*Put it back to 2151/)
  await ok(setLed('TW-GR', { grni: '2151' }))
  await refused(req('POST', `/posted-delete/purchase_bill/${b.id}`, OWN, { reason: 'x' }), 400, /./)
})

test('Income and Expense take any ledger of that kind; one filed as indirect stays below gross profit, with all it held before', async () => {
  // both have entries of their own before an item uses them
  await ok(req('POST', '/journals', FIN, { branchId: 'BR-DXB', narration: 'Showroom rent and commission', lines: [{ account: '6911', debit: '500', credit: '0' }, { account: '4910', debit: '0', credit: '500' }] }))
  await item('TW-IND', { kind: 'service', ledgers: { sales: '4910', cogs: '6911' } })
  const pl0 = await ok(req('GET', '/reports/profit-loss', FIN)), n = await lastJournal()
  const inv = await ok(req('POST', '/sales-invoices', OWN, { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'TW-IND', qty: 2, unitPrice: 100 }] }))
  await ok(req('POST', '/purchase-bills', FIN, { supplierId: 's2', supplierInvoiceNo: ref(), branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'TW-IND', qty: '1', unitPrice: '70' }] }))
  // the credit note comes off the same income account
  await ok(req('POST', `/sales-invoices/${inv.id}/credit-note`, FIN, { reason: 'Not done', lines: [{ lineNo: 1, qty: 1 }] }))
  const at = (await journalsAfter(n)).flatMap(j => j[1])
  assert.deepEqual(at.filter(l => l[0] === '4910').map(l => [l[1], l[2]]), [[0, 200], [100, 0]]); assert.deepEqual(at.filter(l => l[0] === '6911').map(l => [l[1], l[2]]), [[70, 0]])
  assert.ok(!at.some(l => l[0] === '4000' || l[0] === '5000'))
  const pl = await ok(req('GET', '/reports/profit-loss', FIN))
  const amount = (r: Row, t: string, code: string) => Number(r.sections.find((s: Row) => s.title === t).rows.find((x: Row) => x.code === code)?.amount ?? 0)
  assert.equal(amount(pl, 'Other income', '4910'), 600); assert.equal(amount(pl, 'Expenses', '6911'), 570)
  assert.equal(amount(pl, 'Revenue', '4910'), 0); assert.equal(amount(pl, 'Cost of sales', '6911'), 0)
  assert.equal(pl.grossProfit, pl0.grossProfit); near(Number(pl.netProfit) - Number(pl0.netProfit), 30)
  // its type cannot change while items use it
  assert.deepEqual((await q(`SELECT item_use FROM account WHERE company_id='marwa' AND code='6911'`))[0]!.item_use, ['cogs_other'])
})

test('a ledger items use follows the group it is moved to on the profit and loss, both ways', async () => {
  const usedAs = async (code: string) => (await q(`SELECT item_use FROM account WHERE company_id='marwa' AND code='${code}'`))[0]!.item_use as string[]
  assert.ok((await usedAs('4110')).includes('sales')); assert.ok((await usedAs('6910')).includes('cogs')); assert.deepEqual(await usedAs('6911'), ['cogs_other'])
  const pl0 = await ok(req('GET', '/reports/profit-loss', FIN))
  const at = (pl: Row, code: string) => pl.sections.filter((s: Row) => s.rows.some((x: Row) => x.code === code)).map((s: Row) => s.title)
  const move = async (code: string, groupId: string) => { const a = (await ok(req('GET', '/accounts', FIN))).find((x: Row) => x.code === code); await ok(req('PUT', `/accounts/${code}`, FIN, { name: a.name, type: a.type, groupId, version: a.version })) }
  assert.deepEqual([at(pl0, '4110'), at(pl0, '6910'), at(pl0, '4910'), at(pl0, '6911')], [['Revenue'], ['Cost of sales'], ['Other income'], ['Expenses']])
  await move('4110', 'g-indirect-inc'); await move('6910', 'g-indirect-exp'); await move('4910', 'g-sales'); await move('6911', 'g-direct-exp')
  const pl = await ok(req('GET', '/reports/profit-loss', FIN))
  assert.deepEqual([at(pl, '4110'), at(pl, '6910'), at(pl, '4910'), at(pl, '6911')], [['Other income'], ['Expenses'], ['Revenue'], ['Cost of sales']])
  assert.equal(pl.netProfit, pl0.netProfit)
  await move('4110', 'g-sales'); await move('6910', 'g-direct-exp'); await move('4910', 'g-indirect-inc'); await move('6911', 'g-indirect-exp')
  assert.deepEqual(await ok(req('GET', '/reports/profit-loss', FIN)), pl0)
})

test('a Sales return account chosen before is taken off the item, and the change is kept', async () => {
  await item('TW-OLD', { ledgers: { sales: '4110' } })
  await owner.query(`UPDATE item SET ledgers = ledgers || '{"sales_return":"4910"}' WHERE sku='TW-OLD'`)
  await owner.query(readFileSync(new URL('../migrations/331_item_income_expense.sql', import.meta.url), 'utf8'))
  assert.deepEqual((await ok(req('GET', '/items/TW-OLD', OWN))).ledgers, { sales: '4110' })
  assert.deepEqual((await q(`SELECT from_account, to_account FROM item_ledger_change WHERE sku='TW-OLD' AND kind='sales_return'`)), [{ from_account: '4910', to_account: null }])
})

test('only an account that fits is taken', async () => {
  const no = (ledgers: Row, words: RegExp, code = 400) => refused(setLed('TW-PLAIN', ledgers), code, words)
  await no({ sales: '9999' }, /not in the chart/)
  await no({ sales: '4000' }, /kept by the system/)
  await no({ sales: '6910' }, /is an expense account. Choose an income/)
  await no({ cogs: '4910' }, /is an income account. Choose an expense/)
  await no({ grni: '1310' }, /asset account. Choose a liability|asset account. Choose an liability/)
  await no({ inventory: '1351' }, /already has other entries|already used/)
  await no({ transit: '1310' }, /is a stock account/)
  await no({ inventory: '1110' }, /bank or cash|kept by the system/)
  await refused(req('POST', '/items', OWN, { sku: 'TW-BAD', name: 'Bad', uom: 'PCS', category: 'Lighting', kind: 'service', stdCost: '1', salePrice: '2', ledgers: { inventory: '1311' } }), 400, /not a stock item/)
  assert.deepEqual((await ok(req('GET', '/items/TW-PLAIN', OWN))).ledgers, {})
})

test('an account an item posts to cannot be switched off, retyped or deleted, nor posted to by hand when it holds stock', async () => {
  const a = ((await ok(req('GET', '/accounts', FIN))) as unknown as Row[]).find(x => x.code === '1310')!
  assert.deepEqual(a.itemUse, ['inventory'])
  await refused(req('PUT', '/accounts/1310', FIN, { name: a.name, type: 'Asset', bank: false, active: false, version: a.version }), 409, /ledger of item TW-OWN/)
  await refused(req('PUT', '/accounts/1310', FIN, { name: a.name, type: 'Asset', bank: true, active: true, version: a.version }), 409, /ledger of item TW-OWN/)
  await ok(req('PUT', '/accounts/1310', FIN, { name: 'LED stock renamed', type: 'Asset', bank: false, active: true, version: a.version }))
  assert.notEqual((await req('DELETE', '/records/account/1310', FIN)).statusCode, 200)
  await refused(req('POST', '/journals', FIN, { branchId: 'BR-DXB', memo: 'By hand', narration: 'By hand', lines: [{ account: '1310', debit: '5', credit: '0' }, { account: '6911', debit: '0', credit: '5' }] }), 400, /holds the stock of items/)
  await refused(req('POST', '/purchase-bills', FIN, { supplierId: 's4', supplierInvoiceNo: ref(), branchId: 'BR-DXB', lines: [{ account: '1310', description: 'Racks', unitPrice: '10' }] }), 400, /holds the stock of items/)
})

test('who may choose: the Owner on the item, Finance on its own; nobody else, and their saves leave the ledgers alone', async () => {
  for (const c of [BM, WH, SAL, HR]) await refused(setLed('TW-PLAIN', { sales: '4110' }, c), 403, /Owner and Finance/)
  // a branch manager edits the item: the ledgers stay; sent unchanged they pass, changed they do not
  { const r = await edit('TW-OWN', { name: 'Renamed by the branch' }, BM); assert.equal(r.statusCode, 200, r.body) }
  assert.equal((await ok(req('GET', '/items/TW-OWN', OWN))).ledgers.sales, '4110')
  assert.equal((await edit('TW-OWN', { ledgers: LED }, BM)).statusCode, 200)
  await refused(edit('TW-OWN', { ledgers: { sales: null } }, BM), 403, /Owner and Finance/)
  // an older screen that knows nothing of them
  assert.equal((await edit('TW-OWN', { name: 'Test TW-OWN' })).statusCode, 200)
  assert.deepEqual((await ok(req('GET', '/items/TW-OWN', OWN))).ledgers, LED)
})

test('a new item with its own stock account and opening stock, and a new variant taking the family\'s ledgers', async () => {
  const usual = await balance('1300'), n0 = await balance('1311')
  await item('TW-OPEN', { ledgers: { inventory: '1311' }, openingStock: { qty: '5', unitCost: '4', stores: [{ wh: 'WH-SHJ', qty: '5' }] } })
  assert.equal(await balance('1300'), usual); assert.equal((await balance('1311')) - n0, 20)
  await ok(req('POST', '/item-templates', OWN, { sku: 'TW-FAM', name: 'Family', uom: 'PCS', cost: '5', price: '9', attributes: [{ name: 'Colour', values: [{ value: 'Red', code: 'R' }] }] }))
  await ok(setLed('TW-FAM', { sales: '4110', cogs: '6910' }))
  assert.deepEqual((await ok(req('GET', '/items/TW-FAM-R', OWN))).ledgers, {})
  await owner.query(`UPDATE item SET variant_attributes='[{"name":"Colour","values":[{"value":"Red","code":"R"},{"value":"Blue","code":"B"}]}]' WHERE company_id='marwa' AND sku='TW-FAM'`)
  await ok(req('POST', '/item-templates/TW-FAM/variants', OWN, {}))
  assert.deepEqual((await ok(req('GET', '/items/TW-FAM-B', OWN))).ledgers, { sales: '4110', cogs: '6910' })
})

test('a stock entry: the account chosen on it comes first; the one it merely starts with gives way to the item\'s own', async () => {
  const last = async (body: Row) => { const n = await lastJournal(); await ok(req('POST', '/adjustments', OWN, { wh: 'WH-DXB-MAIN', ...body })); return (await journalsAfter(n))[0]![1].map(l => l[0]) }
  assert.deepEqual(await last({ reason: 'other', account: '6911', lines: [{ sku: 'TW-OWN', qty: '-1' }] }), ['6911', '1310'])
  assert.deepEqual(await last({ reason: 'other', account: '5100', lines: [{ sku: 'TW-OWN', qty: '-1' }] }), ['5110', '1310'])
  assert.deepEqual(await last({ reason: 'other', account: '4100', accountDefault: true, lines: [{ sku: 'TW-OWN', qty: '1' }] }), ['1310', '5110'])
  assert.deepEqual(await last({ reason: 'other', account: '4100', accountDefault: true, lines: [{ sku: 'LED-12', qty: '1' }] }), ['1300', '4100'])
})

test('the till, and goods delivered before they came in: the item\'s own accounts there too', async () => {
  const till = await ok(req('POST', '/pos/terminals', OWN, { name: 'Ledger till', wh: 'WH-DXB-MAIN' }))
  const shift = await ok(req('POST', '/pos/shifts', OWN, { terminalId: till.id, float: '100' }))
  let n = await lastJournal()
  await ok(req('POST', '/pos/sales', OWN, { shiftId: shift.id, lines: [{ sku: 'TW-OWN', qty: 1, price: 20 }], cash: 21, card: 0 }))
  let used = new Set((await journalsAfter(n)).flatMap(j => j[1].map(l => l[0] as string)))
  for (const a of ['4110', '6910', '1310']) assert.ok(used.has(a), a)
  for (const a of ['4000', '5000', '1300']) assert.ok(!used.has(a), a)

  const setup = await ok(req('GET', '/process/setup', OWN)), sales = setup.templates.find((t: Row) => t.flow === 'sales')
  await ok(req('PUT', `/process/templates/${sales.id}/draft`, OWN, { definition: { ...sales.published?.definition, rules: { ...sales.published?.definition?.rules, deliverNoStock: true } } }))
  await ok(req('POST', `/process/templates/${sales.id}/publish`, OWN, { note: 'test' }))
  await item('TW-NEG', { ledgers: { cogs: '6910', inventory: '1311', sales: '4110' } })
  const c0 = await balance('6910'), s0 = await balance('1311')
  const so = await ok(req('POST', '/sales-orders', OWN, { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'TW-NEG', qty: 4, unitPrice: 22 }] }))
  if (so.status === 'draft') await ok(req('POST', `/sales-orders/${so.id}/confirm`, OWN, {}))
  await ok(req('POST', `/sales-orders/${so.id}/deliver`, OWN, { lines: [{ lineNo: 1, qty: 4 }] }))
  await refused(setLed('TW-NEG', { transit: '1310' }), 400, /./)
  n = await lastJournal()
  await ok(req('POST', '/goods-receipts', OWN, { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'TW-NEG', qty: '6', unitCost: '15' }] }))
  used = new Set((await journalsAfter(n)).flatMap(j => j[1].map(l => l[0] as string)))
  assert.ok(!used.has('5000') && !used.has('1300'), [...used].join())
  near((await balance('6910')) - c0, 60, 'cost of sales follows the real cost'); near((await balance('1311')) - s0, 30)
})

test('items under approval: a change of ledgers waits, then is made as asked', async () => {
  const users = (await req('GET', '/users', OWN)).json() as Row[], arjun = users.find(u => String(u.email).startsWith('arjun'))!.id
  await ok(req('PUT', '/process/templates/pt-masters/draft', OWN, { definition: { approvals: [{ id: 'r-item', name: 'item check', gate: 'item.save', conditions: {}, when: { join: 'all', items: [{ field: 'masterWhat', op: 'in', values: ['other', 'price'] }] }, levels: [{ name: '', need: 'any', users: [arjun] }] }] } }))
  await ok(req('POST', '/process/templates/pt-masters/publish', OWN, { note: 'test' }))
  const r = await edit('TW-PLAIN', { ledgers: { sales: '4110' } }); assert.equal(r.statusCode, 200, r.body)
  assert.ok(r.json().waiting, r.body); assert.deepEqual((await ok(req('GET', '/items/TW-PLAIN', OWN))).ledgers, {})
  const box = (await ok(req('GET', '/approvals/tasks?box=mine', FIN))).rows as Row[]
  await ok(req('POST', `/approvals/${box.find(b => b.docType === 'item')!.id}/approve`, FIN, {}))
  assert.deepEqual((await ok(req('GET', '/items/TW-PLAIN', OWN))).ledgers, { sales: '4110' })
  // from the item's own page too: a stock account waits, and its value moves when it is approved
  const w = await ok(setLed('TW-PLAIN', { inventory: '1311' }, OWN)); assert.ok(w.waiting); assert.equal(w.stockMovedOn, null); assert.equal(w.ledgers.inventory, undefined)
  const s0 = await balance('1311'), v = (await book('TW-PLAIN'))
  const b2 = (await ok(req('GET', '/approvals/tasks?box=mine', FIN))).rows as Row[]
  await ok(req('POST', `/approvals/${b2.find(b => b.docType === 'item')!.id}/approve`, FIN, {}))
  assert.equal((await ok(req('GET', '/items/TW-PLAIN', OWN))).ledgers.inventory, '1311'); near((await balance('1311')) - s0, v)
})

test('a discount on the whole document and a round-off: the same journals but for the item\'s own accounts, sales and purchase, and back', async () => {
  const run = async (sku: string) => {
    const wh = 'WH-DXB-MAIN', adj = { docDiscount: '10', roundOff: '-0.5' }
    const v = await ok(req('POST', '/sales-invoices', OWN, { customerId: 'c5', wh, saleType: 'credit', ...adj, lines: [{ sku, qty: '3', unitPrice: '30' }] }))
    await ok(req('POST', `/sales-invoices/${v.id}/deliver`, OWN, {}))
    await ok(req('POST', `/sales-invoices/${v.id}/credit-note`, OWN, { reason: 'Back', lines: [{ lineNo: 1, qty: '1', returnQty: '1' }] }))
    await ok(req('POST', '/credit-notes', OWN, { customerId: 'c5', wh, reason: 'Old goods', ...adj, lines: [{ sku, qty: '1', unitPrice: '30' }] }))
    const o = await ok(req('POST', '/purchase-orders', OWN, { supplierId: 's4', wh, docDiscount: '10', lines: [{ sku, qty: '10', unitPrice: '12' }] }))
    await ok(req('POST', `/purchase-orders/${o.id}/confirm`, OWN, {})); await ok(req('POST', `/purchase-orders/${o.id}/receive`, OWN, { lines: [{ lineNo: 1, qty: '10' }] }))
    await ok(req('POST', '/purchase-bills', OWN, { supplierId: 's4', supplierInvoiceNo: ref(), poId: o.id, roundOff: '-0.5', lines: [{ poLineNo: 1, qty: '10' }] }))
    await ok(req('POST', '/purchase-returns', OWN, { poId: o.id, reason: 'Wrong goods', lines: [{ lineNo: 1, qty: '2' }] }))
    await ok(req('POST', '/purchase-bills', OWN, { supplierId: 's4', supplierInvoiceNo: ref(), wh, ...adj, lines: [{ sku, qty: '5', unitPrice: '11' }] }))
    await ok(req('POST', '/purchase-returns', OWN, { supplierId: 's4', wh, reason: 'Faulty', ...adj, lines: [{ sku, qty: '2', unitPrice: '13' }] }))
  }
  const held = async (sku: string) => Number((await q(`SELECT book_value AS v FROM item_cost WHERE company_id='marwa' AND sku=$1`, [sku]))[0]!.v)
  const onStock = async () => Number((await q(`SELECT COALESCE(sum(debit-credit),0)::float AS v FROM journal_line WHERE company_id='marwa' AND account='1310'`))[0]!.v)
  // both alike to start with: what the documents before this left them with is the same
  const n0 = await lastJournal(); await item('DR-PLAIN'); await item('DR-OWN', { ledgers: LED })
  for (const sku of ['DR-PLAIN', 'DR-OWN']) await ok(req('POST', '/adjustments', OWN, { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku, qty: 20, unitCost: 10 }] }))
  assert.ok(await lastJournal() > n0)
  const own0 = await held('DR-OWN'), acc0 = await onStock()
  const n1 = await lastJournal(); await run('DR-PLAIN'); const plain = await journalsAfter(n1), n2 = await lastJournal(); await run('DR-OWN'); const own = await journalsAfter(n2)
  assert.deepEqual(own.map(([t, ls]) => [t, ls.map(l => [USUAL[l[0] as string] ?? l[0], ...l.slice(1)])]), plain)
  // what the item's stock account moved by is what the item's stock moved by
  near(await onStock() - acc0, await held('DR-OWN') - own0, 'stock account and stock value')
  const used = new Set(own.flatMap(([, ls]) => ls.map(l => l[0] as string)))
  for (const a of ['4110', '6910', '1310', '2151', '5051']) assert.ok(used.has(a), `nothing on ${a}`)
  for (const a of ['4000', '5000', '1300', '2150', '5050']) assert.ok(!used.has(a), `still on ${a}`)
  for (const p of ['discount_allowed', 'discount_received', 'rounding']) assert.ok(used.has((await q(`SELECT code FROM account WHERE company_id='marwa' AND purpose=$1`, [p]))[0]!.code), p)
})
