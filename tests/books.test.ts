import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex, invoiceBalance } from '../src/lib/engine'
import { journalFor, trialBalance } from '../src/lib/accounting'
import { applyAdvance, bankRules, bookByRule, invoicesForAdvance, isDue, nextDate, receiveAdvance, recurring, refundAdvance, retLeft, ruleFor, runDue, saveRecurring, saveRule, setRecurStatus, skipNext } from '../src/lib/books'
import { lateShipment, markDelivered, packDelivery, packages, shipPackage, toPack, unpack } from '../src/lib/shipping'
import { assignOwner, copyTargets, forecast, leadScore, monthsFrom, saveRouting, setTarget } from '../src/lib/crmplus'
import { leads, saveLead } from '../src/lib/crm'
import { addDays, today } from '../src/lib/util'

const T = today()
const tbOk = (d: ReturnType<typeof seedData>) => { const i = buildIndex(d); const tb = trialBalance(i, journalFor(i), addDays(T, 400)); const dr = tb.rows.reduce((s, r) => s + r.debit, 0), cr = tb.rows.reduce((s, r) => s + r.credit, 0); return Math.abs(dr - cr) < 0.05 }

test('recurring: month-end safe dates, validation, run due once per date, skip, pause', () => {
  assert.equal(nextDate('2026-01-31', 'Monthly'), '2026-02-28')
  assert.equal(nextDate('2026-01-15', 'Quarterly'), '2026-04-15')
  const d = seedData()
  assert.ok(recurring(d).length >= 4, 'seeded profiles')
  assert.throws(() => saveRecurring(d, { name: '', kind: 'bill', frequency: 'Monthly', start: T }, 'u1'), /name/)
  assert.throws(() => saveRecurring(d, { name: 'x', kind: 'journal', frequency: 'Monthly', start: T, journal: [{ account: '6700', debit: 10, credit: 0 }, { account: '1450', debit: 0, credit: 9 }] }, 'u1'), /equal/)
  const start = addDays(T, -40) > (d.company.lockDate ?? '') ? addDays(T, -40) : addDays(d.company.lockDate!, 1)
  const p = saveRecurring(d, { name: 'Test AMC', kind: 'invoice', frequency: 'Monthly', start, customerId: d.customers.find(c => !c.internal && c.id !== 'c-walkin')!.id, lines: [{ description: 'Monthly visit', qty: 1, price: 1000 }] }, 'u1')
  assert.ok(isDue(p, T))
  const before = d.invoices.length
  runDue(d, 'u1', T, p.id)
  const made = d.invoices.length - before
  assert.ok(made >= 1 && made <= 2, `created ${made}`)
  assert.equal(p.created.length, made)
  assert.ok(p.nextRun > T && !isDue(p, T))
  assert.throws(() => runDue(d, 'u1', T, p.id), /Nothing is due/)
  const nr = p.nextRun; skipNext(d, p.id, 'u1'); assert.ok(p.nextRun > nr)
  setRecurStatus(d, p.id, 'Paused', 'u1'); assert.ok(!isDue(p, addDays(T, 400)))
  assert.ok(tbOk(d))
})

test('customer advance: liability until applied, apply to invoice, refund the rest', () => {
  const d = seedData()
  const inv = d.invoices.find(i => invoiceBalance(i) > 500 && !i.fx)!
  assert.throws(() => receiveAdvance(d, { customerId: inv.customerId, amount: 0, bankAccount: '1110' }, 'u1'), /amount/)
  const a = receiveAdvance(d, { customerId: inv.customerId, amount: 1000, bankAccount: '1110', ref: 'TT-1' }, 'u1')
  assert.ok(invoicesForAdvance(d, a).some(i => i.id === inv.id))
  const bal = invoiceBalance(inv)
  applyAdvance(d, a.id, inv.id, 400, 'u1')
  assert.equal(Math.round((bal - invoiceBalance(inv)) * 100), 40000)
  assert.equal(retLeft(a), 600)
  assert.throws(() => applyAdvance(d, a.id, inv.id, 700, 'u1'), /left/)
  assert.throws(() => refundAdvance(d, a.id, { amount: 100, bankAccount: '1110', reason: '' }, 'u1'), /why/)
  refundAdvance(d, a.id, { amount: 600, bankAccount: '1110', reason: 'Order cancelled' }, 'u1')
  assert.equal(retLeft(a), 0)
  const i = buildIndex(d)
  const liab = journalFor(i).flatMap(e => e.lines).filter(l => l.account === '2170' && i.data.customerAdvances!.some(() => true))
  assert.ok(liab.length > 0)
  assert.ok(tbOk(d))
})

test('bank rules: match by words and direction, book with VAT split', () => {
  const d = seedData()
  assert.equal(ruleFor(d, 'DD DEWA 2003114 NOV', -1890)?.account, '6300')
  assert.equal(ruleFor(d, 'DD DEWA 2003114 NOV', 1890), undefined, 'money out rule does not match money in')
  assert.throws(() => saveRule(d, { name: 'x', contains: '', direction: 'Money out', account: '6100', vat: false }, 'u1'), /words/i)
  const r = saveRule(d, { name: 'Salik', contains: 'SALIK, RTA', direction: 'Money out', account: '6200', vat: false }, 'u1')
  assert.equal(bankRules(d).at(-1)?.id, r.id)
  assert.equal(ruleFor(d, 'POS RTA SALIK TOPUP', -200)?.id, r.id)
  const n = (d.journals ?? []).length
  bookByRule(d, ruleFor(d, 'ENOC 1023 AL QUOZ', -735)!, { date: T, narrative: 'ENOC 1023 AL QUOZ', amount: -735 }, '1110')
  assert.equal((d.journals ?? []).length, n + 1)
  const j = d.journals!.at(-1)!
  assert.ok(j.lines.some(l => l.account === '1410'), 'input VAT split out')
  assert.ok(tbOk(d))
})

