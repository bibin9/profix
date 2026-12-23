import { test } from 'node:test'
import assert from 'node:assert/strict'
import { prepareTip, tipHome } from '../src/lib/tipChange'
import type { ApprovalRule, Template, WaitTip } from '../src/lib/process'

const rule = (over: Partial<ApprovalRule> = {}): ApprovalRule => ({ id: 'r1', name: 'Orders above 2,000', gate: 'sales_order.confirm', active: true, conditions: { amountFrom: 2000 }, levels: [{ roles: ['finance'] }], ...over }) as ApprovalRule
const tip = (over: Partial<WaitTip> = {}): WaitTip => ({ kind: 'reminder', step: 's', name: 'x', count: 6, of: 6, hours: 14, day: 24, ruleId: 'r1', ...over })
const next = (t: WaitTip, ...r: ApprovalRule[]) => prepareTip(t, r)?.next.approvals

test('a reminder after half the usual time, before it escalates; one already set is kept', () => {
  assert.equal(next(tip(), rule())![0]!.levels[0]!.remindAfterHours, 7)
  assert.equal(next(tip({ hours: 1 }), rule())![0]!.levels[0]!.remindAfterHours, 1)
  assert.deepEqual(next(tip(), rule({ levels: [{ roles: ['finance'], escalateAfterHours: 8 }, { roles: ['owner'], remindAfterHours: 3 }] as never }))![0]!.levels.map(l => l.remindAfterHours), [4, 3])
  assert.equal(prepareTip(tip(), [rule({ levels: [{ roles: ['finance'], remindAfterHours: 3 }] as never })]), null, 'nothing left to set')
})
test('a higher amount: the amount and the name that says it, the other rules untouched', () => {
  const t = tip({ kind: 'limit', limit: { from: 2000, to: 3000, saved: 6 } }), other = rule({ id: 'r2', name: 'Other' })
  const [a, b] = next(t, rule(), other)!
  assert.equal(a!.name, 'Orders above 3,000'); assert.equal(a!.conditions.amountFrom, 3000); assert.equal(b, other)
  assert.equal(next(t, rule({ name: 'Orders 2000 up' }))![0]!.name, 'Orders 3000 up'); assert.equal(next(t, rule({ name: 'Orders above 12,000' }))![0]!.name, 'Orders above 12,000', 'another number that only ends the same')
  assert.equal(prepareTip(t, [rule({ conditions: { amountFrom: 5000 } })]), null, 'raised already'); assert.equal(prepareTip(t, [rule({ conditions: { amountFrom: 2000, amountTo: 2500 } })]), null)
  assert.equal(prepareTip(t, [other]), null, 'the rule is gone')
})
test('where the change goes: the branch looked at, else the company; not a draft that lost the rule or has a time set', () => {
  const tpl = (id: string, branchId: string | null, draft: Template['draft'] = null, r: ApprovalRule[] = [rule()]) => ({ id, flow: 'sales', branchId, scopeKind: branchId ? 'branch' : 'company', live: { definition: { approvals: r } }, draft }) as unknown as Template
  const all = [tpl('co', null), tpl('b1', 'B1')]
  assert.equal(tipHome(tip(), all, 'sales', '')?.id, 'co'); assert.equal(tipHome(tip(), all, 'sales', 'B1')?.id, 'b1'); assert.equal(tipHome(tip(), all, 'purchase', ''), undefined)
  assert.equal(tipHome(tip({ kind: 'returned' }), all, 'sales', ''), undefined); assert.equal(tipHome(tip({ kind: 'limit' }), all, 'sales', ''), undefined, 'no amount to propose')
  assert.equal(tipHome(tip(), [tpl('co', null, { definition: { approvals: [] } } as never)], 'sales', ''), undefined)
  assert.equal(tipHome(tip(), [tpl('co', null, { definition: { approvals: [rule()] }, publishAt: '2026-12-30' } as never)], 'sales', ''), undefined)
})
