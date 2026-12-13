import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scanFields } from '../scripts/field-help-scan'
import { FIELD_HELP, NOT_A_FIELD, attrHelp, fieldHelp, helpKey, listHelp } from '../src/lib/help/fields'

// BR-51: every field name in the screens has a description in the one registry, or is a listed exception
const found = scanFields('src')
const used = new Set<string>(), ids = new Set<string>()
for (const f of found) {
  if (f.ownHelp) continue // a field the users define: its help is written from its own set-up
  if (f.helpId) { ids.add(f.helpId); continue }
  for (const l of f.labels) used.add(helpKey(l))
}

test('the help key of a field name drops units, currency, stars and "optional"', () => {
  assert.equal(helpKey('Rate (AED)'), 'rate')
  assert.equal(helpKey('Credit limit (AED, 0 = none)'), 'credit-limit')
  assert.equal(helpKey('Customer *'), 'customer')
  assert.equal(helpKey('Disc %'), 'disc-pct')
  assert.equal(helpKey('P&L account charged'), 'pandl-account-charged')
  assert.equal(helpKey(`Bank's LC number`), 'bank-s-lc-number')
})
test('every field name found in the screens has help, or is a listed exception', () => {
  const missing = [...used].filter(k => !FIELD_HELP[k] && !NOT_A_FIELD[k]).sort()
  assert.deepEqual(missing, [])
})
test('every help id named in the source has an entry', () => {
  assert.deepEqual([...ids].filter(k => !FIELD_HELP[k]).sort(), [])
})
test('the registry keeps no help for fields that no longer exist', () => {
  assert.deepEqual(Object.keys(FIELD_HELP).filter(k => !used.has(k) && !ids.has(k)).sort(), [])
})
test('help is short, plain and complete', () => {
  for (const [k, v] of Object.entries(FIELD_HELP)) {
    assert.ok(v.length >= 15 && v.length <= 320, `${k}: ${v.length} characters`)
    assert.match(v, /[.!?]$/, `${k} ends with a full stop`)
    assert.doesNotMatch(v, /—|TODO|lorem/i, `${k} reads as finished text`)
  }
  assert.ok(!Object.keys(FIELD_HELP).some(k => NOT_A_FIELD[k]), 'a key is either help or an exception, not both')
})
test('fields the users define get help from their own set-up', () => {
  const a = attrHelp({ name: 'Ink colour', kind: 'list', options: ['Blue', 'Black', 'Red'], required: true, filterable: true })
  assert.match(a, /ink colour/); assert.match(a, /Blue, Black, Red/); assert.match(a, /Required/)
  assert.match(attrHelp({ name: 'Length', unit: 'mm', kind: 'number' }), /number in mm/)
  assert.match(listHelp('Warranty'), /Warranty/)
  assert.equal(fieldHelp('Customer')?.key, 'customer')
  assert.equal(fieldHelp('Nothing like this'), null)
})
