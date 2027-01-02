import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { balance, buildIndex, createTransfer, dispatchTransfer, receiveTransfer, receivePO, lowStock, transitLines, createSO, deliverSO } from '../src/lib/engine'
import { today } from '../src/lib/util'

const MAIN = 'WH-DXB-MAIN', SHJ = 'WH-SHJ'
const inTransit = (d: ReturnType<typeof seedData>, id: string) => transitLines(buildIndex(d), today()).filter(l => l.transfer.id === id).reduce((s, l) => s + l.outstanding, 0)

test('seed matches the LED-12 demo scenario', () => {
  const d = seedData()
  assert.equal(balance(d, 'LED-12', MAIN), 84)
  assert.equal(balance(d, 'LED-12', SHJ), 6)
  assert.equal(d.items.find(i => i.sku === 'LED-12')!.barcode, '100002')
  assert.equal(d.items.find(i => i.sku === 'LED-12')!.reorderLevel, 10)
  const open = d.transfers.filter(t => t.status !== 'Received' && t.lines.some(l => l.sku === 'LED-12'))
  assert.equal(open.length, 0, 'no open LED-12 transfer')
  assert.ok(lowStock(buildIndex(d), new Set([SHJ])).some(r => r.sku === 'LED-12'))
  for (const [k, v] of buildIndex(d).balance) assert.ok(v >= 0, `negative stock ${k}`)
})

test('transfer journey: dispatch, then receive updates stock, transit and low stock', () => {
  const d = seedData()
  const t = createTransfer(d, { fromWh: MAIN, toWh: SHJ, lines: [{ sku: 'LED-12', qty: 20 }] })
  assert.equal(balance(d, 'LED-12', MAIN), 84, 'draft posts nothing')
  dispatchTransfer(d, t.id)
  assert.equal(balance(d, 'LED-12', MAIN), 64)
  assert.equal(balance(d, 'LED-12', SHJ), 6)
  assert.equal(inTransit(d, t.id), 20)
  receiveTransfer(d, t.id, [{ sku: 'LED-12', qty: 20 }])
  assert.equal(balance(d, 'LED-12', SHJ), 26)
  assert.equal(inTransit(d, t.id), 0)
  assert.equal(t.status, 'Received')
  assert.ok(!lowStock(buildIndex(d), new Set([SHJ])).some(r => r.sku === 'LED-12'))
  const mv = d.movements.filter(m => m.docId === t.id)
  assert.deepEqual(mv.map(m => [m.kind, m.wh, m.qty]), [['TRANSFER_OUT', MAIN, -20], ['TRANSFER_IN', SHJ, 20]])
})

test('partial receipt, excess receipt and duplicate posting are handled', () => {
  const d = seedData()
  const t = createTransfer(d, { fromWh: MAIN, toWh: SHJ, lines: [{ sku: 'LED-12', qty: 20 }] })
  dispatchTransfer(d, t.id)
  assert.throws(() => dispatchTransfer(d, t.id), /already been dispatched/)
  receiveTransfer(d, t.id, [{ sku: 'LED-12', qty: 8 }])
  assert.equal(t.status, 'Partially Received')
  assert.equal(inTransit(d, t.id), 12)
  assert.throws(() => receiveTransfer(d, t.id, [{ sku: 'LED-12', qty: 13 }]), /only 12 outstanding/)
  receiveTransfer(d, t.id, [{ sku: 'LED-12', qty: 12 }])
  assert.throws(() => receiveTransfer(d, t.id, [{ sku: 'LED-12', qty: 1 }]), /already fully received/)
  assert.equal(balance(d, 'LED-12', SHJ), 26)
})

test('insufficient stock blocks dispatch and delivery', () => {
  const d = seedData()
  const t = createTransfer(d, { fromWh: SHJ, toWh: MAIN, lines: [{ sku: 'LED-12', qty: 7 }] })
  assert.throws(() => dispatchTransfer(d, t.id), /Not enough LED-12/)
  assert.equal(balance(d, 'LED-12', SHJ), 6)
  const so = createSO(d, { customerId: 'c4', wh: SHJ, lines: [{ sku: 'LED-12', qty: 9, price: 38 }] })
  assert.throws(() => deliverSO(d, so.id), /Not enough LED-12/)
})

test('purchase order partial receipt updates stock and remaining quantity', () => {
  const d = seedData()
  const po = d.pos.find(p => p.status === 'Partially Received')!
  const line = po.lines[0]
  const before = balance(d, line.sku, po.wh)
  const remaining = line.qty - line.received
  receivePO(d, po.id, [{ sku: line.sku, qty: 10 }])
  assert.equal(balance(d, line.sku, po.wh), before + 10)
  assert.equal(line.qty - line.received, remaining - 10)
  assert.throws(() => receivePO(d, po.id, [{ sku: line.sku, qty: remaining }]), /only \d+ remaining/)
})

test('sales delivery issues stock, raises an invoice and blocks a second delivery', () => {
  const d = seedData()
  const so = createSO(d, { customerId: 'c1', wh: MAIN, lines: [{ sku: 'LED-12', qty: 4, price: 38 }] })
  const inv = deliverSO(d, so.id)
  assert.equal(balance(d, 'LED-12', MAIN), 80)
  assert.equal(inv.net, 152); assert.equal(inv.vat, 7.6); assert.equal(inv.total, 159.6)
  assert.throws(() => deliverSO(d, so.id), /already been delivered/)
})

import { createMR, mrPlan, mrTransfer, mrToRFQ, recordOffer, compareRFQ, awardRFQ, createPurchaseReturn, returnable, releaseHold } from '../src/lib/buying'
import { decide } from '../src/lib/approvals'
import { createBillFromPO, billBalance, journalFor, trialBalance } from '../src/lib/accounting'

test('material request: approval, transfer from spare stock, rest to RFQ, award raises a PO', () => {
  const d = seedData()
  const owner = d.users.find(u => u.id === 'u1')!
  const mr = createMR(d, { wh: SHJ, neededBy: today(), purpose: 'Test job', lines: [{ sku: 'LED-12', qty: 300 }] }, 'u3')
  assert.equal(mr.status, 'Awaiting approval')
  assert.throws(() => mrTransfer(d, mr.id, 'u3'), /waiting for approval/)
  decide(d, mr.approvalId!, owner, true)
  assert.equal(mr.status, 'Approved')
  const plan = mrPlan(d, mr)[0]
  assert.equal(plan.fromWh, MAIN)
  assert.ok(plan.transfer > 0 && plan.buy > 0)
  mrTransfer(d, mr.id, 'u1')
  assert.ok(mr.lines[0].viaTransfer >= plan.transfer, 'takes spare stock from every warehouse that has it')
  if (plan.buy > 0) {
    const rfq = mrToRFQ(d, mr.id, ['s1', 's2'], 'u1')
    assert.equal(mr.status, 'Fulfilled')
    recordOffer(d, rfq.id, { supplierId: 's1', sku: 'LED-12', price: 25, leadDays: 5 }, 'u1')
    recordOffer(d, rfq.id, { supplierId: 's2', sku: 'LED-12', price: 23, leadDays: 8 }, 'u1')
    assert.equal(compareRFQ(d, rfq).best, 's2')
    assert.throws(() => awardRFQ(d, rfq.id, 's1', '', 'u1'), /not the lowest/)
    const po = awardRFQ(d, rfq.id, 's1', 'Faster delivery', 'u1')
    assert.equal(po.lines[0].cost, 25)
    assert.equal(rfq.status, 'Awarded')
  }
})

test('purchase return before billing comes off the bill; after billing a debit note reduces the balance', () => {
  const d = seedData()
  const po = d.pos.find(p => p.status === 'Open' && !p.approvalId)!
  receivePO(d, po.id, po.lines.map(l => ({ sku: l.sku, qty: l.qty })))
  const sku = po.lines[0].sku, cost = po.lines[0].cost
  const r1 = createPurchaseReturn(d, { poId: po.id, reason: 'Damaged', lines: [{ sku, qty: 1 }] }, 'u3')
  assert.equal(r1.mode, 'before-bill')
  const full = po.lines.reduce((s, l) => s + l.qty * l.cost, 0)
  const bill = createBillFromPO(d, po.id, { supplierRef: 'T-1', supplierTotal: 1 })
  assert.equal(bill.net, Math.round((full - cost) * 100) / 100)
  assert.ok(bill.hold, 'mismatched supplier total puts the bill on hold')
  releaseHold(d, bill.id, d.users.find(u => u.id === 'u2')!, 'Credit note to follow')
  assert.equal(bill.hold, undefined)
  const before = billBalance(bill)
  const r2 = createPurchaseReturn(d, { poId: po.id, reason: 'Wrong spec', lines: [{ sku, qty: 1 }] }, 'u3')
  assert.equal(r2.mode, 'debit-note')
  assert.equal(billBalance(bill), Math.round((before - r2.total) * 100) / 100)
  assert.equal(returnable(d, po.id).find(x => x.sku === sku)!.returned, 2)
  const idx = buildIndex(d)
  const tb = trialBalance(idx, journalFor(idx), today())
  assert.ok(tb.balanced, 'books still balance')
})

test('starter edition: no approval steps for quotes, orders or material requests', async () => {
  const d = seedData()
  const { createPOWithApproval } = await import('../src/lib/approvals')
  const { createMR } = await import('../src/lib/buying')
  d.company.edition = 'starter'
  const sup = d.suppliers[0].id, it = d.items[0]
  const po = createPOWithApproval(d, { supplierId: sup, wh: d.warehouses[0].id, lines: [{ sku: it.sku, qty: 10000, cost: it.cost }] }, 'u4')
  assert.notEqual(po.status, 'Awaiting approval')
  const mr = createMR(d, { wh: d.warehouses[0].id, neededBy: '2099-01-01', purpose: 'Site', lines: [{ sku: it.sku, qty: 5 }] }, 'u3')
  assert.equal(mr.status, 'Approved')
})

test('selling: part delivery invoices what went out, return issues a credit note, refund clears the credit, books balance', async () => {
  const { deliveriesOf, invoiceBalance: ib } = await import('../src/lib/engine')
  const { createSalesReturn, refundCustomer } = await import('../src/lib/selling')
  const { journalFor, trialBalance } = await import('../src/lib/accounting')
  const d = seedData()
  const so = createSO(d, { customerId: 'c4', wh: MAIN, lines: [{ sku: 'LED-12', qty: 10, price: 40 }] })
  const inv1 = deliverSO(d, so.id, today(), [{ sku: 'LED-12', qty: 4 }])
  assert.equal(so.status, 'Partly delivered')
  assert.equal(inv1.net, 160)
  assert.throws(() => deliverSO(d, so.id, today(), [{ sku: 'LED-12', qty: 7 }]))
  const inv2 = deliverSO(d, so.id)
  assert.equal(so.status, 'Delivered'); assert.equal(inv2.net, 240); assert.equal(deliveriesOf(so).length, 2)
  // pay the first invoice in full, then return 2 → credit due 84
  inv1.paid = inv1.total
  const before = balance(d, 'LED-12', MAIN)
  const r = createSalesReturn(d, { invoiceId: inv1.id, lines: [{ sku: 'LED-12', qty: 2 }], reason: 'Damaged' }, 'u4')
  assert.equal(r.total, 84); assert.equal(balance(d, 'LED-12', MAIN), before + 2); assert.equal(ib(inv1), -84)
  assert.throws(() => createSalesReturn(d, { invoiceId: inv1.id, lines: [{ sku: 'LED-12', qty: 3 }], reason: 'x' }, 'u4'))
  refundCustomer(d, inv1.id, 84)
  assert.equal(ib(inv1), 0)
  const idx = buildIndex(d); const tb = trialBalance(idx, journalFor(idx), today())
  assert.ok(tb.balanced, 'books balance')
})

test('credit limit: an order over the limit waits on hold until Finance releases it', async () => {
  const { customerExposure } = await import('../src/lib/engine')
  const { decide } = await import('../src/lib/approvals')
  const d = seedData()
  const c = d.customers.find(x => x.id === 'c4')!
  c.creditLimit = customerExposure(d, 'c4') + 100
  const so = createSO(d, { customerId: 'c4', wh: MAIN, lines: [{ sku: 'LED-12', qty: 5, price: 40 }], by: 'u4' })
  assert.equal(so.status, 'On credit hold')
  assert.throws(() => deliverSO(d, so.id))
  decide(d, so.approvalId!, d.users.find(u => u.id === 'u2')!, true)
  assert.equal(so.status, 'Confirmed')
  deliverSO(d, so.id)
  assert.equal(so.status, 'Delivered')
})

test('post-dated cheques: received, deposited on its date, cleared or bounced; issued and cancelled; books balance', async () => {
  const { receivePDC, depositPDC, clearPDC, bouncePDC, issuePDC, cancelPDC } = await import('../src/lib/tax')
  const { journalFor, trialBalance, billBalance } = await import('../src/lib/accounting')
  const { invoiceBalance, customerExposure } = await import('../src/lib/engine')
  const { addDays } = await import('../src/lib/util')
  const d = seedData(), t = today()
  const inv = d.invoices.find(i => invoiceBalance(i) > 1000)!
  const due = invoiceBalance(inv), exposure = customerExposure(d, inv.customerId)
  const c = receivePDC(d, { customerId: inv.customerId, chequeNo: 'T-1', bankName: 'ADCB', chequeDate: addDays(t, 10), amount: 1000, invoiceIds: [inv.id] }, 'u2')
  assert.equal(invoiceBalance(inv), Math.round((due - 1000) * 100) / 100, 'the cheque settles the invoice')
  assert.equal(customerExposure(d, inv.customerId), exposure, 'a cheque in hand still counts against the credit limit')
  assert.throws(() => receivePDC(d, { customerId: inv.customerId, chequeNo: 'T-1', bankName: 'ADCB', chequeDate: t, amount: 1, invoiceIds: [inv.id] }, 'u2'), /Duplicate/)
  assert.throws(() => depositPDC(d, c.id, t), /will not accept it before/)
  depositPDC(d, c.id, addDays(t, 10)); clearPDC(d, c.id, addDays(t, 11))
  assert.equal(c.status, 'Cleared')
  const c2 = receivePDC(d, { customerId: inv.customerId, chequeNo: 'T-2', bankName: 'FAB', chequeDate: t, amount: 500, invoiceIds: [inv.id] }, 'u2')
  bouncePDC(d, c2.id, 'Insufficient funds', t, 'u2', 105)
  assert.equal(invoiceBalance(inv), Math.round((due - 1000) * 100) / 100, 'a bounced cheque reopens the invoice')
  const bill = d.bills.find(b => billBalance(b) > 800 && !b.hold)!
  const owed = billBalance(bill)
  const o = issuePDC(d, { supplierId: bill.supplierId, chequeNo: 'P-1', chequeDate: addDays(t, 5), amount: 800, billIds: [bill.id] }, 'u2')
  assert.equal(billBalance(bill), Math.round((owed - 800) * 100) / 100)
  cancelPDC(d, o.id, 'Paid by transfer instead')
  assert.equal(billBalance(bill), owed)
  const idx = buildIndex(d)
  assert.ok(trialBalance(idx, journalFor(idx), addDays(t, 30)).balanced, 'books balance')
})

