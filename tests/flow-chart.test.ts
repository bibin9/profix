import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ApprovalRule, Cond, Level, ProcDocType, Setup } from '../src/lib/process'
import { MOST_LEVELS, addLevel, addRule, changeLevel, chartOf, copyRule, did, fitsDoc, freeName, hiddenBy, levelKey, moveLevel, moveRule, newLevel, levelNo, noManager, nobodyIn, pathOf, redo, removeLevel, ruleKey, shiftLevel, stagesOf, startPast, undo, withGate } from '../src/lib/flowChart'
import { READY, answerProblem, makeReady, readyFor, startAnswers } from '../src/lib/flowReady'

/* Workflow Studio 2B (23 Dec): the chart is drawn from the approval rules and every change on it is a change of the rules. */
const L = (role: string): Level => ({ name: '', need: 'any', roles: [role], users: [] })
const R = (id: string, conditions: Cond = {}, levels = [L('finance')], gate = 'confirm', active = true): ApprovalRule => ({ id, name: id.toUpperCase(), gate, active, conditions, separate: true, levels })
const ids = (x: ApprovalRule[]) => x.map(r => r.id).join(' ')

test('chart: rules go down, approvals across, every line has a place for a new step', () => {
  const c = chartOf([R('a', {}, [L('finance'), L('owner')]), R('b')])
  assert.deepEqual(c.nodes.map(n => n.id), ['start', 'rule:a', 'level:a:0', 'level:a:1', 'go:a', 'rule:b', 'level:b:0', 'go:b', 'free'])
  assert.equal(new Set(c.nodes.map(n => `${n.x},${n.y}`)).size, c.nodes.length, 'no two steps on the same place')
  assert.deepEqual(c.edges.filter(e => e.slot?.kind === 'rule').map(e => [e.slot!.kind === 'rule' && e.slot!.at, e.label]), [[0, ''], [1, 'no'], [2, 'no']])
  assert.equal(c.edges.filter(e => e.slot?.kind === 'level').length, 5)
  assert.equal(chartOf([]).nodes.length, 2)
})
test('chart: a rule switched off is passed by, and the built-in credit question comes last', () => {
  const c = chartOf([R('a', {}, [L('finance')], 'confirm', false)], true)
  assert.equal(c.edges.find(e => e.from === 'rule:a' && e.way === 'down')!.label, 'off')
  assert.deepEqual(c.nodes.slice(-3).map(n => n.id), ['credit', 'go:credit', 'free'])
  assert.equal(c.edges.at(-1)!.slot, undefined, 'nothing goes below the built-in question')
})
test('path: down to the rule that fits and across it; down to the end when none fits; across the credit question', () => {
  const c = chartOf([R('a'), R('b', {}, [L('finance'), L('owner')])], true)
  assert.deepEqual([...pathOf(c, 'b')].filter(x => !x.includes('>')), ['start', 'rule:a', 'rule:b', 'level:b:0', 'level:b:1', 'go:b'])
  assert.deepEqual([...pathOf(c, null)].filter(x => !x.includes('>')), ['start', 'rule:a', 'rule:b', 'credit', 'free'])
  assert.deepEqual([...pathOf(c, 'credit')].filter(x => !x.includes('>')).slice(-2), ['credit', 'go:credit'])
})
test('the rules of one document change without moving those of another', () => {
  const all = [R('q1', {}, undefined, 'accept'), R('o1'), R('q2', {}, undefined, 'accept'), R('o2')]
  assert.equal(ids(withGate(all, 'confirm', [all[3]!, all[1]!])), 'q1 o2 q2 o1')
  assert.equal(ids(withGate(all, 'confirm', [all[1]!])), 'q1 o1 q2')
  assert.equal(ids(withGate(all, 'accept', [...all.filter(r => r.gate === 'accept'), R('q3', {}, undefined, 'accept')])), 'q1 o1 q2 q3 o2')
  assert.equal(ids(withGate(all, 'post', [R('p', {}, undefined, 'post')])), 'q1 o1 q2 o2 p')
  assert.equal(ids(withGate(all, 'confirm', [])), 'q1 q2')
})
test('moving rules and approvals: order, to another rule, and what is refused', () => {
  const rules = [R('a', {}, [L('x'), L('y')]), R('b', {}, [L('z')]), R('c')]
  assert.equal(ids(moveRule(rules, 'a', 2)), 'b c a'); assert.equal(ids(moveRule(rules, 'c', 0)), 'c a b'); assert.equal(ids(addRule(rules, 1, R('n'))), 'a n b c')
  const same = moveLevel(rules, { rule: 'a', at: 0 }, { rule: 'a', at: 1 })!
  assert.deepEqual(same[0]!.levels.map(l => l.roles[0]), ['y', 'x'])
  const over = moveLevel(rules, { rule: 'a', at: 1 }, { rule: 'b', at: 0 })!
  assert.deepEqual(over.map(r => r.levels.map(l => l.roles[0]).join()), ['x', 'y,z', 'finance'])
  assert.equal(moveLevel(rules, { rule: 'b', at: 0 }, { rule: 'a', at: 0 }), null, 'the last approval of a rule stays')
  assert.equal(removeLevel(rules, 'b', 0)[1]!.levels.length, 1)
  const full = [R('f', {}, Array.from({ length: MOST_LEVELS }, () => L('x'))), rules[0]!]
  assert.equal(addLevel(full, 'f', 0, newLevel())[0]!.levels.length, MOST_LEVELS)
  assert.equal(moveLevel(full, { rule: 'a', at: 0 }, { rule: 'f', at: 0 }), null)
  assert.deepEqual(rules[0]!.levels.map(l => l.roles[0]), ['x', 'y'], 'the list given is not changed')
})
test('copies get a name of their own and share nothing with the original', () => {
  assert.equal(freeName('New rule', ['new rule ', 'New rule (2)']), 'New rule (3)'); assert.equal(freeName('Free', []), 'Free')
  const a = R('a'), c = copyRule(a, 'c', ['A']); c.levels[0]!.roles.push('owner')
  assert.equal(c.name, 'A (2)'); assert.deepEqual(a.levels[0]!.roles, ['finance'])
  assert.ok(freeName('x'.repeat(80), ['x'.repeat(80)]).length <= 80)
})
test('a rule that is never reached is named; one that can be is not', () => {
  const at = (...r: ApprovalRule[]) => hiddenBy(r, r.length - 1)?.id
  assert.equal(at(R('a'), R('b', { amountFrom: 5000 })), 'a')
  assert.equal(at(R('a', { amountFrom: 5000 }), R('b', { amountFrom: 20000 })), 'a')
  assert.equal(at(R('a', { amountFrom: 20000 }), R('b', { amountFrom: 5000 })), undefined)
  assert.equal(at(R('a', { amountFrom: 1, amountTo: 10 }), R('b', { amountFrom: 5 })), undefined)
  assert.equal(at(R('a', { discountPctAbove: 5 }), R('b')), undefined)
  assert.equal(at(R('a', {}, undefined, 'confirm', false), R('b')), undefined, 'switched off')
})
test('an approval with nobody left is found', () => {
  const s = { users: [{ id: 'u1' }], groups: [{ id: 'g1', active: true, members: ['gone'] }, { id: 'g2', active: true, members: ['u1'] }] } as unknown as Setup
  const l = (p: Partial<Level>): Level => ({ ...newLevel(), ...p })
  assert.equal(nobodyIn(l({ users: ['gone'] }), s), true); assert.equal(nobodyIn(l({ groups: ['g1'] }), s), true)
  assert.equal(nobodyIn(l({ groups: ['g1', 'g2'] }), s), false); assert.equal(nobodyIn(l({ roles: ['finance'] }), s), false); assert.equal(nobodyIn(l({}), s), false)
})
test('branches without a manager are named, only where the approval asks nobody else', () => {
  const s = { branches: [{ id: 'A', name: 'Dubai', managerId: 'u1' }, { id: 'B', name: 'Sharjah', managerId: null }, { id: 'C', name: 'Ajman', managerId: null }] } as unknown as Setup
  const l: Level = { ...newLevel(), positions: ['branch_manager'] }
  assert.deepEqual(noManager(l, R('a'), s), ['Sharjah', 'Ajman']); assert.deepEqual(noManager(l, R('a'), s, 'A'), []); assert.deepEqual(noManager(l, R('a', { branchIds: ['B'] }), s), ['Sharjah'])
  assert.deepEqual(noManager({ ...l, roles: ['finance'] }, R('a'), s), []); assert.deepEqual(noManager(newLevel(), R('a'), s), [])
})
test('a rule is pasted only on a document that has what it asks', () => {
  const fields = [{ id: 'category', docs: ['sales_order', 'purchase_order'] }, { id: 'newParty', docs: ['sales_order'] }] as unknown as Setup['catalog']['fields']
  assert.equal(fitsDoc(R('a', { amountFrom: 1 }), 'journal', fields), true)
  assert.equal(fitsDoc(R('a', { discountPctAbove: 1 }), 'purchase_order', fields), false); assert.equal(fitsDoc(R('a', { itemCategories: ['x'] }), 'journal', fields), false)
  assert.equal(fitsDoc({ conditions: {}, when: { join: 'all', items: [{ field: 'newParty', op: 'yes' }] } }, 'purchase_order', fields), false)
})
test('undo and redo: typing in one box is one step, a new change ends what could be redone', () => {
  let p = startPast('a'); p = did(p, 'ab', 'name', 1000); p = did(p, 'abc', 'name', 1500); p = did(p, 'X', '', 1600)
  assert.equal(p.back.length, 2)
  p = undo(p); assert.equal(p.now, 'abc'); p = undo(p); assert.equal(p.now, 'a'); assert.equal(undo(p), p)
  p = redo(p); assert.equal(p.now, 'abc'); p = did(p, 'new'); assert.equal(p.ahead.length, 0); assert.equal(redo(p), p)
})

