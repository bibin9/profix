import { test } from 'node:test'
import assert from 'node:assert/strict'
import { packProblem } from '../src/lib/units'
import { LIBRARY } from '../src/reports/reportBuilder'

// Codex report (14 Dec): a BOX holding 1 PCS was left out of the save without a word
test('packProblem refuses a pack of 1, a pack with no unit, and a part size; accepts real packs and blank rows', () => {
  assert.match(packProblem('PCS', [{ uom: 'BOX', factor: 1 }])!, /BOX must hold a whole number of PCS, more than 1/)
  assert.match(packProblem('PCS', [{ uom: 'BOX', factor: 0 }])!, /more than 1/)
  assert.match(packProblem('PCS', [{ uom: 'BOX', factor: 2.5 }])!, /whole number/)
  assert.match(packProblem('PCS', [{ uom: '', factor: 12 }])!, /Choose the unit/)
  assert.equal(packProblem('PCS', [{ uom: 'BOX', factor: 12 }, { uom: 'CTN', factor: 120 }]), null)
  assert.equal(packProblem('PCS', [{ uom: '', factor: 0 }]), null)
  assert.equal(packProblem('PCS', undefined), null)
})

// Codex audit (9 Dec): the Warehouse-wise Stock Value chart showed quantity; charts plot the figure the report is about
test('charted standard reports plot the figure they name', () => {
  const all = LIBRARY.flatMap(a => a.reports)
  const preset = (name: string) => (all.find(r => r.name === name)!.target as { preset: { chartOf?: string } }).preset
  assert.equal(preset('Warehouse-wise Stock Value').chartOf, 'value')
  assert.equal(preset('Accounts Receivable Summary').chartOf, 'outstanding')
  assert.equal(preset('Accounts Payable Summary').chartOf, 'outstanding')
  assert.equal(preset('Payroll Cost by Department').chartOf, 'net')
  assert.equal(preset('Employee Analytics').chartOf, 'count')
})