test('VAT 201: reverse charge on imports, zero-rated exports, filing locks the period', async () => {
  const { vatSummary, vatPeriods, createExpenseBill } = await import('../src/lib/accounting')
  const { fileVatReturn } = await import('../src/lib/tax')
  const d = seedData(), t = today()
  // overseas supplier: no VAT charged, we self-account both sides
  const b = createExpenseBill(d, { supplierId: 's1', supplierRef: 'CN-1', account: '6200', net: 1000, memo: 'Sea freight' })
  assert.equal(b.vat, 0); assert.equal(b.rcm, 'services')
  const q = vatPeriods(t, 1)[0]
  const v = vatSummary(buildIndex(d), q.from, q.to)
  assert.ok(v.box3.vat >= 50 && v.box10.vat >= 50, 'reverse charge shows on both sides')
  assert.ok(Math.abs(v.payable - (v.outVat - v.inVat)) < 0.01)
  // export customer is zero-rated
  const so = createSO(d, { customerId: 'c11', wh: MAIN, lines: [{ sku: 'LED-06', qty: 1, price: 100 }] })
  const inv = deliverSO(d, so.id)
  assert.equal(inv.vat, 0); assert.ok(inv.zeroRated)
  // the last ended quarter is filed in the seed: nothing can be dated inside it
  const filed = d.vatReturns![d.vatReturns!.length - 1]
  assert.throws(() => createExpenseBill(d, { supplierId: 's4', supplierRef: 'X-9', account: '6200', net: 10, memo: 'late', date: filed.to }), /filed with the FTA|books are closed/)
  assert.throws(() => fileVatReturn(d, filed.period, 'u2'), /already filed/)
  assert.throws(() => fileVatReturn(d, q.id, 'u2'), /not ended/)
})

test('opening balances and corporate tax: opening journal balances to equity; 9% above AED 375,000', async () => {
  const { postOpeningBalances, corporateTax, statementOfAccount } = await import('../src/lib/tax')
  const { journalFor, trialBalance } = await import('../src/lib/accounting')
  const { invoiceBalance } = await import('../src/lib/engine')
  const d = seedData(), t = today()
  assert.throws(() => postOpeningBalances(d, { date: t, accounts: [{ account: '1200', debit: 5, credit: 0 }], invoices: [], bills: [] }, 'u2'), /open invoices and bills/)
  const ob = postOpeningBalances(d, { date: t, accounts: [{ account: '1500', debit: 20000, credit: 0 }],
    invoices: [{ customerId: 'c9', ref: 'OLD-1', date: t, dueDate: t, amount: 3000 }], bills: [{ supplierId: 's4', ref: 'OLD-B1', date: t, dueDate: t, amount: 1200 }] }, 'u2')
  const inv = d.invoices.find(i => i.id === ob.invoiceIds[0])!
  assert.equal(invoiceBalance(inv), 3000)
  assert.equal(statementOfAccount(d, 'customer', 'c9', '2000-01-01', t).closing, 3000)
  const idx = buildIndex(d)
  assert.ok(trialBalance(idx, journalFor(idx), t).balanced)
  const ct = corporateTax(idx, journalFor(idx), `${t.slice(0, 4)}-01-01`, t, { entertainment: 0, fines: 500000, exemptIncome: 0, lossBroughtForward: 0, sbr: false })
  assert.equal(ct.tax, Math.round(Math.max(0, ct.taxable - 375000) * 0.09 * 100) / 100)
  assert.ok(ct.tax > 0)
})

test('stock depth: material issue and receipt, count differences, landed cost raises unit cost, batches FEFO, serials, FIFO; books balance', async () => {
  const { createStockEntry, postStockCount, countSheet, createLandedCost, receiptsForLanded, tracking } = await import('../src/lib/stock')
  const { journalFor, trialBalance } = await import('../src/lib/accounting')
  const { avgCostAsOf } = await import('../src/lib/engine')
  const d = seedData(), t = today()
  const before = balance(d, 'LED-18', MAIN)
  createStockEntry(d, { purpose: 'Material Issue', wh: MAIN, lines: [{ sku: 'LED-18', qty: 2 }], reason: 'Site job' }, 'u3')
  assert.equal(balance(d, 'LED-18', MAIN), before - 2)
  assert.throws(() => createStockEntry(d, { purpose: 'Material Issue', wh: MAIN, lines: [{ sku: 'LED-18', qty: 99999 }], reason: 'x' }, 'u3'), /free/)
  assert.throws(() => createStockEntry(d, { purpose: 'Material Receipt', wh: MAIN, lines: [{ sku: 'EXT-04', qty: 3 }], reason: 'x' }, 'u3'), /unit cost/)
  createStockEntry(d, { purpose: 'Material Receipt', wh: MAIN, lines: [{ sku: 'EXT-04', qty: 3, cost: 20 }], reason: 'Samples' }, 'u3')
  const sheet = countSheet(d, SHJ)
  const e = postStockCount(d, { wh: SHJ, counts: { [sheet[0].sku]: sheet[0].book + 3, [sheet[1].sku]: Math.max(0, sheet[1].book - 1) } }, 'u3')
  assert.equal(balance(d, sheet[0].sku, SHJ), sheet[0].book + 3)
  assert.equal(e.lines.filter(l => l.qty).length, sheet[1].book > 0 ? 2 : 1)
  // landed cost
  const r = receiptsForLanded(d)[0]
  const sku = r.r.lines[0].sku, costBefore = avgCostAsOf(buildIndex(d), sku, t)
  createLandedCost(d, { poId: r.po.id, receiptNo: r.r.no, supplierId: 's5', supplierRef: 'GFC-T1', method: 'qty', charges: [{ label: 'Freight', amount: 500, vat: true }] }, 'u2')
  assert.ok(avgCostAsOf(buildIndex(d), sku, t) > costBefore, 'landed cost raises the cost')
  assert.throws(() => createLandedCost(d, { poId: r.po.id, receiptNo: r.r.no, supplierId: 's5', supplierRef: 'GFC-T2', method: 'qty', charges: [{ label: 'Freight', amount: 5, vat: true }] }, 'u2'), /already/)
  // batches: the oldest sealant lot is close to expiry and still in stock; serials: every DB-12W on hand has one
  const idx = buildIndex(d), tr = tracking(idx)
  const sil = tr.lots.filter(l => l.sku === 'SIL-300').sort((a, b) => a.received.localeCompare(b.received))
  assert.ok(sil.length >= 2 && sil[0].expiry! < sil[1].expiry!)
  const onHand = d.warehouses.reduce((s, w) => s + balance(d, 'DB-12W', w.id), 0)
  assert.equal(tr.units.filter(u => u.wh).length, onHand)
  assert.ok(trialBalance(idx, journalFor(idx), t).balanced, 'books balance (average)')
  d.company.valuation = 'fifo'
  const f = buildIndex(d)
  assert.ok(trialBalance(f, journalFor(f), t).balanced, 'books balance (FIFO)')
})

test('financial control: cost centres, budgets, period lock, assets with depreciation and disposal, expense claims; books balance', async () => {
  const { pnlByCostCentre, budgetVsActual, setBudget, lockBooks, reopenBooks, addAsset, postDepreciation, disposeAsset, bookValue, accumulated, submitClaim, decideClaim, payClaim, claimTotal, closeChecklist, HO } = await import('../src/lib/control')
  const { journalFor, trialBalance, addJournal, balances } = await import('../src/lib/accounting')
  const { addDays } = await import('../src/lib/util')
  const d = seedData(), t = today()
  let idx = buildIndex(d), entries = journalFor(idx)
  // cost centres: per-branch profits add up to the company P&L
  // early in a year the sample sales still stand in the year before
  const fy = t.slice(5) < '03-01' ? addDays(t, -60) : t.slice(0, 4) + '-01-01'
  const cc = pnlByCostCentre(idx, entries, fy, t)
  const b = balances(idx, entries, fy, t)
  const companyProfit = d.accounts.filter(a => a.type === 'Income').reduce((s, a) => s - (b.get(a.code)?.net ?? 0), 0) - d.accounts.filter(a => a.type === 'Expense').reduce((s, a) => s + (b.get(a.code)?.net ?? 0), 0)
  assert.ok(Math.abs(Object.values(cc.profit).reduce((s, x) => s + x, 0) - companyProfit) < 0.05, 'cost centres sum to the company profit')
  assert.ok(cc.ccs.some(c => c.id === HO) && cc.ccs.length === d.branches.length + 1)
  assert.ok(Object.entries(cc.income).filter(([k, v]) => k !== HO && v > 0).length >= 2, 'sales land on more than one branch')
  // budgets: seeded freight is over budget
  // (in the first weeks of a year nothing is spent yet: a freight entry of today takes it over its days' share)
  if (t.slice(5) < '03-01') { setBudget(d, { year: t.slice(0, 4), account: '6200', cc: 'all', amount: 12000 }); addJournal(d, { date: t, memo: 'Freight', lines: [{ account: '6200', debit: 100000, credit: 0 }, { account: '1110', debit: 0, credit: 100000 }] }); idx = buildIndex(d); entries = journalFor(idx) }
  const bva = budgetVsActual(idx, entries, t.slice(0, 4), 'all', t)
  assert.ok(bva.find(r => r.code === '6200')?.over, 'freight flagged over budget')
  // seeded assets have depreciation to last month; posting again for the same month is refused
  assert.ok((d.assets ?? []).length >= 2 && d.assets!.every(a => a.depreciated.length > 0))
  const last = addDays(`${t.slice(0, 7)}-01`, -1).slice(0, 7)
  assert.throws(() => postDepreciation(d, last, 'u2'), /Nothing to depreciate/)
  // new asset: depreciates next month, then disposed at a loss
  const a = addAsset(d, { name: 'Laptop', category: 'IT equipment', account: '1500', branchId: d.branches[0].id, purchaseDate: addDays(t, -70), cost: 3600, salvage: 0, lifeMonths: 36 }, 'u2')
  const m1 = addDays(`${a.purchaseDate.slice(0, 7)}-28`, 5).slice(0, 7)
  if (m1 <= last) { postDepreciation(d, m1, 'u2'); assert.equal(accumulated(a), 100) }
  const nbv = bookValue(a)
  disposeAsset(d, a.id, { date: t, proceeds: 1000, bankAccount: '1110' }, 'u2')
  assert.equal(a.disposed!.gainLoss, Math.round((1000 - nbv) * 100) / 100)
  // expense claim: approve books expense + VAT, pay clears 2310
  const c = submitClaim(d, { empId: d.employees[0].id, lines: [{ account: '6700', description: 'Toner', amount: 200, withVat: true }] }, 'u5')
  assert.equal(claimTotal(c), 210)
  assert.throws(() => payClaim(d, c.id, '1120', 'u2'), /approved before/)
  assert.throws(() => decideClaim(d, c.id, false, 'u2'), /Say why/)
  decideClaim(d, c.id, true, 'u2'); payClaim(d, c.id, '1120', 'u2')
  assert.equal(c.status, 'Paid')
  idx = buildIndex(d); entries = journalFor(idx)
  assert.ok(trialBalance(idx, entries, t).balanced, 'books balance')
  // period lock: posting into a closed month is refused until reopened
  assert.ok(closeChecklist(idx, addDays(t, -1)).length >= 5)
  lockBooks(d, addDays(t, -1), 'u2')
  assert.throws(() => addJournal(d, { date: addDays(t, -2), memo: 'late accrual', lines: [{ account: '6700', debit: 10, credit: 0 }, { account: '1110', debit: 0, credit: 10 }] }), /books are closed/)
  assert.throws(() => lockBooks(d, addDays(t, -40), 'u2'), /already closed/)
  assert.throws(() => reopenBooks(d, undefined, 'u2', ''), /Say why/)
  reopenBooks(d, undefined, 'u2', 'late bill')
  addJournal(d, { date: addDays(t, -2), memo: 'late accrual', lines: [{ account: '6700', debit: 10, credit: 0 }, { account: '1110', debit: 0, credit: 10 }] })
})

test('cash flow: opening plus net movement equals the bank and cash balance', async () => {
  const { cashFlow } = await import('../src/lib/control')
  const { journalFor, balances } = await import('../src/lib/accounting')
  const d = seedData(), t = today(), idx = buildIndex(d), entries = journalFor(idx)
  const cf = cashFlow(idx, entries, t.slice(5) < '03-01' ? `${Number(t.slice(0, 4)) - 1}-10-01` : t.slice(0, 4) + '-01-01', t)
  const b = balances(idx, entries, null, t)
  const cash = d.accounts.filter(a => a.bank).reduce((s, a) => s + (b.get(a.code)?.net ?? 0), 0)
  assert.ok(Math.abs(cf.closing - cash) < 0.05, `closing ${cf.closing} vs ledger ${cash}`)
  assert.ok(cf.sections.Operating !== 0 && cf.rows.some(r => r.label === 'Received from customers'))
})

