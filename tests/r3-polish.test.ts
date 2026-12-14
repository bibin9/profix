/* Round 3 polish (UAT retest 11 Dec): small wording, order and chart fixes, checked without a screen. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setLang, tf, tTotalRows } from '../src/lib/i18n'
import { postingsOf, type JournalEntry } from '../src/lib/accounting'
import { transferChain, purchaseChain, type PurchaseFacts } from '../src/lib/chain'
import { poNextStep } from '../src/lib/postatus'
import { zeroPriceLines, zeroPriceWarning } from '../src/lib/docFacts'
import { plotLowest, plotPoints, balanceTint, type BalanceSeries, type BalancePoint } from '../src/reports/charts/bankBalance'
import { newItemStart, showsStockFields } from '../src/lib/itemChecks'
import { stockChartItems } from '../src/reports/charts/stockBranch'
import { MORE_AR } from '../src/lib/i18n-more'

const inAr = <T>(f: () => T): T => { setLang('ar'); try { return f() } finally { setLang('en') } }
const strip = (s: string) => s.replace(/[⁦-⁩]/g, '')

/* ---------- 1. list footer ---------- */
test('1: the list footer counts "1 row", not "1 rows"', () => {
  assert.equal(tTotalRows(1), 'Total (1 row)')
  assert.equal(tTotalRows(12), 'Total (12 rows)')
  assert.equal(tTotalRows(1250), 'Total (1,250 rows)')
  // Arabic: one, two, a few and many take their own forms
  assert.equal(strip(inAr(() => tTotalRows(1))), 'الإجمالي (صف واحد)')
  assert.equal(strip(inAr(() => tTotalRows(2))), 'الإجمالي (صفان)')
  assert.equal(strip(inAr(() => tTotalRows(5))), 'الإجمالي (5 صفوف)')
  assert.equal(strip(inAr(() => tTotalRows(12))), 'الإجمالي (12 صفاً)')
})

/* ---------- 2. transfer units ---------- */
const qty = (n: number) => String(n)
test('2: a transfer with one unit left says "1 unit on the way"; more say "units"', () => {
  const one = transferChain({ dispatched: { date: '10 Dec 2026' }, units: 5, received: 4, qty })
  assert.equal(one[1].sub, '1 unit on the way')
  const many = transferChain({ dispatched: { date: '10 Dec 2026' }, units: 5, received: 2, qty })
  assert.equal(many[1].sub, '3 units on the way')
  assert.ok(MORE_AR['{n} unit on the way'])
  assert.equal(strip(inAr(() => tf('{n} unit on the way', { n: 1 }))), 'وحدة واحدة في الطريق', 'round 10: one unit takes the Arabic singular')
  // the delete reason from the server, for one unit still on the move, has its Arabic too
  assert.ok(MORE_AR['{got} of {sent} units were received; {left} unit is still on the move. Receive the rest, or send it back with a new transfer.'])
})

/* ---------- 3. postings in posting order ---------- */
const je = (id: string, docNo: string, date: string, src: string): JournalEntry =>
  ({ id, date, docNo, ref: docNo, memo: '', source: { kind: 'bill', id: src }, lines: [{ account: '2010', debit: 1, credit: 0 }, { account: '1010', debit: 0, credit: 1 }] })
test('3: a document panel lists its postings oldest first, so a payment never shows above the bill it pays', () => {
  const bill = je('zz-bill', 'JV-2026-00010', '2026-12-01', 'b1')
  const pay = je('aa-pay', 'JV-2026-00011', '2026-12-01', 'p1')
  const later = je('mm-pay2', 'JV-2026-00002', '2026-12-05', 'p2')
  const other = je('xx', 'JV-2026-00001', '2026-11-01', 'zzz')
  // stored newest first, the way the journal comes
  const got = postingsOf([later, pay, bill, other], ['b1', 'p1', 'p2'])
  assert.deepEqual(got.map(e => e.id), ['zz-bill', 'aa-pay', 'mm-pay2'])
})

/* ---------- 4. purchase order next step ---------- */
const money = (n: number) => `AED ${n.toFixed(2)}`
const buy = (x: Partial<PurchaseFacts>): PurchaseFacts => ({ order: { no: 'PO-1' }, receipts: [], toReceive: false, bills: [], toBill: false, balance: 0, money, ...x })
test('4: a partly received order: next is Receive goods, and the stepper does not call Bill the next step', () => {
  assert.equal(poNextStep({ canReceive: true, toCome: 6, unbilled: 2 }), 'receive')
  assert.equal(poNextStep({ canReceive: false, toCome: 0, unbilled: 8 }), 'bill')
  assert.equal(poNextStep({ canReceive: false, toCome: 0, unbilled: 0 }), undefined)
  // waiting for approval: nothing can come in yet, and nothing is in to bill
  assert.equal(poNextStep({ canReceive: false, toCome: 8, unbilled: 0 }), undefined)
  const part = purchaseChain(buy({ receipts: ['GRN-1'], toReceive: true, toBill: true, unitsToCome: 6, qty, next: 'receive', receiptLineShown: true }))
  assert.equal(part[1].state, 'current')
  assert.notEqual(part[2].sub, 'Next step'); assert.equal(part[2].state, 'todo')
  // the panel's own line counts the units to come, so the step's line does not say it again
  assert.equal(part[1].sub, 'GRN-1'); assert.doesNotMatch(String(part[1].sub), /to come/)
  // everything in, nothing billed: Bill is next
  const all = purchaseChain(buy({ receipts: ['GRN-1', 'GRN-2'], toBill: true, next: 'bill', receiptLineShown: true }))
  assert.equal(all[1].state, 'done'); assert.equal(all[2].sub, 'Next step'); assert.equal(all[2].state, 'current')
  // a receipt or bill panel (no next step given) keeps the step lines as before
  assert.equal(purchaseChain(buy({ receipts: ['GRN-1'], toReceive: true, unitsToCome: 12, qty }))[1].sub, 'GRN-1 · 12 units to come')
  assert.equal(purchaseChain(buy({ receipts: ['GRN-1'], toReceive: true }))[2].sub, 'Next step')
})

