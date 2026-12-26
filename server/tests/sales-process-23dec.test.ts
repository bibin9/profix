import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login, PW } from './helpers.js'

/* Client list 23 Dec (sales process, 39 points): quotation expiry, delivery without stock and the receipt that settles it,
   an invoice from one of several delivery notes, deposits set against invoices automatically, taken back and moved, related
   transactions and the global search. Roles: Layla (Owner), Arjun (Finance), Yousuf (Warehouse, Sharjah), Aisha (Sales,
   Dubai), Dina (Warehouse, Dubai). */

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', DWH = ''
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie = OWN) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie = OWN, method: 'POST' | 'PUT' | 'DELETE' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
type Res = PromiseLike<Awaited<ReturnType<typeof send>>>
const ok = async (p: Res) => { const r = await p; assert.equal(r.statusCode, 200, r.body); return r.json() as Row }
const refused = async (p: Res, status: number, re: RegExp) => { const r = await p; assert.equal(r.statusCode, status, r.body); assert.match((r.json() as Row).message, re) }
const n = Number
const balance = async (account: string, branch?: string) => n((await owner.query(`SELECT coalesce(sum(debit - credit),0) AS b FROM journal_line WHERE company_id='marwa' AND account=$1 AND ($2::text IS NULL OR branch_id=$2)`, [account, branch ?? null])).rows[0].b)
const stock = async (sku: string, wh = 'WH-DXB-MAIN') => n((await owner.query(`SELECT on_hand FROM stock_balance WHERE company_id='marwa' AND sku=$1 AND wh=$2`, [sku, wh])).rows[0]?.on_hand ?? 0)
const publish = async (rules: object) => {
  await ok(send('/api/process/templates/pt-sales/draft', { definition: { rules } }, OWN, 'PUT'))
  await ok(send('/api/process/templates/pt-sales/publish', { note: '23 Dec' }))
}
const so = async (lines: object[], extra: object = {}, cookie = OWN) => {
  const o = await ok(send('/api/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines, ...extra }, cookie))
  return ok(send(`/api/sales-orders/${o.id}/confirm`, {}, cookie))
}
const deliver = async (id: string, lines: object[], cookie = OWN) => (await ok(send(`/api/sales-orders/${id}/deliver`, { lines }, cookie))).delivery as Row
const invoice = async (id: string, body: object = {}, cookie = OWN) => ok(send(`/api/sales-orders/${id}/invoice`, body, cookie))
const inv = async (id: string) => (await get(`/api/sales-invoices/${id}`)).json() as Row
const dep = async (id: string) => ((await get('/api/customer-advances', FIN)).json() as Row[]).find(x => x.id === id)!
const deposit = (amount: string, extra: object = {}) => ok(send('/api/customer-advances', { partyId: 'c5', amount, bankAccount: '1110', branchId: 'BR-DXB', ...extra }, FIN))
const today = new Date().toISOString().slice(0, 10)
const day = (k: number) => new Date(Date.now() + k * 864e5).toISOString().slice(0, 10)

/** The books balance and Inventory equals the value of the stock. */
async function sound() {
  const tb = (await get('/api/trial-balance')).json()
  assert.equal(tb.totals.debit, tb.totals.credit, 'the trial balance')
  const value = ((await get('/api/stock')).json() as Row[]).reduce((s, r) => s + n(r.value), 0)
  assert.ok(Math.abs(await balance('1300') - value) < 0.1, `Inventory ${await balance('1300')} and stock ${value}`)
}

before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
  await get('/api/process/setup')
  const u = await ok(send('/api/users', { email: 'dina@marwacoast.example', name: 'Dina Saleh', roleId: 'warehouse', branches: ['BR-DXB'], password: PW }))
  await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [u.id])
  DWH = await login(app, 'dina@marwacoast.example')
  await ok(send('/api/items', { brand: 'Generic', sku: 'SRV-FIT', name: 'Fitting on site', uom: 'PCS', kind: 'service', salePrice: '100' }))
  for (const sku of ['NEG-1', 'NEG-2']) await ok(send('/api/items', { brand: 'Generic', sku, name: `Lamp ${sku}`, uom: 'PCS', kind: 'stock', salePrice: '50' }))
  await ok(send('/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku: 'LED-12', qty: 200, unitCost: '22' }, { sku: 'NEG-1', qty: 4, unitCost: '20' }, { sku: 'NEG-2', qty: 4, unitCost: '20' }] }))
})
after(async () => teardown?.())

test('a quotation keeps its expiry date; once passed it cannot be accepted until a later date is set, and the change is on record', async () => {
  const lines = [{ sku: 'LED-12', qty: 2, unitPrice: '30' }]
  const q = await ok(send('/api/quotations', { customerId: 'c5', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', date: day(-10), validDays: 3, lines }, SAL))
  assert.equal(String(q.validUntil).slice(0, 10), day(-7))
  await refused(send(`/api/quotations/${q.id}/convert`, {}, SAL), 409, /expired/i)
  const rel = (await ok(get(`/api/related/quote/${q.id}`, SAL))) as Row
  assert.deepEqual(rel.rows.filter((r: Row) => !r.here), [])
  const u = await ok(send(`/api/quotations/${q.id}`, { customerId: 'c5', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', date: day(-10), validDays: 40, lines, version: q.version }, SAL, 'PUT'))
  assert.equal(String(u.validUntil).slice(0, 10), day(30))
  const log = (await owner.query(`SELECT before::text AS b, after::text AS a FROM audit_log WHERE company_id='marwa' AND entity_id=$1 ORDER BY at DESC LIMIT 1`, [q.id])).rows[0]
  assert.match(log.b, new RegExp(day(-7))); assert.match(log.a, new RegExp(day(30)))
})

test('delivery without stock: off for everyone until the company allows it, then only the Owner and the roles given the right', async () => {
  const o = await so([{ sku: 'NEG-1', qty: 10 }])
  await refused(send(`/api/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 10 }] }), 409, /NEG-1/)
  await publish({ deliverNoStock: true })
  await refused(send(`/api/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 10 }] }, DWH), 409, /NEG-1/)
  // only the Owner gives the right
  const role = ((await get('/api/roles')).json() as Row[]).find(r => r.id === 'warehouse')!
  await ok(send('/api/roles/warehouse', { name: role.name, description: role.description, perms: role.perms, deliverNoStock: true }, OWN, 'PUT'))
  const cogs = await balance('5000')
  const d = await deliver(o.id, [{ lineNo: 1, qty: 10 }], DWH)
  assert.equal(await stock('NEG-1'), -6)
  assert.equal(Math.round((await balance('5000') - cogs) * 100) / 100, 200, 'at the last cost')
  await sound()
  // a warehouse user of another branch does not get at it, and other issues still need stock
  assert.equal((await get(`/api/delivery-notes/${d.id}`, WH)).statusCode, 404)
  await refused(send('/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'damage', lines: [{ sku: 'NEG-1', qty: -1 }] }), 409, /NEG-1/)
  // the receipt settles it: 6 of the 10 received at 25 were already sold at 20
  const p = await ok(send('/api/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'NEG-1', qty: 10, unitPrice: '25' }] }))
  await ok(send(`/api/purchase-orders/${p.id}/confirm`, {})); await ok(send(`/api/purchase-orders/${p.id}/receive`, {}))
  assert.equal(await stock('NEG-1'), 4)
  assert.equal(Math.round((await balance('5000') - cogs) * 100) / 100, 230, 'cost of sales follows the real cost')
  await sound()
})

test('delivery without stock in part: two receipts, each settling its share', async () => {
  const cogs = await balance('5000')
  const o = await so([{ sku: 'NEG-2', qty: 10 }])
  await deliver(o.id, [{ lineNo: 1, qty: 10 }])
  for (const [qty, price] of [[4, '30'], [8, '10']] as const) {
    const p = await ok(send('/api/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'NEG-2', qty, unitPrice: price }] }))
    await ok(send(`/api/purchase-orders/${p.id}/confirm`, {})); await ok(send(`/api/purchase-orders/${p.id}/receive`, {}))
    await sound()
  }
  assert.equal(await stock('NEG-2'), 6)
  // 4 of our own at 20, 4 at 30, 2 at 10
  assert.equal(Math.round((await balance('5000') - cogs) * 100) / 100, 220)
  await publish({ deliverNoStock: false })
  const o2 = await so([{ sku: 'NEG-2', qty: 50 }])
  await refused(send(`/api/sales-orders/${o2.id}/deliver`, { lines: [{ lineNo: 1, qty: 50 }] }), 409, /NEG-2/)
  await ok(send(`/api/sales-orders/${o2.id}/cancel`, {}))
})

test('an invoice created from the second delivery note bills that note, not the older one, and each note says what is left', async () => {
  const o = await so([{ sku: 'LED-12', qty: 10, unitPrice: '30' }, { sku: 'SRV-FIT', qty: 1 }])
  const d1 = await deliver(o.id, [{ lineNo: 1, qty: 4 }]), d2 = await deliver(o.id, [{ lineNo: 1, qty: 5 }])
  const note = async (id: string, cookie = OWN) => ok(get(`/api/delivery-notes/${id}`, cookie))
  assert.equal(n((await note(d2.id)).lines[0].toInvoice), 5)
  const i = await invoice(o.id, { deliveryId: d2.id, lines: [{ lineNo: 1, qty: 5 }] }, SAL)
  assert.equal(n(i.total), 157.5)
  assert.equal((await note(d2.id)).status, 'Invoiced'); assert.equal((await note(d1.id)).status, 'To invoice')
  assert.equal(n((await note(d2.id)).lines[0].toInvoice), 0)
  // in part, then the rest
  await invoice(o.id, { deliveryId: d1.id, lines: [{ lineNo: 1, qty: 1 }] }, SAL)
  const half = await note(d1.id, SAL)
  assert.equal(half.status, 'Partly invoiced'); assert.equal(n(half.lines[0].toInvoice), 3)
  await refused(send(`/api/sales-orders/${o.id}/invoice`, { deliveryId: d1.id, lines: [{ lineNo: 1, qty: 4 }] }), 409, /only 3/)
  await refused(send(`/api/sales-orders/${o.id}/invoice`, { deliveryId: d1.id, lines: [{ lineNo: 1, qty: 3 }] }, DWH), 403, /cannot/)
  await invoice(o.id, { deliveryId: d1.id, lines: [{ lineNo: 1, qty: 3 }] })
  assert.equal((await note(d1.id)).status, 'Invoiced')
  await sound()
})

test('deposits are set against an invoice by hand where the company chose so in Workflow Studio', async () => {
  await publish({ depositAuto: 'off' })
  const o = await so([{ sku: 'LED-12', qty: 2, unitPrice: '100' }])
  const a = await deposit('50', { orderId: o.id })
  const i = await invoice(o.id, { deliver: true })
  assert.deepEqual(i.deposits ?? [], [])
  assert.equal(n((await inv(i.id)).paid), 0); assert.equal(n((await dep(a.id)).left), 50)
  await ok(send(`/api/customer-advances/${a.id}/refund`, { amount: '50', bankAccount: '1110', reason: 'test end' }, FIN))
})

test('own order deposits go against its invoice automatically, in part invoices too, and never another order\'s or a general one', async () => {
  await publish({ depositAuto: 'order' })
  const o = await so([{ sku: 'LED-12', qty: 4, unitPrice: '100' }]), other = await so([{ sku: 'LED-12', qty: 1, unitPrice: '100' }])
  const mine = await deposit('300', { orderId: o.id }), his = await deposit('70', { orderId: other.id }), general = await deposit('60')
  const adv = await balance('2170')
  await deliver(o.id, [{ lineNo: 1, qty: 2 }], DWH)
  const i1 = await invoice(o.id, { lines: [{ lineNo: 1, qty: 2 }] }, SAL) // Sales raises it; no Finance right needed
  assert.equal(n((await inv(i1.id)).paid), 210)
  const i2 = await invoice(o.id, { deliver: true })
  assert.equal(n((await inv(i2.id)).paid), 90, 'the rest of the deposit')
  assert.equal(n((await dep(mine.id)).left), 0); assert.equal(n((await dep(his.id)).left), 70); assert.equal(n((await dep(general.id)).left), 60)
  assert.equal(await balance('2170') - adv, 300)
  assert.ok((await dep(mine.id)).uses.every((u: Row) => u.auto))
  const rows = (await inv(i1.id)).settled as Row[]
  assert.equal(rows.length, 1); assert.equal(n(rows[0]!.amount), 210); assert.equal(rows[0]!.docNo, mine.docNo)
  // with 'all', the general deposit of the branch is used too, still not the other order's
  await publish({ depositAuto: 'all' })
  const o3 = await so([{ sku: 'LED-12', qty: 1, unitPrice: '100' }])
  const i3 = await invoice(o3.id, { deliver: true })
  assert.equal(n((await inv(i3.id)).paid), 60)
  assert.equal(n((await dep(his.id)).left), 70)
  await publish({ depositAuto: 'off' }); await sound()
})

test('a deposit is taken back from an invoice with a reason, or moved to another in one step; the entry is reversed, not removed', async () => {
  const bill = async () => { const o = await so([{ sku: 'LED-12', qty: 1, unitPrice: '100' }]); return invoice(o.id, { deliver: true }) }
  const [a1, a2] = [await bill(), await bill()], a = await deposit('100')
  await ok(send(`/api/customer-advances/${a.id}/apply`, { docId: a1.id, amount: '80' }, FIN))
  const use = (await dep(a.id)).uses[0] as Row
  const before = { ar: await balance('1200'), adv: await balance('2170') }
  await refused(send(`/api/customer-advances/${a.id}/release`, { useId: use.id, reason: '' }, FIN), 400, /./)
  await refused(send(`/api/customer-advances/${a.id}/release`, { useId: use.id, reason: 'x y z' }, SAL), 403, /./)
  await refused(send(`/api/customer-advances/${a.id}/release`, { useId: 'nothing', reason: 'wrong' }, FIN), 404, /./)
  const r = await ok(send(`/api/customer-advances/${a.id}/release`, { useId: use.id, reason: 'Wrong invoice', toDocId: a2.id }, FIN))
  assert.equal(n(r.movedAmount), 80)
  assert.equal(n((await inv(a1.id)).paid), 0); assert.equal(n((await inv(a2.id)).paid), 80); assert.equal(n((await dep(a.id)).left), 20)
  assert.deepEqual({ ar: await balance('1200'), adv: await balance('2170') }, before)
  await refused(send(`/api/customer-advances/${a.id}/release`, { useId: use.id, reason: 'again' }, FIN), 409, /already/)
  const second = (await dep(a.id)).uses.find((u: Row) => u.kind === 'apply' && u.docId === a2.id) as Row
  await ok(send(`/api/customer-advances/${a.id}/release`, { useId: second.id, reason: 'Keep it free' }, FIN))
  assert.equal(n((await dep(a.id)).left), 100); assert.equal(n((await inv(a2.id)).paid), 0)
  // and it can go against the first one again
  await ok(send(`/api/customer-advances/${a.id}/apply`, { docId: a1.id, amount: '100' }, FIN))
  assert.equal(((await inv(a1.id)).settled as Row[]).length, 1)
  await sound()
})

test('a deposit held at another branch: taken back, each branch\'s books are as before', async () => {
  const o = await so([{ sku: 'LED-12', qty: 1, unitPrice: '100' }]), i = await invoice(o.id, { deliver: true })
  const a = await deposit('100', { branchId: 'BR-SHJ' })
  const snap = async () => Promise.all(['1200', '2170'].flatMap(c => ['BR-DXB', 'BR-SHJ'].map(b => balance(c, b))))
  const was = await snap()
  await ok(send(`/api/customer-advances/${a.id}/apply`, { docId: i.id, amount: '100' }, FIN))
  assert.notDeepEqual(await snap(), was)
  await ok(send(`/api/customer-advances/${a.id}/release`, { useId: (await dep(a.id)).uses[0].id, reason: 'Wrong customer branch' }, FIN))
  assert.deepEqual(await snap(), was)
  await sound()
})

test('related transactions name every document of the chain, with links only for what the role and branch may open; the search finds them', async () => {
  const q = await ok(send('/api/quotations', { customerId: 'c5', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', validDays: 10, lines: [{ sku: 'LED-12', qty: 3, unitPrice: '40' }] }, SAL))
  const c = await ok(send(`/api/quotations/${q.id}/convert`, {}))
  const soId = (c.salesOrder?.id ?? c.soId ?? c.id) as string
  const st = (await get(`/api/sales-orders/${soId}`)).json() as Row
  if (st.status === 'draft') await ok(send(`/api/sales-orders/${soId}/confirm`, {}))
  const a = await deposit('20', { orderId: soId }), d = await deliver(soId, [{ lineNo: 1, qty: 3 }]), i = await invoice(soId, { deliveryId: d.id })
  await ok(send(`/api/customer-advances/${a.id}/apply`, { docId: i.id, amount: '20' }, FIN))
  const r = await ok(send('/api/customer-receipts', { customerId: 'c5', bankAccount: '1110', amount: '30', allocations: [{ invoiceId: i.id, amount: '30' }] }, FIN))
  const want = [q.docNo, st.docNo, d.docNo, i.docNo, a.docNo, r.docNo].sort()
  for (const [type, id] of [['quote', q.id], ['so', soId], ['dn', d.id], ['invoice', i.id], ['deposit', a.id], ['receipt', r.id]] as const) {
    const rows = (await ok(get(`/api/related/${type}/${id}`))).rows as Row[]
    assert.deepEqual(rows.map(x => x.no).sort(), want, type)
    assert.deepEqual(rows.filter(x => x.here).map(x => x.id), [id]); assert.ok(rows.every(x => x.open && x.status))
  }
  const sales = (await ok(get(`/api/related/so/${soId}`, SAL))).rows as Row[]
  assert.deepEqual(sales.filter(x => !x.open).map(x => x.type).sort(), ['deposit', 'receipt'], 'Sales sees the numbers of money documents without a link')
  assert.ok(sales.filter(x => !x.open).every(x => x.amount === null))
  assert.equal((await get(`/api/related/so/${soId}`, WH)).statusCode, 404, 'another branch')
  for (const no of want) {
    const hit = JSON.stringify((await get(`/api/search?q=${encodeURIComponent(no)}`)).json())
    assert.match(hit, new RegExp(no), `the search finds ${no}`)
  }
  assert.deepEqual(((await get(`/api/search?q=${encodeURIComponent(a.docNo)}`, SAL)).json() as Row).groups, [], 'not for Sales')
})