test('multi-currency: documents keep their rate, paying at a new rate books a realised difference, revaluation reverses next day; books balance', async () => {
  const { settleForeign, revaluation, postRevaluation, setRate } = await import('../src/lib/fx')
  const { rateOn } = await import('../src/lib/currency')
  const { journalFor, trialBalance, billBalance } = await import('../src/lib/accounting')
  const { invoiceBalance } = await import('../src/lib/engine')
  const { addDays } = await import('../src/lib/util')
  const d = seedData(), t = today()
  assert.equal(rateOn(d, 'USD', t), 3.6725, 'dollar peg')
  assert.ok(d.bills.some(b => b.fx?.currency === 'CNY') && d.invoices.some(i => i.fx?.currency === 'OMR'))
  assert.ok((d.fxRevaluations ?? []).length === 1, 'month-end revaluation seeded')
  assert.ok(d.payments.some(p => p.fx && p.fx.diff !== 0), 'seeded realised difference')
  // pay a yuan bill in full at a stronger yuan: costs more dirhams, a realised loss
  const bill = d.bills.find(b => b.fx && billBalance(b) > 0 && !b.hold)!
  const foreign = Math.round(billBalance(bill) / bill.fx!.rate * 100) / 100
  const rate = Math.round(bill.fx!.rate * 1.02 * 10000) / 10000
  assert.throws(() => settleForeign(d, { kind: 'bill', docId: bill.id, amount: foreign + 50, rate, bankAccount: '1110' }, 'u2'), /more than/)
  const pay = settleForeign(d, { kind: 'bill', docId: bill.id, amount: foreign, rate, bankAccount: '1110' }, 'u2')
  assert.equal(billBalance(bill), 0, 'bill fully settled')
  assert.ok(pay.fx!.diff < 0, 'loss when the currency strengthened')
  // collect a rial invoice: rial is pegged, so no difference
  const inv = d.invoices.find(i => i.fx && invoiceBalance(i) > 0)
  if (inv) { const p2 = settleForeign(d, { kind: 'invoice', docId: inv.id, amount: Math.round(invoiceBalance(inv) / inv.fx!.rate * 100) / 100, rate: rateOn(d, 'OMR', t), bankAccount: '1110' }, 'u2'); assert.equal(p2.fx!.diff, 0) }
  // a new rate today, then revalue: unrealised result posted and reversed tomorrow
  setRate(d, { currency: 'CNY', date: t, rate: rateOn(d, 'CNY', t) * 1.03 }, 'u2')
  const r = revaluation(d, t)
  assert.ok(r.rows.length > 0 && r.total < 0, 'open yuan payables revalue to a loss')
  const rec = postRevaluation(d, t, 'u2')
  assert.throws(() => postRevaluation(d, t, 'u2'), /already revalued/)
  const idx = buildIndex(d), entries = journalFor(idx)
  assert.ok(trialBalance(idx, entries, addDays(t, 1)).balanced, 'books balance')
  const net = entries.filter(e => e.source.id === rec.journalId || e.source.id === rec.reversalId).flatMap(e => e.lines).filter(l => l.account === '4310').reduce((s, l) => s + l.credit - l.debit, 0)
  assert.ok(Math.abs(net) < 0.01, 'revaluation and reversal net to zero')
})

test('projects: tasks, timesheet limits, costing, billing by hours and by stage; shifts; service calls with warranty; books balance', async () => {
  const P = await import('../src/lib/projects')
  const { tracking } = await import('../src/lib/stock')
  const { journalFor, trialBalance, vatSummary } = await import('../src/lib/accounting')
  const { addDays } = await import('../src/lib/util')
  const d = seedData(), t = today()
  assert.equal(d.projects!.filter(p => !(d.estimates ?? []).some(e => e.projectId === p.id)).length, 3)
  // a new time and materials project
  const pr = P.createProject(d, { name: 'Test office relight', customerId: 'c1', branchId: 'BR-DXB', manager: 'e6', start: addDays(t, -10), end: addDays(t, 20), billing: 'time', rate: 200, contractValue: 0, budgetCost: 5000 }, 'u1')
  const task = P.addTask(d, { projectId: pr.id, title: 'Relamp floor 3', empId: 'e8', due: addDays(t, 5), estHours: 10 }, 'u1')
  P.logTime(d, { empId: 'e8', projectId: pr.id, taskId: task.id, date: addDays(t, -1), hours: 6, billable: true, note: '' }, 'u1')
  P.logTime(d, { empId: 'e8', projectId: pr.id, taskId: task.id, date: addDays(t, -1), hours: 4, billable: false, note: '' }, 'u1')
  assert.throws(() => P.logTime(d, { empId: 'e8', projectId: pr.id, date: addDays(t, -1), hours: 7, billable: true, note: '' }, 'u1'), /cannot exceed 16/)
  assert.throws(() => P.logTime(d, { empId: 'e8', projectId: pr.id, date: addDays(t, 2), hours: 2, billable: true, note: '' }, 'u1'), /future/)
  assert.equal(task.status, 'In progress', 'logging time starts the task')
  let s = P.projectSummary(buildIndex(d), pr.id)
  assert.equal(s.hours, 10); assert.equal(s.unbilledHours, 6); assert.equal(s.toBill, 1200)
  assert.ok(Math.abs(s.labour - 10 * P.hourlyCost(d.employees.find(e => e.id === 'e8'))) < 0.05)
  const inv = P.billProject(d, pr.id, {}, 'u2')
  assert.equal(inv.net, 1200); assert.equal(inv.vat, 60)
  assert.throws(() => P.billProject(d, pr.id, {}, 'u2'), /no unbilled/)
  s = P.projectSummary(buildIndex(d), pr.id)
  assert.equal(s.billed, 1200); assert.equal(s.unbilledHours, 0)
  assert.throws(() => P.setProjectStatus(d, pr.id, 'Completed', 'u1'), /open tasks/)
  // fixed price: cannot bill more than the contract
  const villa = d.projects!.find(p => p.billing === 'fixed' && p.status === 'Open')!
  assert.throws(() => P.billProject(d, villa.id, { percent: 100 }, 'u2'), /left to bill/)
  // shifts: one per person per day, not on leave; copy a week
  const ws = P.weekStart(t)
  assert.ok(d.shifts!.some(x => x.date >= ws), 'this week rostered')
  const n = P.copyWeek(d, ws, 'u5'); assert.ok(n > 10)
  // service: warranty from the serial's delivery date; no charge under warranty; charged visit is invoiced
  const units = tracking(buildIndex(d)).units
  const sold = units.find(u => u.out?.kind === 'ISSUE')!
  const w = P.warrantyFor(units, sold.serial); assert.ok(w.covered && w.sku === sold.sku)
  assert.equal(P.warrantyFor(units, 'NOPE-1').covered, false)
  const c = P.openServiceCall(d, { customerId: 'c1', issue: 'Board hums', serial: sold.serial, priority: 'High', warranty: w.covered }, 'u4')
  assert.throws(() => P.resolveCall(d, c.id, { resolution: 'Fixed', charge: 100 }, 'u1'), /under warranty/)
  P.resolveCall(d, c.id, { resolution: 'Tightened terminals', charge: 0 }, 'u1')
  assert.equal(c.invoiceId, undefined)
  const c2 = P.openServiceCall(d, { customerId: 'c4', issue: 'Flicker', priority: 'Low' }, 'u4')
  P.resolveCall(d, c2.id, { resolution: 'Replaced driver', charge: 300 }, 'u1')
  assert.ok(d.invoices.find(i => i.id === c2.invoiceId)?.total === 315)
  // ledger: project and service income to 4050, VAT counted, books balance
  const idx = buildIndex(d), entries = journalFor(idx)
  assert.ok(trialBalance(idx, entries, t).balanced, 'books balance')
  assert.ok(entries.some(e => e.source.id === inv.id && e.lines.some(l => l.account === '4050' && l.credit === 1200)))
  void vatSummary
})

test('manufacturing: BOM cost, work order shortages and material request, production consumes components and receives at cost; QC fail blocks; books balance', async () => {
  const M = await import('../src/lib/manufacturing')
  const { journalFor, trialBalance } = await import('../src/lib/accounting')
  const d = seedData(), t = today()
  const bom = d.boms!.find(b => b.sku === 'DBA-12')!
  const c = M.bomCost(buildIndex(d), bom)
  assert.ok(c.materials > 250 && c.ops === 115, 'materials plus 90 min at 60 and 20 min at 75')
  assert.throws(() => M.addBOM(d, { sku: 'DBA-12', qty: 1, lines: [{ sku: 'DBA-12', qty: 1 }], operations: [] }, 'u3'), /component of itself/)
  // the big order is short; request it
  const big = d.workOrders!.find(w => w.status === 'Not started')!
  assert.ok(M.woNeeds(d, big).some(n => n.short > 0))
  assert.throws(() => M.produce(d, big.id, { qty: big.qty }, 'u3'), /Not enough materials/)
  const mrs = d.materialRequests.length
  M.requestShortages(d, big.id, 'u3')
  assert.equal(d.materialRequests.length, mrs + 1)
  // make 2 boards: stock moves both ways at cost
  const W = 'WH-DXB-MAIN'
  const db0 = balance(d, 'DB-12W', W), mcb0 = balance(d, 'MCB-32', W), fg0 = balance(d, 'DBA-12', W)
  assert.throws(() => M.produce(d, big.id, { qty: 2, inspection: { passed: false, note: 'Earth fault' } }, 'u3'), /inspection failed/)
  const e = M.produce(d, big.id, { qty: 2, inspection: { passed: true, note: 'OK' } }, 'u3')
  assert.equal(balance(d, 'DB-12W', W), db0 - 2); assert.equal(balance(d, 'MCB-32', W), mcb0 - 16); assert.equal(balance(d, 'DBA-12', W), fg0 + 2)
  assert.equal(big.status, 'In process')
  assert.ok(Math.abs(e.unitCost - M.bomCost(buildIndex(d), bom, t).unit) < 5)
  assert.throws(() => M.cancelWorkOrder(d, big.id, 'u3'), /Close it short/)
  M.closeShort(d, big.id, 'u3'); assert.equal(big.status, 'Completed'); assert.equal(big.qty, 2)
  const idx = buildIndex(d), entries = journalFor(idx)
  assert.ok(trialBalance(idx, entries, t).balanced, 'books balance')
  const je = entries.find(x => x.ref === e.no)!
  assert.ok(je.lines.some(l => l.account === '5200' && l.credit === e.opsCost), 'operations absorbed')
})

test('customisation: custom fields validate their values; a workflow blocks delivery until each stage is approved by its role; rejection blocks', async () => {
  const C = await import('../src/lib/customize')
  const d = seedData()
  // custom fields
  assert.ok(C.fieldsFor(d, 'customer').length >= 2)
  assert.throws(() => C.addCustomField(d, { doctype: 'customer', label: 'account MANAGER', type: 'text' }, 'u1'), /already exists/)
  assert.throws(() => C.addCustomField(d, { doctype: 'item', label: 'Grade', type: 'select', options: [' '] }, 'u1'), /choices/)
  const tier = C.addCustomField(d, { doctype: 'customer', label: 'Tier', type: 'select', options: ['Gold', 'Silver'], required: true }, 'u1')
  const days = C.addCustomField(d, { doctype: 'customer', label: 'Visit days', type: 'number' }, 'u1')
  assert.deepEqual(C.missingRequired(d, 'customer', 'c1').map(f => f.label), ['Tier'])
  assert.throws(() => C.setCustomValues(d, 'customer', 'c1', {}, 'u1'), /Tier is required/)
  assert.throws(() => C.setCustomValues(d, 'customer', 'c1', { [tier.id]: 'Bronze' }, 'u1'), /choose one of/)
  assert.throws(() => C.setCustomValues(d, 'customer', 'c1', { [tier.id]: 'Gold', [days.id]: 'abc' }, 'u1'), /must be a number/)
  C.setCustomValues(d, 'customer', 'c1', { [tier.id]: 'Gold', [days.id]: '3' }, 'u1')
  assert.equal(C.valuesFor(d, 'customer', 'c1')[days.id], 3)
  C.removeCustomField(d, days.id, 'u1')
  assert.equal(C.valuesFor(d, 'customer', 'c1')[days.id], undefined)
  // workflow: only one active per document type
  const wf = d.workflows!.find(w => w.doctype === 'so' && w.active)!
  assert.throws(() => C.saveWorkflow(d, { name: 'Second', doctype: 'so', minAmount: 0, activeFrom: today(), active: true, steps: [{ name: 'X', role: 'owner' }] }, 'u1'), /already covers/)
  C.saveWorkflow(d, { ...wf, minAmount: 100 }, 'u1')
  d.customers.find(x => x.id === 'c4')!.creditLimit = 10_000_000
  const small = createSO(d, { customerId: 'c4', wh: MAIN, lines: [{ sku: 'LED-12', qty: 1, price: 40 }], by: 'u4' })
  assert.equal(C.wfStatus(d, 'so', small.id), null, 'below the amount: no workflow')
  const so = createSO(d, { customerId: 'c4', wh: MAIN, lines: [{ sku: 'LED-12', qty: 5, price: 40 }], by: 'u4' })
  assert.throws(() => deliverSO(d, so.id), /waiting for "Credit check"/)
  assert.throws(() => C.wfAct(d, 'so', so.id, true, 'u1'), /for the Finance/i, 'owner cannot do the finance stage')
  C.wfAct(d, 'so', so.id, true, 'u2')
  assert.throws(() => deliverSO(d, so.id), /Owner approval/)
  assert.throws(() => C.wfAct(d, 'so', so.id, true, 'u2'), /Owner/i)
  C.wfAct(d, 'so', so.id, true, 'u1')
  assert.ok(C.wfStatus(d, 'so', so.id)!.done)
  deliverSO(d, so.id)
  assert.equal(so.status, 'Delivered')
  // rejection needs a reason and blocks for good
  const so2 = createSO(d, { customerId: 'c4', wh: MAIN, lines: [{ sku: 'LED-12', qty: 4, price: 40 }], by: 'u4' })
  assert.throws(() => C.wfAct(d, 'so', so2.id, false, 'u2'), /Say why/)
  C.wfAct(d, 'so', so2.id, false, 'u2', 'Customer overdue')
  assert.throws(() => deliverSO(d, so2.id), /rejected/)
  assert.throws(() => C.wfAct(d, 'so', so2.id, true, 'u1'), /rejected/)
  assert.ok(d.audit.some(a => a.action === 'Credit check: rejected'))
})

