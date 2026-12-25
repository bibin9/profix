// Round 3: the 360 view on a customer's or supplier's panel. The figures behind it: what is owed by age, how long payment
// usually takes, which open document offers which one next step, twelve months of sales or purchases, top items with
// margin, and how much of the credit limit is used. Customers and suppliers use the same rules from their own side.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  ageSplit, avgDaysToPay, billNext, billOpen, buyingHabit, creditUse, firstOpen, invoiceNext, invoiceOpen, lastActivity, monthSeries, monthsWithFigures,
  NEXT_LABEL, owedLabel, payLabel, poNext, poOpen, quoteNext, quoteOpen, seriesTotal, shareOfTotal, soNext, soOpen, topItems, trendDrawable,
  AGE_BUCKETS, AGE_BUCKET_NAME, MIN_PAID_DOCS,
} from '../src/lib/party360'
import { AR, setLang, t, tCount, tf } from '../src/lib/i18n'

const asOf = '2026-12-11'

test('ageing split: each open balance falls in Current, 1–30, 31–60, 61–90 or 90+ by days past due; paid and credit balances are left out', () => {
  const a = ageSplit([
    { id: 'a', no: 'SI-1', dueDate: '2026-12-20', balance: 100 },   // not due yet
    { id: 'b', no: 'SI-2', dueDate: '2026-12-11', balance: 50 },    // due today: still current
    { id: 'c', no: 'SI-3', dueDate: '2026-12-10', balance: 10 },    // 1 day late
    { id: 'd', no: 'SI-4', dueDate: '2026-11-11', balance: 20 },    // 30 days
    { id: 'e', no: 'SI-5', dueDate: '2026-11-10', balance: 30 },    // 31 days
    { id: 'f', no: 'SI-6', dueDate: '2026-09-12', balance: 40 },    // 90 days
    { id: 'g', no: 'SI-7', dueDate: '2026-09-11', balance: 60.5 },  // 91 days
    { id: 'h', no: 'SI-8', dueDate: '2026-01-01', balance: 0 },     // paid
    { id: 'i', no: 'SI-9', dueDate: '2026-01-01', balance: -25 },   // credit due to the customer: not owed
  ], asOf)
  assert.deepEqual(a.slices.map(s => s.bucket), [...AGE_BUCKETS])
  assert.deepEqual(a.slices.map(s => s.amount), [150, 30, 30, 40, 60.5])
  assert.deepEqual(a.slices[1].docs.map(x => x.no), ['SI-3', 'SI-4'])
  assert.equal(a.total, 310.5)
  assert.equal(a.overdue, 160.5)
  assert.equal(AGE_BUCKET_NAME['90+'], 'Over 90 days', 'the full band names are the ageing chart\'s')
  assert.equal(shareOfTotal(30, a.total) > 0, true)
  assert.equal(shareOfTotal(5, 0), 0, 'nothing owed: no bar')
  const none = ageSplit([], asOf)
  assert.equal(none.total, 0); assert.equal(none.overdue, 0)
})

test('average days to pay: invoice date to the payment that cleared it, over the last 12 months; partial payments, none and too few', () => {
  const docs = [
    { id: 'i1', date: '2026-10-01', balance: 0 },     // paid in two parts: 10 Oct and 31 Oct → 30 days
    { id: 'i2', date: '2026-11-01', balance: 0 },     // paid 11 Nov → 10 days
    { id: 'i3', date: '2026-11-15', balance: 40 },    // partly paid: still open, not counted
    { id: 'i4', date: '2026-08-01', balance: 0 },     // cleared by a credit note alone: no payment date, not counted
    { id: 'i5', date: '2025-06-01', balance: 0 },     // paid more than 12 months ago: outside the window
  ]
  const pays = [
    { date: '2026-10-10', allocations: [{ docId: 'i1', amount: 60 }] },
    { date: '2026-10-31', allocations: [{ docId: 'i1', amount: 40 }, { docId: 'i3', amount: 10 }] },
    { date: '2026-11-11', allocations: [{ docId: 'i2', amount: 200 }] },
    { date: '2025-07-01', allocations: [{ docId: 'i5', amount: 10 }] },
  ]
  assert.deepEqual(avgDaysToPay(docs, pays, asOf), { days: 20, count: 2 })
  // only one paid invoice: not enough history to say "usually"
  assert.equal(MIN_PAID_DOCS, 2)
  assert.deepEqual(avgDaysToPay(docs, pays.slice(2), asOf), { days: null, count: 1 })
  // no payments at all
  assert.deepEqual(avgDaysToPay(docs, [], asOf), { days: null, count: 0 })
  // a payment on account before the invoice date counts as 0 days, never negative; a zero allocation is ignored
  assert.deepEqual(avgDaysToPay([{ id: 'x', date: '2026-12-05', balance: 0 }, { id: 'y', date: '2026-12-01', balance: 0 }],
    [{ date: '2026-12-01', allocations: [{ docId: 'x', amount: 5 }, { docId: 'y', amount: 0 }] }, { date: '2026-12-09', allocations: [{ docId: 'y', amount: 5 }] }], asOf), { days: 4, count: 2 })
  // suppliers: the same rule from our side (bill date to our payment), with its own words
  assert.equal(payLabel('customers'), 'Usually pays in')
  assert.equal(payLabel('suppliers'), 'We usually pay in')
})

