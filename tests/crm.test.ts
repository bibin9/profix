import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex, createDeal, convertDeal, invoiceBalance, moveDeal, dealValue } from '../src/lib/engine'
import { journalFor, receiveFromCustomer, trialBalance, ACC } from '../src/lib/accounting'
import { postOpeningBalances } from '../src/lib/tax'
import { activities, activitiesFor, activityBucket, completeActivity, convertLead, crmSummary, leads, loseDeal, quoteDeal, saveActivity, saveLead, setLeadStatus } from '../src/lib/crm'
import { addCompoundUnit, addUnit, compoundUnits, packSizes, resolveFactor } from '../src/lib/units'
import { TRANSACTIONS } from '../src/lib/transactions'
import { addDays, today } from '../src/lib/util'

const tbBalanced = (d: ReturnType<typeof seedData>) => { const tb = trialBalance(buildIndex(d), journalFor(buildIndex(d)), today()); const dr = tb.rows.reduce((s, r) => s + r.debit, 0), cr = tb.rows.reduce((s, r) => s + r.credit, 0); return Math.abs(dr - cr) < 0.05 }

test('CRM sample data: leads in every status, activities overdue, today and done', () => {
  const d = seedData()
  const st = new Set(leads(d).map(l => l.status))
  for (const s of ['New', 'Contacted', 'Qualified', 'Unqualified', 'Converted']) assert.ok(st.has(s as never), s)
  const b = new Set(activities(d).map(a => activityBucket(a)))
  for (const s of ['Overdue', 'Today', 'Upcoming', 'Done']) assert.ok(b.has(s), s)
  const s = crmSummary(d)
  assert.ok(s.openLeads > 0 && s.bySource.length > 3 && s.byOwner.length >= 3)
})

test('lead: validation, duplicate email, status, conversion with deal; activities move with it', () => {
  const d = seedData()
  assert.throws(() => saveLead(d, { name: '', company: 'X', email: 'a@b.co', phone: '', city: 'Dubai', source: 'Website', rating: 'Hot', owner: 'Aisha', estValue: 0 }, 'u4'), /name/)
  assert.throws(() => saveLead(d, { name: 'A', company: 'X', email: '', phone: '', city: 'Dubai', source: 'Website', rating: 'Hot', owner: 'Aisha', estValue: 0 }, 'u4'), /email or a phone/)
  const l = saveLead(d, { name: 'Test Person', company: 'Test Towers LLC', email: 'test@towers.example', phone: '+971 50 000 0000', city: 'Dubai', source: 'Website', rating: 'Hot', owner: 'Aisha', estValue: 25000 }, 'u4')
  assert.equal(l.status, 'New')
  assert.throws(() => saveLead(d, { name: 'Other', company: '', email: 'TEST@towers.example', phone: '', city: 'Dubai', source: 'Website', rating: 'Hot', owner: 'Aisha', estValue: 0 }, 'u4'), /already lead/)
  // a logged call moves a new lead to Contacted
  saveActivity(d, { type: 'Call', subject: 'Intro', due: today(), owner: 'Aisha', priority: 'Normal', related: { kind: 'lead', id: l.id }, done: true, outcome: 'Keen' }, 'u4')
  assert.equal(l.status, 'Contacted')
  const task = saveActivity(d, { type: 'Task', subject: 'Send brochure', due: addDays(today(), 2), owner: 'Aisha', priority: 'High', related: { kind: 'lead', id: l.id } }, 'u4')
  assert.throws(() => setLeadStatus(d, l.id, 'Unqualified', 'u4'), /why/)
  const customers = d.customers.length, before = d.deals.length
  const r = convertLead(d, l.id, { deal: { title: 'Towers lighting', amount: 25000, stage: 'Qualified', expectedClose: addDays(today(), 30), wh: 'WH-DXB-MAIN' } }, 'u4')
  assert.equal(d.customers.length, customers + 1)
  assert.equal(r.customer.name, 'Test Towers LLC')
  assert.equal(r.contact.partyId, r.customer.id)
  assert.equal(d.deals.length, before + 1)
  assert.equal(dealValue(r.deal!), 25000)
  assert.equal(l.status, 'Converted')
  assert.deepEqual(task.related, { kind: 'deal', id: r.deal!.id })
  assert.ok(activitiesFor(d, 'customer', r.customer.id).some(a => a.id === task.id))
  assert.throws(() => convertLead(d, l.id, {}, 'u4'), /already converted/)
  // an estimate-only deal cannot become a sales order or quotation until it has items
  moveDeal(d, r.deal!.id, 'Won')
  assert.throws(() => convertDeal(d, r.deal!.id), /no item lines/)
})

test('activity: complete with outcome and book the next one', () => {
  const d = seedData()
  const a = activities(d).find(x => x.status === 'Open' && x.type === 'Call')!
  assert.throws(() => completeActivity(d, a.id, '', 'u4'), /what came of/)
  const next = completeActivity(d, a.id, 'Agreed a site visit', 'u4', { type: 'Meeting', subject: 'Site visit', due: addDays(today(), 3) })
  assert.equal(a.status, 'Done')
  assert.equal(next?.type, 'Meeting')
  assert.deepEqual(next?.related, a.related)
  assert.throws(() => completeActivity(d, a.id, 'again', 'u4'), /already done/)
})