test('packages: pack, ship (courier needs tracking), deliver, late, unpack', () => {
  const d = seedData()
  assert.ok(packages(d).some(p => p.status === 'Delivered') && packages(d).some(p => lateShipment(p, T)))
  const q = toPack(d)[0]
  assert.ok(q, 'a delivery waiting to be packed')
  assert.throws(() => packDelivery(d, { deliveryId: q.del.id, boxes: 0, weightKg: 5 }, 'u1'), /boxes/)
  const pk = packDelivery(d, { deliveryId: q.del.id, boxes: 2, weightKg: 12.5, date: q.del.date > T ? q.del.date : T }, 'u1')
  assert.throws(() => packDelivery(d, { deliveryId: q.del.id, boxes: 1, weightKg: 5 }, 'u1'), /already packed/)
  assert.ok(!toPack(d).some(x => x.del.id === q.del.id))
  assert.throws(() => markDelivered(d, pk.id, { receivedBy: 'x' }, 'u1'), /Ship/)
  assert.throws(() => shipPackage(d, pk.id, { carrier: 'Aramex' }, 'u1'), /tracking/)
  shipPackage(d, pk.id, { carrier: 'Aramex', tracking: '345299', expected: pk.date, date: pk.date }, 'u1')
  assert.throws(() => unpack(d, pk.id, 'u1'), /cannot be unpacked/)
  assert.ok(lateShipment(pk, addDays(pk.date, 1)))
  markDelivered(d, pk.id, { receivedBy: 'Store keeper', date: pk.date }, 'u1')
  assert.equal(pk.status, 'Delivered')
})

test('forecast, targets, lead scoring and assignment rules', () => {
  const d = seedData()
  const m = T.slice(0, 7)
  const rows = forecast(d, m)
  assert.ok(rows.length >= 3 && rows.some(r => r.target > 0))
  for (const r of rows) assert.ok(r.best >= r.commit && r.gap >= 0)
  setTarget(d, 'Aisha', m, 99000, 'u1')
  assert.equal(forecast(d, m).find(r => r.owner === 'Aisha')!.target, 99000)
  const far = monthsFrom(m, 8).slice(6)
  assert.ok(copyTargets(d, m, far, 'u1') > 0)
  assert.equal(copyTargets(d, m, far, 'u1'), 0, 'months with targets keep theirs')
  for (const l of leads(d)) { const s = leadScore(d, l); assert.ok(s.score >= 0 && s.score <= 100 && 'ABCD'.includes(s.grade)) }
  const hot = leads(d).find(l => l.rating === 'Hot')!, cold = leads(d).find(l => l.rating === 'Cold')
  if (cold) assert.ok(leadScore(d, hot).parts.some(p => p.label.startsWith('Rated Hot')))
  saveRouting(d, { mode: 'by-city', owners: ['Aisha', 'Rohan'], cityOwners: { 'Abu Dhabi': 'Fatima' } }, 'u1')
  const at = (city: string) => ({ city, source: 'Website', estValue: 1000 })
  assert.equal(assignOwner(d, at('abu dhabi'))?.owner, 'Fatima')
  const a = assignOwner(d, at('Dubai'))!.owner, b = assignOwner(d, at('Dubai'))!.owner
  assert.notEqual(a, b, 'round robin moves on')
  const l = saveLead(d, { name: 'Test Person', company: 'Test Co', email: 'tp@example.com', phone: '+971500000001', city: 'Abu Dhabi', source: 'Website', rating: 'Warm', owner: '', estValue: 10000 }, 'u1')
  assert.equal(l.owner, 'Fatima')
  assert.ok(l.assignedBy)
  // CRM stage 2a: rules come first, from the top, and their people take turns; a save that names none keeps them
  const rule = (id: string, more: object) => ({ id, name: id, sources: [], industries: [], cities: [], branchIds: [], owners: ['Layla'], ...more })
  saveRouting(d, { mode: 'by-city', owners: ['Aisha', 'Rohan'], cityOwners: { 'Abu Dhabi': 'Fatima' }, rules: [rule('Big', { minValue: 50000 }), rule('Fair', { sources: ['Exhibition'], cities: ['sharjah'], owners: ['Rohan', 'Aisha'] })] }, 'u1')
  const fair = { source: 'Exhibition', city: 'Sharjah', estValue: 10 }
  assert.deepEqual([assignOwner(d, fair)!.owner, assignOwner(d, fair)!.owner, assignOwner(d, fair)!.owner, assignOwner(d, { ...fair, estValue: 50000 })!.owner, assignOwner(d, at('Abu Dhabi'))!.owner], ['Rohan', 'Aisha', 'Rohan', 'Layla', 'Fatima'])
  saveRouting(d, { mode: 'manual', owners: [], cityOwners: {} }, 'u1'); assert.equal(assignOwner(d, fair)!.owner, 'Aisha'); assert.equal(assignOwner(d, at('Dubai')), null)
  assert.throws(() => saveRouting(d, { mode: 'round-robin', owners: [], cityOwners: {} }, 'u1'), /salesperson/)
})