test('open documents: each shows the one valid next step, or none', () => {
  // quotations
  assert.equal(quoteOpen('Draft'), true); assert.equal(quoteOpen('Sent'), true); assert.equal(quoteOpen('Awaiting approval'), true)
  assert.equal(quoteOpen('Accepted'), false); assert.equal(quoteOpen('Expired'), false); assert.equal(quoteOpen('Declined'), false)
  assert.equal(quoteNext({ status: 'Draft' }, { create: true }), 'send-quote')
  assert.equal(quoteNext({ status: 'Sent' }, { create: true }), 'make-order')
  assert.equal(quoteNext({ status: 'Sent' }, { create: true, convert: false }), undefined, 'the server does not offer the order to this user')
  assert.equal(quoteNext({ status: 'Awaiting approval' }, { create: true }), undefined, 'the approver acts first')
  assert.equal(quoteNext({ status: 'Draft' }, { create: false }), undefined, 'not this role\'s step')
  // sales orders
  const so = { status: 'Confirmed', pendingDelivery: false, leftToInvoice: 5 }
  const may = { deliver: true, invoice: true }
  assert.equal(soNext(so, may), 'invoice')
  assert.equal(soNext({ ...so, pendingDelivery: true }, may), 'deliver', 'invoiced goods still in the warehouse go out first')
  assert.equal(soNext({ ...so, pendingDelivery: true }, { deliver: false, invoice: true }), 'invoice')
  assert.equal(soNext({ ...so, status: 'On credit hold' }, may), undefined, 'Finance releases it first')
  assert.equal(soNext({ ...so, status: 'Awaiting approval' }, may), undefined)
  assert.equal(soNext({ ...so, leftToInvoice: 0 }, may), undefined)
  assert.equal(soNext({ ...so, leftToInvoice: 0, flow: { deliver: true, invoice: false } }, may), 'deliver', 'server: the steps it offers')
  assert.equal(soNext({ ...so, leftToInvoice: 0, flow: { deliver: false, invoice: true } }, may), 'invoice')
  assert.equal(soNext({ ...so, flow: { deliver: false, invoice: false } }, may), undefined)
  assert.equal(soOpen({ ...so, status: 'Cancelled' }), false)
  assert.equal(soOpen({ ...so, status: 'Delivered', leftToInvoice: 0 }), false)
  assert.equal(soOpen({ ...so, status: 'Delivered', leftToInvoice: 2 }), true)
  // invoices (docFacts.invoiceNextStep)
  assert.equal(invoiceNext({ awaitingDelivery: true, balance: 100 }, { deliver: true, pay: true }), 'deliver')
  assert.equal(invoiceNext({ awaitingDelivery: false, balance: 100 }, { deliver: true, pay: true }), 'receive-pay')
  assert.equal(invoiceNext({ awaitingDelivery: false, balance: 100, foreignCurrency: true }, { deliver: true, pay: true }), undefined, 'a foreign-currency invoice is paid from its own panel')
  assert.equal(invoiceNext({ awaitingDelivery: false, balance: 100 }, { deliver: true, pay: false }), undefined)
  assert.equal(invoiceNext({ awaitingDelivery: true, balance: 100 }, { deliver: false, pay: true }), 'receive-pay')
  assert.equal(invoiceNext({ awaitingDelivery: false, balance: 0 }, { deliver: true, pay: true }), undefined)
  assert.equal(invoiceOpen({ awaitingDelivery: false, balance: 0 }), false)
  assert.equal(invoiceOpen({ awaitingDelivery: true, balance: 0 }), true)
  // purchase orders (postatus.poSteps)
  const po = { status: 'Open' as const, lines: [{ qty: 10, received: 0 }], deliveries: 0, unbilledReceipts: 0 }
  const pmay = { confirm: true, receive: true, bill: true }
  assert.equal(poNext(po, pmay), 'receive-goods')
  assert.equal(poNext({ ...po, status: 'Partially Received', lines: [{ qty: 10, received: 4 }], deliveries: 1, unbilledReceipts: 1 }, pmay), 'receive-goods', 'goods still to come first')
  assert.equal(poNext({ ...po, status: 'Received', lines: [{ qty: 10, received: 10 }], deliveries: 1, unbilledReceipts: 1 }, pmay), 'bill')
  assert.equal(poNext({ ...po, status: 'Received', lines: [{ qty: 10, received: 10 }], deliveries: 1, unbilledReceipts: 0 }, pmay), undefined)
  assert.equal(poNext({ ...po, status: 'Awaiting approval' }, pmay), undefined, 'waiting for the approver')
  assert.equal(poNext({ ...po, status: 'Awaiting approval', draft: true }, pmay), 'confirm-po')
  assert.equal(poNext({ ...po, cancelled: true }, pmay), undefined)
  assert.equal(poNext(po, { ...pmay, receive: false }), undefined)
  assert.equal(poOpen({ ...po, cancelled: true }), false)
  assert.equal(poOpen({ ...po, status: 'Received', unbilledReceipts: 0 }), false)
  assert.equal(poOpen({ ...po, status: 'Received', unbilledReceipts: 1 }), true)
  // bills
  assert.equal(billNext({ balance: 50 }, { pay: true }), 'pay-bill')
  assert.equal(billNext({ balance: 50, hold: 'Price differs' }, { pay: true }), undefined, 'held for Finance')
  assert.equal(billNext({ balance: 50, hold: 'Price differs', releasedBy: 'u1' }, { pay: true }), 'pay-bill')
  assert.equal(billNext({ balance: 0 }, { pay: true }), undefined)
  assert.equal(billNext({ balance: 50 }, { pay: false }), undefined)
  assert.equal(billOpen({ balance: 0.001 }), false)
  // every step has a button label; at most five, newest first, with the full count for "Show all"
  for (const k of Object.keys(NEXT_LABEL)) assert.ok(NEXT_LABEL[k as keyof typeof NEXT_LABEL])
  const docs = Array.from({ length: 7 }, (_, i) => ({ no: `D-${i}`, date: `2026-12-0${i + 1}` }))
  const f = firstOpen(docs)
  assert.equal(f.total, 7); assert.deepEqual(f.shown.map(x => x.no), ['D-6', 'D-5', 'D-4', 'D-3', 'D-2'])
})

