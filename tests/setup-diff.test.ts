import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compareSetups, type Words } from '../src/lib/setupDiff'
import { applyOverride, type Def, type Override, type StepInfo } from '../src/lib/process'
import { CATALOG, EVENTS, GATES, SALE_ORDERS, BUY_ORDERS, defaultDef } from '../server/src/process/model'

// Workflow Studio: what is different between two versions of a setup, in the words of the screen
const steps = CATALOG.sales.steps.map(s => ({ ...s, gate: s.gate ? { docType: s.gate, ...GATES[s.gate] } : null })) as unknown as StepInfo[]
const w: Words = { steps, events: EVENTS as never, saleOrders: SALE_ORDERS as never, buyOrders: BUY_ORDERS as never, rule: r => `above ${r.conditions.amountFrom ?? 0}`, cond: c => `above ${c.amountFrom ?? 0}`, stages: l => l.map(x => x.roles.join(' or ')), role: x => x, user: x => x }
const base = defaultDef('sales') as unknown as Def
const diff = (a: Override, b: Override) => compareSetups(applyOverride(base, a), applyOverride(base, b), w)
const lv = (role: string) => ({ name: '', need: 'any' as const, roles: [role], users: [] })
const rule = (id: string, over: object = {}) => ({ id, name: `Rule ${id}`, gate: 'sales_order.confirm', active: true, conditions: { amountFrom: 100 }, levels: [lv('finance')], ...over })

test('the same setup has no difference, also when it was saved in another way', () => {
  assert.deepEqual(diff({}, {}), [])
  assert.deepEqual(diff({ approvals: [rule('a')] }, { approvals: [{ levels: [lv('finance')], conditions: { amountFrom: 100 }, active: true, gate: 'sales_order.confirm', name: 'Rule a', id: 'a' }] }), [])
  assert.deepEqual(diff({}, { rules: { partialDelivery: base.rules.partialDelivery }, steps: { quotation: base.steps.quotation! } }), [])
})
test('steps: used or not, fields that must be filled, draft first, after posting, skips', () => {
  const c = diff({}, { steps: { quotation: 'mandatory' }, skips: [{ step: 'quotation', name: 'Small', conditions: { amountFrom: 5 } }], rules: { mandatoryFields: { sales_order: ['customerRef'] }, draft: { invoice: false }, posted: { invoice: 'owner' } } })
  assert.ok(c.every(x => x.area === 'steps')); assert.equal(c.length, 5)
  assert.deepEqual(c.find(x => x.what === 'Quotation'), { area: 'steps', kind: 'changed', what: 'Quotation', before: 'Optional', after: 'Mandatory' })
  assert.equal(c.find(x => x.what === 'Sales order: must be filled')!.after, 'Customer PO / reference'); assert.equal(c.find(x => x.what === 'Quotation: may be skipped')!.kind, 'added')
})
test('approval rules: added, taken out, changed, renamed, switched off, and their order', () => {
  const [a, b] = [rule('a'), rule('b')]
  assert.deepEqual(diff({ approvals: [a] }, { approvals: [b] }).map(x => x.kind), ['removed', 'added'])
  assert.equal(diff({ approvals: [a] }, { approvals: [rule('a', { conditions: { amountFrom: 900 } })] })[0]!.after, 'above 900 → finance')
  assert.match(diff({ approvals: [a] }, { approvals: [rule('a', { name: 'Big' })] })[0]!.before, /“Rule a”/)
  assert.match(diff({ approvals: [a] }, { approvals: [rule('a', { active: false })] })[0]!.after, /switched off/)
  assert.match(diff({ approvals: [a] }, { approvals: [rule('a', { separate: true })] })[0]!.after, /different person/)
  assert.match(diff({ approvals: [a] }, { approvals: [rule('a', { ownerSelf: false })] })[0]!.after, /may not approve their own/)
  const moved = diff({ approvals: [a, b] }, { approvals: [b, a] }); assert.equal(moved.length, 1); assert.deepEqual([moved[0]!.before, moved[0]!.after], ['Rule a, Rule b', 'Rule b, Rule a'])
  // a new rule in between is not a new order
  assert.deepEqual(diff({ approvals: [a, b] }, { approvals: [a, rule('c'), b] }).map(x => x.kind), ['added'])
})
test('business rules and notifications', () => {
  const c = diff({}, { rules: { creditLimit: 'approval', partialDelivery: false, numbering: 'branch', saleOrder: ['invoice_first'] as never } }); assert.equal(c.length, 4); assert.ok(c.every(x => x.area === 'rules' && x.before !== x.after))
  const n = (roles: string[]) => ({ event: 'invoice.posted', maker: true, approvers: false, roles, users: [], channels: ['inapp' as const] })
  assert.deepEqual(diff({ notifications: [] }, { notifications: [n([])] }).map(x => [x.area, x.kind]), [['notifications', 'added']])
  assert.deepEqual(diff({ notifications: [n([]), n(['sales'])] }, { notifications: [n([]), n(['finance'])] }).map(x => x.kind), ['changed'])
})
test('a branch: a setting it lets go of is compared as it applies, from the company', () => {
  const company = applyOverride(base, { rules: { numbering: 'branch' } }), c = compareSetups(applyOverride(company, { rules: { numbering: 'company' } }), applyOverride(company, {}), w)
  assert.deepEqual([c.length, c[0]!.after], [1, 'A series per branch'])
})
test('every business rule of every flow is compared: a new one may not be left out', () => {
  const other: Record<string, unknown> = { creditLimit: 'off', partialDelivery: false, partialInvoice: false, partialReceipt: false, deliverNoStock: true, depositAuto: 'all', numbering: 'branch', saleOrder: ['invoice_first'], buyOrder: ['bill_first'] }
  for (const id of new Set(Object.values(CATALOG).flatMap(f => f.rules as readonly string[]))) { assert.ok(id in other, `add ${id} to setupDiff and here`); assert.equal(diff({}, { rules: { [id]: other[id] } as never }).length, 1, id) }
})