test('approvals at the same time: drawn as sides that come together, with room for one more under the last', () => {
  const P = (r: string): Level => ({ ...L(r), with: true })
  const rules = [R('a', {}, [L('x'), L('y'), P('z'), L('w')]), R('b')], c = chartOf(rules)
  assert.deepEqual(stagesOf(rules[0]!.levels), [[0], [1, 2], [3]]); assert.deepEqual([0, 1, 2, 3].map(i => levelNo(rules[0]!.levels, i)), ['1', '2a', '2b', '3'])
  const at = (id: string) => c.nodes.find(n => n.id === id)!
  assert.equal(at('level:a:1').x, at('level:a:2').x); assert.ok(at('level:a:2').y > at('level:a:1').y); assert.ok(at('rule:b').y > at('level:a:2').y + 100, 'the next rule makes room')
  assert.deepEqual(c.edges.filter(e => e.to === 'join:a:1').map(e => e.from), ['level:a:1', 'level:a:2']); assert.deepEqual(c.edges.filter(e => e.from === 'join:a:1').map(e => [e.to, e.slot!.at]), [['level:a:3', 3]])
  assert.deepEqual(c.edges.filter(e => e.from === 'level:a:0').map(e => !!e.slot), [true, false]); assert.equal(at('level:a:1').beside, undefined); assert.equal(at('level:a:2').beside!.at, 3)
  assert.ok(['level:a:1', 'level:a:2', 'join:a:1', 'level:a:3', 'go:a'].every(x => pathOf(c, 'a').has(x)))
  assert.equal(new Set(c.nodes.map(n => `${n.x},${n.y}`)).size, c.nodes.length)
  const full = chartOf([R('f', {}, [L('1'), P('2'), P('3'), P('4'), P('5')])]); assert.ok(full.nodes.every(n => !n.beside))
})
test('approvals at the same time: adding, removing and moving keeps who is asked with whom', () => {
  const P = (r: string): Level => ({ ...L(r), with: true })
  const say = (rs: ApprovalRule[] | null, i = 0) => rs && stagesOf(rs[i]!.levels).map(s => s.map(k => rs[i]!.levels[k]!.roles[0]).join('+')).join(' ')
  const r = [R('a', {}, [L('x'), P('y'), P('z')]), R('b', {}, [L('p'), L('q')])]
  assert.equal(say(addLevel(r, 'a', 1, L('n'))), 'x+y+z n', 'never in the middle of them'); assert.equal(say(addLevel(r, 'a', 0, P('n'))), 'n x+y+z'); assert.equal(say(addLevel(r, 'a', 3, L('n'), true)), 'x+y+z+n')
  assert.equal(say(removeLevel(r, 'a', 0)), 'y+z'); assert.equal(removeLevel(r, 'a', 0)[0]!.levels[0]!.with, undefined); assert.equal(say(removeLevel(r, 'a', 2)), 'x+y')
  assert.equal(say(shiftLevel(r, 'a', 1, -1)!.rules), 'y x+z'); assert.equal(say(shiftLevel(r, 'a', 0, 1)!.rules), 'y+z x'); assert.equal(shiftLevel(r, 'a', 0, 1)!.at, 2)
  assert.equal(say(shiftLevel(r, 'b', 0, 1)!.rules, 1), 'q p'); assert.equal(shiftLevel(r, 'b', 0, -1), null)
  const m = [R('m', {}, [L('1'), L('2'), P('3')])]
  assert.equal(say(shiftLevel(m, 'm', 0, 1)!.rules), '2+3 1'); assert.equal(say(moveLevel(m, { rule: 'm', at: 0 }, { rule: 'm', at: 2, beside: true })), '2+3+1')
  assert.equal(say(moveLevel(r, { rule: 'a', at: 0 }, { rule: 'b', at: 1, beside: true }), 1), 'p+x q'); assert.equal(say(moveLevel(r, { rule: 'a', at: 0 }, { rule: 'b', at: 1, beside: true })), 'y+z')
  assert.equal(say(changeLevel(m, 'm', 1, { with: true })), '1+2+3'); assert.equal(say(changeLevel(m, 'm', 2, { with: undefined })), '1 2 3'); assert.equal(changeLevel(m, 'm', 0, { with: true })[0]!.levels[0]!.with, undefined)
})

