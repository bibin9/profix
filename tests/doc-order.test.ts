import { test } from 'node:test'
import assert from 'node:assert/strict'
import { anyBranch, billsFirst, billsOnlyFirst, chooseStandard, deliversAlone, invoicesFirst, receivableNow, receivesAlone, toggleAlso, type SaleOrderId } from '../src/lib/docOrder'
import { soPrimaryStep } from '../src/lib/docFacts'
import { poNextStep } from '../src/lib/postatus'
import { t, setLang } from '../src/lib/i18n'
import { SALE_ORDERS, BUY_ORDERS } from '../server/src/process/model'

// Workflow Studio 2A: the order of documents, as the screens read it
const co = (docOrders?: object) => ({ company: { docOrders }, branches: [{ id: 'BR1' }, { id: 'BR2' }] }) as never as Parameters<typeof anyBranch>[0]

test('an order that follows the usual documents carries nothing and reads as before', () => {
  assert.equal(invoicesFirst({}), false)
  assert.equal(billsFirst({}), false)
  assert.equal(receivableNow({}, { qty: 10, received: 4 }), 6)
  assert.equal(deliversAlone(co(), 'BR1'), true)
  assert.equal(receivesAlone(co(), undefined), true)
})
test('invoice first and payment first may invoice goods still in the store', () => {
  assert.equal(invoicesFirst({ saleOrder: ['invoice_first'] }), true)
  assert.equal(invoicesFirst({ saleOrder: ['pay_first'] }), true)
  assert.equal(invoicesFirst({ saleOrder: ['together'] }), false)
})
test('where only the bill may come first, only what is billed and on its way can be received', () => {
  const only = { buyOrder: ['bill_first' as const] }, both = { buyOrder: ['bill_first' as const, 'receipt_first' as const] }
  assert.equal(billsOnlyFirst(only), true); assert.equal(billsOnlyFirst(both), false)
  assert.equal(receivableNow(only, { qty: 10, received: 2 }), 0)
  assert.equal(receivableNow(only, { qty: 10, received: 2, transitQty: 5 }), 5)
  assert.equal(receivableNow(both, { qty: 10, received: 2, transitQty: 5 }), 8)
})
test('the setup keeps the standard first, and payment before delivery alone', () => {
  const usual: SaleOrderId[] = ['delivery_first', 'together']
  assert.deepEqual(chooseStandard(usual, 'invoice_first'), ['invoice_first', 'delivery_first', 'together'])
  assert.deepEqual(chooseStandard(usual, 'together'), ['together', 'delivery_first'])
  assert.deepEqual(chooseStandard(usual, 'pay_first'), ['pay_first'])
  assert.deepEqual(chooseStandard<SaleOrderId>(['pay_first'], 'delivery_first'), ['delivery_first'])
  assert.deepEqual(toggleAlso(usual, 'together', false), ['delivery_first'])
  assert.deepEqual(toggleAlso(usual, 'delivery_first', false), usual, 'the standard cannot be unticked')
  assert.deepEqual(toggleAlso(usual, 'pay_first', true), usual, 'payment first is never mixed')
})
test('buttons for a document of its own follow the branches the user has', () => {
  const d = co({ sale: { BR1: ['invoice_first'] }, buy: { BR2: ['bill_first'] } })
  assert.equal(deliversAlone(d, 'BR1'), false); assert.equal(deliversAlone(d, 'BR2'), true)
  assert.equal(anyBranch(d, ['BR1'], deliversAlone), false)
  assert.equal(anyBranch(d, 'all', deliversAlone), true)
  assert.equal(anyBranch(d, ['BR2'], receivesAlone), false)
})
test('the leading button follows the standard order, one at a time', () => {
  const f = { pendingDn: false, deliver: false, invoice: true, deliveredNotInvoiced: false }
  assert.equal(soPrimaryStep({ ...f, together: false, standard: 'invoice_first' }), 'invoice')
  assert.equal(soPrimaryStep({ ...f, pendingDn: true, together: false, standard: 'invoice_first' }), 'pending-dn')
  assert.equal(soPrimaryStep({ ...f, deliver: true, invoice: false }), 'deliver', 'an order on the usual documents is as before')
  assert.equal(soPrimaryStep({ ...f, deliver: true, together: true, invoice: false, standard: 'together' }), 'together')
  assert.equal(poNextStep({ canReceive: true, toCome: 10, unbilled: 10, billFirst: { onTheWay: 0 } }), 'bill')
  assert.equal(poNextStep({ canReceive: true, toCome: 10, unbilled: 4, billFirst: { onTheWay: 6 } }), 'receive')
  assert.equal(poNextStep({ canReceive: true, toCome: 10, unbilled: 10 }), 'receive', 'the usual order receives first')
})
test('every order of documents has Arabic for its name and its explanation', () => {
  setLang('ar')
  try { for (const o of [...SALE_ORDERS, ...BUY_ORDERS]) for (const s of [o.label, o.help]) assert.notEqual(t(s), s, s) } finally { setLang('en') }
})
