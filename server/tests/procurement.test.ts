import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { allowCurrencies, setup, login } from './helpers.js'

/* Functionality list item 5: material requests, requests for quotation, supplier scorecards, letters of credit and trust receipts. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''
before(async () => {
  const s = await setup(); ({ app, teardown } = s); await allowCurrencies(s.owner)
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
})
after(async () => teardown?.())

type Row = Record<string, any>
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
const jLines = async (sourceId: string) => (await ok(get(`/api/journals?sourceId=${sourceId}&limit=500`, OWN))) as Row[]

let mr: Row, rfqId = ''
test('material request: the Sharjah storekeeper asks; he cannot approve his own; Finance approves; Sales cannot raise one', async () => {
  // ask for more than any other warehouse can spare, so part moves by transfer and the rest is bought
  const stock = (await ok(get('/api/stock?sku=LED-12', OWN))) as Row[]
  const spare = Math.max(0, ...stock.filter(s => s.wh !== 'WH-SHJ').map(s => Number(s.onHand) - Number(s.reserved ?? 0)))
  assert.equal((await send('/api/material-requests', { wh: 'WH-SHJ', neededBy: day(5), purpose: 'Site stock', lines: [{ sku: 'LED-12', qty: 2 }] }, SAL)).statusCode, 403)
  assert.equal((await send('/api/material-requests', { wh: 'WH-DXB-MAIN', neededBy: day(5), purpose: 'Not my branch', lines: [{ sku: 'LED-12', qty: 2 }] }, WH)).statusCode, 403)
  assert.equal((await send('/api/material-requests', { wh: 'WH-SHJ', neededBy: day(5), purpose: '', lines: [{ sku: 'LED-12', qty: 2 }] }, WH)).statusCode, 400)
  assert.equal((await send('/api/material-requests', { wh: 'WH-SHJ', neededBy: day(-1), purpose: 'Late', lines: [{ sku: 'LED-12', qty: 2 }] }, WH)).statusCode, 400)
  mr = await ok(send('/api/material-requests', { wh: 'WH-SHJ', neededBy: day(5), purpose: 'Al Qasimia school fit-out', lines: [{ sku: 'LED-12', qty: spare + 40 }] }, WH))
  assert.equal(mr.status, 'Awaiting approval'); assert.match(mr.docNo, /^MR-/)
  assert.deepEqual(mr.actions, []) // the storekeeper does not approve
  assert.equal((await send(`/api/material-requests/${mr.id}/approve`, {}, WH)).statusCode, 403)
  assert.equal((await send(`/api/material-requests/${mr.id}/transfer`, {}, WH)).statusCode, 409) // not approved yet
  const seen = (await ok(get('/api/material-requests', FIN))).rows.find((x: Row) => x.id === mr.id)
  assert.deepEqual(seen.actions, ['approve', 'reject'])
  assert.equal((await send(`/api/material-requests/${mr.id}/reject`, { note: '' }, FIN)).statusCode, 400) // a rejection needs a reason
  mr = await ok(send(`/api/material-requests/${mr.id}/approve`, { note: 'OK for the school job' }, FIN))
  assert.equal(mr.status, 'Approved')
  assert.equal((await send(`/api/material-requests/${mr.id}/approve`, {}, FIN)).statusCode, 409) // once
  // the plan: move what another warehouse can spare, buy the rest
  const plan = mr.plan[0]
  assert.ok(Number(plan.buy) >= 40, JSON.stringify(plan))
  // Finance sees only the quote step (it does not move stock); the storekeeper sees only the transfer step
  assert.ok(!mr.actions.includes('transfer'))
  const forWh = (await ok(get('/api/material-requests', WH))).rows.find((x: Row) => x.id === mr.id)
  assert.equal(forWh.actions.includes('rfq'), false)
  if (Number(plan.transfer) > 0) {
    assert.deepEqual(forWh.actions, ['transfer'])
    const t = await ok(send(`/api/material-requests/${mr.id}/transfer`, {}, WH))
    assert.equal(t.status, 'Partly fulfilled'); assert.ok(t.transfers.length >= 1); assert.ok(t.transfers.every((x: Row) => x.status === 'draft'))
    assert.ok(Number(t.lines[0].viaTransfer) >= Number(plan.transfer))
    assert.equal((await send(`/api/material-requests/${mr.id}/transfer`, {}, WH)).statusCode, 409) // nothing more to spare
    mr = t
  }
})

test('request for quotation from the material request: two suppliers quote; the award needs a reason unless it is the lowest; a draft PO is raised at the quoted price', async () => {
  assert.equal((await send(`/api/material-requests/${mr.id}/rfq`, { supplierIds: ['s2'] }, FIN)).statusCode, 400) // at least two
  const r = await ok(send(`/api/material-requests/${mr.id}/rfq`, { supplierIds: ['s2', 's3', 's4'] }, FIN))
  assert.equal(r.mr.status, 'Fulfilled'); assert.deepEqual(r.mr.actions, [])
  const q = r.rfq; rfqId = q.id
  assert.equal(q.status, 'Open'); assert.equal(q.mrNo, mr.docNo); assert.deepEqual(q.actions, ['offer', 'award', 'cancel'])
  const qty = Number(q.lines[0].qty)
  assert.equal((await send(`/api/rfqs/${rfqId}/offers`, { supplierId: 's1', sku: 'LED-12', price: '20', leadDays: 5 }, FIN)).statusCode, 400) // not invited
  assert.equal((await send(`/api/rfqs/${rfqId}/offers`, { supplierId: 's2', sku: 'LED-12', price: '0', leadDays: 5 }, FIN)).statusCode, 400)
  assert.equal((await send(`/api/rfqs/${rfqId}/offers`, { supplierId: 's2', sku: 'LED-12', price: '21.50', leadDays: 5 }, WH)).statusCode, 403) // the storekeeper cannot price
  await ok(send(`/api/rfqs/${rfqId}/offers`, { supplierId: 's2', sku: 'LED-12', price: '21.50', leadDays: 5 }, FIN))
  const after2 = await ok(send(`/api/rfqs/${rfqId}/offers`, { supplierId: 's3', sku: 'LED-12', price: '19.75', leadDays: 9 }, FIN))
  assert.equal(after2.best, 's3'); assert.equal(Number(after2.saving), +(qty * 1.75).toFixed(2))
  // s4 did not quote: it cannot be awarded; s2 is not the lowest, so a reason is needed
  assert.equal((await send(`/api/rfqs/${rfqId}/award`, { supplierId: 's4' }, FIN)).statusCode, 409)
  assert.equal((await send(`/api/rfqs/${rfqId}/award`, { supplierId: 's2' }, FIN)).statusCode, 400)
  const aw = await ok(send(`/api/rfqs/${rfqId}/award`, { supplierId: 's2', reason: 'Delivers in 5 days for the site start' }, FIN))
  assert.equal(aw.rfq.status, 'Awarded'); assert.deepEqual(aw.rfq.actions, []); assert.equal(aw.rfq.poNo, aw.po.docNo)
  const po = await ok(get(`/api/purchase-orders/${aw.po.id}`, FIN))
  assert.equal(po.status, 'draft'); assert.equal(po.supplierId, 's2'); assert.equal(po.wh, 'WH-SHJ')
  assert.equal(Number(po.lines[0].unitPrice), 21.5); assert.equal(Number(po.lines[0].qty), qty)
  assert.equal(po.expectedDate.slice(0, 10), day(5))
  assert.equal((await send(`/api/rfqs/${rfqId}/award`, { supplierId: 's3' }, FIN)).statusCode, 409) // once
  assert.equal((await send(`/api/rfqs/${rfqId}/offers`, { supplierId: 's3', sku: 'LED-12', price: '18', leadDays: 9 }, FIN)).statusCode, 409)
})

test('a cancelled RFQ gives its quantities back to the material request; Sales cannot see quotes', async () => {
  const m = await ok(send('/api/material-requests', { wh: 'WH-DXB-MAIN', neededBy: day(3), purpose: 'Showroom refit', lines: [{ sku: 'LED-12', qty: 5000 }] }, OWN))
  await ok(send(`/api/material-requests/${m.id}/approve`, {}, OWN)) // the Owner may approve their own
  const r = await ok(send(`/api/material-requests/${m.id}/rfq`, { supplierIds: ['s2', 's3'] }, OWN))
  const c = await ok(send(`/api/rfqs/${r.rfq.id}/cancel`, {}, OWN))
  assert.equal(c.status, 'Cancelled')
  const back = (await ok(get('/api/material-requests', OWN))).rows.find((x: Row) => x.id === m.id)
  assert.ok(['Approved', 'Partly fulfilled'].includes(back.status), back.status); assert.ok(back.actions.includes('rfq'))
  assert.equal((await get('/api/rfqs', SAL)).statusCode, 403)
  assert.equal((await send('/api/rfqs', { wh: 'WH-DXB-MAIN', supplierIds: ['s2', 's3'], lines: [{ sku: 'LED-12', qty: 1 }] }, WH)).statusCode, 403)
  assert.equal((await send('/api/rfqs', { wh: 'WH-DXB-MAIN', supplierIds: ['s2', 's3'], lines: [{ sku: 'LED-12', qty: 10 }, { sku: 'LED-12', qty: 1 }] }, FIN)).statusCode, 400) // a line listed twice
})

test('supplier scorecards score each supplier from deliveries, quality and price; Sales cannot see them', async () => {
  // one order received two days late
  const po = await ok(send('/api/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', date: day(-6), expectedDate: day(-4), lines: [{ sku: 'LED-12', qty: 10, unitPrice: '20' }] }, OWN))
  await ok(send(`/api/purchase-orders/${po.id}/confirm`, {}, OWN))
  await ok(send(`/api/purchase-orders/${po.id}/receive`, { date: day(-2) }, OWN))
  const s = await ok(get('/api/scorecards?days=365', FIN))
  const s3 = s.rows.find((r: Row) => r.supplierId === 's3')
  assert.ok(s3, JSON.stringify(s.rows)); assert.ok(s3.receipts >= 1); assert.ok(s3.onTime < 1)
  for (const r of s.rows) {
    assert.ok(r.score >= 0 && r.score <= 100, JSON.stringify(r)); assert.ok(['A', 'B', 'C', 'D'].includes(r.grade))
    assert.equal(r.grade, r.score >= 85 ? 'A' : r.score >= 70 ? 'B' : r.score >= 55 ? 'C' : 'D')
  }
  assert.deepEqual(s.weights, { onTime: 40, quality: 30, fill: 20, price: 10 })
  assert.equal((await get('/api/scorecards', SAL)).statusCode, 403)
})

test('letter of credit: Finance opens it (margin and charges from the bank), records the documents, settles a bill by trust receipt and repays it; another is cancelled and the margin comes back', async () => {
  assert.equal((await send('/api/lcs', {}, WH)).statusCode, 403)
  assert.equal((await get('/api/lcs', SAL)).statusCode, 403)
  const ref = `ENBD/ILC/${Date.now() % 100000}`
  const base = { supplierId: 's4', bankAccount: '1110', bankRef: ref, currency: 'USD', amountFx: '10000', rate: '3.6725', marginPct: '15', charges: '500', terms: 'usance', usanceDays: 90, lastShipment: day(20), expiry: day(35), branchId: 'BR-DXB' }
  assert.equal((await send('/api/lcs', { ...base, expiry: day(10) }, FIN)).statusCode, 400) // expires before the last shipment
  assert.equal((await send('/api/lcs', { ...base, usanceDays: undefined }, FIN)).statusCode, 400)
  const lc = await ok(send('/api/lcs', base, FIN))
  assert.equal(lc.status, 'Open'); assert.equal(Number(lc.amount), 36725); assert.equal(Number(lc.margin), 5508.75); assert.deepEqual(lc.actions, ['docs', 'edit', 'cancel'])
  assert.equal((await send('/api/lcs', base, FIN)).statusCode, 409) // the same bank reference twice
  const j1 = await jLines(lc.id)
  assert.equal(j1.filter(l => l.account === '1285').reduce((s, l) => s + Number(l.debit), 0), 5508.75)
  assert.equal(j1.filter(l => l.account === '6600').reduce((s, l) => s + Number(l.debit), 0), 500)
  assert.equal(j1.filter(l => l.account === '1110').reduce((s, l) => s + Number(l.credit), 0), 6008.75)
  assert.equal((await send(`/api/lcs/${lc.id}/settle`, { billId: 'x', mode: 'tr' }, FIN)).statusCode, 409) // documents first
  const d = await ok(send(`/api/lcs/${lc.id}/docs`, {}, FIN))
  assert.equal(d.status, 'Documents received'); assert.deepEqual(d.actions, ['settle', 'cancel'])
  // the mill's bill, larger than the margin
  const bill = await ok(send('/api/purchase-bills', { supplierId: 's4', supplierInvoiceNo: `MILL-${Date.now() % 100000}`, branchId: 'BR-DXB', lines: [{ account: '6200', description: 'Imported goods', unitPrice: '20000' }] }, FIN))
  const list = await ok(get('/api/lcs', FIN))
  assert.ok(list.bills.some((b: Row) => b.id === bill.id))
  const st = await ok(send(`/api/lcs/${lc.id}/settle`, { billId: bill.id, mode: 'tr', trDays: 90, trRatePct: '6.5' }, FIN))
  assert.equal(st.status, 'Settled'); assert.deepEqual(st.actions, []); assert.match(st.trNo, /^TR-/)
  const billTotal = Number(bill.total)
  assert.equal(Number(st.pay), Math.min(billTotal, 36725)); assert.equal(Number(st.marginUsed), 5508.75)
  const paid = (await ok(get('/api/purchase-bills', FIN))).find((b: Row) => b.id === bill.id)
  assert.equal(Number(paid.paid ?? paid.total - paid.balance), Number(st.pay))
  assert.equal((await send(`/api/lcs/${lc.id}/settle`, { billId: bill.id, mode: 'tr' }, FIN)).statusCode, 409) // once
  const after = await ok(get('/api/lcs', FIN))
  const tr = after.trs.find((t: Row) => t.lcId === lc.id)
  assert.equal(Number(tr.amount), +(Number(st.pay) - 5508.75).toFixed(2)); assert.deepEqual(tr.actions, ['repay'])
  const rp = await ok(send(`/api/trust-receipts/${tr.id}/repay`, {}, FIN))
  assert.equal(rp.days, 0); assert.equal(Number(rp.interest), 0)
  assert.equal((await send(`/api/trust-receipts/${tr.id}/repay`, {}, FIN)).statusCode, 409)
  // a second LC, cancelled: its margin comes back to the bank
  const lc2 = await ok(send('/api/lcs', { ...base, bankRef: ref + '-B', currency: 'AED', amountFx: '20000', marginPct: '10', charges: '0', terms: 'sight' }, FIN))
  assert.equal((await send(`/api/lcs/${lc2.id}/cancel`, { reason: '' }, FIN)).statusCode, 400)
  const cx = await ok(send(`/api/lcs/${lc2.id}/cancel`, { reason: 'Order cancelled by the mill' }, FIN))
  assert.equal(cx.status, 'Cancelled')
  // the LC margin account nets to zero across the two LCs once both are done
  const margin = [...await jLines(lc.id), ...await jLines(lc2.id)].filter(l => l.account === '1285')
  assert.ok((await jLines(tr.id)).some(l => l.account === '2180' && Number(l.debit) === Number(tr.amount)))
  assert.equal(margin.reduce((s: number, l: Row) => s + Number(l.debit) - Number(l.credit), 0).toFixed(2), '0.00')
})
