import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setLang, t, tCount, tStatus } from '../src/lib/i18n'
import { customerStage, stagesOf, stageNote, NEW_CUSTOMER_STAGE } from '../src/lib/partyStage'
import { nationalPhone, phoneShown } from '../src/lib/phone'
import { findPartyDupes } from '../src/lib/partyDupes'
import { busyLabel, markPressed, isPressed, clearPressed } from '../src/lib/busy'
import { linesEntered } from '../src/lib/unsavedDrafts'
import { listCreated, listSingular, newOptionText } from '../src/lib/masterSave'
import { withoutErrors } from '../src/lib/toastRules'
import { historyKey, isStatusKey, statusWord } from '../src/lib/historyText'
import { purchaseChain, transferChain, oneNextStep, type PurchaseFacts } from '../src/lib/chain'
import { categoryOptions } from '../src/lib/itemChecks'
import { postingsOf, panelPostingOrder, type JournalEntry } from '../src/lib/accounting'
import { tGoods } from '../src/lib/goodsWords'
import { seedData } from '../src/lib/seed'
import { createSO } from '../src/lib/engine'
import type { Party } from '../src/lib/types'

/* Round 8: issues and small fixes. Each test names the item it covers. */

// ---- item 1: one customer stage everywhere ----
test('item 1: a Lead who has been sold to reads Customer; Inactive and an unsold Lead stay as stored', () => {
  assert.equal(customerStage({ stage: 'Lead' }, true), 'Customer')
  assert.equal(customerStage({ stage: 'Qualified' }, true), 'Customer')
  assert.equal(customerStage({ stage: 'Lead' }, false), 'Lead')
  assert.equal(customerStage({ stage: 'Inactive' }, true), 'Inactive')
  assert.equal(customerStage({ stage: undefined }), 'Customer')
  assert.equal(NEW_CUSTOMER_STAGE, 'Customer')
})

test('item 1: the list, the order picker and the 360 view share one map, so a customer reads the same in all three', () => {
  const d = { customers: [{ id: 'a', stage: 'Lead' as const }, { id: 'b', stage: 'Lead' as const }, { id: 'c', stage: 'Inactive' as const }],
    salesOrders: [{ customerId: 'a' }], invoices: [{ customerId: 'c' }] }
  const m = stagesOf(d)
  assert.equal(m.get('a'), 'Customer') // sold to on an order
  assert.equal(m.get('b'), 'Lead')
  assert.equal(m.get('c'), 'Inactive')
  // the picker's note follows the same stage, and says nothing for a customer
  assert.equal(stageNote(m.get('a')!), '')
  assert.equal(stageNote(m.get('b')!), ' (Lead)')
  // the stored stage is not rewritten
  assert.equal(d.customers[0].stage, 'Lead')
})

// ---- item 2: phone numbers without the trunk 0 ----
test('item 2: one leading 0 after the calling code is dropped on save and on display', () => {
  assert.equal(nationalPhone('0507770072', '+971'), '507770072')
  assert.equal(nationalPhone(' 050 777 0072', '+971'), '50 777 0072')
  assert.equal(nationalPhone('+971 0507770072', '+971'), '507770072')
  assert.equal(nationalPhone('971 0507770072', '+971'), '507770072')
  assert.equal(nationalPhone('507770072', '+971'), '507770072')
  // the 00 international prefix and a number with no calling code are left as typed
  assert.equal(nationalPhone('00971507770072', '+971'), '00971507770072')
  assert.equal(nationalPhone('0507770072', ''), '0507770072')
  assert.equal(phoneShown('0507770072', '+971'), '+971 507770072')
  assert.equal(phoneShown('', '+971'), '')
})

test('item 2: the duplicate-phone check matches the stored number and the number typed with its 0', () => {
  const list = [{ id: 'c1', code: 'C1', name: 'Al Noor', phone: '507770072', trn: '', email: '' } as unknown as Party]
  const hit = findPartyDupes(list, { phone: '0507770072', trn: '', email: '' })
  assert.equal(hit.phone?.id, 'c1')
  const again = findPartyDupes(list, { phone: nationalPhone('+971 0507770072', '+971'), trn: '', email: '' })
  assert.equal(again.phone?.id, 'c1')
})

// ---- item 3: a pressed button says what it is doing ----
test('item 3: the pressed button reads Saving…, Deleting… or Working…, in English and Arabic', () => {
  assert.equal(busyLabel('Save'), 'Saving…')
  assert.equal(busyLabel('Create customer'), 'Saving…')
  assert.equal(busyLabel('Save and dispatch'), 'Saving…')
  assert.equal(busyLabel('Delete'), 'Deleting…')
  assert.equal(busyLabel('Receive goods'), 'Working…')
  setLang('ar')
  try {
    assert.notEqual(t('Saving…'), 'Saving…')
    assert.notEqual(t('Deleting…'), 'Deleting…')
    assert.notEqual(t('Working…'), 'Working…')
  } finally { setLang('en') }
})

