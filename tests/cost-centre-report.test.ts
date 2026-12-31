import { test } from 'node:test'
import assert from 'node:assert/strict'
import { budgetVsActual, costCentres, pnlByCostCentre } from '../src/lib/control'
import type { Index } from '../src/lib/engine'
import type { JournalEntry } from '../src/lib/accounting'

/* 29 Dec: Profit & Loss by Cost Centre showed zeros on the server. A ledger line keeps the cost centre's code (SHJ) and the
   report's columns were the branches' ids (BR-SHJ), so amounts reached the account's total but no column. */
const value = (code: string, name: string, active = true, madeFor: string | null = null) => ({ list: 'cost_centre', code, name, parent: null, active, sort: 0, version: 1, madeFor })
const idx = (over: object = {}) => ({ data: {
  accounts: [{ code: '4000', name: 'Sales', type: 'Income' }, { code: '6400', name: 'Salaries', type: 'Expense' }, { code: '1110', name: 'Bank', type: 'Asset' }],
  branches: [{ id: 'BR-DXB', code: 'DXB', name: 'Dubai' }, { id: 'BR-SHJ', code: 'SHJ', name: 'Sharjah' }], company: {},
  lists: { defs: [], values: [value('HO', 'Head Office'), value('DXB', 'Dubai', false, 'branch'), value('SHJ', 'Sharjah', false, 'branch'), value('MKT', 'Marketing', true, 'department'), value('OLD', 'Old project', false, 'project')] }, ...over } }) as unknown as Index
const line = (account: string, debit: number, credit: number, cc?: string, br = 'BR-DXB') => ({ account, debit, credit, br, ...(cc ? { cc } : {}) })
const entries = [{ id: '1', date: '2026-12-05', cc: 'BR-DXB', lines: [
  line('4000', 0, 900, 'DXB'), line('4000', 0, 300, 'SHJ', 'BR-SHJ'), line('6400', 100, 0, 'MKT'), line('6400', 40, 0, 'HO'), line('6400', 25, 0, 'OLD'),
  line('6400', 60, 0, undefined, 'BR-SHJ'), line('1110', 975, 0)] }] as unknown as JournalEntry[]

test('each amount is in the column of its cost centre, and the columns add up to the total', () => {
  const r = pnlByCostCentre(idx(), entries, '2026-12-01', '2026-12-31')
  assert.deepEqual(r.income, { 'BR-DXB': 900, 'BR-SHJ': 300 }); assert.deepEqual(r.expense, { 'BR-DXB': 165, 'BR-SHJ': 60 }) // by branch: where it is booked, whatever its cost centre
  const c = pnlByCostCentre(idx(), entries, '2026-12-01', '2026-12-31', 'centre')
  assert.deepEqual(c.ccs.map(x => x.name), ['Head Office', 'Marketing', 'Old project', 'No cost centre']) // DXB and SHJ only repeat their branch
  assert.deepEqual(c.expense, { HO: 40, MKT: 100, OLD: 25, '-': 60 }); assert.equal(c.income['-'], 1200)
  const d = pnlByCostCentre(idx(), entries, '2026-12-01', '2026-12-31', 'department')
  assert.deepEqual(d.expense, { MKT: 100, '-': 125 })
  assert.deepEqual(pnlByCostCentre(idx(), entries, '2026-12-01', '2026-12-31', 'project').expense, { OLD: 25, '-': 200 })
  for (const x of [c, d]) assert.equal(Object.values(x.profit).reduce((s, y) => s + y, 0), 975) // every view, one total
  for (const l of r.lines) assert.equal(Object.values(l.by).reduce((s, x) => s + x, 0), l.total)
  assert.equal(Object.values(r.profit).reduce((s, x) => s + x, 0), 975)
})
test('a cost centre switched off shows only while it has amounts; a branch called HO is not listed twice', () => {
  assert.ok(!costCentres(idx().data).some(c => c.id === 'OLD'))
  const ho = idx({ branches: [{ id: 'BR-HO', code: 'HO', name: 'Head Office' }] })
  assert.deepEqual(costCentres(ho.data).filter(c => c.name === 'Head Office').map(c => c.id), ['BR-HO'])
  assert.equal(pnlByCostCentre(ho, entries, '2026-12-01', '2026-12-31', 'centre').expense.HO, 40)
})
test('Budget vs Actual counts a branch\'s and a cost centre\'s spending against its own budget', () => {
  const i = idx({ budgets: [{ id: 'a', year: '2026', account: '6400', cc: 'BR-SHJ', amount: 1000 }, { id: 'b', year: '2026', account: '6400', cc: 'MKT', amount: 500 }] })
  const act = (cc: string) => budgetVsActual(i, entries, '2026', cc, '2026-12-31').find(r => r.code === '6400')
  assert.equal(act('all')?.budget, 1000) // budgeted by branch and by department: the same money, so the larger, not both
  assert.equal(act('BR-DXB')?.actual, 165)
  assert.equal(act('BR-SHJ')?.actual, 60); assert.equal(act('MKT')?.actual, 100); assert.equal(act('MKT')?.budget, 500); assert.equal(act('all')?.actual, 225)
})