test('group companies: inter-company charge books invoice and bill, consolidation eliminates it, branches move; books balance', async () => {
  const G = await import('../src/lib/group')
  const { journalFor, trialBalance } = await import('../src/lib/accounting')
  const d = seedData(), t = today()
  const [head, auh] = G.entities(d)
  assert.equal(G.entityOf(d, 'BR-AUH')!.id, auh.id); assert.equal(G.entityOf(d, 'HO')!.id, head.id)
  assert.throws(() => G.interCompanyCharge(d, { fromId: head.id, toId: head.id, net: 10, memo: 'x' }, 'u2'), /two different/)
  assert.throws(() => G.interCompanyCharge(d, { fromId: head.id, toId: auh.id, net: 100, memo: ' ' }, 'u2'), /what the charge/)
  const before = G.groupPnl(buildIndex(d), journalFor(buildIndex(d)), '2026-01-01', t)
  const ic = G.interCompanyCharge(d, { fromId: auh.id, toId: head.id, net: 1000, memo: 'IT support' }, 'u2')
  const inv = d.invoices.find(i => i.id === ic.invoiceId)!, bill = d.bills.find(b => b.id === ic.billId)!
  assert.equal(inv.customerId, head.customerId); assert.equal(bill.supplierId, auh.supplierId)
  assert.equal(inv.total, 1050); assert.equal(bill.total, 1050); assert.equal(bill.supplierRef, inv.no)
  const idx = buildIndex(d), entries = journalFor(idx)
  assert.ok(trialBalance(idx, entries, t).balanced, 'books balance')
  const g = G.groupPnl(idx, entries, '2026-01-01', t)
  assert.equal(Math.round(g.profit[auh.id] - before.profit[auh.id]), 1000)
  assert.equal(Math.round(g.profit[head.id] - before.profit[head.id]), -1000)
  assert.equal(g.groupProfit, before.groupProfit, 'group profit unchanged by inter-company charges')
  assert.equal(g.elimProfit, 0)
  assert.equal(Math.round(g.groupProfit), Math.round(Object.values(g.profit).reduce((s, x) => s + x, 0)))
  assert.ok(G.interBalances(d).some(b => b.fromId === auh.id && b.owed >= 1050))
  // branches
  assert.throws(() => G.moveBranch(d, 'BR-AUH', head.id, 'u1'), /only branch/)
  const shj = G.addEntity(d, { name: 'Marwa Coast Sharjah', legalName: '', trn: '100458270500003', branches: ['BR-SHJ'] }, 'u1')
  assert.equal(G.entityOf(d, 'BR-SHJ')!.id, shj.id)
  assert.ok(!head.branches.includes('BR-SHJ'))
  assert.throws(() => G.addEntity(d, { name: 'X', legalName: '', trn: '123', branches: [] }, 'u1'), /15 digits/)
})

test('customer portal: only invited customers; card payment posts a receipt; accept a quotation; quote request and ticket land in the normal records', async () => {
  const P = await import('../src/lib/portal')
  const { journalFor, trialBalance } = await import('../src/lib/accounting')
  const d = seedData()
  assert.throws(() => P.inviteToPortal(d, 'c1', 'not-an-email', 'u4'), /valid email/)
  assert.throws(() => P.inviteToPortal(d, 'c1', 'grace@palmgrovepm.example', 'u4'), /another customer/)
  assert.throws(() => P.portalTicket(d, 'c1', { issue: 'x' }), /no portal access/)
  const v = P.portalView(buildIndex(d), 'c7')
  const open = v.invoices.find(x => x.balance > 1)!
  assert.throws(() => P.portalPay(d, 'c7', open.inv.id, 10, '12'), /four digits/)
  const other = d.invoices.find(i => i.customerId !== 'c7')!
  assert.throws(() => P.portalPay(d, 'c7', other.id, 10, '4242'), /not found/)
  const pay = P.portalPay(d, 'c7', open.inv.id, open.balance, '4242')
  assert.equal(pay.bankAccount, P.PORTAL_BANK); assert.match(pay.ref, /••4242/)
  assert.equal(P.portalView(buildIndex(d), 'c7').owed, Math.round((v.owed - open.balance) * 100) / 100)
  const q = v.quotes[0]
  const so = P.portalAccept(d, 'c7', q.id, true)!
  assert.equal(so.quoteId, q.id); assert.equal(q.status, 'Accepted')
  const e = P.portalRequestQuote(d, 'c7', { subject: 'Villa lighting', lines: [{ sku: 'LED-12', qty: 40 }] })
  assert.equal(e.source, 'Portal'); assert.equal(e.lines[0].price, d.items.find(i => i.sku === 'LED-12')!.price)
  const t = P.portalTicket(d, 'c7', { issue: 'Floodlight flickers', urgent: true })
  assert.equal(t.priority, 'High')
  assert.ok(d.audit.some(a => a.userId === 'portal:grace@palmgrovepm.example' && a.action === 'Paid on the portal'))
  const idx = buildIndex(d)
  assert.ok(trialBalance(idx, journalFor(idx), today()).balanced, 'books balance')
  P.revokePortal(d, 'c7', 'u4')
  assert.throws(() => P.portalTicket(d, 'c7', { issue: 'x' }), /no portal access/)
})