test('deal: quotation from deal moves it to Proposal; lost reason is recorded and reported', () => {
  const d = seedData()
  const deal = createDeal(d, { title: 'Office panels', customerId: d.customers.find(c => !c.internal)!.id, owner: 'Rohan', stage: 'Qualified', expectedClose: addDays(today(), 20), wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 10, price: 90 }] })
  const q = quoteDeal(d, deal.id, 'u4')
  assert.equal(q.status, 'Draft')
  assert.equal(deal.stage, 'Proposal')
  assert.equal(deal.quoteId, q.id)
  assert.throws(() => quoteDeal(d, deal.id, 'u4'), /already has quotation/)
  loseDeal(d, deal.id, 'Price too high', 'u4')
  assert.equal(deal.stage, 'Lost')
  assert.ok(crmSummary(d).lostReasons.some(x => x.reason === 'Price too high'))
})

test('customer receipt over several invoices, oldest first; books stay balanced', () => {
  const d = seedData()
  const c = d.customers.find(x => d.invoices.filter(i => i.customerId === x.id && !i.fx && invoiceBalance(i) > 1).length >= 2)!
  const open = d.invoices.filter(i => i.customerId === c.id && !i.fx && invoiceBalance(i) > 0.005).sort((a, b) => a.date.localeCompare(b.date))
  const amt = Math.round((invoiceBalance(open[0]) + 1) * 100) / 100
  const pay = receiveFromCustomer(d, { customerId: c.id, amount: amt, bankAccount: ACC.bank })
  assert.equal(pay.allocations.length, 2)
  assert.equal(invoiceBalance(open[0]), 0)
  assert.throws(() => receiveFromCustomer(d, { customerId: c.id, amount: 99999999, bankAccount: ACC.bank }), /more than/)
  assert.ok(tbBalanced(d))
})

test('opening balances party-wise: one line per customer and supplier with no number', () => {
  const d = seedData()
  const c = d.customers.find(x => !x.internal)!, s = d.suppliers.find(x => !x.internal)!
  const b = postOpeningBalances(d, { date: addDays(today(), -1), accounts: [], invoices: [{ customerId: c.id, ref: '', date: '', dueDate: '', amount: 5000 }], bills: [{ supplierId: s.id, ref: '', date: '', dueDate: '', amount: 3000 }] }, 'u1')
  const inv = d.invoices.find(i => i.id === b.invoiceIds[0])!
  assert.equal(inv.no, `OB-${c.code}`)
  assert.equal(invoiceBalance(inv), 5000)
  assert.ok(tbBalanced(d))
})

test('units: simple unit needs no separate code; compound units chain and fill pack sizes', () => {
  const d = seedData()
  assert.equal(addUnit(d, { code: 'sqm', whole: false }), 'SQM')
  assert.throws(() => addUnit(d, { code: 'TWO WORDS', whole: true }), /no spaces/)
  assert.ok(compoundUnits(d).length >= 3)
  assert.equal(addCompoundUnit(d, { first: 'BOX', factor: 12, second: 'PCS' }), 'BOX of 12 PCS')
  assert.equal(addCompoundUnit(d, { first: 'CTN', factor: 10, second: 'BOX' }), 'CTN of 10 BOX')
  assert.equal(resolveFactor(d, 'CTN', 'PCS'), 120)
  assert.equal(resolveFactor(d, 'PLT', 'PCS'), 4800)
  assert.throws(() => addCompoundUnit(d, { first: 'PCS', factor: 2, second: 'BOX' }), /both ways/)
  assert.throws(() => addCompoundUnit(d, { first: 'XYZ', factor: 2, second: 'PCS' }), /first/)
  assert.throws(() => addCompoundUnit(d, { first: 'BOX', factor: 2.5, second: 'PCS' }), /whole number|already/)
})

test('units: one pair can have several pack sizes; a duplicate needs all three values to match', () => {
  const d = seedData()
  assert.equal(addCompoundUnit(d, { first: 'BOX', factor: 10, second: 'PCS' }), 'BOX of 10 PCS')
  assert.equal(addCompoundUnit(d, { first: 'BOX', factor: 24, second: 'PCS' }), 'BOX of 24 PCS')
  assert.equal(addCompoundUnit(d, { first: 'BOX', factor: 20, second: 'PCS' }), 'BOX of 20 PCS')
  assert.throws(() => addCompoundUnit(d, { first: 'BOX', factor: 10, second: 'PCS' }), /BOX of 10 PCS already exists/)
  assert.throws(() => addCompoundUnit(d, { first: 'BOX', factor: 24, second: 'PCS' }), /already exists/)
  // other pairs and the reverse direction keep their rules
  assert.equal(addCompoundUnit(d, { first: 'CTN', factor: 10, second: 'BOX' }), 'CTN of 10 BOX')
  assert.throws(() => addCompoundUnit(d, { first: 'PCS', factor: 2, second: 'BOX' }), /both ways/)
  // the first size is the default; every size is offered
  assert.equal(resolveFactor(d, 'BOX', 'PCS'), 10)
  assert.deepEqual(packSizes(d, 'BOX', 'PCS'), [10, 24, 20])
  assert.deepEqual(packSizes(d, 'CTN', 'PCS'), [100, 240, 200])
  assert.deepEqual(packSizes(d, 'DZN', 'PCS'), [12])
  assert.deepEqual(packSizes(d, 'KG', 'PCS'), [])
  assert.equal(compoundUnits(d).filter(u => u.compound!.first === 'BOX').length, 3)
})

test('every transaction screen has a create option', () => {
  assert.deepEqual(TRANSACTIONS.filter(x => !x.create && !x.start).map(x => x.id), [])
})
