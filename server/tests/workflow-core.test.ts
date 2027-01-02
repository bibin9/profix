/* Workflow Studio, Phase 4: the reusable core. It stands on its own, and another product can run its approvals with it: here a
   small help desk that approves refunds, with its own people, words and "table". */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterApproval, allApprovers, approvers, groupHolds, holds, isLate, lateAt, mine, openSides, remindersDue, stageOf, workedMs, type Calendar, type Delegation, type Group, type Op, type People, type Request, type Rule, type Step, type Value } from '../src/workflow-core/index.js'

const DIR = join(import.meta.dirname, '../src/workflow-core')
test('nothing of PROfixs in it: only its own files, zod and decimal.js; no database, network or clock of its own words', () => {
  const files = readdirSync(DIR).filter(f => f.endsWith('.ts')); assert.ok(files.length >= 4)
  for (const f of files) { const s = readFileSync(join(DIR, f), 'utf8')
    for (const [, from] of s.matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)) assert.match(from!, /^(\.\/[a-z]+\.js|zod|decimal\.js)$/, `${f} imports ${from}`)
    assert.doesNotMatch(s.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, ''), /\bAED\b|sales_order|company_id|\bSELECT\b|\beval\b|new Function/, f) }
})

/* ---- the help desk ---- */
interface Refund extends Request { amount: number; country: string; vip: boolean }
const users = new Map([['ann', { roleId: 'agent', active: true }], ['bob', { roleId: 'lead', active: true }], ['cat', { roleId: 'lead', active: true }], ['dan', { roleId: 'cfo', active: true }], ['eve', { roleId: 'boss', active: true }], ['fay', { roleId: 'lead', active: false }]])
const country: Record<string, string> = { cat: 'IN' }
const people: People<Refund> = { users, ownerRole: 'boss', members: g => g === 'night' ? ['cat', 'dan'] : [], position: (p, r) => p === 'manager' && r.requested_by === 'ann' ? 'bob' : null, reaches: (id, r) => !country[id] || country[id] === r.country }
const L = (over: object) => ({ need: 'any' as const, roles: [], users: [], ...over })
const refund = (rule: Rule, over: Partial<Refund> = {}): Refund => ({ id: 'r1', rule, status: 'pending', requested_by: 'ann', current_level: 1, level_started_at: new Date('2026-12-21T06:00:00Z'), escalated: false, reassigned_to: null, amount: 900, country: 'AE', vip: false, ...over })
/** What the help desk does with an approval: save the decision and the answer of the core. */
function approve(r: Refund, who: string, steps: Step[], dels: Delegation[] = []) {
  const given = mine(r, people, dels, steps, who); assert.ok(given.length, `${who} may not decide`)
  const now = afterApproval(r, people, dels, steps, given, who)
  for (const g of given) steps.push({ request_id: r.id, level_no: g.side.current_level, approver_id: who, acting_for: g.actingFor, decision: 'approved' })
  if (now.approved) r.status = 'approved'
  else if (now.level) Object.assign(r, { current_level: now.level, sides: {}, escalated: false, reassigned_to: null })
  else if (stageOf(r.rule, r.current_level).levels.length > 1) for (const no of now.done) r.sides = { ...r.sides, [no]: { done: true } }
  return r.status
}
const who = (r: Refund, steps: Step[] = [], dels: Delegation[] = []) => allApprovers(r, people, dels, steps).sort()

