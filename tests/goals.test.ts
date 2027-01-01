import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { goalLines, goalRow, periodChoices, periodLabel, periodRange, periodStart, removeGoal, rollUp, saveGoal, type GoalIn, type GoalTeam } from '../src/lib/goals'
import { forecast } from '../src/lib/crmplus'
import { salesFacts } from '../src/lib/salesperf'
import { round2, today } from '../src/lib/util'

/* CRM stage 2b: targets by person, team, branch and company. */
// the sample sales are of the last weeks: early in a year, its first days hold none of them, so the year just ended is measured
const NOW = today(), T = NOW.slice(5) < '03-01' ? `${Number(NOW.slice(0, 4)) - 1}-12-31` : NOW, Y = `${T.slice(0, 4)}-01`
const goal = (x: Partial<GoalIn>): GoalIn => ({ scope: 'company', scopeId: '', metric: 'revenue', period: 'year', starts: Y, sku: '', category: '', amount: 1000, ...x })
const total = (xs: { amount: number }[]) => round2(xs.reduce((s, x) => s + x.amount, 0))

test('periods: the quarter and year a month is in, their days, and what can be chosen', () => {
  assert.equal(periodStart('quarter', '2026-12'), '2026-10'); assert.equal(periodStart('year', '2026-12'), '2026-01'); assert.deepEqual(periodRange('quarter', '2026-01'), { from: '2026-01-01', to: '2026-03-31' }); assert.equal(periodRange('month', '2028-02').to, '2028-02-29')
  assert.equal(periodLabel('quarter', '2026-10'), 'Q4 2026'); assert.deepEqual(periodChoices('quarter', '2026-11-05').slice(0, 3), ['2026-07', '2026-10', '2027-01'])
})
test('achieved is the sum of its documents, agrees with Sales Performance, and people, branches and teams add up', () => {
  const idx = buildIndex(seedData()), d = idx.data, all = goalLines(idx, goal({}))
  const facts = salesFacts(idx, `${Y}-01`, T); assert.ok(all.length > 0); assert.equal(total(all), round2(facts.reduce((s, f) => s + f.net, 0)))
  assert.equal(total(goalLines(idx, goal({ metric: 'profit' }))), round2(facts.reduce((s, f) => s + f.margin, 0)))
  for (const metric of ['revenue', 'collections', 'new_customers', 'quantity'] as const) {
    const whole = total(goalLines(idx, goal({ metric })))
    assert.equal(round2(d.branches.reduce((s, b) => s + total(goalLines(idx, goal({ metric, scope: 'branch', scopeId: b.id }))), 0)), whole, `${metric} by branch`)
  }
  const [a, b] = d.salesmen!, person = (id: string) => total(goalLines(idx, goal({ scope: 'person', scopeId: id })))
  assert.equal(total(goalLines(idx, { ...goal({ scope: 'team', scopeId: 't' }), members: [a!.id, b!.id] })), round2(person(a!.id) + person(b!.id)))
  const cat = d.items.find(i => all.length && d.invoices.some(v => v.lines?.some(l => l.sku === i.sku)))!
  const one = total(goalLines(idx, goal({ metric: 'quantity', sku: cat.sku }))); assert.ok(one > 0 && one <= total(goalLines(idx, goal({ metric: 'quantity', category: cat.category }))))
})
test('on track is measured against the days gone by; a period to come has not started', () => {
  const idx = buildIndex(seedData()), got = total(goalLines(idx, goal({}))), r = (amount: number, x: Partial<GoalIn> = {}, asOf = T) => goalRow(idx, { ...goal({ amount, ...x }), id: 'g', name: '' }, asOf)
  assert.equal(r(got).pace, 'Achieved'); assert.equal(r(got * 1000).pace, 'Behind'); assert.equal(r(got * 1000, {}, `${T.slice(0, 4)}-12-31`).gone, 1)
  const next = `${Number(T.slice(0, 4)) + 1}-01`; assert.deepEqual([r(5, { starts: next }).pace, r(5, { starts: next }).achieved], ['Not started', 0]); assert.equal(r(got * 1000, {}, `${next}-05`).pace, 'Missed')
})
test('one target for the same measure and period; a person\'s month of sales is set elsewhere', () => {
  const d = seedData(), p = d.salesmen![0]!.id
  saveGoal(d, goal({}), 'u1'); assert.throws(() => saveGoal(d, goal({ amount: 5 }), 'u1'), /already a target/); assert.throws(() => saveGoal(d, goal({ scope: 'person', scopeId: p, period: 'month', starts: T.slice(0, 7) }), 'u1'), /Set targets/); assert.throws(() => saveGoal(d, goal({ amount: 0, metric: 'profit' }), 'u1'), /above zero/)
  const id = d.salesGoals![0]!.id; saveGoal(d, goal({ amount: 7 }), 'u1', id); assert.equal(d.salesGoals![0]!.amount, 7); removeGoal(d, id, 'u1'); assert.equal(d.salesGoals!.length, 0)
})
test('the forecast by branch and by team holds the same deals as by salesperson', () => {
  const d = seedData(), m = T.slice(0, 7), rows = forecast(d, m), sum = (rs: { won: number; best: number; target: number }[], k: 'won' | 'best' | 'target') => round2(rs.reduce((s, r) => s + r[k], 0))
  const teams: GoalTeam[] = [{ id: 't1', name: 'One', members: [d.salesmen!.find(s => s.name.startsWith(rows[0]!.owner))?.id ?? 'x'] }]
  for (const by of ['branch', 'team'] as const) { const g = rollUp(d, m, by, teams); assert.equal(sum(g, 'won'), sum(rows, 'won'), by); assert.equal(sum(g, 'best'), sum(rows, 'best'), by); assert.equal(sum(g, 'target'), sum(rows, 'target'), by) }
})
