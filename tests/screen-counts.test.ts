import test from 'node:test'
import assert from 'node:assert/strict'
import { countOf, demoCount } from '../src/lib/screenCounts'
import { MASTERS } from '../src/lib/masters'
import { TRANSACTIONS } from '../src/lib/transactions'
import { seedData as seed } from '../src/lib/seed'

// PF8-012: a card never says 0 for a list the server did not count, and the demo keeps its own numbers
test('on the server the number is its own answer, and no number at all without one', () => {
  const d = { ...seed(), screenCounts: { employees: 6, leave: 0 } }
  assert.equal(countOf('employees', () => 99, true)(d), 6)
  assert.equal(countOf('leave', () => 99, true)(d), 0)
  assert.equal(countOf('payroll', () => 99, true)(d), undefined)
  assert.equal(countOf('employees', () => 99, false)(d), 99)
  assert.equal(demoCount(() => 4, true)(d), undefined)
  assert.equal(demoCount(() => 4, false)(d), 4)
})
test('in the demo every master and transaction still has a number; units and currencies count the built-in ones', () => {
  const d = seed()
  for (const m of MASTERS) assert.equal(typeof m.count(d), 'number', m.id)
  for (const x of TRANSACTIONS) if (x.count) assert.equal(typeof x.count(d), 'number', x.id)
  const n = (id: string, over = {}) => MASTERS.find(m => m.id === id)!.count({ ...d, ...over })!
  assert.ok(n('units', { units: undefined }) > 0)
  assert.ok(n('currencies', { fxRates: [] }) >= 8)
})
