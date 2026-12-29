import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { today } from '../src/stock.js'

// Amortization of prepaid costs on the server: equal monthly charges, the last takes the rounding, each month once.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let FIN = '', SAL = '', WH = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['arjun', 'aisha', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`)))
  FIN = c[0]!; SAL = c[1]!; WH = c[2]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const ym = (back: number) => { const [y, m] = today().split('-').map(Number) as [number, number]; const t = y * 12 + (m - 1) - back; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}` }
const lines = async (narr: string) => (await owner.query(`SELECT l.account, l.debit::float AS dr, l.credit::float AS cr, l.cost_centre AS cc, j.journal_date::text AS date FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id
  WHERE j.company_id='marwa' AND j.narration LIKE $1 ORDER BY l.account`, [narr])).rows as { account: string; dr: number; cr: number; cc: string | null; date: string }[]

let amz = '', no = ''
test('a year of rent paid from the bank: Dr Prepaid Expenses, Cr bank; 1,000 over 3 months is 333.33, 333.33, 333.34', async () => {
  const a = await ok(send('/api/amortizations', { name: 'Warehouse rent', expenseAccount: '6100', amount: '1000', start: ym(3), months: 3, branchId: 'BR-SHJ', costCentre: 'WAREHOUSE', paidFrom: '1110' }, FIN))
  amz = a.id; no = a.no
  assert.match(a.no, /^AMZ-/); assert.ok(a.openJournalNo); assert.equal(a.branchId, 'BR-SHJ')
  assert.deepEqual((await lines(`${a.no} paid in advance%`)).map(l => [l.account, l.dr, l.cr]), [['1110', 0, 1000], ['1450', 1000, 0]])
  for (const [i, want] of [[3, 333.33], [2, 333.33], [1, 333.34]] as const) {
    const r = await ok(send('/api/amortizations/post', { month: ym(i) }, FIN))
    assert.ok(r.posted.some((x: { no: string }) => x.no === no))
    const l = await lines(`${no} amortization ${ym(i)}%`)
    assert.deepEqual(l.map(x => [x.account, x.dr, x.cr]), [['1450', 0, want], ['6100', want, 0]])
    assert.equal(l.find(x => x.account === '6100')!.cc, 'WAREHOUSE') // the one chosen; its branch is Sharjah
  }
  const after = ((await ok(get('/api/amortizations', FIN))) as { id: string; posted: unknown[] }[]).find(x => x.id === amz)!
  assert.equal(after.posted.length, 3)
})

test('a month is posted once; a month that has not ended is refused; outside the schedule nothing is due', async () => {
  assert.equal((await send('/api/amortizations/post', { month: ym(1) }, FIN)).statusCode, 409)
  const fut = await send('/api/amortizations/post', { month: ym(-1) }, FIN)
  assert.equal(fut.statusCode, 400); assert.match(fut.body, /has not ended/)
})

test('already booked from a bill (no bank), without a cost centre: the branch only; the branch sent as the cost centre, as before 29 Dec, still works', async () => {
  const a = await ok(send('/api/amortizations', { name: 'Insurance', expenseAccount: '6300', amount: '1200', start: ym(1), months: 12, branchId: 'BR-DXB' }, FIN))
  assert.equal(a.openJournalNo, null); assert.equal(a.costCentre, null)
  await ok(send('/api/amortizations/post', { month: ym(1) }, FIN))
  const old = await ok(send('/api/amortizations', { name: 'Licence', expenseAccount: '6300', amount: '1200', start: ym(-1), months: 12, costCentre: 'BR-SHJ' }, FIN)); assert.equal(old.branchId, 'BR-SHJ'); assert.equal(old.costCentre, null)
  assert.equal((await send('/api/amortizations', { name: 'x', expenseAccount: '6300', amount: '1200', start: ym(-1), months: 12, branchId: 'BR-DXB', costCentre: 'NOPE' }, FIN)).statusCode, 400)
  const l = await lines(`${a.no} amortization%`)
  assert.equal(l.find(x => x.account === '6300')!.cc, null); assert.equal(l.find(x => x.account === '6300')!.dr, 100)
})

test('checks: months 2 to 120, an expense account, a bank to pay from; only finance', async () => {
  const b = { name: 'x', expenseAccount: '6100', amount: '100', start: ym(0), months: 12, branchId: 'BR-DXB' }
  assert.equal((await send('/api/amortizations', { ...b, months: 1 }, FIN)).statusCode, 400)
  assert.equal((await send('/api/amortizations', { ...b, months: 121 }, FIN)).statusCode, 400)
  assert.equal((await send('/api/amortizations', { ...b, expenseAccount: '1110' }, FIN)).statusCode, 400)
  assert.equal((await send('/api/amortizations', { ...b, paidFrom: '6100' }, FIN)).statusCode, 400)
  assert.equal((await send('/api/amortizations', { ...b, amount: '0' }, FIN)).statusCode, 400)
  for (const c of [SAL, WH]) {
    assert.equal((await get('/api/amortizations', c)).statusCode, 403)
    assert.equal((await send('/api/amortizations', b, c)).statusCode, 403)
    assert.equal((await send('/api/amortizations/post', { month: ym(1) }, c)).statusCode, 403)
  }
})
