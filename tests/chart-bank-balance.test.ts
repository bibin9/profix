import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { journalFor, ledgerFor, cashPosition, type JournalEntry } from '../src/lib/accounting'
import { addDays, round2, today } from '../src/lib/util'
import { bankBalanceSeries, stepFor } from '../src/reports/charts/bankBalance'

/* Bank & Cash chart: the running book balance per account or combined (four charts, 12 Dec). */
const T = today()
const idx = buildIndex(seedData())
const sum = (xs: number[]) => round2(xs.reduce((s, x) => s + x, 0))

/* ---------- 2. bank and cash balance ---------- */
const entries = journalFor(idx)
const banks = idx.data.accounts.filter(a => a.bank).map(a => a.code)

test('bank balance: the last point is the book balance the Bank & Cash page shows for the account', () => {
  const from = addDays(T, -89)
  for (const code of banks) {
    const s = bankBalanceSeries(entries, [code], from, T, 'day')
    const book = ledgerFor(entries, code, '0000-01-01', '9999-12-31').lines.filter(l => l.date <= T).reduce((a, l) => a + l.debit - l.credit, 0)
    assert.equal(s.closing, round2(book), code)
    assert.equal(s.points.length, 90)
    assert.equal(s.points.at(-1)!.balance, s.closing)
    assert.equal(s.opening, round2(ledgerFor(entries, code, from, T).opening))
    // each day's movement is the money in less the money out
    let run = s.opening
    for (const p of s.points) { run = round2(run + p.moneyIn - p.moneyOut); assert.equal(p.balance, run, `${code} ${p.date}`) }
  }
})

test('bank balance: all accounts combined is the sum of the accounts and ends at the Home cash card figure', () => {
  const from = addDays(T, -59)
  const both = bankBalanceSeries(entries, banks, from, T)
  const each = banks.map(c => bankBalanceSeries(entries, [c], from, T))
  both.points.forEach((p, i) => assert.ok(Math.abs(p.balance - sum(each.map(e => e.points[i].balance))) < 0.02, p.date))
  assert.ok(Math.abs(both.closing - cashPosition(idx, entries, T)) < 0.02)
})

test('bank balance: weeks close on Sunday and keep the lowest day, so a dip below zero inside a week still shows', () => {
  const from = '2026-03-02', to = '2026-03-22' // Monday to Sunday, three weeks
  const e = (date: string, debit: number, credit: number): JournalEntry => ({ id: date + debit + credit, date, docNo: 'X', ref: '', memo: '', source: null, lines: [{ account: 'B1', debit, credit }, { account: 'OTHER', debit: credit, credit: debit }] })
  const book = [e('2026-02-20', 100, 0), e('2026-03-04', 0, 250), e('2026-03-06', 400, 0), e('2026-03-18', 0, 100)]
  const w = bankBalanceSeries(book, ['B1'], from, to, 'week')
  assert.equal(w.opening, 100)
  assert.deepEqual(w.points.map(p => p.date), ['2026-03-08', '2026-03-15', '2026-03-22'])
  assert.deepEqual(w.points.map(p => p.balance), [250, 250, 150])
  assert.equal(w.points[0].low, -150) // below zero on 4 and 5 March
  assert.equal(w.lowest!.balance, -150)
  assert.equal(w.lowest!.date, '2026-03-04')
  assert.equal(w.belowZeroDays, 2)
  const d = bankBalanceSeries(book, ['B1'], from, to, 'day')
  assert.equal(d.points.length, 21)
  assert.equal(d.closing, w.closing)
  assert.equal(stepFor('2026-01-01', '2026-03-01'), 'day')
  assert.equal(stepFor('2025-12-01', '2026-12-01'), 'week')
})

test('bank balance: no entries gives a flat line at the opening balance, not an error', () => {
  const s = bankBalanceSeries([], ['1110'], '2026-01-01', '2026-01-07')
  assert.equal(s.points.length, 7)
  assert.ok(s.points.every(p => p.balance === 0))
  assert.equal(s.entries, 0)
})

