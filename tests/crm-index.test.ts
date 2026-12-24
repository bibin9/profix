import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { activitiesFor, activities, cancelActivity, crmSummary, leads, relatedLabel, saveActivity, saveLead } from '../src/lib/crm'
import { leadScore } from '../src/lib/crmplus'
import { isShown } from '../src/lib/crmIndex'
import { mergeRows } from '../src/lib/keptBooks'
import { addDays, today } from '../src/lib/util'

const plain = () => structuredClone(seedData())
test('lookups in the shown books give what reading the whole list gives', () => {
  const draft = plain(), d = structuredClone(draft); buildIndex(d)
  assert.ok(isShown(d) && !isShown(draft))
  for (const l of leads(draft)) {
    assert.deepEqual(activitiesFor(d, 'lead', l.id), activitiesFor(draft, 'lead', l.id))
    assert.deepEqual(leadScore(d, leads(d).find(x => x.id === l.id)!), leadScore(draft, l))
  }
  for (const x of draft.deals) assert.deepEqual(activitiesFor(d, 'deal', x.id), activitiesFor(draft, 'deal', x.id))
  for (const c of draft.customers) assert.deepEqual(activitiesFor(d, 'customer', c.id), activitiesFor(draft, 'customer', c.id))
  for (const a of activities(draft)) assert.equal(relatedLabel(d, a.related), relatedLabel(draft, a.related))
  assert.deepEqual(crmSummary(d), crmSummary(draft))
})
test('a customer gathers its deals\' and leads\' activities in the list\'s order, each once', () => {
  const d = plain(), c = d.customers.find(x => d.deals.some(y => y.customerId === x.id))!, deal = d.deals.find(x => x.customerId === c.id)!
  for (const [kind, id] of [['deal', deal.id], ['customer', c.id], ['deal', deal.id]] as const) saveActivity(d, { type: 'Task', subject: `${kind}`, due: today(), owner: 'Aisha', priority: 'Normal', related: { kind, id }, notes: '', location: '' } as never, 'u1')
  const want = activitiesFor(d, 'customer', c.id).map(a => a.id)
  buildIndex(d)
  assert.deepEqual(activitiesFor(d, 'customer', c.id).map(a => a.id), want)
  assert.equal(new Set(want).size, want.length)
})
test('a draft being changed is never read from what was kept', () => {
  const d = plain(); buildIndex(d)
  const draft = structuredClone(d), l = leads(draft)[0]
  const n = activitiesFor(draft, 'lead', l.id).length
  const a = saveActivity(draft, { type: 'Task', subject: 'New', due: today(), owner: 'Aisha', priority: 'Normal', related: { kind: 'lead', id: l.id }, notes: '', location: '' } as never, 'u1')
  assert.equal(activitiesFor(draft, 'lead', l.id).length, n + 1)
  cancelActivity(draft, a.id, 'u1')
  buildIndex(draft)
  assert.equal(activitiesFor(draft, 'lead', l.id).find(x => x.id === a.id)!.status, 'Cancelled')
  assert.equal(activitiesFor(d, 'lead', l.id).length, n)
})
test('50,000 leads with 100,000 activities are scored within a few seconds', () => {
  const d = plain(), base = saveLead(d, { name: 'Base', company: 'Base', designation: '', city: 'Dubai', industry: 'Retail', source: 'Website', owner: 'Aisha', rating: 'Warm', phone: '', email: 'base@base.example', estValue: 100, notes: '' } as never, 'u1')
  const act = activities(d)[0]
  d.leads = Array.from({ length: 50000 }, (_, i) => ({ ...base, id: `L${i}`, no: `L-${i}` }))
  d.activities = Array.from({ length: 100000 }, (_, i) => ({ ...act, id: `A${i}`, no: `A-${i}`, related: { kind: 'lead' as const, id: `L${i % 50000}` }, due: addDays(today(), (i % 9) - 4) }))
  buildIndex(d)
  const t = Date.now()
  for (const l of leads(d)) leadScore(d, l)
  crmSummary(d)
  assert.ok(Date.now() - t < 8000, `${Date.now() - t} ms`)
})
test('rows written since are put into the list held; a count that does not agree asks for the whole list', () => {
  const held = [{ id: 'a', version: 1, d: 1 }, { id: 'b', version: 2, d: 3 }], by = (x: { d: number }, y: { d: number }) => x.d - y.d
  assert.deepEqual(mergeRows(held, { rows: [], total: 2, parts: 3 }, by), held)
  assert.deepEqual(mergeRows(held, { rows: [{ id: 'c', version: 1, d: 2 }, { id: 'a', version: 2, d: 4 }], total: 3, parts: 5 }, by)!.map(x => x.id), ['c', 'b', 'a'])
  assert.equal(mergeRows(held, { rows: [], total: 1, parts: 1 }, by), null)
  assert.equal(mergeRows(held, { rows: [], total: 2, parts: 4 }, by), null)
  assert.equal(mergeRows(held, { rows: [], total: -1, parts: -1 }, by), null)
})
