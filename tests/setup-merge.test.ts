import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeDrafts } from '../src/lib/setupMerge'
import type { ApprovalRule, Def, Override } from '../src/lib/process'

const rule = (id: string, amountFrom = 0): ApprovalRule => ({ id, name: id, gate: 'sales_order.confirm', active: true, conditions: { amountFrom }, levels: [] })
const parent = { steps: {}, skips: [], rules: {}, approvals: [rule('p')], notifications: [] } as unknown as Def
const merge = (b: Override, m: Override, t: Override) => mergeDrafts(b, m, t, parent)
const ids = (o: Override) => o.approvals?.map(r => r.id)

test('two people changing different settings: both are kept (VER-11)', () => {
  assert.deepEqual(merge({}, { rules: { partialInvoice: false } }, { rules: { partialDelivery: false } }), { merged: { rules: { partialDelivery: false, partialInvoice: false } }, both: 0 })
  assert.deepEqual(merge({ steps: { a: 'optional' } }, {}, { steps: { a: 'optional', b: 'disabled' } }).merged, { steps: { b: 'disabled' } }, 'what I took away stays away')
  assert.deepEqual(merge({}, { rules: { draft: { x: false } } }, { rules: { draft: { y: false } } }).merged, { rules: { draft: { x: false, y: false } } })
})
test('the same setting changed by both: mine, and it is counted; the same change is no clash', () => {
  assert.deepEqual(merge({}, { steps: { a: 'disabled' } }, { steps: { a: 'mandatory' } }), { merged: { steps: { a: 'disabled' } }, both: 1 })
  assert.equal(merge({}, { steps: { a: 'disabled' } }, { steps: { a: 'disabled' } }).both, 0)
})
test('approval rules one by one: added, changed, removed and moved', () => {
  const b = { approvals: [rule('a'), rule('b'), rule('c')] }
  assert.deepEqual(ids(merge(b, { approvals: [...b.approvals, rule('m')] }, { approvals: [rule('t'), ...b.approvals] }).merged), ['t', 'a', 'b', 'c', 'm'])
  const r = merge(b, { approvals: [rule('a', 5), rule('b'), rule('c')] }, { approvals: [rule('a'), rule('c', 9)] })
  assert.deepEqual(r, { merged: { approvals: [rule('a', 5), rule('c', 9)] }, both: 0 })
  assert.deepEqual(ids(merge(b, { approvals: [rule('c'), rule('a'), rule('b')] }, { approvals: [rule('a'), rule('t'), rule('b'), rule('c')] }).merged), ['c', 'a', 't', 'b'], 'my order, their rule after the one it followed')
  const k = merge(b, { approvals: [rule('b'), rule('c')] }, { approvals: [rule('a', 7), rule('b'), rule('c')] }); assert.deepEqual(ids(k.merged), ['b', 'c']); assert.equal(k.both, 1)
})
test('a branch that had no rules of its own: both start from the rules of the company', () => {
  assert.deepEqual(ids(merge({}, { approvals: [rule('p'), rule('m')] }, { approvals: [rule('t'), rule('p')] }).merged), ['t', 'p', 'm'])
  assert.deepEqual(merge({}, { rules: { partialReceipt: false } }, { approvals: [] }).merged, { rules: { partialReceipt: false }, approvals: [] })
})
