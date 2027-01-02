import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { DEFAULT_ACCOUNTS } from '../src/defaults.js'
import { PL_PURPOSES } from '../src/routes/coa.js'

/* Account groups and sub-groups (Tally style) and compound units on the server. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', WH = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!; WH = c[3]!
})
after(async () => teardown?.())
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }

test('groups: a sub-group under a main group takes its nature; sub-groups nest; names are unique; accounts are filed under a group of their own nature', async () => {
  assert.equal((await req('POST', '/api/account-groups', SAL, { name: 'Dubai Debtors', parentId: 'g-debtors' })).statusCode, 403)
  const g = await ok(req('POST', '/api/account-groups', FIN, { name: 'Office Running Costs', parentId: 'g-indirect-exp' }))
  assert.equal(g.type, 'Expense')
  const sub = await ok(req('POST', '/api/account-groups', FIN, { name: 'Office Utilities', parentId: g.id }))
  assert.equal(sub.type, 'Expense'); assert.equal(sub.parentId, g.id)
  assert.equal((await req('POST', '/api/account-groups', FIN, { name: 'office utilities', parentId: 'g-indirect-exp' })).statusCode, 409)
  assert.equal((await req('POST', '/api/account-groups', FIN, { name: 'Sundry Debtors', parentId: 'g-indirect-exp' })).statusCode, 409, 'a main group name')
  assert.equal((await req('POST', '/api/account-groups', FIN, { name: 'X', parentId: 'g-nope' })).statusCode, 400)
  // a new account straight into the sub-group; an existing one moved in; an income account cannot go there
  await ok(req('POST', '/api/accounts', FIN, { code: '6310', name: 'DEWA', type: 'Expense', groupId: sub.id }))
  const accs = await ok(req('GET', '/api/accounts', FIN))
  assert.equal(accs.find((a: { code: string }) => a.code === '6310').groupId, sub.id)
  const rent = accs.find((a: { code: string }) => a.code === '6100')
  await ok(req('PUT', '/api/accounts/6100', FIN, { name: rent.name, type: rent.type, bank: rent.bank, active: true, version: rent.version, groupId: g.id }))
  assert.equal((await ok(req('GET', '/api/accounts', FIN))).find((a: { code: string }) => a.code === '6100').groupId, g.id)
  const sales = accs.find((a: { type: string }) => a.type === 'Income')
  assert.equal((await req('PUT', `/api/accounts/${sales.code}`, FIN, { name: sales.name, type: sales.type, bank: false, active: true, version: sales.version, groupId: g.id })).statusCode, 400)
  // a rename without a group keeps it where it is
  const r2 = (await ok(req('GET', '/api/accounts', FIN))).find((a: { code: string }) => a.code === '6100')
  await ok(req('PUT', '/api/accounts/6100', FIN, { name: 'Office Rent', type: r2.type, bank: r2.bank, active: true, version: r2.version }))
  assert.equal((await ok(req('GET', '/api/accounts', FIN))).find((a: { code: string }) => a.code === '6100').groupId, g.id)
})

test('groups: move under any group but never under itself; delete only when empty; main groups are fixed', async () => {
  const groups = await ok(req('GET', '/api/account-groups', FIN))
  const g = groups.find((x: { name: string }) => x.name === 'Office Running Costs')
  const sub = groups.find((x: { name: string }) => x.name === 'Office Utilities')
  assert.equal((await req('PUT', `/api/account-groups/${g.id}`, FIN, { name: g.name, parentId: sub.id, version: g.version })).statusCode, 400, 'not under its own sub-group')
  const moved = await ok(req('PUT', `/api/account-groups/${sub.id}`, FIN, { name: 'Office Utilities & Telecom', parentId: 'g-direct-exp', version: sub.version }))
  assert.equal(moved.parentId, 'g-direct-exp'); assert.equal(moved.name, 'Office Utilities & Telecom')
  assert.equal((await req('PUT', '/api/account-groups/g-bank', FIN, { name: 'Banks', parentId: 'g-current-assets', version: 1 })).statusCode, 409)
  assert.equal((await req('DELETE', '/api/account-groups/g-bank', FIN)).statusCode, 409)
  assert.equal((await req('DELETE', `/api/account-groups/${g.id}`, FIN)).statusCode, 409, '6100 is in it')
  const e = await ok(req('POST', '/api/account-groups', FIN, { name: 'Empty Group', parentId: 'g-capital' }))
  await ok(req('DELETE', `/api/account-groups/${e.id}`, FIN))
  assert.ok(!(await ok(req('GET', '/api/account-groups', FIN))).some((x: { id: string }) => x.id === e.id))
})

test('compound units: DZN of 12 PCS from two units the company has; the same size twice is refused; a warehouse user cannot add', async () => {
  const u = await ok(req('GET', '/api/uoms', SAL))
  assert.ok(u.some((x: { code: string }) => x.code === 'DZN') && u.some((x: { code: string }) => x.code === 'PLT'), 'dozen and pallet are units')
  const c = await ok(req('POST', '/api/uom-compounds', OWN, { first: 'dzn', factor: 12, second: 'PCS' }))
  assert.equal(c.code, 'DZN of 12 PCS')
  await ok(req('POST', '/api/uom-compounds', OWN, { first: 'PLT', factor: '40', second: 'CTN' }))
  assert.equal((await req('POST', '/api/uom-compounds', OWN, { first: 'DZN', factor: 12, second: 'PCS' })).statusCode, 409)
  assert.equal((await req('POST', '/api/uom-compounds', OWN, { first: 'DZN', factor: 1, second: 'PCS' })).statusCode, 400)
  assert.equal((await req('POST', '/api/uom-compounds', OWN, { first: 'XYZ', factor: 5, second: 'PCS' })).statusCode, 400)
  assert.equal((await req('POST', '/api/uom-compounds', SAL, { first: 'BOX', factor: 10, second: 'PCS' })).statusCode, 403)
  const list = await ok(req('GET', '/api/uom-compounds', WH))
  assert.deepEqual(list.map((x: { code: string }) => x.code).sort(), ['DZN of 12 PCS', 'PLT of 40 CTN'])
})

test('ledger code from group and sub-group: left out, the server gives the next free code of the group; existing codes stay', async () => {
  const before = (await ok(req('GET', '/api/accounts', FIN))).map((a: { code: string; name: string }) => `${a.code}:${a.name}`)
  const codes = new Set(before.map((x: string) => x.split(':')[0]))
  // a sales user still may not add accounts
  assert.equal((await req('POST', '/api/accounts', SAL, { name: 'Nope', type: 'Expense', groupId: 'g-indirect-exp' })).statusCode, 403)
  // a group and its sub-group: the sub-group with no accounts carries on from its group; then its own numbering
  const g = await ok(req('POST', '/api/account-groups', FIN, { name: 'Vehicle Running', parentId: 'g-indirect-exp' }))
  const sub = await ok(req('POST', '/api/account-groups', FIN, { name: 'Fuel & Tolls', parentId: g.id }))
  const a1 = await ok(req('POST', '/api/accounts', FIN, { name: 'Fuel', type: 'Expense', groupId: sub.id }))
  assert.match(a1.code, /^6\d{3}$/); assert.ok(!codes.has(a1.code), 'a free code')
  const a2 = await ok(req('POST', '/api/accounts', FIN, { code: '', name: 'Salik Tolls', type: 'Expense', groupId: sub.id }))
  assert.equal(Number(a2.code), Number(a1.code) + (Number(a1.code) % 10 === 0 ? 10 : 1), 'next after the sub-group\'s highest')
  // the group above now counts its sub-group's accounts too
  const a3 = await ok(req('POST', '/api/accounts', FIN, { name: 'Vehicle Insurance', type: 'Expense', groupId: g.id }))
  assert.ok(Number(a3.code) > Number(a2.code))
  // a main group: Bank Accounts follows 1110
  const b = await ok(req('POST', '/api/accounts', FIN, { name: 'Second Bank', type: 'Asset', groupId: 'g-bank' }))
  assert.match(b.code, /^11\d{2}$/); assert.ok(!codes.has(b.code))
  const accs = await ok(req('GET', '/api/accounts', FIN))
  assert.equal(accs.find((a: { code: string }) => a.code === a1.code).groupId, sub.id)
  // no group and no code: refused; a typed code still works as before (imports, API)
  assert.equal((await req('POST', '/api/accounts', FIN, { name: 'Loose', type: 'Expense' })).statusCode, 400)
  assert.equal((await req('POST', '/api/accounts', FIN, { name: 'Bad group', type: 'Expense', groupId: 'g-nope' })).statusCode, 400)
  assert.equal((await req('POST', '/api/accounts', FIN, { name: 'Wrong nature', type: 'Income', groupId: sub.id })).statusCode, 400)
  await ok(req('POST', '/api/accounts', FIN, { code: '6985', name: 'Typed Code', type: 'Expense', groupId: 'g-indirect-exp' }))
  // two people adding at once never get the same code
  const both = await Promise.all([1, 2, 3].map(i => req('POST', '/api/accounts', FIN, { name: `Parallel ${i}`, type: 'Expense', groupId: sub.id })))
  const got = both.map(r => { assert.equal(r.statusCode, 200, r.body); return r.json().code })
  assert.equal(new Set(got).size, 3)
  // every account there before keeps its code and name
  const after = (await ok(req('GET', '/api/accounts', FIN))).map((a: { code: string; name: string }) => `${a.code}:${a.name}`)
  for (const x of before) assert.ok(after.includes(x), x)
})

type Acc = { code: string; name: string; type: string; bank: boolean; version: number; groupId: string | null }
const acc = async (code: string): Promise<Acc> => (await ok(req('GET', '/api/accounts', FIN))).find((a: Acc) => a.code === code)
const move = async (code: string, groupId: string, type: string, who = FIN) => { const a = await acc(code); return req('PUT', `/api/accounts/${code}`, who, { name: a.name, type, bank: a.bank, active: true, version: a.version, groupId }) }
const plOf = async () => {
  const r = await ok(req('GET', '/api/reports/profit-loss', FIN)) as { netProfit: string; sections: { title: string; rows: { code: string; amount: string }[] }[] }
  return { net: Number(r.netProfit), where: (code: string) => r.sections.find(s => s.rows.some(x => x.code === code))?.title ?? null }
}
const sheet = async () => (await ok(req('GET', '/api/reports/balance-sheet', FIN))) as { balanced: boolean; sections: { title: string; rows: { code: string }[] }[] }

test('a ledger moves to any group: its nature follows, the statements follow the group and balance; what would break the books is refused', async () => {
  const branch = (await ok(req('GET', '/api/branches', OWN)))[0].id
  await ok(req('POST', '/api/journals', FIN, { date: new Date().toISOString().slice(0, 10), branchId: branch, narration: 'Discount and rent', lines: [{ account: '6100', debit: '500' }, { account: '4400', credit: '500' }] }))
  const p0 = await plOf()
  assert.equal(p0.where('4400'), 'Other income')
  // Discount Received, a system account: to Sales Accounts, to Indirect Expenses, to a liability group and back
  await ok(move('4400', 'g-sales', 'Income')); assert.equal((await plOf()).where('4400'), 'Revenue')
  await ok(move('4400', 'g-indirect-exp', 'Expense'))
  const p1 = await plOf(); assert.equal(p1.where('4400'), 'Expenses', 'not cost of sales, whatever its code'); assert.equal(p1.net, p0.net)
  await ok(move('4400', 'g-direct-exp', 'Expense')); assert.equal((await plOf()).where('4400'), 'Cost of sales')
  await ok(move('4400', 'g-provisions', 'Liability'))
  assert.equal((await plOf()).where('4400'), null); assert.ok(Math.abs((await plOf()).net - (p0.net - 500)) < 0.005)
  const bs = await sheet(); assert.ok(bs.balanced); assert.ok(bs.sections.find(s => s.title === 'Liabilities')!.rows.some(r => r.code === '4400'))
  await ok(move('4400', 'g-indirect-inc', 'Income')); assert.equal((await plOf()).net, p0.net)
  // refused
  const no = async (r: Promise<{ statusCode: number; body: string }>, re: RegExp, st = 409) => { const x = await r; assert.equal(x.statusCode, st, x.body); assert.match(x.body, re) }
  await no(move('1110', 'g-loans', 'Liability'), /Asset|asset/, 400)
  await no(move('1200', 'g-indirect-exp', 'Expense'), /balance PROfixs keeps/)
  await no(move('4400', 'g-sales', 'Expense'), /only go under/, 400)
  const a = await acc('4400')
  await no(req('PUT', '/api/accounts/4400', FIN, { name: a.name, type: 'Expense', bank: false, active: true, version: a.version }), /move it to a group/)
  await no(move('4400', 'g-indirect-exp', 'Expense', SAL), /./, 403)
  // VAT input under Duties & Taxes
  await ok(move('1410', 'g-duties', 'Liability')); assert.ok((await sheet()).balanced); await ok(move('1410', 'g-current-assets', 'Asset'))
})

test('a sub-group moves under a group of another nature with everything in it, or not at all', async () => {
  const g = await ok(req('POST', '/api/account-groups', FIN, { name: 'Deposits Paid', parentId: 'g-indirect-exp' }))
  const sub = await ok(req('POST', '/api/account-groups', FIN, { name: 'Shop Deposits', parentId: g.id }))
  const a = await ok(req('POST', '/api/accounts', FIN, { name: 'Deira Shop Deposit', type: 'Expense', groupId: sub.id }))
  const put = (parentId: string, version: number) => req('PUT', `/api/account-groups/${g.id}`, FIN, { name: g.name, parentId, version })
  const moved = await ok(put('g-deposits', g.version)); assert.equal(moved.type, 'Asset')
  assert.equal((await ok(req('GET', '/api/account-groups', FIN))).find((x: { id: string }) => x.id === sub.id).type, 'Asset')
  assert.deepEqual([(await acc(a.code)).type, (await acc(a.code)).groupId], ['Asset', sub.id])
  await ok(move('1200', sub.id, 'Asset'))
  const r = await put('g-indirect-exp', moved.version); assert.equal(r.statusCode, 409, r.body)
  assert.equal((await acc(a.code)).type, 'Asset', 'nothing moved')
  assert.equal((await ok(req('GET', '/api/account-groups', FIN))).find((x: { id: string }) => x.id === g.id).parentId, 'g-deposits')
})

test('the list of income and expense system accounts is complete', () => {
  assert.deepEqual([...PL_PURPOSES].sort(), DEFAULT_ACCOUNTS.filter(a => a.purpose && ['Income', 'Expense'].includes(a.type)).map(a => a.purpose).sort())
})