test('twelve-month series: one point per calendar month to this month, future and older amounts left out', () => {
  const s = monthSeries([
    { date: '2026-12-01', amount: 100 }, { date: '2026-12-10', amount: 50.25 }, { date: '2026-12-12', amount: 999 }, // after today: out
    { date: '2026-01-15', amount: 30 }, { date: '2025-12-31', amount: 70 }, // the first month in is Jan 2026
    { date: '2026-06-02', amount: -20 }, // a return
  ], asOf)
  assert.equal(s.length, 12)
  assert.equal(s[0].month, '2026-01'); assert.equal(s.at(-1)!.month, '2026-12')
  assert.equal(s.at(-1)!.value, 150.25)
  assert.equal(s[0].value, 30)
  assert.equal(s[5].value, -20)
  assert.equal(seriesTotal(s), 160.25)
  assert.equal(monthsWithFigures(s), 3)
  assert.equal(trendDrawable(s), true)
  const one = monthSeries([{ date: '2026-03-03', amount: 10 }], asOf)
  assert.equal(monthsWithFigures(one), 1); assert.equal(trendDrawable(one), false, 'one month: a line of text, not a chart')
  assert.equal(trendDrawable(monthSeries([], asOf)), false)
  // across a year end
  const jan = monthSeries([], '2027-01-05')
  assert.equal(jan[0].month, '2026-02'); assert.equal(jan.at(-1)!.month, '2027-01')
})

test('top items: by net value, gross margin only from lines with a posted cost', () => {
  const top = topItems([
    { key: 'A', label: 'Cable', net: 1000, cost: 700 },
    { key: 'A', label: 'Cable', net: 500, cost: null },   // not costed yet: in the value, out of the margin
    { key: 'B', label: 'Panel', net: 800, cost: 900 },    // sold below cost
    { key: 'C', label: 'Install', net: 300, cost: 0 },    // a service
    { key: 'D', label: 'Switch', net: 200, cost: null },  // nothing costed: no margin
    { key: 'E', label: 'Returned', net: -50, cost: -30 },
  ])
  assert.deepEqual(top.map(x => x.key), ['A', 'B', 'C'])
  assert.equal(top[0].net, 1500)
  assert.equal(top[0].margin, 0.3)
  assert.equal(Math.round(top[1].margin! * 1000), -125)
  assert.equal(top[2].margin, 1)
  assert.equal(topItems([{ key: 'D', label: 'Switch', net: 200, cost: null }])[0].margin, null)
})