test('item 3: only the pressed button keeps the spinner, and it clears when the save is over', () => {
  const a = {}, b = {}
  markPressed(a)
  assert.ok(isPressed(a)); assert.ok(!isPressed(b))
  clearPressed(b) // another button's clear leaves it
  assert.ok(isPressed(a))
  clearPressed(a)
  assert.ok(!isPressed(a))
})

// ---- item 4: discard warning on a new order with lines ----
test('item 4: lines entered on a new order make it unsaved; an untouched or emptied form does not', () => {
  assert.equal(linesEntered([], []), false)
  assert.equal(linesEntered([], [{ sku: 'LED-12', qty: 1 }]), true)
  const start = [{ sku: 'LED-12', qty: 2 }]
  assert.equal(linesEntered(start, [{ sku: 'LED-12', qty: 2 }]), false) // opened with a line and left as it was
  assert.equal(linesEntered(start, [{ sku: 'LED-12', qty: 3 }]), true)
})

// ---- item 5: the invoice carries the order's salesman, none included ----
test('item 5: an order made with "Not tagged" keeps no salesman; one made with a salesman keeps that one', () => {
  const d = seedData()
  const tagged = d.customers.find(c => c.salesmanId)!
  assert.ok(tagged, 'the demo has a customer with a salesman')
  const none = createSO(d, { customerId: tagged.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, price: 40 }], salesmanId: null })
  assert.equal(none.salesmanId, undefined)
  const own = createSO(d, { customerId: tagged.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, price: 40 }] })
  assert.equal(own.salesmanId, tagged.salesmanId) // left out: the customer's salesman, as before
  const other = createSO(d, { customerId: tagged.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, price: 40 }], salesmanId: 'sm-001' })
  assert.equal(other.salesmanId, 'sm-001')
})

// ---- item 6: every master says it was created ----
test('item 6: a cost centre (and any list master) says "Cost centre … created.", in English and Arabic', () => {
  assert.equal(listSingular('Cost centres'), 'Cost centre')
  assert.equal(listSingular('Stock categories'), 'Stock category')
  assert.equal(listSingular('Units'), 'Unit')
  assert.equal(listCreated('Cost centres', 'Marketing'), 'Cost centre Marketing created.')
  setLang('ar')
  try { assert.ok(listCreated('Cost centres', 'Marketing').startsWith('تم إنشاء')) } finally { setLang('en') }
})

// ---- item 7: a save error goes with its form ----
test('item 7: closing a form or moving to another screen clears error messages and keeps the others', () => {
  const toasts = [{ id: 1, kind: 'err', text: 'Supplier TRN is not valid.' }, { id: 2, kind: 'ok', text: 'Saved.' }]
  assert.deepEqual(withoutErrors(toasts).map(x => x.id), [2])
  const none = [{ id: 2, kind: 'ok', text: 'Saved.' }]
  assert.equal(withoutErrors(none), none) // nothing to clear: the same list, no re-render
})

// ---- item 8: history in words ----
test('item 8: history field names and status codes read as words, in English and Arabic', () => {
  assert.equal(historyKey('toWh'), 'To warehouse')
  assert.equal(historyKey('fromWh'), 'From warehouse')
  assert.equal(historyKey('expectedDate'), 'Expected date')
  assert.ok(isStatusKey('status')); assert.ok(!isStatusKey('toWh'))
  assert.equal(statusWord('partly_received'), 'Partly received')
  assert.equal(statusWord('dispatched'), 'Dispatched')
  assert.equal(`${statusWord('draft')} → ${statusWord('open')}`, 'Draft → Open')
  assert.equal(statusWord('Main Warehouse'), 'Main Warehouse') // not a code: left as it is
  setLang('ar')
  try {
    assert.equal(t(historyKey('toWh')), 'إلى المستودع')
    assert.equal(t(historyKey('fromWh')), 'من المستودع')
    assert.equal(tStatus(statusWord('partly_received')), 'مستلم جزئياً')
    assert.equal(tStatus(statusWord('open')), 'مفتوحة')
  } finally { setLang('en') }
})

// ---- item 10: Arabic purchase order panel ----
test('item 10: the PO panel leftovers and the goods receipt step read in Arabic', () => {
  setLang('ar')
  try {
    assert.equal(t('Find items'), 'البحث عن الأصناف')
    assert.notEqual(t('Receive with {n} other order(s)'), 'Receive with {n} other order(s)')
    assert.equal(newOptionText('item'), '+ إضافة صنف…')
    // a goods receipt is إيصال استلام, never سند قبض (a receipt for money)
    assert.equal(tGoods('Receipt'), 'إيصال استلام')
    assert.equal(t('Receipt'), 'سند قبض') // money receipts keep their word
  } finally { setLang('en') }
  assert.equal(newOptionText('item'), '+ New item…')
  assert.equal(tGoods('Receipt'), 'Receipt')
})

