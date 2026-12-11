import { test } from 'node:test'
import assert from 'node:assert/strict'
import { displayCase } from '../src/lib/itemChecks'

// review 11 Dec, batch 6: category names in one case on screen, without changing what is stored
test('an all-capitals name shows in the same case as the others; codes and mixed-case names stay as typed', () => {
  assert.equal(displayCase('STATIONERY'), 'Stationery')
  assert.equal(displayCase('LED PANELS'), 'LED Panels')
  assert.equal(displayCase('Lighting'), 'Lighting')
  assert.equal(displayCase('Lighting › Indoor LED'), 'Lighting › Indoor LED')
  assert.equal(displayCase('PVC'), 'PVC')
  assert.equal(displayCase('HVAC'), 'HVAC')
  assert.equal(displayCase(''), '')
  assert.equal(displayCase(undefined), '')
  assert.equal(displayCase('A4 PAPER'), 'A4 Paper')
})
