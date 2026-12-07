import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { balance, buildIndex, createSO, deliverSO, invoiceBalance } from '../src/lib/engine'
import { journalFor, trialBalance } from '../src/lib/accounting'
import { createStockEntry, tracking } from '../src/lib/stock'
import {
  amortDue, amortFor, amortLeft, amountInWords, applyDiscounts, controlsOf, createAmortization, discountSummary, lastPurchaseRate, lastSaleRate, monthKey, addMonths,
  monthlyAgeing, overdueInvoices, postAmortization, postOpeningStock, retagInvoice, salesmanForCustomer, salesmanSummary, saveSalesman, setControls, chequeHtml,
} from '../src/lib/trade'
import { TRANSACTIONS } from '../src/lib/transactions'
import { MODULES } from '../src/lib/store'
import { addDays, today } from '../src/lib/util'

const MAIN = 'WH-DXB-MAIN'
const tbBalanced = (d: ReturnType<typeof seedData>) => { const tb = trialBalance(buildIndex(d), journalFor(buildIndex(d)), today()); const dr = tb.rows.reduce((s, r) => s + r.debit, 0), cr = tb.rows.reduce((s, r) => s + r.credit, 0); return Math.abs(dr - cr) < 0.05 }

test('salesman: master seeded, tagged from the customer on the order and copied to the invoice; reports add up', () => {
  const d = seedData()
  assert.ok((d.salesmen ?? []).length >= 4)
  assert.ok(d.items.find(i => i.sku === 'LED-12')!.hsCode, 'HS code on the item master')
  assert.equal(d.items.find(i => i.sku === 'LED-12')!.origin, 'CN')
  const sm = salesmanForCustomer(d, 'c1')
  assert.ok(sm, 'c1 has a salesman through their salesperson')
  setControls(d, { creditDays: 'off' }, 'u1')
  const so = createSO(d, { customerId: 'c1', wh: MAIN, lines: [{ sku: 'LED-12', qty: 2, price: 38 }] })
  assert.equal(so.salesmanId, sm)
  const inv = deliverSO(d, so.id)
  assert.equal(inv.salesmanId, sm)
  // a different salesman can be chosen on the order, and changed on the invoice later
  const other = d.salesmen!.find(s => s.id !== sm)!.id
  const so2 = createSO(d, { customerId: 'c1', wh: MAIN, salesmanId: other, lines: [{ sku: 'LED-12', qty: 1, price: 38 }] })
  assert.equal(deliverSO(d, so2.id).salesmanId, other)
  retagInvoice(d, inv.id, other, 'u1')
  assert.equal(d.invoices.find(i => i.id === inv.id)!.salesmanId, other)
  const sum = salesmanSummary(buildIndex(d), addDays(today(), -365), today())
  const total = d.invoices.filter(i => i.date >= addDays(today(), -365) && !i.interco).reduce((s, i) => s + i.net, 0)
  assert.ok(Math.abs(sum.reduce((s, r) => s + r.net, 0) - total) < 0.05, 'every invoice counted once')
  assert.ok(sum.filter(r => r.id !== '__none__').reduce((s, r) => s + r.net, 0) > total * 0.8, 'most sales are tagged')
  assert.throws(() => saveSalesman(d, { name: '', phone: '', email: '', area: '', target: 0, active: true }, 'u1'))
  const added = saveSalesman(d, { name: 'New Agent', phone: '', email: '', area: 'Ajman', target: 50000, active: true }, 'u1')
  assert.match(added.code, /^SM-\d{3}$/)
})

test('discounts: line % and total discount set the net price; invoice, ledger and margin use the net', () => {
  const d = seedData()
  setControls(d, { creditDays: 'off', bottomPrice: 'off', maxLineDiscount: 100 }, 'u1')
  const lines = applyDiscounts([{ sku: 'LED-12', qty: 10, price: 40, disc: 10 }, { sku: 'LED-18', qty: 5, price: 50 }], 30)
  // after line discount: 360 + 250 = 610; less 30 = 580
  assert.ok(Math.abs(lines.reduce((s, l) => s + l.qty * l.price, 0) - 580) < 0.01)
  assert.equal(lines[0].list, 40); assert.equal(lines[0].disc, 10)
  const so = createSO(d, { customerId: 'c2', wh: MAIN, discount: 30, lines: [{ sku: 'LED-12', qty: 10, price: 40, disc: 10 }, { sku: 'LED-18', qty: 5, price: 50 }] })
  assert.equal(so.discount, 30)
  const inv = deliverSO(d, so.id)
  assert.ok(Math.abs(inv.net - 580) < 0.02, `net ${inv.net}`)
  const s = discountSummary(inv.lines!)
  assert.equal(s.gross, 650)
  assert.ok(tbBalanced(d))
  assert.throws(() => applyDiscounts([{ sku: 'LED-12', qty: 1, price: 40 }], 40), /less than the order value/)
  assert.throws(() => applyDiscounts([{ sku: 'LED-12', qty: 1, price: 40, disc: 20 }], 0, 15), /above the 15%/)
})

