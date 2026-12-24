import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { activities, cancelActivity, completeActivity, leads, nextRepeat, saveActivity, saveLead } from '../src/lib/crm'
import { chaseWhy, myWork } from '../src/lib/myWork'
import { addMonths, monthDays, weekStart } from '../src/lib/calendar'
import { addDays, today } from '../src/lib/util'

/* CRM stage 1: repeating activities in the demo, the calendar's dates and the My Work lists. */
const me = { id: 'u4', name: 'Aisha Karim' }, cust = { kind: 'customer' as const, id: 'c1' }

test('a repeating activity makes the next one when done, skips one date, and stops', () => {
  const d = seedData(), sub = 'Weekly stock call'
  const open = () => activities(d).filter(a => a.subject === sub && a.status === 'Open')
  const first = saveActivity(d, { type: 'Call', subject: sub, due: today(), owner: 'Aisha', priority: 'Normal', related: cust, repeat: 'Weekly', repeatUntil: addDays(today(), 15) }, 'u4')
  completeActivity(d, first.id, 'Ordered', 'u4')
  assert.deepEqual(open().map(a => [a.due, a.repeatFrom]), [[addDays(today(), 7), today()]])
  cancelActivity(d, open()[0].id, 'u4', true)
  assert.equal(open()[0].due, addDays(today(), 14))
  completeActivity(d, open()[0].id, 'Ordered', 'u4'); assert.equal(open().length, 0, 'nothing after its last date')
  const other = saveActivity(d, { type: 'Email', subject: sub, due: today(), owner: 'Aisha', priority: 'Normal', related: cust, repeat: 'Daily' }, 'u4')
  cancelActivity(d, other.id, 'u4'); assert.equal(open().length, 0)
  assert.equal(nextRepeat('2027-01-31', 'Monthly', '2027-01-31', '2027-01-31'), '2027-02-28')
  assert.throws(() => saveActivity(d, { type: 'Task', subject: sub, due: today(), owner: 'Aisha', priority: 'Normal', related: cust, repeat: 'Daily', repeatUntil: addDays(today(), -1) }, 'u4'), /last date/)
})
test('a visit keeps its place and an email has no minutes', () => {
  const d = seedData()
  const v = saveActivity(d, { type: 'Visit', subject: 'Measure', due: today(), owner: 'Aisha', priority: 'Normal', related: cust, location: 'Al Quoz', minutes: 60 }, 'u4')
  assert.equal(v.location, 'Al Quoz'); assert.equal(v.minutes, 60)
  const e = saveActivity(d, { type: 'Email', subject: 'Offer', due: today(), owner: 'Aisha', priority: 'Normal', related: cust, minutes: 5, direction: 'Outbound' }, 'u4')
  assert.equal(e.minutes, undefined); assert.equal(e.direction, 'Outbound')
})
test('my work: only mine, a lead leaves the list once something is booked, a late deal says why', () => {
  const d = seedData()
  const l = saveLead(d, { name: 'New person', company: '', email: '', phone: '0501112223', city: 'Dubai', source: 'Website', rating: 'Warm', owner: 'Aisha', estValue: 0 }, 'u4')
  assert.ok(myWork(d, me).leads.some(x => x.id === l.id)); assert.ok(!myWork(d, { id: 'zz', name: 'Nobody' }).leads.length)
  saveActivity(d, { type: 'Call', subject: 'Intro', due: addDays(today(), 7), owner: 'Aisha', priority: 'Normal', related: { kind: 'lead', id: l.id } }, 'u4')
  const w = myWork(d, me); assert.ok(!w.leads.some(x => x.id === leads(d).find(y => y.id === l.id)!.id)); assert.ok(w.week.some(a => a.subject === 'Intro'))
  const deal = d.deals.find(x => x.stage !== 'Won' && x.stage !== 'Lost')!
  deal.expectedClose = addDays(today(), -1)
  assert.equal(chaseWhy(d, deal)[0].text, 'Past its close date')
  deal.stage = 'Won'; assert.deepEqual(chaseWhy(d, deal), [])
})
test('the calendar draws whole weeks from Monday, and moves by month without skipping a short one', () => {
  assert.equal(weekStart('2027-01-03'), '2026-12-28'); assert.equal(weekStart('2026-12-28'), '2026-12-28')
  const m = monthDays('2027-02-10'); assert.equal(m[0], '2027-02-01'); assert.equal(m.length, 28)
  const j = monthDays('2027-01-15'); assert.equal(j[0], '2026-12-28'); assert.equal(j.at(-1), '2027-01-31'); assert.equal(j.length % 7, 0)
  assert.equal(addMonths('2027-01-31', 1), '2027-02-28'); assert.equal(addMonths('2027-01-15', -1), '2026-12-15')
})
test('demo: a revised quotation keeps its lines, closes the old one and takes the enquiry along', async () => {
  const { acceptQuote, reviseQuote } = await import('../src/lib/engine')
  const d = seedData(), q = d.quotations.find(x => x.status === 'Sent')!
  const n = reviseQuote(d, q.id, 'u4')
  assert.equal(n.no, `${q.no}-R1`); assert.equal(n.status, 'Draft'); assert.equal(q.status, 'Revised'); assert.deepEqual(n.lines, q.lines)
  assert.throws(() => acceptQuote(d, q.id)); assert.throws(() => reviseQuote(d, q.id, 'u4'), /cannot be revised/)
  n.status = 'Sent'; const m = reviseQuote(d, n.id, 'u4'); assert.equal(m.no, `${q.no}-R2`); assert.equal(q.versions!.length, 3)
  if (q.enquiryId) assert.equal(d.enquiries.find(e => e.id === q.enquiryId)!.quoteId, m.id)
})