test('conditions: its own fields and words; all and any inside each other', () => {
  type T = { field: 'amount' | 'country' | 'vip'; op: Op; value?: number; to?: number; values?: string[] }
  const when: Group<T> = { join: 'any', items: [{ field: 'amount', op: 'gt', value: 500 }, { join: 'all', items: [{ field: 'country', op: 'in', values: ['in'] }, { field: 'vip', op: 'no' }] }] }
  const ask = (r: Refund) => groupHolds(when, t => holds(t, (t.field === 'country' ? [r.country] : r[t.field]) as Value) ? `${t.field} ${t.op}` : null)
  assert.deepEqual(ask(refund({ levels: [] })), { ok: true, reasons: ['amount gt'] })
  assert.deepEqual(ask(refund({ levels: [] }, { amount: 500, country: 'IN' })), { ok: true, reasons: ['country in', 'vip no'] })
  assert.deepEqual(ask(refund({ levels: [] }, { amount: 500 })), { ok: false, reasons: [] }); assert.equal(groupHolds(undefined, () => null).ok, true)
  assert.equal(holds({ op: 'gt', value: 0.3 }, 0.1 + 0.2), true, 'as it is'); assert.equal(holds({ op: 'gt', value: 0.3 }, 0.1 + 0.2, 6), false, 'rounded, for a figure from a division')
  assert.equal(holds({ op: 'gt', value: 1 }, null), false); assert.equal(holds({ op: 'empty' }, null), true); assert.equal(holds({ op: 'notIn', values: ['a'] }, []), false); assert.equal(holds({ op: 'between', value: 1, to: 2 }, 2), true)
})
test('one after the other: a lead who reaches the country, then the CFO; never the person who asked; the boss when nobody can', () => {
  const r = refund({ levels: [L({ roles: ['lead'] }), L({ roles: ['cfo'] })] }), steps: Step[] = []
  assert.deepEqual(who(r), ['bob'], 'not cat (another country), not fay (left)'); assert.deepEqual(mine(r, people, [], steps, 'ann'), [])
  assert.equal(approve(r, 'bob', steps), 'pending'); assert.equal(r.current_level, 2); assert.deepEqual(who(r, steps), ['dan']); assert.equal(approve(r, 'dan', steps), 'approved'); assert.deepEqual(mine(r, people, [], steps, 'dan'), [])
  assert.deepEqual(who(refund({ levels: [L({ roles: ['agent'] })] })), ['eve']); assert.deepEqual(who(refund({ levels: [L({ positions: ['manager'] })] })), ['bob'])
})
test('at the same time, a number of people, everyone named, a delegate, a reassignment, a different person each time', () => {
  const both = refund({ levels: [L({ roles: ['lead'] }), L({ roles: ['cfo'], with: true })] }), s1: Step[] = []
  assert.deepEqual(who(both), ['bob', 'dan']); assert.equal(approve(both, 'dan', s1), 'pending'); assert.equal(openSides(both).length, 1); assert.deepEqual(who(both, s1), ['bob']); assert.equal(approve(both, 'bob', s1), 'approved')
  const two = refund({ levels: [L({ need: 'min', min: 2, roles: ['lead'] })] }, { country: 'IN' }), s2: Step[] = []; assert.equal(approve(two, 'cat', s2), 'pending'); assert.equal(approve(two, 'bob', s2), 'approved')
  const all = refund({ levels: [L({ need: 'all', roles: ['lead', 'cfo'] })] }, { country: 'IN' }), s3: Step[] = []; approve(all, 'cat', s3); assert.deepEqual(mine(all, people, [], s3, 'bob'), [], 'the lead place is filled'); assert.equal(approve(all, 'dan', s3), 'approved')
  const away = [{ user_id: 'bob', delegate_id: 'dan' }]; assert.equal(approvers(refund({ levels: [L({ roles: ['lead'] })] }), people, away).get('dan')?.actingFor, 'bob')
  assert.deepEqual(who(refund({ levels: [L({ roles: ['lead'] })] }, { reassigned_to: 'dan' })), ['dan'])
  const apart = refund({ separate: true, levels: [L({ groups: ['night'] }), L({ roles: ['cfo'] })] }), s4: Step[] = []; approve(apart, 'dan', s4); assert.deepEqual(who(apart, s4), ['eve'], 'dan has approved already')
})
test('late and reminders in the working hours of its own place', () => {
  const r = refund({ levels: [L({ roles: ['lead'], escalateAfterHours: 10, escalateToRole: 'cfo', remindAfterHours: 4, remindEveryHours: 4 })] })
  const day = { from: '09:00', to: '17:00' }, cal: Calendar = { hours: [null, day, day, day, day, day, null], holidays: [{ name: 'Closed', from: '2026-12-22', to: '2026-12-22' }], offsetHours: 0 }
  // sent Monday at 06:00 UTC: eight hours on Monday, closed on Tuesday, late on Wednesday at 11:00
  assert.equal(lateAt(r, cal)!.toISOString(), '2026-12-23T11:00:00.000Z'); assert.equal(isLate(r, cal, new Date('2026-12-23T10:59:00Z')), false); assert.equal(isLate(r, cal, new Date('2026-12-23T11:00:00Z')), true)
  assert.equal(isLate(r, null, new Date('2026-12-21T16:00:00Z')), true, 'without a calendar every hour counts')
  assert.deepEqual(['12:59', '13:00', '17:00'].map(t => remindersDue(r, cal, new Date(`2026-12-21T${t}:00Z`))), [0, 1, 2]); assert.equal(remindersDue(r, null, new Date('2027-06-01T00:00:00Z')), 10, 'never more than ten')
  r.escalated = true; assert.deepEqual(who(r), ['bob', 'dan']); assert.equal(lateAt(r, cal), null)
  assert.equal(workedMs({ ...cal, offsetHours: 4 }, new Date('2026-12-21T04:00:00Z'), new Date('2026-12-21T06:00:00Z')), 3600_000, 'nine in Dubai is five in UTC')
})