const setup = { roles: [{ id: 'finance' }, { id: 'owner' }], branches: [{ id: 'BR-1' }] } as unknown as Setup
test('every ready-made approval makes complete rules with what its form starts with', () => {
  for (const r of READY) {
    const a = startAnswers(r, setup); assert.equal(answerProblem(r, a), '', r.id)
    let n = 0
    const doc: ProcDocType = r.docs === 'all' ? r.flow === 'purchase' ? 'purchase_order' : 'sales_order' : r.docs[0]!
    const made = makeReady(r, a, doc, d => `gate-${d}`, [], () => `n${++n}`)
    assert.ok(made.length, r.id)
    for (const m of made) assert.ok(m.name.length <= 80 && m.separate && m.levels.every(l => l.roles.length || l.positions?.length), r.id)
    assert.equal(made.some((_, i) => hiddenBy(made, i)), false, `${r.id}: no rule hides another`)
  }
})
test('ready-made: what fits each document, names, late hours, and what is asked again', () => {
  const at = (d: ProcDocType, f: Parameters<typeof readyFor>[1]) => readyFor(d, f).map(r => r.id)
  assert.ok(at('sales_order', 'sales').includes('credit') && !at('quotation', 'sales').includes('credit') && at('quotation', 'sales').includes('o2c'))
  assert.ok(at('grn', 'purchase').includes('p2p') && !at('grn', 'purchase').includes('discount'))
  const amount = READY.find(r => r.id === 'amount')!, a = startAnswers(amount, setup)
  assert.match(answerProblem(amount, { ...a, big: '100' }), /larger/); assert.match(answerProblem(amount, { ...a, from: 'abc' }), /number/); assert.match(answerProblem(amount, { ...a, w1: '' }), /Choose/); assert.match(answerProblem(amount, { ...a, hours: '-1' }), /number/)
  const made = makeReady(amount, { ...a, hours: '4' }, 'journal', () => 'post', ['Above AED 5,000'], () => 'x')
  assert.deepEqual(made.map(m => m.name), ['Above AED 20,000', 'Above AED 5,000 (2)']); assert.equal(made[0]!.levels[1]!.escalateAfterHours, 4)
  assert.equal(levelKey('a', 1) + ruleKey('a'), 'level:a:1rule:a')
})
test('claims, leave and purchase requests: their own ready-made approvals, and no amount asked of a leave request', () => {
  const at = (d: ProcDocType, f: Parameters<typeof readyFor>[1]) => readyFor(d, f).map(r => r.id)
  assert.ok(at('leave', 'books').includes('longleave') && !at('leave', 'books').includes('amount') && !at('leave', 'books').includes('claim'))
  assert.ok(at('expense_claim', 'books').includes('claim') && at('expense_claim', 'books').includes('amount')); assert.ok(at('material_request', 'purchase').includes('request') && !at('purchase_order', 'purchase').includes('request'))
  const long = READY.find(r => r.id === 'longleave')!, made = makeReady(long, startAnswers(long, setup), 'leave', () => 'leave.submit', [], () => 'x')[0]!
  assert.deepEqual([made.name, made.gate, made.when, made.levels[0]!.positions], ['Leave over 5 days', 'leave.submit', { join: 'all', items: [{ field: 'leaveDays', op: 'gt', value: 5 }] }, ['reporting_manager']])
  const fields = [{ id: 'leaveDays', docs: ['leave'] }] as unknown as Setup['catalog']['fields']
  assert.equal(fitsDoc(made, 'leave', fields), true); assert.equal(fitsDoc(made, 'expense_claim', fields), false); assert.equal(fitsDoc(R('a', { amountFrom: 5 }), 'leave', fields), false); assert.equal(fitsDoc(R('a', { amountFrom: 5 }), 'expense_claim', fields), true)
})

test('payroll: its own ready-made approval, nothing about a branch, and the Owner in place of a branch manager', () => {
  const at = readyFor('payroll', 'books').map(r => r.id)
  assert.ok(at.includes('payroll') && at.includes('one') && at.includes('amount') && !at.includes('branch') && !at.includes('claim')); assert.ok(readyFor('journal', 'books').some(r => r.id === 'branch'))
  assert.equal(startAnswers(READY.find(r => r.id === 'one')!, setup, 'payroll').w1, 'r:owner'); assert.equal(startAnswers(READY.find(r => r.id === 'one')!, setup, 'journal').w1, 'p:branch_manager')
  const r = R('a'); assert.equal(fitsDoc(r, 'payroll', []), true); assert.equal(fitsDoc({ ...r, conditions: { branchIds: ['b'] } }, 'payroll', []), false)
  assert.equal(fitsDoc({ ...r, levels: [{ ...newLevel(), positions: ['branch_manager'] }] }, 'payroll', []), false); assert.equal(fitsDoc({ ...r, levels: [{ ...newLevel(), positions: ['branch_manager'] }] }, 'journal', []), true)
})