// ---- item 11: one next step on the purchase order ----
const facts = (x: Partial<PurchaseFacts>): PurchaseFacts => ({ order: { no: 'PO-1', expected: '20 Dec 2026' }, receipts: [], toReceive: true, bills: [], toBill: false,
  balance: 0, money: n => String(n), qty: n => String(n), ...x })
test('item 11: the stepper\'s one current step is the step the primary button does', () => {
  // part received, part billed, more to come: Receive goods is the button, so Receipt is the one current step
  const s1 = purchaseChain(facts({ receipts: ['GRN-1'], toReceive: true, bills: ['BILL-1'], toBill: true, next: 'receive', receiptLineShown: true }))
  assert.deepEqual(s1.filter(s => s.state === 'current').map(s => s.key), ['receipt'])
  // all received, not all billed: Create bill is the button, so Bill is the one current step
  const s2 = purchaseChain(facts({ receipts: ['GRN-1'], toReceive: false, bills: [], toBill: true, next: 'bill', receiptLineShown: true }))
  assert.deepEqual(s2.filter(s => s.state === 'current').map(s => s.key), ['bill'])
  // the receipt line shows once: with the panel's own line, the step does not repeat the units to come
  assert.equal(s1.find(s => s.key === 'receipt')!.sub, 'GRN-1')
  // a step already done stays done
  assert.equal(oneNextStep([{ key: 'order', label: 'Order', sub: '', state: 'done' }, { key: 'bill', label: 'Bill', sub: '', state: 'todo' }], 'bill')[0].state, 'done')
})

// ---- item 12: one unit, not "1 units" ----
test('item 12: one unit reads "1 unit", in the route line and in the steps, in English and Arabic', () => {
  assert.equal(tCount(1, 'unit', 'units'), '1 unit')
  assert.equal(tCount(5, 'unit', 'units'), '5 units')
  const steps = transferChain({ dispatched: { date: '12 Dec 2026' }, units: 1, received: 0, qty: String })
  assert.equal(steps.find(s => s.key === 'transit')!.sub, '1 unit on the way')
  const part = transferChain({ dispatched: { date: '12 Dec 2026' }, units: 1, received: 0.5, qty: String })
  assert.equal(part.find(s => s.key === 'received')!.sub, 'In progress · 0.5 of 1 unit')
  setLang('ar')
  try { assert.equal(tCount(1, 'unit', 'units'), 'وحدة واحدة'); assert.equal(tCount(2, 'unit', 'units'), 'وحدتان') } finally { setLang('en') }
})

// ---- item 13: no blank category ----
test('item 13: the Category filter lists each category once and never a blank choice', () => {
  const items = [{ category: 'Lighting' }, { category: '' }, { category: 'Cables' }, { category: 'Lighting' }, {}, { category: '  ' }]
  assert.deepEqual(categoryOptions(items), ['Lighting', 'Cables'])
})

// ---- item 14: Arabic reports ----
test('item 14: "Others (n)" and the reports\' screen-reader labels read in Arabic', () => {
  setLang('ar')
  try {
    for (const k of ['Others', 'Report filters', 'Applied filters', 'Choose columns', 'Report settings', 'Revenue mix', 'Layout', 'Months', 'Remove filter', 'Sort high first'])
      assert.notEqual(t(k), k, k)
  } finally { setLang('en') }
})

// ---- item 15: postings by date, then number ----
const je = (id: string, date: string, docNo: string, ref = docNo): JournalEntry => ({ id, date, docNo, ref, memo: '', lines: [], source: { kind: 'bill', id: 'doc' } })
test('item 15: a panel\'s postings are in date order, then by number, whatever order they arrive in', () => {
  // the demo's own entries: different series on one day go by number (BILL before PAY), not by id
  const bill = je('zz', '2026-12-10', 'BILL-2026-00002'), pay = je('aa', '2026-12-10', 'PAY-2026-00001'), early = je('mm', '2026-12-09', 'PAY-2026-00009')
  assert.deepEqual(postingsOf([pay, bill, early], ['doc']).map(e => e.docNo), ['PAY-2026-00009', 'BILL-2026-00002', 'PAY-2026-00001'])
  // server journals: one running journal number, compared as numbers
  const j9 = je('b', '2026-12-10', 'JV-2026-00009', 'PAY-2026-00001'), j10 = je('a', '2026-12-10', 'JV-2026-00010', 'BILL-2026-00001')
  assert.deepEqual([j10, j9].sort(panelPostingOrder).map(e => e.docNo), ['JV-2026-00009', 'JV-2026-00010'])
})
