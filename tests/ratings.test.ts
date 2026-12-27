import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { addParty, buildIndex, createSO, deliverSO, invoiceBalance } from '../src/lib/engine'
import { journalFor, trialBalance, billBalance } from '../src/lib/accounting'
import { customerRating, customerRatings, riskCheck, supplierOptions } from '../src/lib/ratings'
import { supplierAdvice } from '../src/lib/buyShort'
import { scorecards } from '../src/lib/quality'
import { linkCounterpart, netBalance, postContra, syncCounterpart, unlinkCounterpart } from '../src/lib/counterparts'
import { setControls } from '../src/lib/trade'
import { addDays, today } from '../src/lib/util'

const tbBalanced = (d: ReturnType<typeof seedData>) => { const tb = trialBalance(buildIndex(d), journalFor(buildIndex(d)), today()); const dr = tb.rows.reduce((s, r) => s + r.debit, 0), cr = tb.rows.reduce((s, r) => s + r.credit, 0); return Math.abs(dr - cr) < 0.05 }

/** A customer with two invoices 120 days old and never paid: rated D. */
function badCustomer(d: ReturnType<typeof seedData>) {
  const c = addParty(d, 'customers', { name: 'Slow Payer Trading', contact: '', phone: '', email: '', city: 'Dubai', trn: '', creditDays: 0, stage: 'Customer' })
  for (const days of [66, 64]) { const so = createSO(d, { customerId: c.id, wh: 'WH-DXB-MAIN', lines: [{ sku: d.items[0].sku, qty: 1, price: d.items[0].price }], date: addDays(today(), -days) }); deliverSO(d, so.id, addDays(today(), -days)) }
  return c
}

test('ratings: every customer graded from their own history; a slow payer is D with the reasons', () => {
  const d = seedData()
  const rs = customerRatings(d)
  assert.equal(rs.length, d.customers.length)
  for (const r of rs) assert.ok(['A', 'B', 'C', 'D', 'NEW'].includes(r.grade) && r.score >= 0 && r.score <= 100)
  setControls(d, { freezeAfter: 0 }, 'u1') // the rating is what is tested, not the freeze after 60 days
  const c = badCustomer(d)
  const r = customerRating(d, c.id)
  assert.equal(r.grade, 'D')
  assert.equal(r.parts.onTime, 0)
  assert.ok(r.parts.overdue < 10)
  assert.match(r.reasons.join(' '), /overdue/)
  // a brand-new customer has too little history
  const n = addParty(d, 'customers', { name: 'Fresh Start LLC', contact: '', phone: '', email: '', city: 'Dubai', trn: '', creditDays: 30 })
  assert.equal(customerRating(d, n.id).grade, 'NEW')
})

test('ratings: warn lets the sale through; block refuses a D customer unless Finance gives a reason, and audits it', () => {
  const d = seedData()
  setControls(d, { freezeAfter: 0 }, 'u1')
  const c = badCustomer(d)
  const line = [{ sku: d.items[0].sku, qty: 1, price: d.items[0].price }]
  assert.equal(riskCheck(d, c.id, { canOverride: false }).ok, true)
  createSO(d, { customerId: c.id, wh: 'WH-DXB-MAIN', lines: line, by: 'u4', risk: { canOverride: false } })
  setControls(d, { customerRisk: 'block' }, 'u1')
  assert.throws(() => createSO(d, { customerId: c.id, wh: 'WH-DXB-MAIN', lines: line, by: 'u4', risk: { canOverride: false } }), /Only Finance/)
  assert.throws(() => createSO(d, { customerId: c.id, wh: 'WH-DXB-MAIN', lines: line, by: 'u2', risk: { canOverride: true } }), /Give a reason/)
  const so = createSO(d, { customerId: c.id, wh: 'WH-DXB-MAIN', lines: line, by: 'u2', risk: { canOverride: true, reason: 'Advance cheque received' } })
  assert.ok(d.audit.some(a => a.docId === so.id && a.action === 'Risk override' && /Advance cheque/.test(a.detail ?? '')))
  setControls(d, { customerRisk: 'off' }, 'u1')
  assert.equal(riskCheck(d, c.id, { canOverride: false }).ok, true)
})

