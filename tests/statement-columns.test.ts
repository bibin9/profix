import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { balanceSheet, journalFor, profitAndLoss, trialBalance, type JournalEntry } from '../src/lib/accounting'
import { cashFlow } from '../src/lib/control'
import { balanceCols, periodCols, STMT_SPLITS, isTime } from '../src/lib/statementColumns'
import { round2, today } from '../src/lib/util'

const d = seedData(), idx = buildIndex(d), y = today().slice(0, 4)
const last = String(Number(y) - 1)
d.lists = { ...(d.lists ?? {}), values: [...(d.lists?.values ?? []), ...([['DEP1', 'Sales team', 'department'], ['PRJ1', 'Marina tower', 'project']] as const).map(([code, name, madeFor]) => ({ id: code, list: 'cost_centre', code, name, active: true, madeFor }))] } as typeof d.lists
const jv = (id: string, date: string, lines: JournalEntry['lines']): JournalEntry => ({ id, date, docNo: id, ref: id, memo: '', source: null, lines })
/** The demo's own books and a few entries that name a department or a project, one of them cancelling out over two months. */
const entries = [...journalFor(idx),
  jv('J1', `${last}-11-05`, [{ account: '6100', debit: 900, credit: 0, cc: 'DEP1' }, { account: '1110', debit: 0, credit: 900 }]),
  jv('J2', `${last}-12-05`, [{ account: '6100', debit: 0, credit: 900, cc: 'DEP1' }, { account: '1110', debit: 900, credit: 0 }]),
  jv('J3', `${last}-12-09`, [{ account: '6300', debit: 120.55, credit: 0, cc: 'PRJ1' }, { account: '1110', debit: 0, credit: 120.55 }])]
const from = `${last}-10-01`, to = today()
const type = new Map(d.accounts.map(a => [a.code, a.type])), pl = (c: string) => ['Income', 'Expense'].includes(type.get(c)!)
const sum = (a: number[]) => round2(a.reduce((s, n) => s + n, 0))

test('the columns of a Profit & Loss add up to its total, whichever way it is split', () => {
  const all = profitAndLoss(idx, entries, from, to)
  for (const [s] of STMT_SPLITS.slice(1)) {
    const cols = periodCols(idx, entries, s, from, to, pl).map(c => profitAndLoss(idx, c.entries, c.from, c.to))
    assert.ok(cols.length, s)
    for (const k of ['revenue', 'cost', 'gross', 'op', 'net'] as const) assert.equal(sum(cols.map(c => c[k])), all[k], `${s} ${k}`)
  }
  const dep = periodCols(idx, entries, 'department', from, to, pl).map(c => c.label)
  assert.ok(dep.includes('Sales team') && dep.at(-1) === 'No department', dep.join())
  assert.equal(periodCols(idx, entries, '', from, to, pl).length, 0)
})
test('months are one after the other, within the dates of the report', () => {
  const m = periodCols(idx, entries, 'month', `${last}-11-03`, to, pl)
  assert.equal(m[0]!.from, `${last}-11-03`); assert.equal(m[0]!.to, `${last}-11-30`); assert.equal(m[1]!.id, `${last}-12`)
  assert.ok(m.at(-1)!.to <= to)
  assert.deepEqual(m.map(c => c.id), [...m.map(c => c.id)].sort())
})
test('balances: branches add up to the whole, and a period end is the balance sheet of that day', () => {
  const b = balanceSheet(idx, entries, to)
  for (const [s] of STMT_SPLITS.slice(1)) {
    const cols = balanceCols(idx, entries, s, to)
    if (isTime(s)) {
      assert.equal(cols.at(-1)!.to, to)
      for (const c of cols) { const x = balanceSheet(idx, c.entries, c.to); assert.ok(x.balanced, `${s} ${c.label}`); assert.deepEqual(x, balanceSheet(idx, entries, c.to)) }
    } else {
      assert.equal(sum(cols.map(c => balanceSheet(idx, c.entries, c.to).ta)), b.ta, s)
      const tb = cols.map(c => trialBalance(idx, c.entries, c.to)); assert.equal(sum(tb.map(x => round2(x.dr - x.cr))), 0)
    }
  }
})
test('the cash of one month is the opening of the next', () => {
  const cols = periodCols(idx, entries, 'month', from, to, c => !!d.accounts.find(a => a.code === c)?.bank).map(c => cashFlow(idx, entries, c.from, c.to)), all = cashFlow(idx, entries, from, to)
  for (let i = 1; i < cols.length; i++) assert.equal(cols[i]!.opening, cols[i - 1]!.closing)
  assert.equal(cols[0]!.opening, all.opening); assert.equal(cols.at(-1)!.closing, all.closing); assert.equal(sum(cols.map(c => c.net)), all.net)
})
