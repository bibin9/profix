import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as React from 'react'
import { AppErrorBoundary } from '../src/components/AppErrorBoundary'
import { payDueText } from '../src/lib/accounting'
import { transitLeft, transitLineLeft } from '../src/lib/moneyfigures'
import { askedTab, BILLS_TAB_KEY, clearAskedTab, openTabNext } from '../src/lib/startTab'
import { landedAmounts, spreadExact } from '../src/lib/stock'
import { quoteWinRate } from '../src/lib/winRate'
import { ageBarText } from '../src/reports/charts/AgeBar'
import type { LandedCost, Movement, Transfer } from '../src/lib/types'

;(globalThis as { React?: unknown }).React = React // the test runner compiles JSX to React.createElement

/* The issues found on UAT on 22 Dec 2026 (audit log, 12 to 17). */
const cents = (xs: number[]) => xs.reduce((s, x) => s + Math.round(x * 100), 0)

test('14: win rate is accepted out of accepted and declined; open, draft and expired quotes count neither way', () => {
  const q = (status: string, n: number) => Array.from({ length: n }, () => ({ status }) as never)
  const all = [...q('Accepted', 12), ...q('Declined', 3), ...q('Draft', 1), ...q('Sent', 4), ...q('Expired', 2), ...q('Awaiting approval', 1)]
  assert.deepEqual(quoteWinRate(all), { accepted: 12, declined: 3, decided: 15, pct: 80 })
  assert.equal(quoteWinRate(q('Draft', 3)).pct, 0)
  assert.equal(quoteWinRate([]).decided, 0)
})

test('16: charges spread over the lines always add up to the charges exactly', () => {
  assert.deepEqual(spreadExact(60, [100, 1000]), [5.45, 54.55])
  assert.equal(cents(spreadExact(100, [1, 1, 1])), 10000)
  assert.equal(cents(spreadExact(0.01, [3, 5, 7])), 1)
  for (let i = 1; i < 200; i++) {
    const total = (i * 37 % 9999) / 100, w = Array.from({ length: 1 + i % 7 }, (_x, k) => ((i * (k + 3)) % 97) + 0.13)
    assert.equal(cents(spreadExact(total, w)), Math.round(total * 100), `total ${total}`)
  }
  assert.deepEqual(spreadExact(60, [0, 0]), [0, 0])
})

test('16: a voucher shows the amounts the server kept, and an older one is spread again to the same total', () => {
  const charges = [{ label: 'Freight', amount: 60, vat: true }]
  const kept = { charges, alloc: [{ sku: 'A', qty: 10, perUnit: 0.55, amount: 5.45 }, { sku: 'B', qty: 10, perUnit: 5.46, amount: 54.55 }] } as unknown as LandedCost
  assert.deepEqual(landedAmounts(kept), [5.45, 54.55])
  const older = { charges, alloc: [{ sku: 'A', qty: 10, perUnit: 0.55 }, { sku: 'B', qty: 10, perUnit: 5.46 }] } as unknown as LandedCost
  assert.equal(cents(landedAmounts(older)), 6000)
})

test('13: the transfers list is the sum of the lines the Stock in Transit report shows, whatever the average cost is today', () => {
  const t = { id: 't', dispatch: { id: 'd' }, value: 111.45, lines: [
    { sku: 'A', qty: 7, received: 2, transitValue: 61.13 },
    { sku: 'B', qty: 3, received: 0, transitValue: 50.32 },
    { sku: 'C', qty: 4, received: 4, transitValue: 0 }] } as unknown as Transfer
  const none: Movement[] = []
  const lines = t.lines.map(l => transitLineLeft(t, l, l.qty - l.received, none, '2026-12-22', 99))
  assert.deepEqual(lines, [61.13, 50.32, 0])
  assert.equal(transitLeft(t, none, () => 111.68), 111.45)
  assert.equal(cents(lines), 11145)
})

test('13: nothing is in transit before dispatch, or once the rest was returned or written off', () => {
  const line = { sku: 'A', qty: 5, received: 2, returned: 1, writtenOff: 2, transitValue: 0 }
  assert.equal(transitLeft({ id: 't', value: 10, lines: [line] } as unknown as Transfer, [], () => 9), 0)
  assert.equal(transitLeft({ id: 't', value: 10, dispatch: { id: 'd' }, lines: [line] } as unknown as Transfer, [], () => 9), 0)
})

test('17: the payables tile names what is overdue and what is due soon, to the fils', () => {
  assert.equal(payDueText(63555, 0, s => s), 'AED 63,555.00 overdue · AED 0.00 due in 14 days')
})

test('17: a figure opens the list on its tab once, and only for a tab the list has', () => {
  openTabNext(BILLS_TAB_KEY, 'Overdue')
  assert.equal(askedTab(BILLS_TAB_KEY, ['Open', 'Overdue']), 'Overdue')
  assert.equal(askedTab(BILLS_TAB_KEY, ['Open']), null)
  assert.equal(askedTab('another', ['Overdue']), null)
  assert.equal(askedTab(BILLS_TAB_KEY, ['Overdue'], Date.now() + 6000), null)
  clearAskedTab(BILLS_TAB_KEY)
  assert.equal(askedTab(BILLS_TAB_KEY, ['Overdue']), null)
})

test('15: an ageing bar carries its value; an empty bucket carries none', () => {
  assert.equal(ageBarText(53954.54), 'AED 53,954.54')
  assert.equal(ageBarText(0), '')
  assert.equal(ageBarText(undefined), '')
})

test('12: a failed screen shows its message inside the page, and a failed helper steps aside', () => {
  const draw = (props: object, error: unknown) => { const b = new AppErrorBoundary({ children: React.createElement('i'), ...props }); b.state = { error, reloading: false }; return b.render() as { props: { className: string } } | null }
  assert.match(draw({ inline: true }, new Error('x'))!.props.className, /app-error-inline/)
  assert.equal(draw({}, new Error('x'))!.props.className, 'app-error')
  assert.equal(draw({ quiet: true }, new Error('x')), null)
})

test('12: the page itself holds a message and a Reload button for when the app cannot start', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  assert.match(html, /id="boot"/)
  assert.match(html, /id="boot-reload"/)
  assert.ok(html.indexOf('boot.js') > 0 && html.indexOf('boot.js') < html.indexOf('/src/main.tsx'), 'boot.js listens before the app script')
  assert.doesNotMatch(html, /<script>(?!\s*<)/, 'no inline script: the server only allows script files')
})
