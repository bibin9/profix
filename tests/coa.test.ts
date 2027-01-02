import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { balanceSheet, isOtherIncome, journalFor, profitAndLoss, trialBalance } from '../src/lib/accounting'
import { DIRECT_ROOTS, TYPES, addAccountUnder, createGroup, deleteGroup, groupOf, groupPath, groupTree, suggestLedgerCode, updateAccount, updateGroup } from '../src/lib/coa'
import { addDays, today } from '../src/lib/util'

test('account groups: every account sits in a group of its own nature; seeded sub-groups under Indirect Expenses', () => {
  const d = seedData()
  for (const a of d.accounts) assert.equal(groupOf(d, a).type, a.type, a.code)
  assert.equal(groupOf(d, d.accounts.find(a => a.code === '1110')!).name, 'Bank Accounts')
  assert.equal(groupOf(d, d.accounts.find(a => a.code === '1200')!).name, 'Sundry Debtors')
  assert.equal(groupOf(d, d.accounts.find(a => a.code === '2200')!).name, 'Duties & Taxes')
  assert.deepEqual(groupPath(d, groupOf(d, d.accounts.find(a => a.code === '6100')!).id), ['Indirect Expenses', 'Administrative Expenses', 'Premises'])
})

test('account groups: nest as deep as you like, rules on names, nature, cycles and deleting', () => {
  const d = seedData()
  const dubai = createGroup(d, { name: 'Dubai Debtors', parentId: 'g-debtors' })
  const deira = createGroup(d, { name: 'Deira Customers', parentId: dubai.id })
  const shop = createGroup(d, { name: 'Deira Shops', parentId: deira.id })
  assert.equal(shop.type, 'Asset')
  assert.deepEqual(groupPath(d, shop.id), ['Current Assets', 'Sundry Debtors', 'Dubai Debtors', 'Deira Customers', 'Deira Shops'])
  assert.throws(() => createGroup(d, { name: 'dubai debtors', parentId: 'g-debtors' }), /already exists/)
  assert.throws(() => createGroup(d, { name: 'Petty Cash', parentId: 'g-cash' }), /account name/)
  assert.throws(() => updateGroup(d, dubai.id, { parentId: shop.id }), /under itself/)
  assert.throws(() => updateGroup(d, 'g-debtors', { name: 'Customers' }), /Primary groups are fixed/)
  // a new ledger under the deepest group takes its nature
  addAccountUnder(d, { code: '1210', name: 'Receivable – Deira Shops', groupId: shop.id })
  const acc = d.accounts.find(a => a.code === '1210')!
  assert.equal(acc.type, 'Asset'); assert.equal(groupOf(d, acc).id, shop.id)
  updateAccount(d, '1210', { groupId: 'g-indirect-exp' }); assert.equal(acc.type, 'Expense', 'any group: its nature follows')
  updateAccount(d, '1210', { groupId: shop.id }); assert.equal(acc.type, 'Asset')
  assert.throws(() => deleteGroup(d, deira.id), /sub-groups/)
  assert.throws(() => deleteGroup(d, shop.id), /Move the accounts/)
  updateAccount(d, '1210', { groupId: 'g-debtors' })
  deleteGroup(d, shop.id)
  assert.throws(() => deleteGroup(d, 'g-debtors'), /Primary groups/)
  // moving a group keeps its accounts and sub-groups
  updateGroup(d, deira.id, { parentId: 'g-debtors', name: 'Deira' })
  assert.deepEqual(groupPath(d, deira.id), ['Current Assets', 'Sundry Debtors', 'Deira'])
})

test('account groups: totals roll up, the group-wise trial balance balances, and cost of sales follows the groups', () => {
  const d = seedData()
  const idx = buildIndex(d), entries = journalFor(idx)
  const tb = trialBalance(idx, entries, today())
  const net = new Map(tb.rows.map(r => [r.code, r.debit - r.credit]))
  const roots = groupTree(d, TYPES, a => net.get(a.code) ?? 0)
  const sumAcc = (n: ReturnType<typeof groupTree>[number]): number => n.accounts.reduce((s, x) => s + x.amount, 0) + n.groups.reduce((s, g) => s + sumAcc(g), 0)
  for (const r of roots) assert.ok(Math.abs(r.total - sumAcc(r)) < 0.01, r.group.name)
  assert.ok(Math.abs(roots.reduce((s, r) => s + r.total, 0)) < 0.05, 'group totals net to zero')
  const indirect = roots.find(r => r.group.id === 'g-indirect-exp')!
  assert.ok(indirect.groups.some(g => g.group.name === 'Staff Costs' && g.total > 0))
  // cost of sales = accounts under Purchase Accounts / Direct Expenses; moving freight there raises it
  const from = addDays(today(), -365), to = today()
  const before = profitAndLoss(idx, entries, from, to)
  const freight = before.opex.find(r => r.code === '6200')
  assert.ok(freight && freight.amount > 0)
  updateAccount(d, '6200', { groupId: DIRECT_ROOTS[1] })
  const after = profitAndLoss(buildIndex(d), entries, from, to)
  assert.ok(Math.abs(after.cost - before.cost - freight.amount) < 0.01)
  assert.ok(Math.abs(after.net - before.net) < 0.01, 'net profit unchanged')
})