/* ---------- 6. zero unit price ---------- */
test('6: lines at a price of 0 are named in a warning before posting, numbered as on the form', () => {
  const lines = [{ sku: 'LED-24', qty: 2, amount: 45 }, { sku: 'CAB-10', qty: 1, amount: 0 }, { sku: '', qty: 0 }, { sku: 'SVC-1', qty: 1 }]
  assert.deepEqual(zeroPriceLines(lines), [{ no: 2, sku: 'CAB-10' }, { no: 4, sku: 'SVC-1' }])
  assert.deepEqual(zeroPriceWarning([{ no: 2, sku: 'CAB-10' }]), { key: 'Line {lines} has a price of 0. Post anyway?', vars: { lines: '2 (CAB-10)' } })
  assert.equal(tf(zeroPriceWarning([{ no: 2, sku: 'CAB-10' }])!.key, zeroPriceWarning([{ no: 2, sku: 'CAB-10' }])!.vars), 'Line 2 (CAB-10) has a price of 0. Post anyway?')
  const two = zeroPriceWarning(zeroPriceLines(lines))!
  assert.equal(tf(two.key, two.vars), 'Lines 2 (CAB-10), 4 (SVC-1) have a price of 0. Post anyway?')
  assert.equal(zeroPriceWarning(zeroPriceLines([{ sku: 'LED-24', qty: 2, amount: 45 }])), null)
  assert.ok(MORE_AR[two.key] && MORE_AR['Line {lines} has a price of 0. Post anyway?'] && MORE_AR['Post anyway'])
})

/* ---------- 7. bank chart ---------- */
const pt = (date: string, balance: number, moved = 0): BalancePoint => ({ date, from: date, balance, low: balance, moneyIn: moved > 0 ? moved : 0, moneyOut: moved < 0 ? -moved : 0 })
const series = (points: BalancePoint[]): BalanceSeries => ({ points, opening: points[0].balance - points[0].moneyIn + points[0].moneyOut, closing: points.at(-1)!.balance,
  lowest: { date: points[0].date, balance: 0 }, belowZeroDays: 0, entries: points.filter(p => p.moneyIn || p.moneyOut).length })
test('7: the lowest balance is the lowest the chart draws, never a day left off the plot; none when nothing moved', () => {
  // 30 quiet days at zero, then money in from day 30
  const quiet = Array.from({ length: 30 }, (_, i) => pt(`2026-11-${String(i + 1).padStart(2, '0')}`, 0))
  const busy = [pt('2026-12-01', 500, 500), pt('2026-12-02', 300, -200), pt('2026-12-03', 800, 500)]
  const s = series([...quiet, ...busy])
  const pts = plotPoints(s)
  assert.ok(pts.length < s.points.length)
  const low = plotLowest(pts)!
  assert.ok(pts.some(p => p.date === low.date), 'the lowest day is on the chart')
  assert.ok(low.date >= pts[0].date)
  // money only came in and went out above zero: the lowest moved day is lower than the start of the plot only if it dips
  assert.equal(plotLowest(busy)!.balance, 300); assert.equal(plotLowest(busy)!.date, '2026-12-02')
  assert.equal(plotLowest(quiet), null)
})
test('7: the line and area turn red only below zero, never at exactly zero', () => {
  assert.deepEqual(balanceTint([0, 0, 500, 300]), { below: false, lineOff: 1, areaOff: 1 })
  assert.equal(balanceTint([0, 0]).below, false)
  const t = balanceTint([200, -100])
  assert.equal(t.below, true); assert.ok(Math.abs(t.lineOff - 2 / 3) < 1e-9); assert.ok(Math.abs(t.areaOff - 2 / 3) < 1e-9)
  assert.equal(balanceTint([-0.001, 50]).below, false, 'a rounding crumb is not below zero')
})

/* ---------- 9. new item form ---------- */
test('9: a new item starts with no category chosen, unless one is passed; Shelf / bin and reorder level are for stock items', () => {
  const f = newItemStart()
  assert.equal(f.category, ''); assert.equal(f.group, '')
  assert.equal(newItemStart({ typed: '  Floodlight ' }).name, 'Floodlight')
  assert.deepEqual([newItemStart({ category: 'Solar', group: 'Solar Panels' }).category, newItemStart({ category: 'Solar', group: 'Solar Panels' }).group], ['Solar', 'Solar Panels'])
  // a group never comes without its category
  assert.equal(newItemStart({ group: 'Indoor Lighting' }).group, '')
  assert.equal(showsStockFields(undefined), true)
  assert.equal(showsStockFields('service'), false)
  assert.equal(showsStockFields('nonstock'), false)
})

/* ---------- 10. stock chart item picker ---------- */
test('10: the stock chart offers stock items only, by SKU', () => {
  const items = [{ sku: 'SVC-1', kind: 'service' }, { sku: 'LED-24' }, { sku: 'NS-1', kind: 'nonstock' }, { sku: 'CAB-10' }]
  assert.deepEqual(stockChartItems(items).map(i => i.sku), ['CAB-10', 'LED-24'])
})