test('credit: used of the limit, warning above 80%, danger above 100%, nothing without a limit', () => {
  assert.equal(creditUse(500, undefined), null)
  assert.equal(creditUse(500, 0), null)
  assert.deepEqual(creditUse(500, 1000), { limit: 1000, used: 500, ratio: 0.5, tone: 'ok' })
  assert.equal(creditUse(800, 1000)!.tone, 'ok', 'exactly 80% is not above it')
  assert.equal(creditUse(800.01, 1000)!.tone, 'warn')
  assert.equal(creditUse(1000, 1000)!.tone, 'warn', 'exactly at the limit is not over it')
  assert.equal(creditUse(1000.01, 1000)!.tone, 'danger')
  assert.equal(creditUse(-40, 1000)!.used, 0, 'a credit balance uses none of it')
})

test('customer and supplier: the same rules from their own side', () => {
  assert.equal(owedLabel('customers'), 'Customer owes us')
  assert.equal(owedLabel('suppliers'), 'We owe the supplier')
  const rows = [{ date: '2026-11-01', no: 'SI-2' }, { date: '2026-12-01', no: 'RC-1' }, { date: '2026-12-01', no: 'SI-9' }]
  assert.equal(lastActivity(rows)!.no, 'SI-9')
  assert.equal(lastActivity([]), undefined)
})

test('360 view: in Arabic, with counts in the right form, and only on customers and suppliers', () => {
  setLang('ar')
  try {
    for (const k of ['360 view', 'Open documents', 'Customer owes us', 'We owe the supplier', 'Not enough paid invoices yet', 'Not enough paid bills yet', 'No open documents',
      'Send quotation', 'Confirm order', 'Record bill', 'Pay bill', 'No credit limit set', 'Credit and activity', 'Top items by value', 'No sales in the last 12 months.', 'No purchases in the last 12 months.'])
      assert.ok(AR[k] && t(k) !== k, `${k} has Arabic`)
    for (const k of Object.values(NEXT_LABEL)) assert.notEqual(t(k), k, `${k} has Arabic`)
    const strip = (s: string) => s.replace(/[⁦-⁩]/g, '')
    assert.equal(strip(tf('Show all {n}', { n: 9 })), 'عرض الكل (9)')
    assert.equal(strip(tCount(2, 'bill', 'bills')), 'فاتورتا مورّد')
    assert.equal(strip(tCount(1, 'day', 'days')), 'يوم واحد')
  } finally { setLang('en') }
  assert.equal(tCount(1, 'day', 'days'), '1 day')
  assert.equal(tCount(14, 'day', 'days'), '14 days')
  assert.equal(tf('Show all {n}', { n: 9 }), 'Show all 9')
  const profile = readFileSync(new URL('../src/drawers/Profile.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(readFileSync(new URL('../src/drawers/Docs.tsx', import.meta.url), 'utf8'), /<Party360 /, 'items have no 360 view')
  // 25 Dec: the complete details come first on the one page, so the 360 view follows the tiles and comes before Transactions
  assert.ok(profile.indexOf('<Party360') > profile.indexOf('profile-tiles') && profile.indexOf('<Party360') < profile.indexOf('<Transactions '), 'after the tiles, before Transactions')
})

test('buying pattern: one purchase a day counts once, the average gap over twelve months, and late only when well over it', () => {
  const h = buyingHabit(['2026-10-01', '2026-10-01', '2026-10-31', '2026-11-30'], asOf)
  assert.deepEqual(h, { last: '2026-11-30', daysSince: 11, every: 30, purchases: 3, late: false })
  assert.equal(buyingHabit(['2026-08-01', '2026-08-11', '2026-08-21'], asOf).late, true)
  assert.equal(buyingHabit(['2026-12-01', '2026-12-02', '2026-12-04'], asOf).late, false, 'a week over at least')
  assert.equal(buyingHabit(['2026-11-01', '2026-12-01'], asOf).every, null, 'two purchases are no pattern')
  assert.deepEqual(buyingHabit(['2024-01-05'], asOf).purchases, 0); assert.equal(buyingHabit(['2024-01-05'], asOf).last, '2024-01-05')
  assert.equal(buyingHabit(['2027-01-05'], asOf).last, null, 'a date to come is no purchase'); assert.equal(buyingHabit([], asOf).late, false)
})