test('API: keys with scopes, 401 for wrong or revoked keys, 403 without permission, reads live data, creates a sales order; webhook log', async () => {
  const A = await import('../src/lib/api')
  const d = seedData()
  assert.throws(() => A.createApiKey(d, { name: 'x', scopes: [] }, 'u1'), /at least one/)
  const { key, secret } = A.createApiKey(d, { name: 'Shop', scopes: ['items:read', 'sales-orders:write'] }, 'u1')
  const auth = `token ${key.key}:${secret}`
  assert.equal(A.apiCall(d, `token ${key.key}:wrong`, 'GET', '/api/v1/items').status, 401)
  const r = A.apiCall(d, auth, 'GET', '/api/v1/items/LED-12')
  assert.equal(r.status, 200)
  assert.equal((r.body as { data: { stock: number } }).data.stock, d.warehouses.reduce((t, w) => t + balance(d, 'LED-12', w.id), 0))
  assert.equal(A.apiCall(d, auth, 'GET', '/api/v1/items/NOPE').status, 404)
  assert.equal(A.apiCall(d, auth, 'GET', '/api/v1/invoices').status, 403)
  assert.equal(A.apiCall(d, auth, 'POST', '/api/v1/sales-orders', '{bad').status, 400)
  const n = d.salesOrders.length
  const c = A.apiCall(d, auth, 'POST', '/api/v1/sales-orders', JSON.stringify({ customer: 'C-001', warehouse: 'DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2 }] }))
  assert.equal(c.status, 201); assert.equal(d.salesOrders.length, n + 1)
  assert.equal(key.calls, 4)
  A.revokeApiKey(d, key.id, 'u1')
  assert.equal(A.apiCall(d, auth, 'GET', '/api/v1/items').status, 401)
  assert.throws(() => A.addWebhook(d, { event: 'invoice.created', url: 'http://plain.example/x' }, 'u1'), /https/)
  const w = A.addWebhook(d, { event: 'sales_order.created', url: 'https://x.example/hook' }, 'u1')
  assert.ok(A.deliveries(d, w).some(x => x.no === (c.body as { name: string }).name))
})

test('country packs: UAE by default; Saudi pack charges 15% VAT and SAR on new documents, hides UAE-only screens, uses its end-of-service rule', async () => {
  const C = await import('../src/lib/country')
  const { companyHidesPage } = await import('../src/lib/industry')
  const { gratuity, serviceLength } = await import('../src/lib/hr')
  const { fmtAED } = await import('../src/lib/util')
  const d = seedData()
  assert.equal(C.countryOf(d.company).id, 'ae')
  assert.ok(!companyHidesPage(d.company, 'finance', 'vat'))
  // a full year of service is a full year, even without 29 February
  assert.equal(serviceLength('2023-03-01', '2024-03-01').decimal, 1)
  assert.equal(serviceLength('2025-03-01', '2026-03-01').decimal, 1)
  const e = { ...d.employees[0], joinDate: '2019-11-30', basic: 6000 }
  assert.equal(gratuity(e, '2026-11-30').amount, Math.round((5 * 21 + 2 * 30) * 200 * 100) / 100)
  try {
    C.setCountry(d, 'sa')
    assert.equal(d.company.currency, 'SAR'); assert.match(fmtAED(10), /^SAR /)
    assert.ok(companyHidesPage(d.company, 'finance', 'vat'), 'UAE VAT 201 hidden')
    assert.ok(!companyHidesPage(d.company, 'hr', 'gratuity'))
    const so = createSO(d, { customerId: 'c4', wh: MAIN, lines: [{ sku: 'LED-12', qty: 2, price: 100 }] })
    deliverSO(d, so.id)
    const inv = d.invoices.find(i => i.soId === so.id)!
    assert.equal(inv.vat, 30)
    assert.equal(gratuity(e, '2026-11-30').amount, Math.round((5 * 15 + 2 * 30) * 200 * 100) / 100)
    C.setCountry(d, 'gb')
    assert.ok(companyHidesPage(d.company, 'hr', 'gratuity'), 'no statutory end of service in the UK')
  } finally { C.setCountry(d, 'ae') }
  assert.match(fmtAED(10), /^AED /)
})

test('estimation: build-up with wastage, labour and subcontract; free issue drops material; margin gate; revision; award creates project budget and material request', async () => {
  const E = await import('../src/lib/estimate')
  const d = seedData()
  const e = E.createEstimate(d, { customerId: 'c1', title: 'Warehouse lighting', trade: 'mep', site: 'JAFZA' }, 'u4')
  E.setTerms(d, e.id, { overheadPct: 10, contingencyPct: 0, markupPct: 20 })
  const l = E.addLine(d, e.id, { section: 'Electrical', description: 'Floodlights', unit: 'No', qty: 100, sku: 'FLD-50', matPer: 1, matRate: 58, wastage: 2, labourHrs: 1, crew: 'Electrician', equipHrs: 0.5, equipRate: 40 }, 'u4')
  let t = E.estimateTotals(e)
  assert.equal(t.material, 5916); assert.equal(t.labour, 2800); assert.equal(t.equipment, 2000)
  assert.equal(t.direct, 10716); assert.equal(t.overhead, 1071.6); assert.equal(t.sell, Math.round(11787.6 * 1.2 * 100) / 100)
  assert.equal(t.marginPct, Math.round(20 / 120 * 10000) / 100)
  assert.equal(E.takeOff(d, e)[0].qty, 102)
  E.addBid(d, e.id, l.id, { supplierId: 's4', rate: 90 })
  E.chooseSub(d, e.id, l.id, 's4')
  t = E.estimateTotals(e); assert.equal(t.direct, 9000); assert.equal(t.material, 0); assert.equal(E.takeOff(d, e).length, 0)
  E.chooseSub(d, e.id, l.id, undefined)
  E.setTerms(d, e.id, { supply: 'foc' }); assert.equal(E.estimateTotals(e).material, 0)
  E.setTerms(d, e.id, { supply: 'turnkey', markupPct: 10 })
  E.submitEstimate(d, e.id, 'u4')
  assert.throws(() => E.addLine(d, e.id, { ...l, description: 'x' }, 'u4'), /Make a revision/)
  assert.throws(() => E.approveEstimate(d, e.id, 'u2'), /owner must approve/)
  E.approveEstimate(d, e.id, 'u1')
  E.markSent(d, e.id, 'u4')
  const r = E.reviseEstimate(d, e.id, 'u4', 'client asked for more lights')
  assert.equal(e.status, 'Superseded'); assert.equal(r.rev, 1); assert.equal(r.status, 'Draft')
  E.addLine(d, r.id, { section: 'Electrical', description: 'Street lights', unit: 'No', qty: 40, sku: 'STL-100', matPer: 1, matRate: 240, wastage: 0, labourHrs: 3, crew: 'Electrician', equipHrs: 1, equipRate: 120 }, 'u4')
  E.setTerms(d, r.id, { markupPct: 25 })
  E.submitEstimate(d, r.id, 'u4'); E.approveEstimate(d, r.id, 'u2'); E.markSent(d, r.id, 'u4')
  const mrs = d.materialRequests.length
  const pr = E.winEstimate(d, r.id, { start: today(), end: '2027-02-28', customerPo: 'PO-77' }, 'u1')
  const tt = E.estimateTotals(r)
  assert.equal(pr.contractValue, tt.sell); assert.equal(pr.budgetCost, tt.cost)
  assert.equal(d.materialRequests.length, mrs + 1, 'floodlights are short')
  assert.deepEqual(d.materialRequests.find(m => m.id === r.mrId)!.lines.map(x => x.sku).sort(), E.takeOff(d, r).filter(x => x.short > 0).map(x => x.sku).sort())
  assert.ok((d.tasks ?? []).some(x => x.projectId === pr.id && x.title === 'Electrical'))
})

test('UAE workforce: final settlement by reason, notice, leave and advance; posting balances the books; payroll cards in the SIF; mission visas renew once', async () => {
  const W = await import('../src/lib/eos')
  const { sifFile } = await import('../src/lib/hr')
  const { journalFor, trialBalance } = await import('../src/lib/accounting')
  const d = seedData()
  const e = d.employees.find(x => x.id === 'e2')!
  Object.assign(e, { joinDate: '2020-01-01', basic: 6000, housing: 2000, transport: 1000, other: 0, leaveBalance: 10, advance: 500 })
  const base = { lastDay: '2026-11-30', noticeDays: 30, noticeServed: 30, unpaidDays: 0, daysUnpaidThisMonth: 0, airTicket: 0, otherDeductions: 0 }
  const res = W.computeSettlement(d, e.id, { ...base, reason: 'Resignation' })
  const term = W.computeSettlement(d, e.id, { ...base, reason: 'Termination' })
  const grat = (r: typeof res) => r.lines.find(l => l.label === 'End-of-service gratuity')!.amount
  assert.equal(grat(res), grat(term), 'same gratuity for resignation and termination')
  assert.equal(grat(W.computeSettlement(d, e.id, { ...base, reason: 'Dismissal (Article 44)' })), 0)
  assert.equal(res.lines.find(l => l.label === 'Leave encashment')!.amount, 2000)
  // resigning without serving notice costs the employee; terminating without notice costs the employer
  const r2 = W.computeSettlement(d, e.id, { ...base, reason: 'Resignation', noticeServed: 20 })
  assert.equal(r2.lines.find(l => l.label === 'Notice shortfall recovered')!.amount, -3000)
  const t2 = W.computeSettlement(d, e.id, { ...base, reason: 'Termination', noticeServed: 0 })
  assert.equal(t2.lines.find(l => l.label === 'Pay in lieu of notice')!.amount, 9000)
  assert.throws(() => W.computeSettlement(d, e.id, { ...base, reason: 'Resignation', noticeDays: 10 }), /30 and 90/)
  // unpaid leave shortens service
  assert.ok(grat(W.computeSettlement(d, e.id, { ...base, reason: 'Resignation', unpaidDays: 365 })) < grat(res))
  const s = W.postSettlement(d, e.id, { ...base, reason: 'Resignation', daysUnpaidThisMonth: 10 }, 'u5')
  assert.equal(e.status, 'Left'); assert.equal(e.advance, 0)
  W.paySettlement(d, s.id, '1110', 'u2')
  let idx = buildIndex(d)
  assert.ok(trialBalance(idx, journalFor(idx), today()).balanced, 'books balance')
  assert.throws(() => W.postSettlement(d, e.id, { ...base, reason: 'Resignation' }, 'u5'), /already left/)
  // payroll card: the card account and the agent routing go into the WPS file
  const w = d.employees.find(x => x.id === 'e8')!
  W.issuePayrollCard(d, w.id, 'ratibi', 'u5')
  const run = d.payrolls.find(r => r.lines.some(l => l.empId === w.id))!
  const edr = sifFile(d, run).split('\n').find(l => l.includes(w.laborCardNo))!
  assert.ok(edr.includes(w.cardNo!) && edr.includes('803500001'))
  assert.throws(() => W.payToBank(d, w.id, 'GB00123', 'u5'), /AE followed by 21/)
  // mission visa
  const pr = d.projects!.find(p => p.status === 'Open')!
  W.startMission(d, 'e14', { projectId: pr.id, start: '2026-11-01' }, 'u5')
  assert.equal(d.employees.find(x => x.id === 'e14')!.visaExpiry, '2027-01-29')
  W.renewMission(d, 'e14', 'u5')
  assert.throws(() => W.renewMission(d, 'e14', 'u5'), /only once/)
  idx = buildIndex(d)
})

test('PROfixs Assist: forecast orders what demand needs, risk ranks late payers, duplicate bills are caught, earned value flags overruns, estimate memory, questions', async () => {
  const A = await import('../src/lib/ai')
  const d = seedData(), idx = buildIndex(d)
  const f = A.demandForecast(d)
  for (const x of f) assert.equal(x.order, Math.max(0, Math.ceil(x.next4 + d.items.find(i => i.sku === x.sku)!.reorderLevel - x.stock)))
  const r = A.paymentRisk(d)
  assert.ok(r.every((x, i) => i === 0 || r[i - 1].score >= x.score))
  assert.ok(A.anomalies(d).some(x => x.kind === 'Possible duplicate'))
  const p = A.projectForecast(idx).find(x => x.cpi !== null && x.cpi < 1)
  assert.ok(p && p.eac! > p.budget && p.risk !== 'On track')
  assert.equal(A.suggestRates(d, 'Light points with LED panel', 'Point')[0].unit, 'Point')
  assert.match(A.ask(idx, 'who owes us the most?').text, /owes AED/)
  assert.equal(A.ask(idx, 'what will run out of stock').go?.page, 'low-stock')
  assert.match(A.ask(idx, 'hello').text, /Try:/)
  assert.deepEqual(A.assistantsFor(['services']), { forecast: false, risk: true, projects: true, estimates: false, anomalies: true })
})

test('quality: sampling, failed reading needs rejects, NCR on reject, return to supplier and scrap move stock, close needs verification, supplier scorecard', async () => {
  const Q = await import('../src/lib/quality')
  const d = seedData()
  assert.equal(Q.sampleSize(40), 13)
  assert.equal(Q.sampleSize(5), 5)
  const seeded = d.inspections!.find(i => i.sku === 'CBL-25')!
  assert.equal(seeded.result, 'Partly accepted')
  const n = d.ncrs!.find(x => x.id === seeded.ncrId)!
  assert.equal(n.status, 'Open')
  assert.throws(() => Q.closeNcr(d, n.id, 'checked', 'u3'), /disposition/)
  const before = balance(d, 'CBL-25', 'WH-DXB-MAIN')
  const prs = d.purchaseReturns.length
  Q.disposeNcr(d, n.id, { disposition: 'Return to supplier', rootCause: 'Supplier cut rolls short', action: 'Supplier to meter every roll' }, 'u3')
  assert.equal(d.purchaseReturns.length, prs + 1)
  assert.equal(balance(d, 'CBL-25', 'WH-DXB-MAIN'), before - 6)
  Q.closeNcr(d, n.id, 'Next delivery measured 100 m per roll', 'u3')
  assert.equal(n.status, 'Closed')
  // a new incoming receipt: a failed range reading with no rejects is refused
  const wait = Q.awaitingInspection(d).find(w => d.items.find(i => i.sku === w.sku)?.category === 'Switchgear')
  if (wait) {
    assert.throws(() => Q.recordInspection(d, { type: 'Incoming', sku: wait.sku, lotQty: wait.qty, poId: wait.poId, receiptNo: wait.receiptNo, readings: { 'Trip test': false, 'Terminals and casing': true, 'Rating label': true }, rejectedQty: 0 }, 'u3'), /Failed: Trip test/)
    const ins = Q.recordInspection(d, { type: 'Incoming', sku: wait.sku, lotQty: wait.qty, poId: wait.poId, receiptNo: wait.receiptNo, readings: { 'Trip test': false, 'Terminals and casing': true, 'Rating label': true }, rejectedQty: 1 }, 'u3')
    const n2 = d.ncrs!.find(x => x.id === ins.ncrId)!
    const b2 = balance(d, wait.sku, n2.wh)
    Q.disposeNcr(d, n2.id, { disposition: 'Scrap', rootCause: 'Damaged in transit', action: 'Better packing' }, 'u3')
    assert.equal(balance(d, wait.sku, n2.wh), b2 - 1)
  }
  const sc = Q.scorecards(d)
  const s2 = sc.find(s => s.supplierId === 's2')!
  assert.ok(s2.quality !== null && s2.quality < 1)
  assert.ok(sc.every((x, i) => i === 0 || sc[i - 1].score >= x.score))
  assert.ok(sc.every(x => x.score >= 0 && x.score <= 100))
})

test('point of sale: shift, discounted sale with split payment and change, stock and VAT post, over-discount and short payment refused, close banks takings with cash short', async () => {
  const P = await import('../src/lib/pos')
  const { journalFor, trialBalance } = await import('../src/lib/accounting')
  const d = seedData()
  const z = d.posShifts![0]
  assert.equal(z.status, 'Closed'); assert.equal(z.variance, -2)
  assert.throws(() => P.posSale(d, { shiftId: z.id, lines: [{ sku: 'BLB-09', qty: 1, price: 9 }], cash: 20, card: 0 }, 'u2'), /closed/)
  const sh = P.startShift(d, 'till-1', 300, 'u2')
  assert.throws(() => P.startShift(d, 'till-1', 300, 'u2'), /already has an open shift/)
  const sku = 'PNL-SLIM-12-40', before = balance(d, sku, 'WH-DXB-AQZ')
  const lines = [{ sku, qty: 2, price: 52, discPct: 10 }]
  assert.equal(P.basket(lines).total, 98.28)
  assert.throws(() => P.posSale(d, { shiftId: sh.id, lines: [{ ...lines[0], discPct: 40 }], cash: 200, card: 0 }, 'u2'), /above 15%/)
  assert.throws(() => P.posSale(d, { shiftId: sh.id, lines, cash: 50, card: 20 }, 'u2'), /Short by/)
  assert.throws(() => P.posSale(d, { shiftId: sh.id, lines: [{ sku: 'PNL-SLIM', qty: 1, price: 52 }], cash: 100, card: 0 }, 'u2'), /template with variants/)
  const s = P.posSale(d, { shiftId: sh.id, lines, cash: 100, card: 40, cardRef: '123456' }, 'u2')
  assert.equal(s.change, 41.72); assert.equal(s.cash, 58.28); assert.equal(s.card, 40)
  assert.equal(balance(d, sku, 'WH-DXB-AQZ'), before - 2)
  const inv = d.invoices.find(i => i.id === s.invoiceId)!
  assert.equal(inv.vat, 4.68); assert.equal(inv.paid, inv.total)
  const x = P.shiftSummary(d, sh.id)
  assert.equal(x.expected, 358.28)
  assert.throws(() => P.closeShift(d, sh.id, 200, 'u2'), /Add a note/)
  P.closeShift(d, sh.id, 355, 'u2')
  assert.equal(sh.variance, -3.28)
  const idx = buildIndex(d)
  const tb = trialBalance(idx, journalFor(idx), today())
  assert.ok(tb.balanced)
  assert.equal(tb.rows.find(r => r.code === '1130')?.debit ?? 0, 0)
})

test('item variants: template with attributes makes every combination with surcharges, unique barcodes, stock grid, reprice keeps surcharges', async () => {
  const V = await import('../src/lib/variants')
  const d = seedData()
  const vs = V.variantsOf(d, 'PNL-SLIM')
  assert.equal(vs.length, 9)
  assert.equal(d.items.find(i => i.sku === 'PNL-SLIM-24-65')!.price, 70)
  assert.equal(new Set(vs.map(v => v.barcode)).size, 9)
  const m = V.stockMatrix(d, 'PNL-SLIM')
  assert.equal(m.rows.find(r => r.value === '24W')!.cells[2]!.qty, 0)
  assert.throws(() => V.makeVariants(d, 'PNL-SLIM', 'u1'), /already exist/)
  V.repriceVariants(d, 'PNL-SLIM', 60, 'u1')
  assert.equal(d.items.find(i => i.sku === 'PNL-SLIM-18-65')!.price, 70)
  V.createTemplate(d, { sku: 'cov-pro', name: 'Work coverall', category: 'Workwear', group: 'Workwear', uom: 'PCS', cost: 40, price: 80, attributes: [{ name: 'Size', values: [{ value: 'M', code: 'M' }, { value: 'L', code: 'L' }, { value: 'XL', code: 'XL', priceDelta: 5 }] }, { name: 'Colour', values: [{ value: 'Navy', code: 'NAV' }, { value: 'Grey', code: 'GRY' }] }] }, 'u1')
  const made = V.makeVariants(d, 'COV-PRO', 'u1', ['COV-PRO-XL-NAV'])
  assert.equal(made.length, 1); assert.equal(made[0].price, 85); assert.equal(made[0].cost, 42.5)
  assert.throws(() => V.createTemplate(d, { sku: 'X1', name: 'x', category: 'c', group: 'g', uom: 'PCS', cost: 1, price: 2, attributes: [{ name: 'Size', values: [{ value: 'S', code: 'S' }, { value: 's', code: 'S' }] }] }, 'u1'), /same code/)
})

test('AI document reading: bill, delivery note and Emirates ID become checked drafts; duplicates and bad IDs are caught', async () => {
  const R = await import('../src/lib/docread')
  const d = seedData()
  assert.equal(R.parseDate('12-NOV-26'), '2026-11-12'); assert.equal(R.parseDate('03/04/2026'), '2026-04-03')
  const [bill, dn, eid] = R.samples(d)
  const b = R.readBill(d, bill.text)
  assert.equal(b.supplierId.value, 's5'); assert.equal(b.supplierRef.value, 'GFC-25107'); assert.equal(b.total.value, 3570); assert.equal(b.account.value, '6200'); assert.deepEqual(b.checks, [])
  const n = d.bills.length; R.postBillDraft(d, b, 'u4'); assert.equal(d.bills.length, n + 1)
  assert.match(R.readBill(d, bill.text).checks.join(' '), /duplicate/)
  const x = R.readDelivery(d, dn.text)
  assert.ok(x.poId.sure && x.lines.length && x.lines.every(l => l.sure))
  const po = d.pos.find(p => p.id === x.poId.value)!; const before = po.receipts.length
  R.postDeliveryDraft(d, x, 'u3'); assert.equal(po.receipts.length, before + 1)
  const e = R.readEid(d, eid.text)
  assert.ok(R.eidValid(e.idNo.value)); assert.equal(e.dob.value, '1994-03-14'); assert.deepEqual(e.checks, [])
  assert.ok(!R.eidValid('784-1994-5821637-0') || e.idNo.value.endsWith('-0'))
  const emp = R.addEmployeeFromEid(d, e, { designation: 'Storekeeper', department: 'Warehouse', branchId: 'BR-DXB', basic: 2200 }, 'u5')
  assert.equal(emp.eidExpiry, '2028-08-22')
  assert.throws(() => R.addEmployeeFromEid(d, e, { designation: 'x', department: 'x', branchId: 'BR-DXB', basic: 1 }, 'u5'), /already on file/)
})

test('AI actions, drawing take-off, bank matching and cash forecast', async () => {
  const A = await import('../src/lib/ai')
  const T = await import('../src/lib/takeoff')
  const C = await import('../src/lib/cashai')
  const d = seedData()
  let idx = buildIndex(d)
  const q = A.ask(idx, "Create a quote for Corniche with last month's prices")
  assert.equal(q.action?.kind, 'quote')
  const qs = d.quotations.length
  A.runAction(d, q.action!, 'u2', 'Aisha')
  assert.equal(d.quotations.length, qs + 1); assert.equal(d.quotations[d.quotations.length - 1].status, 'Draft')
  const po = A.ask(idx, 'reorder low stock from Brightway')
  assert.ok(po.action?.groups?.every(g => g.supplierId === 's1'))
  assert.match(A.ask(idx, 'create a quote for Nobody Here').text, /could not find/)
  // take-off
  const rows = T.takeoff(T.parseDxf(T.sampleDxf()))
  assert.equal(rows.find(r => r.source === 'E-LIGHT-PANEL')?.qty, 35)
  assert.equal(rows.find(r => r.source === 'E-DB-12W')?.qty, 1)
  assert.ok((rows.find(r => r.source === 'E-CABLE')?.qty ?? 0) > 150)
  assert.throws(() => T.parseDxf('hello'), /not a DXF/)
  const est = d.estimates!.find(e => e.status === 'Draft' || e.status === 'Submitted')!
  est.status = 'Draft'
  const n = est.lines.length
  T.addTakeoffToEstimate(d, est.id, rows, 'E-101', 'u6')
  assert.equal(est.lines.length, n + rows.filter(r => r.rule).length)
  // bank matching
  idx = buildIndex(d)
  const m = C.suggestMatches(idx)
  assert.ok(m.filter(x => x.best?.kind === 'ledger').length >= 5)
  const rc = m.find(x => x.best?.kind === 'receipt')!, ch = m.find(x => x.best?.kind === 'charge')!
  C.acceptMatch(d, rc.line.id, rc.best!, 'u4'); C.acceptMatch(d, ch.line.id, ch.best!, 'u4')
  const inv = d.invoices.find(i => i.no === rc.best!.docNo)!
  assert.equal(inv.paid, inv.total)
  idx = buildIndex(d)
  assert.equal(C.suggestMatches(idx).length, m.length - 2)
  // statement import: header detection, debit/credit columns, duplicates skipped
  const csv = 'Date,Description,Debit,Credit\n29/11/2026,"POS SETTLEMENT, CARD",,151.62\n29-Nov-2026,BANK CHARGES,10.50,\n,blank,,'
  const r1 = C.importStatement(d, '1110', csv, 'u4')
  assert.equal(r1.added, 2); assert.equal(r1.skipped, 1)
  assert.equal(C.importStatement(d, '1110', csv, 'u4').added, 0)
  assert.equal(d.bankFeed!.filter(f => f.narrative === 'BANK CHARGES')[0].amount, -10.5)
  idx = buildIndex(d)
  const n0 = C.suggestMatches(idx).length
  const ok = C.acceptSure(d, idx, '1110', 'u4')
  idx = buildIndex(d)
  assert.equal(C.suggestMatches(idx).length, n0 - ok)
  // forecast
  const f = C.cashForecast(idx)
  assert.equal(f.weeks.length, 13)
  assert.equal(f.end, Math.round((f.opening + f.totalIn - f.totalOut) * 100) / 100)
  assert.ok(f.weeks.some(w => w.items.some(i => /Salaries/.test(i.label))))
})

test('bank statement formats: SWIFT MT940 and MT950 read back what was written', async () => {
  const B = await import('../src/lib/bankformats')
  const lines = [{ date: '2026-11-28', amount: 4200.5, narrative: 'INWARD REMITTANCE GULF STAR INV SI-0042' }, { date: '2026-11-29', amount: -26.25, narrative: 'OUTWARD TT CHARGES INCL VAT' }]
  for (const fmt of ['MT940', 'MT950'] as const) {
    const r = await B.readStatement('stmt.sta', new TextEncoder().encode(B.writeMt94x(fmt, lines, 'AE070331234567890123456', 1000)))
    assert.equal(r.format, fmt)
    assert.deepEqual(r.lines.map(l => [l.date, l.amount]), [['2026-11-28', 4200.5], ['2026-11-29', -26.25]])
    assert.equal(r.opening, 1000); assert.equal(r.closing, 5174.25)
    assert.match(r.lines[0].narrative, fmt === 'MT940' ? /SI-0042/ : /INWARD/)
  }
  const csv = await B.readStatement('s.csv', new TextEncoder().encode(B.writeCsv(lines, 1000)))
  assert.equal(csv.format, 'CSV'); assert.deepEqual(csv.lines, lines)
})

test('payment reminders: steps escalate friendly, firm, final; wait between steps; final notice puts the account on stop and holds new orders; paying resets', async () => {
  const R = await import('../src/lib/reminders')
  const { addDays } = await import('../src/lib/util')
  const { invoiceBalance } = await import('../src/lib/engine')
  const d = seedData()
  const T = today()
  const rows = R.dunning(d, T)
  const reminded = rows.filter(r => r.sent).sort((a, b) => b.sent - a.sent)
  const palm = reminded[0], majaz = reminded[1], muscat = rows.find(r => !r.sent && r.oldest < 30)!
  assert.equal(palm.sent, 2)
  assert.equal(palm.next, 3, 'friendly and firm already sent: final notice next')
  assert.ok(palm.due)
  assert.equal(muscat.next, 1, 'under 30 days late, never reminded: friendly')
  assert.ok(!majaz.due, 'reminded four days ago: wait')
  assert.equal(majaz.from, addDays(T, 3))
  assert.throws(() => R.sendReminder(d, majaz.customer.id, { channel: 'Email' }, 'u2'), /Wait until/)
  assert.ok(!rows.some(r => r.customer.internal), 'group companies are not chased')
  const txt = R.reminderText(d, muscat.customer.id, 1, muscat.invoices, T)
  assert.match(txt.subject, /Friendly reminder/)
  assert.match(txt.body, new RegExp(muscat.invoices[0].inv.no))
  // a friendly reminder cannot stop an account
  assert.throws(() => R.sendReminder(d, muscat.customer.id, { channel: 'Email', stop: true }, 'u2'), /Only a final notice/)
  R.sendReminder(d, muscat.customer.id, { channel: 'WhatsApp' }, 'u2')
  const m2 = R.dunning(d, T).find(r => r.customer.id === muscat.customer.id)!
  assert.equal(m2.next, 2, 'an unanswered friendly reminder leads to a firm one')
  assert.ok(!m2.due)
  assert.ok(R.dunning(d, addDays(T, 7)).find(r => r.customer.id === muscat.customer.id)!.due, 'due again after 7 days')
  // final notice with stop: new orders are held for Finance
  const P = palm.customer.id
  R.sendReminder(d, P, { channel: 'Letter', stop: true }, 'u2')
  assert.equal(d.customers.find(c => c.id === P)!.onStop, true)
  assert.throws(() => R.sendReminder(d, P, { channel: 'Email' }, 'u2'), /final notice has already gone/)
  const so = createSO(d, { customerId: P, wh: MAIN, lines: [{ sku: 'LED-12', qty: 1, price: 50 }] })
  assert.equal(so.status, 'On credit hold')
  assert.match(d.approvals.find(a => a.id === so.approvalId)!.reasons[0], /on stop/)
  // Starter has no approvals: the order is refused instead
  d.company.edition = 'starter'
  assert.throws(() => createSO(d, { customerId: P, wh: MAIN, lines: [{ sku: 'LED-12', qty: 1, price: 50 }] }), /on stop/)
  d.company.edition = 'business'
  R.liftStop(d, P, 'u2')
  assert.equal(createSO(d, { customerId: P, wh: MAIN, lines: [{ sku: 'LED-12', qty: 1, price: 50 }] }).status, 'Confirmed')
  // once the reminded invoices are paid, the steps start again
  for (const i of d.invoices.filter(x => x.customerId === muscat.customer.id)) i.paid = i.total - (i.credits ?? 0)
  assert.ok(!R.dunning(d, T).some(r => r.customer.id === muscat.customer.id))
  assert.ok(d.invoices.filter(x => x.customerId === muscat.customer.id).every(i => invoiceBalance(i) === 0))
  // bulk: every due reminder recorded, none puts an account on stop
  const n = R.sendAllDue(d, 'Email', 'u2', addDays(T, 10)).length
  assert.ok(n >= 1)
  assert.ok(!d.customers.some(c => c.onStop))
})

test('sales commissions: earned on money collected (VAT out) with a higher rate above target, approved once into the next open payroll, booked to Sales Commissions', async () => {
  const C = await import('../src/lib/commissions')
  const H = await import('../src/lib/hr')
  const { journalFor } = await import('../src/lib/accounting')
  const d = seedData()
  const T = today(), cur = H.monthOf(T), last = H.prevMonth(cur)
  assert.equal(C.commissionOn({ empId: 'x', rate: 2, target: 120000, bonusRate: 3 }, 150000), 3300)
  assert.equal(C.commissionOn({ empId: 'x', rate: 2, target: 0, bonusRate: 0 }, 1000), 20)
  const lines = C.commissionsFor(d, last)
  for (const l of lines) {
    const p = C.plans(d).find(x => x.empId === l.empId)!
    assert.equal(l.commission, C.commissionOn(p, l.collected))
    assert.ok(Math.abs(l.collected - l.invoices.reduce((s, x) => s + x.net, 0)) < 0.02)
  }
  // VAT is taken out: a paid standard-rated invoice earns on its net
  const any = lines.flatMap(l => l.invoices)[0]
  if (any) { const inv = d.invoices.find(i => i.id === any.invoiceId)!; assert.ok(any.net <= inv.net + 0.01) }
  // POS and walk-in sales earn nothing
  for (const inv of d.invoices.filter(i => i.posShiftId)) assert.equal(C.salespersonOf(d, inv), undefined)
  assert.throws(() => C.setPlan(d, { empId: 'e4', rate: 25, target: 0, bonusRate: 0 }), /between 0% and 20%/)
  const total = lines.reduce((s, l) => s + l.commission, 0)
  assert.ok(total > 0, 'seed collections earn commission last month')
  const run = C.approveCommissions(d, last, 'u2', T)
  assert.throws(() => C.approveCommissions(d, last, 'u2', T), /already approved/)
  assert.equal(run.payMonth, d.payrolls.some(r => r.month === last && r.status !== 'Draft') ? cur : last)
  // the payroll for that month picks it up
  const pr = d.payrolls.find(r => r.month === run.payMonth) ?? H.createPayroll(d, run.payMonth, T)
  const e = run.lines[0]
  assert.equal(pr.lines.find(l => l.empId === e.empId)!.commission, e.commission)
  const base = H.computeLine({ ...d, commissionRuns: [] }, d.employees.find(x => x.id === e.empId)!, run.payMonth)
  assert.equal(pr.lines.find(l => l.empId === e.empId)!.gross, Math.round((base.gross + e.commission) * 100) / 100)
  H.approvePayroll(d, pr.id, T)
  const j = journalFor(buildIndex(d)).find(x => x.id === pr.id)!
  const comm = j.lines.filter(l => l.account === '6420').reduce((s, l) => s + l.debit, 0)
  assert.ok(Math.abs(comm - run.lines.reduce((s, l) => s + l.commission, 0)) < 0.02, 'commission booked to 6420')
  assert.ok(Math.abs(j.lines.reduce((s, l) => s + l.debit - l.credit, 0)) < 0.005, 'payroll journal balances')
  assert.match(H.sifFile(d, pr), new RegExp((pr.lines.find(l => l.empId === e.empId)!.overtime + e.commission).toFixed(2)))
  // a month whose payroll is approved pays its commission with the next one
  assert.notEqual(C.payMonthFor(d, run.payMonth), run.payMonth)
})

test('pick lists: merged by item in shelf order, short stock taken off the latest order, deliver invoices each order, no double picking', async () => {
  const PK = await import('../src/lib/picking')
  const d = seedData()
  const ready = PK.readyToPick(d, MAIN)
  assert.ok(ready.length >= 2, 'seed has orders to pick in Dubai Main')
  // two more orders for the same item so lines merge
  const a = createSO(d, { customerId: 'c2', wh: MAIN, lines: [{ sku: 'LED-12', qty: 30, price: 40 }], date: today() })
  const b = createSO(d, { customerId: 'c9', wh: MAIN, lines: [{ sku: 'LED-12', qty: 20, price: 40 }, { sku: 'SWT-1G', qty: 5, price: 12 }], date: today() })
  const ids = [...ready.map(s => s.id), a.id, b.id]
  const pl = PK.createPickList(d, { wh: MAIN, soIds: ids }, 'u3')
  const led = pl.lines.find(l => l.sku === 'LED-12')!
  assert.equal(led.qty, 50, 'LED-12 from two orders merged')
  assert.deepEqual(pl.lines.map(l => l.bin), [...pl.lines.map(l => l.bin)].sort(), 'shelf order')
  assert.ok(pl.lines.filter(l => d.items.find(i => i.sku === l.sku)?.batchTracked).every(l => l.batch), 'batch suggested for batch items')
  assert.throws(() => PK.createPickList(d, { wh: MAIN, soIds: [a.id] }, 'u3'), /already on an open pick list/)
  assert.throws(() => PK.deliverPickList(d, pl.id, 'u3'), /Confirm what was picked/)
  // only 45 LED-12 found: the latest order (b) is short by 5
  PK.confirmPicked(d, pl.id, { 'LED-12': 45 }, 'u3')
  assert.equal(led.orders.find(o => o.soId === a.id)!.qty, 30)
  assert.equal(led.orders.find(o => o.soId === b.id)!.qty, 15)
  const before = balance(d, 'LED-12', MAIN), invs = d.invoices.length
  const out = PK.deliverPickList(d, pl.id, 'u3')
  assert.equal(out.length, ids.length)
  assert.equal(d.invoices.length, invs + ids.length)
  assert.equal(balance(d, 'LED-12', MAIN), before - 45)
  assert.equal(d.salesOrders.find(s => s.id === b.id)!.status, 'Partly delivered')
  assert.equal(d.salesOrders.find(s => s.id === a.id)!.status, 'Delivered')
  assert.throws(() => PK.deliverPickList(d, pl.id, 'u3'), /already delivered/)
  // the rest of b can go on a new pick list
  assert.ok(PK.readyToPick(d, MAIN).some(s => s.id === b.id))
  // an order with nothing in stock is short, not picked
  const big = createSO(d, { customerId: 'c2', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 500, price: 40 }] })
  const p2 = PK.createPickList(d, { wh: 'WH-SHJ', soIds: [big.id] }, 'u3')
  assert.equal(p2.lines[0].qty + p2.lines[0].short, 500)
  assert.ok(p2.lines[0].short > 0)
  PK.cancelPickList(d, p2.id, 'u3')
  assert.ok(PK.readyToPick(d, 'WH-SHJ').some(s => s.id === big.id))
})

test('subcontracting: send components (still our stock), receive finished goods at material plus service cost, part receipts, bill only the work', async () => {
  const S = await import('../src/lib/subcontract')
  const { journalFor } = await import('../src/lib/accounting')
  const d = seedData()
  const o = S.scos(d)[0]
  assert.equal(o.status, 'To send')
  assert.ok(!d.warehouses.some(w => w.subcontractor), 'no subcontractor warehouse until materials go')
  assert.throws(() => S.receiveFinished(d, o.id, 1, 'u3'), /Send the materials first/)
  // make sure components are in stock
  for (const n of S.needsFor(d, o)) receivePO(d, (await import('../src/lib/engine')).createPO(d, { supplierId: 's1', wh: o.wh, lines: [{ sku: n.sku, qty: n.qty, cost: d.items.find(i => i.sku === n.sku)!.cost }] }).id, [{ sku: n.sku, qty: n.qty }])
  const idxBefore = buildIndex(d)
  const valueOf = (ix: ReturnType<typeof buildIndex>) => [...ix.balance].reduce((s, [k, q]) => s + q * (d.items.find(i => i.sku === k.split('|')[0])?.cost ?? 0), 0)
  const v0 = valueOf(idxBefore)
  const mcb = S.needsFor(d, o).find(n => n.sku === 'MCB-32')!
  const before = balance(d, 'MCB-32', o.wh)
  S.sendMaterials(d, o.id, 'u3')
  const sub = d.warehouses.find(w => w.subcontractor === o.supplierId)!
  assert.equal(balance(d, 'MCB-32', o.wh), before - mcb.qty)
  assert.equal(balance(d, 'MCB-32', sub.id), mcb.qty)
  assert.ok(Math.abs(valueOf(buildIndex(d)) - v0) < 0.01, 'still our stock: value unchanged')
  assert.throws(() => S.sendMaterials(d, o.id, 'u3'), /already been sent/)
  assert.ok(!lowStock(buildIndex(d), new Set(d.warehouses.map(w => w.id))).some(r => r.wh === sub.id), 'subcontractor stock never shows as low')
  const fg0 = balance(d, o.sku, o.wh)
  const r1 = S.receiveFinished(d, o.id, 1, 'u3')
  assert.equal(o.status, 'Partly received')
  assert.equal(balance(d, o.sku, o.wh), fg0 + 1)
  assert.equal(balance(d, 'MCB-32', sub.id), mcb.qty - mcb.qty / o.qty)
  assert.equal(r1.service, o.rate)
  assert.ok(Math.abs(r1.unitCost - (r1.material + r1.service)) < 0.01)
  assert.throws(() => S.receiveFinished(d, o.id, o.qty, 'u3'), /Only 3 left/)
  S.receiveFinished(d, o.id, o.qty - 1, 'u3')
  assert.equal(o.status, 'Received')
  assert.ok(S.needsFor(d, o).every(n => balance(d, n.sku, sub.id) === 0), 'all components used up at the workshop')
  const j = journalFor(buildIndex(d)).filter(x => o.receipts.some(r => r.id === x.id))
  for (const e of j) assert.ok(Math.abs(e.lines.reduce((s, l) => s + l.debit - l.credit, 0)) < 0.005, 'receipt journal balances')
  const grni = j.flatMap(e => e.lines).filter(l => l.account === '2150').reduce((s, l) => s + l.credit, 0)
  assert.equal(Math.round(grni * 100) / 100, o.rate * o.qty)
  const bill = S.billSubcontract(d, o.id, 'ANP-771', 'u3')
  assert.equal(bill.net, o.rate * o.qty)
  assert.equal(bill.expenseAccount, '2150')
  assert.throws(() => S.billSubcontract(d, o.id, 'ANP-772', 'u3'), /already billed/)
  assert.throws(() => S.cancelSubcontract(d, o.id, 'u3'), /Receive what was made/)
})

test('CRM contacts and campaigns: one main contact per company, consent decides the audience, send once while running, results traced from enquiry to order', async () => {
  const R = await import('../src/lib/crm')
  const { addDays } = await import('../src/lib/util')
  const d = seedData()
  const T = today()
  for (const c of d.customers.filter(x => !x.internal && x.contact)) assert.equal(R.contacts(d).filter(x => x.partyId === c.id && x.primary).length, 1, `${c.name} has one main contact`)
  const k = R.addContact(d, { name: 'Sara Ali', partyType: 'customer', partyId: 'c2', role: 'Buyer', email: 'sara@desertrose.example', phone: '+971 50 555 0101', optIn: true, primary: true }, 'u4')
  assert.equal(d.customers.find(c => c.id === 'c2')!.contact, 'Sara Ali', 'the company shows its new main contact')
  assert.equal(R.contacts(d).filter(x => x.partyId === 'c2' && x.primary).length, 1)
  assert.throws(() => R.addContact(d, { name: 'Dup', partyType: 'customer', partyId: 'c2', role: '', email: 'SARA@desertrose.example', phone: '', optIn: false }, 'u4'), /already a contact/)
  assert.throws(() => R.addContact(d, { name: 'Bad', partyType: 'customer', partyId: 'c2', role: '', email: 'not-an-email', phone: '', optIn: false }, 'u4'), /does not look right/)
  R.logTouch(d, k.id, 'Asked about panel prices', 'u4')
  assert.equal(k.lastContact, T)
  // audience: only opted-in contacts at customers in the chosen stages and cities
  const spec = { stages: ['Customer'], cities: ['Dubai'], channel: 'Email' as const }
  const aud = R.audience(d, spec)
  assert.ok(aud.length > 0 && aud.every(c => c.optIn && c.email && d.customers.find(p => p.id === c.partyId)!.city === 'Dubai'))
  R.setOptIn(d, k.id, false, 'u4')
  assert.ok(!R.audience(d, spec).some(c => c.id === k.id))
  // a new campaign: planned campaigns cannot be sent; once running it goes once
  assert.throws(() => R.createCampaign(d, { name: 'X', channel: 'Email', start: T, end: addDays(T, -1), budget: 0, stages: [], cities: [], message: '' }, 'u4'), /end date/)
  const c = R.createCampaign(d, { name: 'Test offer', channel: 'Email', start: addDays(T, 2), end: addDays(T, 9), budget: 1000, stages: ['Customer'], cities: [], message: 'Hello' }, 'u4')
  assert.equal(R.campaignStatus(c, T), 'Planned')
  assert.throws(() => R.sendCampaign(d, c.id, 'u4', T), /while the campaign is running/)
  const n = R.sendCampaign(d, c.id, 'u4', addDays(T, 3))
  assert.equal(c.reached, n)
  assert.throws(() => R.sendCampaign(d, c.id, 'u4', addDays(T, 4)), /already sent/)
  const expo = R.campaigns(d).find(x => x.channel === 'Exhibition')!
  assert.throws(() => R.sendCampaign(d, expo.id, 'u4'), /not sent from here/)
  R.recordSpend(d, c.id, 250, 'u4')
  assert.equal(c.spent, 250)
  // results: enquiries tagged, their quotations and the orders won
  const r = R.campaignResults(d, expo)
  assert.ok(r.enquiries > 0)
  assert.ok(r.quotes <= r.enquiries && r.orders <= r.quotes)
  if (r.roi !== null) assert.equal(r.roi, Math.round(r.won / expo.spent * 100) / 100)
  assert.equal(R.campaignResults(d, c).enquiries, 0)
})

test('recruitment: applicant pipeline in order, AI match, offer within the pay range, hiring creates the employee and fills the opening', async () => {
  const R = await import('../src/lib/talent')
  const H = await import('../src/lib/hr')
  const { addDays } = await import('../src/lib/util')
  const d = seedData()
  const T = today()
  const sales = R.openings(d).find(o => o.title === 'Sales Executive')!
  assert.ok(R.applicants(d).some(a => a.stage === 'Interview') && R.applicants(d).some(a => a.stage === 'Rejected'), 'seeded at several stages')
  const a = R.addApplicant(d, { jobId: sales.id, name: 'Lina Haddad', nationality: 'Lebanon', email: 'lina@mail.example', phone: '', source: 'Referral', years: 5, skills: ['B2B sales', 'Electrical products', 'Arabic', 'CRM'], expected: 10000 }, 'u5')
  assert.throws(() => R.addApplicant(d, { jobId: sales.id, name: 'Lina again', nationality: '', email: 'LINA@mail.example', phone: '', source: 'Referral', years: 5, skills: [], expected: 0 }, 'u5'), /already applied/)
  // AI match: full skills, enough years, pay in range scores 100; a poor fit scores low with reasons
  assert.equal(R.matchScore(sales, a).score, 100)
  const weak = R.matchScore(sales, { ...a, years: 1, skills: ['Retail sales'], expected: 16000 })
  assert.ok(weak.score < 40 && weak.reasons.some(r => /missing/.test(r)) && weak.reasons.some(r => /above the range/.test(r)))
  // in order: no interview before shortlisting, no offer before a score, no hire before an offer
  assert.throws(() => R.scheduleInterview(d, a.id, T, 'Layla', 'u5'), /Shortlist/)
  R.shortlist(d, a.id, 'u5')
  assert.throws(() => R.makeOffer(d, a.id, { basic: 6000, housing: 2500, transport: 1000, joinDate: addDays(T, 30) }, 'u5'), /Score the interview/)
  R.scheduleInterview(d, a.id, addDays(T, 1), 'Layla Haddad', 'u5')
  assert.throws(() => R.scoreInterview(d, a.id, 7, '', 'u5'), /1 to 5/)
  R.scoreInterview(d, a.id, 5, 'Excellent', 'u5')
  assert.throws(() => R.hire(d, a.id, 'u5'), /Make an offer/)
  assert.throws(() => R.makeOffer(d, a.id, { basic: 8000, housing: 3000, transport: 1000, joinDate: addDays(T, 30) }, 'u5'), /above this job's range/)
  R.makeOffer(d, a.id, { basic: 6000, housing: 3000, transport: 1000, joinDate: addDays(T, 20) }, 'u5')
  const before = d.employees.length
  const e = R.hire(d, a.id, 'u5')
  assert.equal(d.employees.length, before + 1)
  assert.equal(e.designation, 'Sales Executive'); assert.equal(e.department, 'Sales'); assert.equal(e.basic, 6000); assert.equal(e.joinDate, addDays(T, 20))
  assert.ok(new Set(d.employees.map(x => x.no)).size === d.employees.length, 'employee numbers stay unique')
  // one position: the opening is filled and the others still in progress are closed off
  assert.equal(sales.status, 'Filled')
  assert.ok(R.applicants(d).filter(x => x.jobId === sales.id && x.id !== a.id).every(x => x.stage === 'Rejected'))
  assert.throws(() => R.addApplicant(d, { jobId: sales.id, name: 'Late', nationality: '', email: 'late@mail.example', phone: '', source: 'Walk-in', years: 1, skills: [], expected: 0 }, 'u5'), /filled/)
  // payroll pays the new joiner from their joining date
  const month = addDays(T, 20).slice(0, 7)
  const line = H.computeLine(d, e, month)
  assert.ok(line.basic > 0 && line.basic <= 6000)
})

test('appraisals: weights total 100, self then manager review, rating bands, pay rise applied once to basic, cycle closes only when all are done', async () => {
  const R = await import('../src/lib/talent')
  const d = seedData()
  const c = R.cycles(d).find(x => x.status === 'Open')!
  assert.throws(() => R.createCycle(d, { name: 'Another', from: '2030-01-01', to: '2030-12-31' }, 'u5'), /Close the open review cycle/)
  const done = R.appraisals(d).filter(a => a.status === 'Completed')
  assert.ok(done.length > 0 && done.every(a => a.rating === R.ratingFor(a.score!).rating))
  const free = d.employees.find(e => e.status !== 'Left' && !R.appraisals(d).some(a => a.empId === e.id))!
  assert.throws(() => R.setGoals(d, c.id, free.id, [{ title: 'A', weight: 60 }, { title: 'B', weight: 30 }], 'Layla', 'u5'), /add up to 90%/)
  const ap = R.setGoals(d, c.id, free.id, [{ title: 'Deliver on time', weight: 60 }, { title: 'Teamwork', weight: 40 }], 'Layla Haddad', 'u5')
  assert.throws(() => R.submitManager(d, ap.id, [4, 4], 'Good', 'u1'), /self review first/)
  assert.throws(() => R.submitSelf(d, ap.id, [4], '', free.id), /Score every goal/)
  R.submitSelf(d, ap.id, [4, 5], 'Good year', free.id)
  assert.equal(R.selfScore(ap), 4.4)
  assert.throws(() => R.setGoals(d, c.id, free.id, [{ title: 'X', weight: 100 }], 'Layla', 'u5'), /can no longer change/)
  assert.throws(() => R.submitManager(d, ap.id, [5, 4], '', 'u1'), /comment/)
  R.submitManager(d, ap.id, [5, 4], 'Strong delivery', 'u1')
  assert.equal(ap.score, 4.6); assert.equal(ap.rating, 'Outstanding'); assert.equal(ap.increment, 8)
  assert.equal(R.ratingFor(3.0).rating, 'Meets expectations'); assert.equal(R.ratingFor(1.2).rise, 0)
  const basic = free.basic
  R.applyIncrement(d, ap.id, 8, 'u5')
  assert.equal(free.basic, Math.round(basic * 1.08 * 100) / 100)
  assert.throws(() => R.applyIncrement(d, ap.id, 8, 'u5'), /already applied/)
  assert.throws(() => R.closeCycle(d, c.id, 'u5'), /not complete yet/)
  for (const a of R.appraisals(d).filter(x => x.cycleId === c.id && x.status !== 'Completed')) {
    if (a.status === 'Goals set') R.submitSelf(d, a.id, a.goals.map(() => 3), '', a.empId)
    R.submitManager(d, a.id, a.goals.map(() => 3), 'Steady', 'u1')
  }
  R.closeCycle(d, c.id, 'u5')
  assert.equal(c.status, 'Closed')
  assert.throws(() => R.setGoals(d, c.id, free.id, [{ title: 'X', weight: 100 }], 'L', 'u5'), /closed/)
})

test('supplier advances: paid to 1280, recovered at a share of each bill, never more than is left, books balance; payment terms split documents into instalments', async () => {
  const R = await import('../src/lib/terms')
  const A = await import('../src/lib/accounting')
  const { addDays } = await import('../src/lib/util')
  const d = seedData()
  const T = today()
  const sup = d.suppliers.find(s => !s.internal && s.vatTreatment !== 'overseas' && !R.advances(d).some(a => a.supplierId === s.id))!
  assert.throws(() => R.payAdvance(d, { supplierId: sup.id, amount: 1000, bankAccount: '1110', recoveryPct: 0 }, 'u2'), /1% to 100%/)
  const adv = R.payAdvance(d, { supplierId: sup.id, amount: 10000, bankAccount: '1110', recoveryPct: 25, date: addDays(T, -5) }, 'u2')
  const bill = A.createExpenseBill(d, { supplierId: sup.id, supplierRef: 'ADV-T1', account: '6750', net: 20000, date: addDays(T, -2), memo: 'Progress 1' })
  assert.equal(R.suggestedRecovery(adv, bill), 5250) // 25% of 21,000
  assert.ok(R.recoverableBills(d, adv).some(b => b.id === bill.id))
  assert.throws(() => R.recoverAdvance(d, adv.id, bill.id, 12000, 'u2'), /Only AED 10000.00/)
  R.recoverAdvance(d, adv.id, bill.id, undefined, 'u2')
  assert.equal(R.advLeft(adv), 4750)
  assert.equal(A.billBalance(bill), 15750)
  assert.throws(() => R.recoverAdvance(d, adv.id, bill.id, 100, 'u2'), /already recovered/)
  const bill2 = A.createExpenseBill(d, { supplierId: sup.id, supplierRef: 'ADV-T2', account: '6750', net: 40000, date: addDays(T, -1), memo: 'Progress 2' })
  assert.equal(R.suggestedRecovery(adv, bill2), 4750, 'capped by what is left of the advance')
  R.recoverAdvance(d, adv.id, bill2.id, undefined, 'u2')
  assert.equal(R.advLeft(adv), 0)
  // the books: 1280 carries only what is left, and the trial balance still balances
  const idx = buildIndex(d)
  const tb = A.trialBalance(idx, A.journalFor(idx), '2099-12-31')
  const dr = tb.rows.reduce((s, r) => s + r.debit, 0), cr = tb.rows.reduce((s, r) => s + r.credit, 0)
  assert.ok(Math.abs(dr - cr) < 0.01)
  const left = R.advances(d).reduce((s, a) => s + R.advLeft(a), 0)
  const r1280 = tb.rows.find(r => r.code === '1280')
  assert.ok(Math.abs((r1280 ? r1280.debit - r1280.credit : 0) - left) < 0.01)
  // a PO advance cannot be more than the order is worth
  const po = d.pos.find(p => p.status !== 'Awaiting approval')!
  assert.throws(() => R.payAdvance(d, { supplierId: po.supplierId, poId: po.id, amount: 1e9, bankAccount: '1110', recoveryPct: 100 }, 'u2'), /more than the order is worth/)

  // payment terms
  assert.throws(() => R.saveTerms(d, { name: 'Bad', lines: [{ label: 'A', pct: 60, days: 0 }, { label: 'B', pct: 30, days: 30 }] }, 'u2'), /add up to 90%/)
  assert.throws(() => R.saveTerms(d, { name: 'Order', lines: [{ label: 'A', pct: 50, days: 30 }, { label: 'B', pct: 50, days: 0 }] }, 'u2'), /date order/)
  const terms = R.saveTerms(d, { name: 'Test 30/70', lines: [{ label: 'Deposit', pct: 30, days: 0 }, { label: 'Balance', pct: 70, days: 45 }] }, 'u2')
  const sup2 = d.suppliers.find(s => !s.internal && s.id !== sup.id && s.vatTreatment !== 'overseas')!
  R.assignTerms(d, 'supplier', sup2.id, terms.id, 'u2')
  const b3 = A.createExpenseBill(d, { supplierId: sup2.id, supplierRef: 'PT-1', account: '6700', net: 1000, date: addDays(T, -10), memo: 'Terms test' })
  assert.equal(b3.termsId, terms.id)
  assert.equal(b3.dueDate, addDays(b3.date, 45))
  let s = R.schedule(d, b3, T)
  assert.deepEqual(s.map(i => i.amount), [315, 735])
  assert.equal(s[0].status, 'Overdue'); assert.equal(s[1].status, 'Due')
  A.paySupplier(d, { supplierId: sup2.id, amount: 400, bankAccount: '1110', billIds: [b3.id] })
  s = R.schedule(d, b3, T)
  assert.equal(s[0].status, 'Paid'); assert.equal(s[1].paid, 85); assert.equal(s[1].status, 'Part paid')
  assert.ok(R.openInstalments(d, T).some(r => r.doc.id === b3.id && r.n === 2))
  assert.throws(() => R.applyTermsTo(d, 'bill', b3.id, terms.id, 'u2'), /part paid/)
})

test('check-in: late against the shift, hours less a break, overtime; the month feeds attendance and payroll; site hours become timesheets', async () => {
  const C = await import('../src/lib/checkin')
  const H = await import('../src/lib/hr')
  const { addDays } = await import('../src/lib/util')
  const d = seedData()
  const T = today()
  // the seed covers this month so far: early in a month there are only a few working days
  let wd = 0; for (let x = T.slice(0, 8) + '01'; x <= T; x = addDays(x, 1)) if (![0, 6].includes(new Date(x + 'T00:00:00Z').getUTCDay())) wd++
  assert.ok(C.checkins(d).length >= Math.min(20, wd), 'seeded check-ins this month')
  const e = d.employees.find(x => x.status !== 'Left' && x.joinDate < addDays(T, -10) && !C.checkins(d).some(c => c.empId === x.id) && !d.leaves.some(l => l.empId === x.id && l.status === 'Approved' && l.from <= T && l.to >= addDays(T, -10)))!
  // a weekday in the past ten days, with another weekday after it in the same month and before today, so there is a day to be absent on
  const wday = (x: string) => ![0, 6].includes(new Date(x + 'T00:00:00Z').getUTCDay())
  const absentAfter = (x: string) => { for (let y = addDays(x, 1); y < T && y.slice(0, 7) === x.slice(0, 7); y = addDays(y, 1)) if (wday(y)) return true; return false }
  let day = addDays(T, -3); while (!wday(day) || !absentAfter(day)) day = addDays(day, -1)
  assert.throws(() => C.checkIn(d, { empId: e.id, date: addDays(T, 1), time: '09:00' }, 'u5'), /future/)
  assert.throws(() => C.checkIn(d, { empId: e.id, date: day, time: '9am' }, 'u5'), /HH:MM/)
  const c = C.checkIn(d, { empId: e.id, date: day, time: '09:25' }, 'u5') // office shift 09:00 to 18:00
  assert.throws(() => C.checkIn(d, { empId: e.id, date: day, time: '09:30' }, 'u5'), /already checked in/)
  assert.throws(() => C.checkOut(d, c.id, '08:00', 'u5'), /after check-in/)
  const f = C.checkOut(d, c.id, '20:25', 'u5')
  assert.equal(f.late, true); assert.equal(f.lateBy, 25)
  assert.equal(f.hours, 10) // 11 hours less a one-hour break
  assert.equal(f.ot, 2) // shift is 8 working hours
  const month = day.slice(0, 7)
  // early in a month the chosen day falls in last month, whose seeded payroll may already be approved: reopen it for this test
  d.payrolls = d.payrolls.filter(r => r.month !== month)
  const m = C.monthFromCheckins(d, e.id, month, T)
  assert.equal(m.present, 1); assert.equal(m.late, 1); assert.equal(m.otHours, 2)
  assert.ok(m.absent >= 1)
  const n = C.syncAttendance(d, month, 'u5', T)
  assert.ok(n >= 1)
  const att = H.attendanceFor(d, e.id, month)!
  assert.equal(att.late, 1); assert.equal(att.otHours, 2); assert.equal(att.absent, m.absent)
  // payroll pays the overtime and deducts the absence
  const line = H.computeLine(d, e, month)
  assert.ok(line.overtime > 0 && line.absenceDeduction > 0)
  // site hours on a project become a billable timesheet entry, once
  const pr = (d.projects ?? []).find(p => p.status === 'Open' && p.start <= day)
  if (pr) {
    const e2 = d.employees.find(x => x.status !== 'Left' && x.id !== e.id && x.joinDate < day && !C.checkins(d).some(c2 => c2.empId === x.id && c2.date === day) && !H.onLeave(d, x.id, day))!
    const s = C.checkIn(d, { empId: e2.id, date: day, time: '07:00', projectId: pr.id, source: 'Mobile' }, 'u5')
    C.checkOut(d, s.id, '16:00', 'u5')
    const ts = C.toTimesheet(d, s.id, 'u5')
    assert.equal(ts.hours, 8); assert.equal(ts.billable, true); assert.equal(ts.projectId, pr.id)
    assert.throws(() => C.toTimesheet(d, s.id, 'u5'), /Already on the timesheet/)
  }
})

test('units: packs, mixed quantities, pack barcodes, and box prices that come back exact; stock and cost stay in pieces', async () => {
  const U = await import('../src/lib/units')
  const E = await import('../src/lib/engine')
  const d = seedData()
  const blb = d.items.find(i => i.sku === 'BLB-09')!
  assert.equal(blb.sellUom, 'BOX'); assert.equal(blb.buyUom, 'CTN')
  assert.equal(U.compound(blb, 557), '2 CTN 3 BOX 5 PCS')
  assert.equal(U.compound(blb, 24), '1 BOX')
  assert.equal(U.compound(blb, 7), '7 PCS')
  assert.equal(U.parseQty(blb, '2 ctn 3 box 5'), 557)
  assert.equal(U.parseQty(blb, '2CTN 3BOX 5PCS'), 557)
  assert.equal(U.parseQty(blb, '3', 'BOX'), 72)
  assert.throws(() => U.parseQty(blb, '2 KG'), /not kept in KG/)
  assert.throws(() => U.parseQty(blb, 'two boxes'), /Could not read/)
  assert.deepEqual(U.findByCode(d.items, '100010-240'), { it: blb, uom: 'CTN' })
  assert.equal(U.findByCode(d.items, '100010')?.uom, 'PCS')
  assert.equal(U.nestedLabel(blb, blb.uoms!.find(u => u.uom === 'CTN')!), 'CTN = 10 BOX (240 PCS)')
  assert.equal(U.unitPrice(blb, 'BOX'), 204)
  // validation on the item's units
  assert.throws(() => U.saveItemUnits(d, 'BLB-09', [{ uom: 'BOX', factor: 24 }, { uom: 'BOX', factor: 48 }]), /listed twice/)
  assert.throws(() => U.saveItemUnits(d, 'BLB-09', [{ uom: 'BOX', factor: 1 }]), /more than 1/)
  assert.throws(() => U.saveItemUnits(d, 'BLB-09', [{ uom: 'XYZ', factor: 6 }]), /not in the Units list/)
  assert.throws(() => U.saveItemUnits(d, 'BLB-09', [{ uom: 'BOX', factor: 24, barcode: '100002' }]), /already used/)
  assert.throws(() => U.saveItemUnits(d, 'BLB-09', [{ uom: 'BOX', factor: 24 }], 'CTN'), /not one of this item/)
  assert.equal(U.addUnit(d, { code: 'bdl', name: 'Bundle', whole: true }), 'BDL')
  assert.throws(() => U.addUnit(d, { code: 'BDL', name: 'Bundle', whole: true }), /already exists/)
  // a sales order of 5 boxes at 200 a box, saved per piece, totals 1000 exactly
  const so = E.createSO(d, { customerId: d.customers.find(c => !c.internal)!.id, wh: MAIN, lines: [{ sku: 'BLB-09', qty: 5 * 24, price: 200 / 24 }] })
  assert.equal(Math.round(so.lines[0].qty * so.lines[0].price * 100) / 100, 1000)
  // buying 2 cartons at 1,080 a carton: stock goes up 480 pieces at 4.50 each
  const before = balance(d, 'BLB-09', MAIN)
  const po = E.createPO(d, { supplierId: d.suppliers.find(s => !s.internal)!.id, wh: MAIN, lines: [{ sku: 'BLB-09', qty: 480, cost: 1080 / 240 }] })
  receivePO(d, po.id, [{ sku: 'BLB-09', qty: 480 }])
  assert.equal(balance(d, 'BLB-09', MAIN), before + 480)
  assert.equal(po.lines[0].cost, 4.5)
})

test('order → invoice → delivery note: invoice first books the sale, the delivery note moves the stock, nothing is billed twice', async () => {
  const { invoiceSO, deliverInvoice, soToInvoice, awaitingDelivery, reservedQty, customerExposure } = await import('../src/lib/engine')
  const { journalFor, trialBalance } = await import('../src/lib/accounting')
  const d = seedData()
  const so = createSO(d, { customerId: 'c4', wh: MAIN, lines: [{ sku: 'LED-12', qty: 10, price: 40 }] })
  const stock = balance(d, 'LED-12', MAIN)
  const exp0 = customerExposure(d, 'c4')
  const inv = invoiceSO(d, so.id, today(), [{ sku: 'LED-12', qty: 6 }])
  assert.equal(inv.net, 240); assert.ok(awaitingDelivery(inv))
  assert.equal(balance(d, 'LED-12', MAIN), stock, 'no stock leaves on the invoice')
  assert.ok(reservedQty(d, 'LED-12', MAIN) >= 10, 'still reserved for the order')
  assert.equal(soToInvoice(d, so)[0].qty, 4)
  assert.equal(Math.round(customerExposure(d, 'c4')), Math.round(exp0), 'invoiced part is not counted twice in credit exposure')
  // the order cannot deliver-and-invoice the invoiced 6 again
  assert.throws(() => deliverSO(d, so.id, today(), [{ sku: 'LED-12', qty: 5 }]), /Only 4/)
  assert.throws(() => invoiceSO(d, so.id, today(), [{ sku: 'LED-12', qty: 5 }]), /Only 4/)
  const dl = deliverInvoice(d, inv.id)
  assert.equal(balance(d, 'LED-12', MAIN), stock - 6)
  assert.equal(inv.deliveryNo, dl.event.no); assert.equal(so.status, 'Partly delivered')
  assert.throws(() => deliverInvoice(d, inv.id), /Duplicate delivery/)
  const inv2 = invoiceSO(d, so.id)
  assert.equal(inv2.net, 160)
  assert.throws(() => invoiceSO(d, so.id), /fully invoiced/)
  assert.throws(() => deliverSO(d, so.id), /already invoiced/)
  deliverInvoice(d, inv2.id)
  assert.equal(so.status, 'Delivered')
  const j = journalFor(buildIndex(d))
  const sale = j.filter(e => e.ref === inv.no || e.ref.endsWith(' / ' + inv.no))
  assert.equal(sale.reduce((s, e) => s + e.lines.filter(l => l.account === '4000').reduce((a, l) => a + l.credit, 0), 0), 240, 'revenue booked once')
  const tb = trialBalance(buildIndex(d), j, today())
  assert.ok(tb.balanced, 'books balance')
})
