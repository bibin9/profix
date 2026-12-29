import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LEDGER_FIELDS, ledgerChanges, ledgerChoices, ledgerFieldsFor } from '../src/lib/itemLedgers'
import { LEDGER_KINDS, LEDGER_RULES } from '../server/src/itemLedgerKinds'
import { isOtherIncome } from '../src/lib/accounting'
import { setLang, t } from '../src/lib/i18n'
import type { Account, Data } from '../src/lib/types'

const d = { accountGroups: [], accounts: [
  { code: '4000', name: 'Sales', type: 'Income', purpose: 'sales', groupId: 'g-sales' }, { code: '4110', name: 'LED sales', type: 'Income', groupId: 'g-sales' }, { code: '4900', name: 'Rent received', type: 'Income', groupId: 'g-indirect-inc' },
  { code: '1310', name: 'LED stock', type: 'Asset', groupId: 'g-stock', itemUse: ['inventory'] }, { code: '1351', name: 'On the way', type: 'Asset', groupId: 'g-stock', itemUse: ['transit'] }, { code: '1110', name: 'Bank', type: 'Asset', bank: true },
  { code: '6910', name: 'LED cost', type: 'Expense', groupId: 'g-direct-exp' }, { code: '6000', name: 'Rent', type: 'Expense', groupId: 'g-indirect-exp' },
] } as unknown as Data
const choices = (kind: string) => ledgerChoices(d, LEDGER_FIELDS.find(f => f.kind === kind)!).map(a => a.code)

test('the screens and the server have the same kinds of entry, names and account types', () => {
  assert.deepEqual(LEDGER_FIELDS.map(f => f.kind), [...LEDGER_KINDS])
  for (const f of LEDGER_FIELDS) assert.deepEqual([f.label, f.purpose, f.types, !!f.stock], [LEDGER_RULES[f.kind].label, LEDGER_RULES[f.kind].purpose, LEDGER_RULES[f.kind].types, LEDGER_RULES[f.kind].stock], f.kind)
})
test('only accounts that fit are offered: right type, every income and every expense ledger, none kept by the system, no bank, stock accounts for stock only', () => {
  assert.deepEqual(choices('sales'), ['4110', '4900']); assert.deepEqual(choices('cogs'), ['6910', '6000'])
  assert.deepEqual(choices('inventory'), ['1310']); assert.deepEqual(choices('transit'), ['1351'])
})
test('a service or non-stock item has no stock entries', () => {
  assert.deepEqual(ledgerFieldsFor('service').map(f => f.kind), ['sales', 'cogs', 'grni']); assert.equal(ledgerFieldsFor(undefined).length, 7)
})
test('only what changed is sent; cleared is the usual account; nothing changed sends nothing', () => {
  assert.equal(ledgerChanges({ sales: '4110' }, { sales: '4110' }), undefined); assert.equal(ledgerChanges(undefined, {}), undefined)
  assert.deepEqual(ledgerChanges({ sales: '4110', cogs: '6910' }, { cogs: '6911', grni: '2151' }), { sales: null, cogs: '6911', grni: '2151' })
  assert.deepEqual(ledgerChanges({ inventory: '1310', sales: '4110' }, { inventory: '1310', sales: '4110' }, 'service'), { inventory: null })
})
const acc = (x: Partial<Account>): Account => ({ code: '4110', name: 'LED sales', type: 'Income', ...x })
test('an account an item keeps its sales on is trading income whatever its code', () => {
  assert.equal(isOtherIncome(d, acc({})), true); assert.equal(isOtherIncome(d, acc({ itemUse: ['sales'] })), false)
  assert.equal(isOtherIncome(d, acc({ itemUse: ['stock_adjust'] })), true); assert.equal(isOtherIncome(d, acc({ itemUse: ['sales_other'] })), true)
  // a group chosen for it decides, also for a ledger items use
  assert.equal(isOtherIncome(d, acc({ itemUse: ['sales'], groupId: 'g-indirect-inc' })), true); assert.equal(isOtherIncome(d, acc({ itemUse: ['sales_other'], groupId: 'g-sales' })), false)
})
test('every name on it is in Arabic too', () => {
  setLang('ar')
  try { for (const f of LEDGER_FIELDS) for (const x of [f.label, f.hint]) assert.notEqual(t(x), x, x) } finally { setLang('en') }
})