test('bottom price: refused, warned or off as set; checked after discounts', () => {
  const d = seedData()
  setControls(d, { creditDays: 'off' }, 'u1')
  const it = d.items.find(i => i.sku === 'LED-12')!
  assert.ok(it.minPrice && it.minPrice > it.cost)
  assert.equal(controlsOf(d).bottomPrice, 'block')
  assert.throws(() => createSO(d, { customerId: 'c2', wh: MAIN, lines: [{ sku: 'LED-12', qty: 1, price: it.minPrice! - 1 }] }), /bottom price/)
  assert.throws(() => createSO(d, { customerId: 'c2', wh: MAIN, lines: [{ sku: 'LED-12', qty: 1, price: it.price, disc: 40 }] }), /bottom price/)
  setControls(d, { bottomPrice: 'warn' }, 'u1')
  assert.ok(createSO(d, { customerId: 'c2', wh: MAIN, lines: [{ sku: 'LED-12', qty: 1, price: it.minPrice! - 1 }] }))
})

test('negative stock: refused by default, allowed when the control says so', () => {
  const d = seedData()
  setControls(d, { creditDays: 'off', creditLimit: 'warn' }, 'u1')
  const have = balance(d, 'LED-12', MAIN)
  const so = createSO(d, { customerId: 'c2', wh: MAIN, lines: [{ sku: 'LED-12', qty: have + 5, price: 40 }] })
  assert.throws(() => deliverSO(d, so.id), /Not enough/)
  assert.throws(() => createStockEntry(d, { purpose: 'Damage', wh: MAIN, damageType: 'Breakage', reason: 'x', lines: [{ sku: 'LED-12', qty: have + 1 }] }, 'u3'), /on hand/)
  setControls(d, { negativeStock: 'allow' }, 'u1')
  deliverSO(d, so.id)
  assert.equal(balance(d, 'LED-12', MAIN), -5)
})

test('credit days: an invoice past its days plus grace holds, blocks or only warns', () => {
  const d = seedData()
  const cust = d.customers.find(c => overdueInvoices(d, c.id, today(), 0).length && !c.creditLimit)!
  assert.ok(cust, 'a seeded customer is overdue')
  setControls(d, { creditDays: 'hold', graceDays: 0 }, 'u1')
  const so = createSO(d, { customerId: cust.id, wh: MAIN, lines: [{ sku: 'LED-12', qty: 1, price: 40 }] })
  assert.equal(so.status, 'On credit hold')
  assert.match(d.approvals.find(a => a.id === so.approvalId)!.reasons.join(' '), /Past credit days/)
  setControls(d, { creditDays: 'block' }, 'u1')
  assert.throws(() => createSO(d, { customerId: cust.id, wh: MAIN, lines: [{ sku: 'LED-12', qty: 1, price: 40 }] }), /Past credit days/)
  setControls(d, { creditDays: 'warn' }, 'u1')
  assert.equal(createSO(d, { customerId: cust.id, wh: MAIN, lines: [{ sku: 'LED-12', qty: 1, price: 40 }] }).status, 'Confirmed')
  // a long grace period lets the order through
  setControls(d, { creditDays: 'hold', graceDays: 3650 }, 'u1')
  assert.equal(createSO(d, { customerId: cust.id, wh: MAIN, lines: [{ sku: 'LED-12', qty: 1, price: 40 }] }).status, 'Confirmed')
})

test('last rates: the latest price to a customer and from a supplier', () => {
  const d = seedData()
  setControls(d, { creditDays: 'off', bottomPrice: 'off' }, 'u1')
  const so = createSO(d, { customerId: 'c5', wh: MAIN, lines: [{ sku: 'LED-18', qty: 2, price: 47.25 }] })
  deliverSO(d, so.id)
  assert.equal(lastSaleRate(d, 'c5', 'LED-18')!.price, 47.25)
  const po = d.pos.filter(p => p.supplierId === 's1' && p.lines.some(l => l.sku === 'LED-12')).sort((a, b) => b.date.localeCompare(a.date))[0]
  assert.equal(lastPurchaseRate(d, 's1', 'LED-12')!.price, po.lines.find(l => l.sku === 'LED-12')!.cost)
})

