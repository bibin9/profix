import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { today } from '../src/stock.js'

// Expense claims on the server: HR submits for an employee, Finance approves (or rejects with a reason) and reimburses.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const M = today().slice(0, 7)
const EMP = { nationality: 'Indian', department: 'Sales', designation: 'Sales Executive', joinDate: `${M}-01`, basic: '4000', housing: '1000', transport: '500',
  visaExpiry: '2027-10-01', eidNo: '784-1991-1234567-1', eidExpiry: '2027-10-01', passportNo: 'P1234', passportExpiry: '2030-01-01', laborCardNo: '10000000000123', payMethod: 'cash', leaveBalance: 0 }
const lines = async (sourceId: string) => (await owner.query(`SELECT l.account, l.debit::float AS dr, l.credit::float AS cr, l.branch_id AS br FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id
  WHERE j.company_id='marwa' AND j.source_type='expense_claim' AND j.source_id=$1 ORDER BY j.doc_no, l.account, l.debit`, [sourceId])).rows as { account: string; dr: number; cr: number; br: string }[]

let dxb = '', auh = ''
test('setup: HR adds two employees, one in Dubai and one in Abu Dhabi; the claim screen lists them for HR', async () => {
  dxb = (await ok(send('/api/employees', { ...EMP, name: 'Ravi Menon', branchId: 'BR-DXB' }, HR))).id
  auh = (await ok(send('/api/employees', { ...EMP, name: 'Omar Haddad', branchId: 'BR-AUH', eidNo: '784-1991-1234567-2', laborCardNo: '10000000000124' }, HR))).id
  const list = (await ok(get('/api/expense-claims/employees', HR))) as { id: string; name: string; branchId: string }[]
  assert.ok(list.some(e => e.id === dxb && e.branchId === 'BR-DXB')); assert.ok(list.some(e => e.id === auh))
  assert.equal((await get('/api/expense-claims/employees', FIN)).statusCode, 403) // Finance decides, it does not raise claims
})

let c1 = ''
test('HR submits taxi (no VAT) and parking (tax invoice, 5%); Finance approves: expense in Dubai, VAT recovered, 2310 owed', async () => {
  const c = await ok(send('/api/expense-claims', { empId: dxb, lines: [{ account: '6200', description: 'Taxi to customs', amount: '85', withVat: false }, { account: '6700', description: 'Parking', amount: '40', withVat: true }, { account: '6700', description: '', amount: '' }] }, HR))
  c1 = c.id
  assert.match(c.no, /^EXC-/); assert.equal(c.status, 'Submitted'); assert.equal(c.empName, 'Ravi Menon'); assert.equal(c.branchId, 'BR-DXB')
  assert.deepEqual([c.subtotal, c.vat, c.total], ['125.00', '2.00', '127.00'])
  assert.equal(c.lines.length, 2)
  assert.deepEqual(await lines(c1), []) // nothing is booked until it is approved
  // Finance pays only what is approved
  assert.equal((await send(`/api/expense-claims/${c1}/pay`, { bankAccount: '1110' }, FIN)).statusCode, 409)
  const a = await ok(send(`/api/expense-claims/${c1}/approve`, {}, FIN))
  assert.equal(a.status, 'Approved'); assert.ok(a.journalNo)
  assert.deepEqual((await lines(c1)).map(l => [l.account, l.dr, l.cr]), [['1410', 2, 0], ['2310', 0, 127], ['6200', 85, 0], ['6700', 40, 0]])
  assert.ok((await lines(c1)).every(l => l.br === 'BR-DXB'))
  // approved once only
  const again = await send(`/api/expense-claims/${c1}/approve`, {}, FIN)
  assert.equal(again.statusCode, 409); assert.match(again.json().message, /already approved/)
})

test('Finance reimburses from the bank: Dr 2310, Cr bank; paid once only', async () => {
  const p = await ok(send(`/api/expense-claims/${c1}/pay`, { bankAccount: '1110' }, FIN))
  assert.equal(p.status, 'Paid'); assert.equal(p.bankAccount, '1110'); assert.ok(p.payJournalNo)
  const pay = (await lines(c1)).filter(l => l.account === '1110' || (l.account === '2310' && l.dr))
  assert.deepEqual(pay.map(l => [l.account, l.dr, l.cr]), [['1110', 0, 127], ['2310', 127, 0]])
  const again = await send(`/api/expense-claims/${c1}/pay`, { bankAccount: '1110' }, FIN)
  assert.equal(again.statusCode, 409); assert.match(again.json().message, /already reimbursed/)
  assert.equal((await send(`/api/expense-claims/${c1}/pay`, { bankAccount: '6100' }, FIN)).statusCode, 409)
})

test('a reject needs a reason and books nothing; a rejected claim cannot be approved or paid', async () => {
  const c = await ok(send('/api/expense-claims', { empId: auh, lines: [{ account: '6700', description: 'Dinner with friends', amount: '300' }] }, HR))
  assert.equal((await send(`/api/expense-claims/${c.id}/reject`, {}, FIN)).statusCode, 400)
  const r = await ok(send(`/api/expense-claims/${c.id}/reject`, { note: 'Not a business expense' }, FIN))
  assert.equal(r.status, 'Rejected'); assert.equal(r.note, 'Not a business expense'); assert.equal(r.journalNo, null)
  assert.deepEqual(await lines(c.id), [])
  assert.equal((await send(`/api/expense-claims/${c.id}/approve`, {}, FIN)).statusCode, 409)
  assert.equal((await send(`/api/expense-claims/${c.id}/pay`, { bankAccount: '1110' }, FIN)).statusCode, 409)
})

test('checks: an employee, a description and an amount on each line, an expense account; only HR submits, only Finance decides', async () => {
  const base = { empId: dxb, lines: [{ account: '6200', description: 'Taxi', amount: '20' }] }
  assert.equal((await send('/api/expense-claims', { ...base, lines: [] }, HR)).statusCode, 400)
  assert.equal((await send('/api/expense-claims', { ...base, lines: [{ account: '6200', description: '', amount: '20' }] }, HR)).statusCode, 400)
  assert.equal((await send('/api/expense-claims', { ...base, lines: [{ account: '6200', description: 'Taxi', amount: '0' }] }, HR)).statusCode, 400)
  assert.equal((await send('/api/expense-claims', { ...base, lines: [{ account: '1110', description: 'Taxi', amount: '20' }] }, HR)).statusCode, 400)
  assert.equal((await send('/api/expense-claims', { ...base, lines: [{ account: '6400', description: 'Salary', amount: '20' }] }, HR)).statusCode, 400) // a posting account
  assert.equal((await send('/api/expense-claims', { ...base, empId: 'nobody' }, HR)).statusCode, 404)
  for (const who of [FIN, SAL, WH]) assert.equal((await send('/api/expense-claims', base, who)).statusCode, 403)
  const c = await ok(send('/api/expense-claims', base, OWN))
  for (const who of [HR, SAL, WH]) assert.equal((await send(`/api/expense-claims/${c.id}/approve`, {}, who)).statusCode, 403)
  // who sees the list: HR and Finance; not sales or the warehouse
  assert.ok(((await ok(get('/api/expense-claims', HR))) as unknown[]).length >= 3)
  assert.ok(((await ok(get('/api/expense-claims', FIN))) as unknown[]).length >= 3)
  for (const who of [SAL, WH]) assert.equal((await get('/api/expense-claims', who)).statusCode, 403)
})