test('ledger code from group and sub-group: next free code after the group\'s highest, empty sub-groups follow their parent', () => {
  const d = seedData()
  const before = d.accounts.map(a => `${a.code}:${a.name}`)
  const codes = new Set(d.accounts.map(a => a.code))
  const admin = d.accountGroups!.find(g => g.name === 'Administrative Expenses')!
  const premises = d.accountGroups!.find(g => g.name === 'Premises')!
  // a sub-group with accounts continues its own numbering
  const s1 = suggestLedgerCode(d, premises.id)!
  assert.equal(s1.code, '6110'); assert.match(s1.basis, /Premises/)
  // a group counts the accounts of its sub-groups too, and skips codes already taken anywhere
  const s2 = suggestLedgerCode(d, admin.id)!
  assert.ok(!codes.has(s2.code)); assert.ok(Number(s2.code) > 6700)
  // an empty sub-group carries on from the group above it
  const fuel = createGroup(d, { name: 'Fuel', parentId: admin.id })
  assert.equal(suggestLedgerCode(d, fuel.id)!.code, s2.code)
  // codes ending in other digits step by one
  addAccountUnder(d, { code: '6111', name: 'Shop Rent', groupId: premises.id })
  assert.equal(suggestLedgerCode(d, premises.id)!.code, '6112')
  // a deep empty sub-group under a main group with accounts
  const dubai = createGroup(d, { name: 'Dubai Debtors', parentId: 'g-debtors' })
  const deira = createGroup(d, { name: 'Deira Customers', parentId: dubai.id })
  const s3 = suggestLedgerCode(d, deira.id)!
  assert.ok(!codes.has(s3.code)); assert.match(s3.code, /^12/)
  addAccountUnder(d, { code: s3.code, name: 'Deira Receivable', groupId: deira.id })
  const s4 = suggestLedgerCode(d, deira.id)!
  assert.notEqual(s4.code, s3.code); assert.match(s4.basis, /Deira Customers/)
  // every group, main or own, gets a free 3 to 8 digit code
  for (const g of [...d.accountGroups!, { id: 'g-investments' }, { id: 'g-deposits' }, { id: 'g-loans' }]) {
    const s = suggestLedgerCode(d, g.id); assert.ok(s, g.id); assert.match(s!.code, /^\d{3,8}$/); assert.ok(!d.accounts.some(a => a.code === s!.code), g.id)
  }
  // existing codes are never touched
  for (const x of before) assert.ok(d.accounts.some(a => `${a.code}:${a.name}` === x), x)
})

test('a ledger or a sub-group moves to a group of any nature; the statements follow and still balance; what would break the books is refused', () => {
  const d = seedData()
  const from = addDays(today(), -365), to = today()
  const pl = (o = {}) => { const i = buildIndex(d); return profitAndLoss(i, journalFor(i), from, to, o) }
  const balanced = () => { const i = buildIndex(d); return balanceSheet(i, journalFor(i), to).balanced }
  const p0 = pl(), rent = p0.opex.find(r => r.code === '6100')!.amount
  assert.ok(rent > 0 && balanced())
  // an expense to an asset group: out of the profit and loss, into the balance sheet
  updateAccount(d, '6100', { groupId: 'g-loans-adv' })
  assert.equal(d.accounts.find(a => a.code === '6100')!.type, 'Asset')
  assert.ok(Math.abs(pl().net - p0.net - rent) < 0.01); assert.ok(balanced())
  updateAccount(d, '6100', { groupId: 'g-indirect-exp' }); assert.ok(Math.abs(pl().net - p0.net) < 0.01)
  // a system income account to an expense group, and an income account put under Sales is revenue whatever its code
  updateAccount(d, '4300', { groupId: 'g-indirect-exp' }); assert.equal(d.accounts.find(a => a.code === '4300')!.type, 'Expense'); assert.ok(balanced())
  updateAccount(d, '4300', { groupId: 'g-provisions' }); assert.ok(balanced()); updateAccount(d, '4300', { groupId: 'g-indirect-inc' }); assert.equal(d.accounts.find(a => a.code === '4300')!.type, 'Income', 'and back')
  const other = d.accounts.find(a => a.code === '4100')!
  assert.equal(isOtherIncome(d, other), true); updateAccount(d, '4100', { groupId: 'g-sales' }); assert.equal(isOtherIncome(d, other), false)
  // a group takes its sub-groups and accounts with it
  const staff = d.accountGroups!.find(g => g.name === 'Staff Costs')!, inside = createGroup(d, { name: 'Site Staff', parentId: staff.id })
  updateGroup(d, staff.id, { parentId: 'g-current-assets' })
  assert.equal(staff.type, 'Asset'); assert.equal(inside.type, 'Asset')
  for (const c of ['6400', '6500']) { const a = d.accounts.find(x => x.code === c)!; assert.equal(a.type, 'Asset'); assert.equal(groupOf(d, a).id, staff.id) }
  assert.ok(balanced())
  // refused: a bank outside assets, and a kept balance under income or expense; from asset to liability is fine
  assert.throws(() => updateAccount(d, '1110', { groupId: 'g-loans' }), /bank or cash/)
  assert.throws(() => updateAccount(d, '1200', { groupId: 'g-indirect-exp' }), /balance PROfixs keeps/)
  updateAccount(d, '1410', { groupId: 'g-duties' }); assert.equal(d.accounts.find(a => a.code === '1410')!.type, 'Liability'); assert.ok(balanced())
})