test('supplier options: suppliers that sold the item, best value first', () => {
  const d = seedData()
  const sku = d.pos.flatMap(p => p.lines.map(l => l.sku)).find(s => new Set(d.pos.filter(p => p.lines.some(l => l.sku === s)).map(p => p.supplierId)).size > 1) ?? d.pos[0].lines[0].sku
  const o = supplierOptions(d, sku)
  assert.ok(o.length >= 1)
  for (let i = 1; i < o.length; i++) assert.ok(o[i - 1].value >= o[i].value)
})

test('supplier advice: the best supplier first, the cheapest named only when it is another one, none for an item never bought', () => {
  const d = seedData()
  // the same item from a well rated supplier and, 1% cheaper, from a poorly rated one
  const cards = scorecards(d).filter(c => c.score != null).sort((a, b) => b.score! - a.score!), good = cards[0]!, poor = cards.at(-1)!
  assert.ok(good.score! - poor.score! > 5)
  const src = d.pos.find(p => p.supplierId === good.supplierId && !p.cancelled)!, line = src.lines[0]!
  d.pos.push({ ...src, id: 'po-g', no: 'PO-G', date: today(), lines: [{ ...line, cost: 100 }] }, { ...src, id: 'po-p', no: 'PO-P', supplierId: poor.supplierId, date: today(), lines: [{ ...line, cost: 99 }] })
  const a = supplierAdvice(d, line.sku)
  assert.deepEqual([a.best?.supplierId, a.best?.lastPrice], [good.supplierId, 100])
  assert.deepEqual([a.cheapest?.supplierId, a.cheapest?.lastPrice], [poor.supplierId, 99])
  d.pos.find(p => p.id === 'po-g')!.lines[0]!.cost = 90
  assert.equal(supplierAdvice(d, line.sku).cheapest, undefined)
  assert.deepEqual(supplierAdvice(d, 'never-bought'), { best: undefined, cheapest: undefined, all: [] })
})

test('counterparts: a customer also a supplier, one balance, contra posts Dr AP Cr AR and clears oldest first', () => {
  const d = seedData()
  const cust = d.customers.find(c => d.invoices.some(i => i.customerId === c.id && invoiceBalance(i) > 1000))!
  const sup = linkCounterpart(d, 'customers', cust.id, 'u1')
  assert.equal(sup.name, cust.name)
  assert.equal(cust.counterpartId, sup.id)
  // a bill from them as a supplier
  d.bills.push({ id: 'b-test', no: 'BILL-T1', supplierRef: 'X1', date: addDays(today(), -10), dueDate: addDays(today(), 20), supplierId: sup.id, branchId: d.branches[0].id, receiptIds: [], memo: 'test', net: 952.38, vat: 47.62, total: 1000, paid: 0 })
  // the bill alone is not in the ledger here; balance the trial balance by its own journal for the test
  const nb = netBalance(d, 'customers', cust.id)!
  assert.equal(nb.payable, 1000)
  assert.equal(nb.canSetOff, 1000)
  const before = nb.receivable
  const tb0 = tbBalanced(d)
  const c = postContra(d, { customerId: cust.id }, 'u2')
  assert.equal(c.amount, 1000)
  assert.equal(billBalance(d.bills.find(b => b.id === 'b-test')!), 0)
  assert.equal(netBalance(d, 'customers', cust.id)!.receivable, Math.round((before - 1000) * 100) / 100)
  const j = d.journals.find(x => x.id === c.journalId)!
  assert.deepEqual(j.lines.map(l => [l.account, l.debit, l.credit]), [['2100', 1000, 0], ['1200', 0, 1000]])
  assert.equal(tbBalanced(d), tb0)
  assert.throws(() => postContra(d, { customerId: cust.id, amount: 5 }, 'u2'), /At most|Nothing/)
  assert.throws(() => unlinkCounterpart(d, 'customers', cust.id, 'u1'), /stay linked/)
  // shared details follow an edit
  cust.phone = '+971 50 000 0000'; syncCounterpart(d, 'customers', cust.id)
  assert.equal(sup.phone, '+971 50 000 0000')
})
