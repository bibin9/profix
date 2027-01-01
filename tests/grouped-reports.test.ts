import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SPLITS, dimsOf, margin, measure, narrow, rowsOf, splitCols, splitNet, type Fact } from '../src/reports/grouped/groupRows'
import { round2 } from '../src/lib/util'

let n = 0
const fact = (p: Partial<Fact>): Fact => ({ id: `l${++n}`, docId: 'd1', doc: 'INV-1', open: null, ret: false, kind: 'Invoice', date: '2026-01-10', partyId: 'c1', party: 'Alpha', partyType: 'Retail', partyDept: '', country: 'AE', personId: 'p1', person: 'Omar',
  branchId: 'b1', branch: 'Dubai', sku: 'S1', item: 'Bolt', category: 'Hardware', itemDept: '', brand: '', uom: 'pcs', channel: '', qty: 2, discount: 0, net: 100, vat: 5, cost: 60, x: { segment: 'Contractor', slab: 'A', region: 'Dubai', area: 'Al Quoz', sgroup: 'Fixings', mode: 'Cash' }, ...p })
const facts = [fact({}), fact({ sku: 'S2', item: 'Nut', qty: 2.5, net: 33.33, vat: 1.67, cost: null }), fact({ docId: 'd2', doc: 'INV-2', date: '2026-04-02', partyId: 'c2', party: 'Beta', branchId: 'b2', branch: 'Sharjah', net: 500, vat: 25, cost: 300 }),
  fact({ docId: 'r1', doc: 'SRN-1', ret: true, date: '2026-04-05', qty: -1, net: -50, vat: -2.5, cost: -30 })]

test('returns are taken off, and a line not costed yet does not count in the margin', () => {
  const m = measure(facts)
  assert.deepEqual([m.lines, m.docs, m.qty, m.net, m.vat, m.total], [4, 3, 5.5, 583.33, 29.17, 612.5])
  assert.equal(m.uncosted, 1); assert.equal(m.gp, 220); assert.equal(margin(m), 220 / 550)
  assert.equal(margin(measure([facts[3]!])), null)
})
test('every way to group and split adds up to the same total', () => {
  for (const by of dimsOf('sales')) for (const then of ['', ...dimsOf('sales')] as const) for (const split of SPLITS) {
    const top = rowsOf(facts, { by, then, split, show: 'sum', all: false }).filter(r => r.kind === 'group' && r.level === 0)
    assert.equal(round2(top.reduce((s, r) => s + measure(r.facts).net, 0)), 583.33, `${by} ${then}`)
    if (split) assert.equal(round2(splitNet(facts, split, splitCols(facts, split)).reduce((s, x) => s + x, 0)), 583.33, split)
  }
})
test('months without sales keep their column', () => assert.deepEqual(splitCols(facts, 'month').map(c => c.key), ['2026-01', '2026-02', '2026-03', '2026-04']))
test('an open group shows its documents and then its total; folded it is one row', () => {
  const ask = { by: 'party', then: '', split: '', show: 'doc' } as const
  const open = rowsOf(facts, { ...ask, all: true }), a = open.filter(r => r.id.includes('c1'))
  assert.deepEqual(a.map(r => r.kind), ['group', 'doc', 'doc', 'total'])
  assert.deepEqual(rowsOf(facts, { ...ask, all: false }).map(r => r.kind), ['group', 'group'])
})
test('filters: returns left out or alone, and the search looks anywhere in the name', () => {
  assert.equal(narrow(facts, { returns: 'out' }).length, 3); assert.equal(narrow(facts, { returns: 'only' }).length, 1)
  assert.equal(narrow(facts, { find: 'eta' }, ['party']).length, 1); assert.equal(narrow(facts, { branch: 'b1' }).length, 3)
})
