import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex, invoiceBalance } from '../src/lib/engine'
import { billBalance } from '../src/lib/accounting'
import { daysBetween, round2, today } from '../src/lib/util'
import { KINDS, STARTER_WIDGETS, starterLayout, normaliseLayout } from '../src/reports/home/layout'
import { AGE_BANDS, ageBand, ageingBoth } from '../src/reports/charts/ageing'

/* Receivables and payables ageing side by side (four charts, 12 Dec). */
const T = today()
const idx = buildIndex(seedData())
const sum = (xs: number[]) => round2(xs.reduce((s, x) => s + x, 0))
const branches = idx.data.branches.map(b => b.id)

/* ---------- 3. ageing ---------- */
test('ageing: bands are Current, 1-30, 31-60, 61-90 and over 90 days past due', () => {
  assert.deepEqual([-5, 0, 1, 30, 31, 60, 61, 90, 91, 400].map(ageBand), [0, 0, 1, 1, 2, 2, 3, 3, 4, 4])
  assert.equal(AGE_BANDS.length, 5)
})

test('ageing: receivables equal the open invoice balances and payables the open bill balances, band by band', () => {
  const a = ageingBoth(idx, T, { branch: 'all', branches: 'all' })
  const inv = idx.data.invoices.filter(i => i.date <= T && invoiceBalance(i) > 0.005)
  const bills = idx.data.bills.filter(b => b.date <= T && billBalance(b) > 0.005)
  assert.equal(a.receivable, sum(inv.map(invoiceBalance)))
  assert.equal(a.payable, sum(bills.map(billBalance)))
  assert.equal(a.rows.reduce((s, r) => s + r.invoices, 0), inv.length)
  assert.equal(a.rows.reduce((s, r) => s + r.bills, 0), bills.length)
  assert.equal(a.recOverdue, round2(a.receivable - a.rows[0].receivable))
  // the receivables bands are the Receivables Ageing report's buckets
  for (let b = 0; b < 5; b++) {
    assert.equal(a.rows[b].receivable, sum(inv.filter(i => ageBand(daysBetween(i.dueDate, T)) === b).map(invoiceBalance)), AGE_BANDS[b])
  }
  assert.ok(a.receivable > 0 && a.payable > 0, 'the sample books have both')
})

test('ageing: a branch scope adds up to the whole, and a branch the user may not see is left out', () => {
  const whole = ageingBoth(idx, T, { branch: 'all', branches: 'all' })
  const parts = branches.map(b => ageingBoth(idx, T, { branch: b, branches: 'all' }))
  assert.ok(Math.abs(sum(parts.map(p => p.receivable)) - whole.receivable) < 0.05)
  assert.ok(Math.abs(sum(parts.map(p => p.payable)) - whole.payable) < 0.05)
  const none = ageingBoth(idx, T, { branch: 'all', branches: [] })
  assert.equal(none.receivable + none.payable, 0)
  // an earlier as-of date leaves out the invoices raised after it
  const early = ageingBoth(idx, '2000-01-01', { branch: 'all', branches: 'all' })
  assert.equal(early.receivable + early.payable, 0)
})

test('home layout: the ageing widget needs the finance view and is on the owner and finance starters, before the role board', () => {
  const d = KINDS.find(x => x.kind === 'ageing-both')
  assert.ok(d); assert.equal(d!.need, 'finance')
  for (const st of ['owner', 'finance'] as const) {
    const l = starterLayout(st)
    assert.ok(l.widgets.some(w => w.kind === 'ageing-both'), st)
    assert.equal(l.widgets.at(-1)!.kind, 'classic')
    const n = normaliseLayout(l, st)
    assert.deepEqual(n.widgets.find(w => w.kind === 'ageing-both'), l.widgets.find(w => w.kind === 'ageing-both'))
    assert.deepEqual(normaliseLayout(n, st), n)
  }
  for (const st of ['sales', 'warehouse', 'hr'] as const) assert.ok(!STARTER_WIDGETS[st].some(w => w.kind === 'ageing-both'), st)
})
