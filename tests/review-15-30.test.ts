// Second UAT review (11 Dec), problems 15 to 30: the browser-side logic of each fix.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { byUnit, fmtByUnit } from '../src/lib/metrics'
import { billSourceLabel } from '../src/lib/accounting'
import { soDeliveryStatus } from '../src/lib/server'
import type { Index } from '../src/lib/engine'
import type { Bill } from '../src/lib/types'

const idxOf = (items: { sku: string; uom: string }[]) => ({ items: new Map(items.map(i => [i.sku, i])) }) as unknown as Index

test('15: a bill without an order is an expense only when it has no item lines', () => {
  const b = (x: Partial<Bill>) => ({ id: 'b', no: 'BILL-1', supplierRef: '1', date: '2026-12-08', dueDate: '2027-01-07', supplierId: 's', branchId: 'b', receiptIds: [], memo: '', net: 1, vat: 0, total: 1, paid: 0, ...x }) as Bill
  assert.equal(billSourceLabel(b({ source: 'goods' })), 'Goods bought on the bill')
  assert.equal(billSourceLabel(b({ source: 'expense' })), 'Expense')
  assert.equal(billSourceLabel(b({ source: 'mixed' })), 'Goods and expenses')
  assert.equal(billSourceLabel(b({ source: 'receipt', receiptNo: 'GRN-2026-00003' })), 'GRN-2026-00003')
  assert.equal(billSourceLabel(b({ poId: 'po1', source: 'order' }), 'PO-2026-00001'), 'PO-2026-00001')
  assert.equal(billSourceLabel(b({})), 'Expense') // the demo's own expense bills, with no source, read as before
})

test('18: quantities in different units are never added into one number', () => {
  const idx = idxOf([{ sku: 'C1', uom: 'ROLL' }, { sku: 'C2', uom: 'ROLL' }, { sku: 'P1', uom: 'PCS' }, { sku: 'B1', uom: 'BUNDLE' }, { sku: 'L1', uom: 'LEN' }])
  const u = byUnit(idx, [{ sku: 'C1', qty: 4 }, { sku: 'C2', qty: 6 }, { sku: 'P1', qty: 12 }, { sku: 'B1', qty: 2 }, { sku: 'L1', qty: 1 }, { sku: 'P1', qty: 0 }])
  assert.deepEqual(u, [['PCS', 12], ['ROLL', 10], ['BUNDLE', 2], ['LEN', 1]])
  assert.equal(fmtByUnit(u), '12 PCS · 10 ROLL · 2 BUNDLE · +1 more units')
  assert.equal(fmtByUnit(byUnit(idx, [{ sku: 'C1', qty: 3 }])), '3 ROLL')
  assert.equal(fmtByUnit([]), '0')
})

test('19: stock held elsewhere but all reserved is named as reserved, not as free or as none', async () => {
  const { seedData } = await import('../src/lib/seed')
  const { buildIndex, lowStock, key } = await import('../src/lib/engine')
  const idx = buildIndex(seedData())
  const row0 = lowStock(idx, new Set(['WH-SHJ'])).find(r => r.sku === 'LED-12')!
  assert.ok(row0.others.length > 0, 'the demo has free LED-12 elsewhere')
  assert.deepEqual(row0.held, [])
  // reserve every unit held elsewhere for orders
  for (const o of idx.data.warehouses) if (o.id !== 'WH-SHJ') { const q = idx.balance.get(key('LED-12', o.id)) ?? 0; if (q > 0) idx.reserved.set(key('LED-12', o.id), q) }
  const row = lowStock(idx, new Set(['WH-SHJ'])).find(r => r.sku === 'LED-12')!
  assert.deepEqual(row.others, [], 'nothing is free to transfer')
  assert.ok(row.held.length > 0 && row.held.every(h => h.reserved >= h.onHand && h.onHand > 0))
})

test('21: VAT box 1 names the branches it adds up, by emirate, the way each build reports them', async () => {
  const { branchEmirate } = await import('../src/lib/einvoice')
  // server: from the branch city, as the server's VAT return does
  assert.equal(branchEmirate({ id: 'x', city: 'Dubai' }, true), 'Dubai')
  assert.equal(branchEmirate({ id: 'x', city: 'Al Quoz Industrial Area' }, true), 'Dubai')
  assert.equal(branchEmirate({ id: 'x', city: 'Mussafah' }, true), 'Abu Dhabi')
  assert.equal(branchEmirate({ id: 'x', city: 'Nowhere' }, true), undefined)
  // demo: its own branch map, unknown branches under Dubai as the demo's return does
  assert.equal(branchEmirate({ id: 'BR-SHJ' }, false), 'Sharjah')
  assert.equal(branchEmirate({ id: 'BR-NEW' }, false), 'Dubai')
})

test('22: "Received, not yet billed" is the list of waiting receipts, and a bill takes a receipt off it', async () => {
  const { seedData } = await import('../src/lib/seed')
  const { buildIndex, receivePO } = await import('../src/lib/engine')
  const { waitingReceipts, payablesFromBills, createBillFromPO } = await import('../src/lib/accounting')
  const { today } = await import('../src/lib/util')
  const d = seedData()
  const po = d.pos.find(p => p.status === 'Open' && !p.approvalId)!
  receivePO(d, po.id, po.lines.map(l => ({ sku: l.sku, qty: l.qty })))
  let idx = buildIndex(d)
  const list = waitingReceipts(idx, today())
  assert.ok(list.some(r => r.poId === po.id))
  const sum = Math.round(list.reduce((s, r) => s + r.value, 0) * 100) / 100
  const returnsBeforeBill = d.purchaseReturns.filter(r => r.mode === 'before-bill' && !r.billId).reduce((s, r) => s + r.net, 0)
  assert.equal(payablesFromBills(idx, today()).grni, Math.round((sum - returnsBeforeBill) * 100) / 100)
  createBillFromPO(d, po.id, { supplierRef: 'T-22' })
  idx = buildIndex(d)
  assert.ok(!waitingReceipts(idx, today()).some(r => r.poId === po.id))
})

test('26: a Business type column that is blank for every customer starts hidden', async () => {
  const { emptyColumns } = await import('../src/lib/columns')
  const col = { key: 'category', label: 'Business type', render: () => null, value: (r: Record<string, unknown>) => (r.category as string) ?? '' }
  assert.ok(emptyColumns([col], [{ _id: '1', category: '' }, { _id: '2' }]).has('category'))
  assert.ok(!emptyColumns([col], [{ _id: '1', category: 'Hospitality' }, { _id: '2' }]).has('category'))
})

test('UAT 11 Dec: an invoiced sales order with goods to follow is not Delivered', () => {
  assert.equal(soDeliveryStatus({ status: 'Delivered' }, true), 'Confirmed')
  assert.equal(soDeliveryStatus({ status: 'Delivered', serverDeliveries: [{ invoiceId: '', event: { id: 'd', no: 'DN-1', date: '2026-12-01', wh: 'w', lines: [] } }] }, true), 'Partly delivered')
  assert.equal(soDeliveryStatus({ status: 'Delivered' }, false), 'Delivered')
  const flow = { actions: ['deliver'], lines: [{ lineNo: 1, sku: 'A', kind: 'stock' as const, delivered: 0, toDeliver: 2, toInvoice: 0 }] }
  assert.equal(soDeliveryStatus({ status: 'Partly delivered', serverFlow: flow }, false), 'Confirmed')
  // a closed order (it can no longer deliver) keeps its status
  assert.equal(soDeliveryStatus({ status: 'Delivered', serverFlow: { ...flow, actions: [] } }, false), 'Delivered')
})
