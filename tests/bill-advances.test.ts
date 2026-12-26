import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planAdvances, type SupplierAdvance } from '../src/lib/terms'
import { key, stockShown } from '../src/lib/engine'

// Client, 26 Dec: the Advances section of a supplier bill, and the stock figures on the item page.
const adv = (id: string, amount: number, x: Partial<SupplierAdvance> = {}): SupplierAdvance => ({ id, no: id.toUpperCase(), date: '2026-12-01', supplierId: 's1', amount, bankAccount: '1110', recoveryPct: 100, note: '', by: 'u1', recoveries: [], ...x })
const bill = (total: number, poIds = ['po1']) => ({ supplierId: 's1', poIds, total })
const now = (p: ReturnType<typeof planAdvances>) => Object.fromEntries(p.rows.map(r => [r.adv.id, r.now]))

test("the order's own advance is taken by itself, one on account is listed and left at nothing", () => {
  const p = planAdvances([adv('acc', 300), adv('own', 400, { poId: 'po1' })], bill(1050), {})
  assert.deepEqual(p.rows.map(r => [r.adv.id, r.now, r.auto]), [['own', 400, true], ['acc', 0, false]])
  assert.equal(p.used, 400); assert.equal(p.toPay, 650); assert.deepEqual(p.body, [])
})
test('not listed: another supplier, another order, and one with nothing left', () => {
  const used = adv('used', 100, { recoveries: [{ id: 'r', billId: 'b', date: '2026-12-02', amount: 100 }] })
  assert.deepEqual(planAdvances([adv('x', 100, { supplierId: 's2' }), adv('y', 100, { poId: 'po9' }), used], bill(1050), {}).rows, [])
})
test('a tagged advance comes first; the automatic one takes no more than the bill still owes, or its recovery %', () => {
  const list = [adv('acc', 300), adv('own', 900, { poId: 'po1' })]
  assert.deepEqual(now(planAdvances(list, bill(945), { acc: '250' })), { own: 695, acc: 250 })
  assert.deepEqual(planAdvances(list, bill(945), { acc: '250' }).body, [{ id: 'acc', amount: 250 }])
  assert.deepEqual(now(planAdvances([adv('own', 400, { poId: 'po1', recoveryPct: 50 })], bill(262.5), {})), { own: 131.25 })
})
test("the order's advance changed or emptied by the user is sent; 0 leaves it alone", () => {
  const list = [adv('own', 400, { poId: 'po1' })]
  assert.deepEqual(planAdvances(list, bill(1050), { own: '100' }).body, [{ id: 'own', amount: 100 }])
  assert.deepEqual(planAdvances(list, bill(1050), { own: '' }).body, [{ id: 'own', amount: 0 }])
})
test('more than is left on the advance, or than the bill, stops the save', () => {
  const list = [adv('acc', 300), adv('acc2', 900)]
  assert.equal(planAdvances(list, bill(1050), { acc: '300.01' }).over, true)
  assert.equal(planAdvances(list, bill(100), { acc: '60', acc2: '60' }).tooMuch, true)
  assert.equal(planAdvances(list, bill(120), { acc: '60', acc2: '60' }).tooMuch, false)
})

const shown = (held: number, need: number) => stockShown({ balance: new Map([[key('A', 'W'), held]]), reserved: new Map([[key('A', 'W'), need]]) }, 'A', 'W')
test("client's sheet: nothing on hand and an order for 5 is 5 committed, all of it on back order", () => {
  const s = shown(0, 5); assert.deepEqual([s.available, s.onHand, s.committed, s.backOrder], [0, 0, 5, 5])
})
test('PART1: 10 on hand and an order for 30 is 30 committed and 20 back order, so on hand + back order = committed + available', () => {
  const s = shown(10, 30); assert.deepEqual([s.available, s.onHand, s.committed, s.backOrder], [0, 10, 30, 20])
  const f = shown(20, 0); assert.deepEqual([f.available, f.onHand, f.committed, f.backOrder], [20, 20, 0, 0])
  const p = shown(20, 5); assert.deepEqual([p.available, p.onHand, p.committed, p.backOrder], [15, 20, 5, 0])
})