test('opening stock by location and batch: lots keep their number and expiry; books balance', () => {
  const d = seedData()
  const before = balance(d, 'SIL-300', 'WH-SHJ')
  assert.throws(() => postOpeningStock(d, { date: today(), lines: [{ sku: 'SIL-300', wh: 'WH-SHJ', qty: 10, cost: 11 }] }, 'u3'), /batch/)
  postOpeningStock(d, { date: today(), lines: [
    { sku: 'SIL-300', wh: 'WH-SHJ', qty: 24, cost: 11, batch: 'lot-a1', expiry: addDays(today(), 200) },
    { sku: 'SIL-300', wh: 'WH-SHJ', qty: 12, cost: 11.5, batch: 'LOT-B2', expiry: addDays(today(), 40) },
    { sku: 'LED-06', wh: 'WH-AUH-MUS', qty: 5, cost: 14 },
  ] }, 'u3')
  assert.equal(balance(d, 'SIL-300', 'WH-SHJ'), before + 36)
  const lots = tracking(buildIndex(d)).lots.filter(l => l.sku === 'SIL-300' && l.wh === 'WH-SHJ')
  assert.deepEqual(lots.map(l => l.batch).sort(), ['LOT-A1', 'LOT-B2'])
  assert.equal(lots.find(l => l.batch === 'LOT-B2')!.expiry, addDays(today(), 40))
  assert.ok(tbBalanced(d))
})

test('damage: stock out at cost, charged to Stock Damage & Write-off in the P&L', () => {
  const d = seedData()
  assert.ok((d.stockEntries ?? []).some(e => e.purpose === 'Damage'), 'seeded damage')
  assert.throws(() => createStockEntry(d, { purpose: 'Damage', wh: MAIN, reason: 'x', lines: [{ sku: 'LED-12', qty: 1 }] }, 'u3'), /what happened/)
  const before = balance(d, 'LED-12', MAIN)
  const e = createStockEntry(d, { purpose: 'Damage', wh: MAIN, damageType: 'Breakage', reason: 'Dropped', lines: [{ sku: 'LED-12', qty: 3 }] }, 'u3')
  assert.match(e.no, /^DMG-/)
  assert.equal(balance(d, 'LED-12', MAIN), before - 3)
  const j = journalFor(buildIndex(d)).find(x => x.source?.id === e.id)!
  assert.ok(j.lines.find(l => l.account === '5150' && l.debit > 0))
  assert.ok(j.lines.find(l => l.account === '1300' && l.credit > 0))
})

test('monthly ageing: buckets by document month add up to the open balance', () => {
  const d = seedData()
  const r = monthlyAgeing(d, 'customer', today(), 6)
  const open = d.invoices.filter(i => Math.abs(invoiceBalance(i)) >= 0.005).reduce((s, i) => s + invoiceBalance(i), 0)
  assert.ok(Math.abs(r.totals.total - open) < 0.05)
  assert.ok(Math.abs(r.totals.byMonth.reduce((s, v) => s + v, 0) + r.totals.older - r.totals.total) < 0.05)
  assert.equal(r.cols[0], monthKey(today()))
  const p = monthlyAgeing(d, 'supplier', today(), 3)
  assert.equal(p.cols.length, 3)
})

test('amortization: prepaid paid once, charged month by month, last month takes the rounding', () => {
  const d = seedData()
  assert.ok((d.amortizations ?? []).length >= 3, 'seeded schedules')
  assert.ok(d.amortizations!.every(a => a.posted.length > 0), 'past months posted')
  const start = addMonths(monthKey(today()), 1)
  const a = createAmortization(d, { name: 'Software subscription', expenseAccount: '6700', amount: 1000, start, months: 3, paidFrom: '1110' }, 'u2')
  assert.equal(amortFor(a, start), 333.33)
  postAmortization(d, start, 'u2'); postAmortization(d, addMonths(start, 1), 'u2')
  assert.equal(amortFor(a, addMonths(start, 2)), 333.34)
  postAmortization(d, addMonths(start, 2), 'u2')
  assert.equal(amortLeft(a), 0)
  assert.equal(amortDue(d, addMonths(start, 3)).filter(x => x.id === a.id).length, 0)
  assert.throws(() => createAmortization(d, { name: 'x', expenseAccount: '1110', amount: 100, start, months: 3 }, 'u2'), /expense account/)
  assert.ok(tbBalanced(d))
})

test('cheque: amount in words, UAE style, and a printable leaf', () => {
  assert.equal(amountInWords(12500.5), 'UAE Dirhams Twelve Thousand Five Hundred and Fils Fifty Only')
  assert.equal(amountInWords(1001), 'UAE Dirhams One Thousand One Only')
  assert.equal(amountInWords(219.75), 'UAE Dirhams Two Hundred and Nineteen and Fils Seventy-Five Only')
  const html = chequeHtml({ payee: 'Coralline Cable Industries FZE', amount: 4250, date: '2026-12-15', layout: 'enbd', acPayee: true })
  assert.match(html, /A\/C PAYEE ONLY/); assert.match(html, /15122026/); assert.match(html, /Four Thousand Two Hundred and Fifty/)
})

test('transactions menu points only at real screens', () => {
  for (const x of TRANSACTIONS) assert.ok(MODULES.find(m => m.id === x.module)?.pages.some(p => p.id === x.page), `${x.id} → ${x.module}:${x.page}`)
})
